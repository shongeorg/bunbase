package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/rules"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/service"
)

var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin:     func(r *http.Request) bool { return true },
}

type wsConn struct {
	mu sync.Mutex
	ws *websocket.Conn
}

func (c *wsConn) writeJSON(msg map[string]any) {
	data, err := json.Marshal(msg)
	if err != nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.ws.WriteMessage(websocket.TextMessage, data)
}

func (c *wsConn) writeRaw(payload string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.ws.WriteMessage(websocket.TextMessage, []byte(payload))
}

func (c *wsConn) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.ws.Close()
}

func wsErrorPayload(err error, requestID any) map[string]any {
	code := "INTERNAL_ERROR"
	message := "Unexpected error"
	var details any
	if err != nil {
		message = err.Error()
	}
	if appErr := apperr.As(err); appErr != nil {
		code = appErr.Code
		message = appErr.Message
		details = appErr.Details
	}
	errObj := map[string]any{"code": code, "message": message}
	if details != nil {
		errObj["details"] = details
	}
	return map[string]any{
		"type":      "error",
		"requestId": requestID,
		"error":     errObj,
	}
}

func (s *Server) handleRealtimeWS(w http.ResponseWriter, r *http.Request) {
	projectID := r.PathValue("projectId")
	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	client := &wsConn{ws: conn}
	query := r.URL.Query()
	apiKey := query.Get("apiKey")
	if apiKey == "" {
		apiKey = query.Get("api_key")
	}
	token := query.Get("token")

	sendErrAndClose := func(err error) {
		client.writeJSON(wsErrorPayload(err, nil))
		client.close()
	}

	if apiKey == "" {
		sendErrAndClose(apperr.Unauthorized("Missing apiKey query parameter", "MISSING_API_KEY"))
		return
	}
	resolved, err := s.svc.RequireProjectApiKey(r.Context(), projectID, apiKey, true)
	if err != nil {
		sendErrAndClose(err)
		return
	}
	var auth map[string]any
	bypassRules := resolved.KeyType == "secret"
	if token != "" {
		claims, err := security.VerifyJWT(s.svc.Cfg.JWTSecret, token)
		if err != nil {
			sendErrAndClose(err)
			return
		}
		switch claims.String("typ") {
		case "project_user":
			if claims.String("aud") != projectID {
				sendErrAndClose(apperr.Unauthorized("Token is not valid for this project", "INVALID_PROJECT_TOKEN"))
				return
			}
			auth = rules.AuthContextFromClaims(map[string]any(claims))
		case "platform":
			if _, err := s.svc.AssertProjectOwned(r.Context(), claims.Subject(), projectID); err != nil {
				sendErrAndClose(err)
				return
			}
			bypassRules = true
		default:
			sendErrAndClose(apperr.Unauthorized("Unsupported token type", "INVALID_TOKEN_TYPE"))
			return
		}
	}

	hubClient, err := s.svc.Hub.Register(projectID, func(payload string) {
		client.writeRaw(payload)
	})
	if err != nil {
		sendErrAndClose(err)
		return
	}
	defer s.svc.Hub.Unregister(hubClient.ID)

	client.writeJSON(map[string]any{"type": "ready", "projectId": projectID})

	for {
		msgType, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}
		if msgType != websocket.TextMessage && msgType != websocket.BinaryMessage {
			continue
		}
		var message map[string]any
		if err := json.Unmarshal(raw, &message); err != nil {
			client.writeJSON(wsErrorPayload(apperr.BadRequest("Invalid JSON message", "INVALID_JSON"), nil))
			continue
		}
		if message == nil {
			client.writeJSON(wsErrorPayload(apperr.BadRequest("Message must be a JSON object", "INVALID_MESSAGE"), nil))
			continue
		}
		requestID := message["requestId"]
		if err := s.handleWSMessage(r.Context(), client, hubClient.ID, projectID, auth, bypassRules, message, requestID); err != nil {
			client.writeJSON(wsErrorPayload(err, requestID))
		}
	}
}

func (s *Server) handleWSMessage(
	ctx context.Context,
	client *wsConn,
	hubClientID, projectID string,
	auth map[string]any,
	bypassRules bool,
	message map[string]any,
	requestID any,
) error {
	msgType, _ := message["type"].(string)
	switch msgType {
	case "ping":
		client.writeJSON(map[string]any{"type": "pong", "requestId": requestID, "ts": time.Now().UnixMilli()})
		return nil

	case "subscribe":
		collection, _ := message["collection"].(string)
		rawPath, _ := message["path"].(string)
		if collection == "" && rawPath == "" {
			return apperr.BadRequest("subscribe requires 'collection' or 'path'", "INVALID_SUBSCRIPTION")
		}
		target := map[string]any{}
		snapshot, err := s.svc.AuthorizeSubscription(ctx, projectID, collection, rawPath, auth, bypassRules)
		if err != nil {
			return err
		}
		subscription := ""
		if collection != "" {
			subscription = "collection:" + collection
		} else {
			path, err := service.NormalizeRealtimePath(rawPath)
			if err != nil {
				return err
			}
			subscription = "path:" + path
		}
		s.svc.Hub.Subscribe(hubClientID, subscription)
		frame := map[string]any{
			"type":         "subscribed",
			"requestId":    requestID,
			"subscription": subscription,
		}
		if snapshot != nil {
			frame["snapshot"] = snapshot
		}
		_ = target
		client.writeJSON(frame)
		return nil

	case "unsubscribe":
		subscription := ""
		if collection, ok := message["collection"].(string); ok && collection != "" {
			subscription = "collection:" + collection
		} else if rawPath, ok := message["path"].(string); ok && rawPath != "" {
			path, err := service.NormalizeRealtimePath(rawPath)
			if err != nil {
				return err
			}
			subscription = "path:" + path
		}
		if subscription != "" {
			s.svc.Hub.Unsubscribe(hubClientID, subscription)
		}
		var subVal any
		if subscription != "" {
			subVal = subscription
		}
		client.writeJSON(map[string]any{
			"type":         "unsubscribed",
			"requestId":    requestID,
			"subscription": subVal,
		})
		return nil

	case "get":
		path, ok := message["path"].(string)
		if !ok || path == "" {
			return apperr.BadRequest("Missing 'path'", "INVALID_PATH")
		}
		node, err := s.svc.GetRealtimeNode(ctx, projectID, path, auth, bypassRules)
		if err != nil {
			return err
		}
		client.writeJSON(map[string]any{
			"type":      "ack",
			"requestId": requestID,
			"operation": "get",
			"node":      node,
		})
		return nil

	case "set", "update":
		path, ok := message["path"].(string)
		if !ok || path == "" {
			return apperr.BadRequest("Missing 'path'", "INVALID_PATH")
		}
		value, hasValue := message["value"]
		merge := msgType == "update"
		method := "PUT"
		if merge {
			method = "PATCH"
		}
		node, err := s.svc.SetRealtimeNode(ctx, projectID, path, value, hasValue, auth, merge, method, bypassRules)
		if err != nil {
			return err
		}
		client.writeJSON(map[string]any{
			"type":      "ack",
			"requestId": requestID,
			"operation": msgType,
			"node":      node,
		})
		return nil

	case "delete":
		path, ok := message["path"].(string)
		if !ok || path == "" {
			return apperr.BadRequest("Missing 'path'", "INVALID_PATH")
		}
		if err := s.svc.DeleteRealtimeNode(ctx, projectID, path, auth, bypassRules); err != nil {
			return err
		}
		normalized, _ := service.NormalizeRealtimePath(path)
		client.writeJSON(map[string]any{
			"type":      "ack",
			"requestId": requestID,
			"operation": "delete",
			"node": map[string]any{
				"path":   normalized,
				"value":  nil,
				"exists": false,
			},
		})
		return nil

	default:
		return apperr.BadRequest("Unknown message type '"+msgType+"'", "UNKNOWN_MESSAGE")
	}
}

var _ = errors.Is
var _ = strings.TrimSpace
