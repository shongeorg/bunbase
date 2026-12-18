package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/service"
)

func apiKeyFromHeaders(r *http.Request) string {
	if v := r.Header.Get("x-api-key"); v != "" {
		return v
	}
	if v := r.Header.Get("X-Api-Key"); v != "" {
		return v
	}
	return ""
}

func parseLimit(raw string) int {
	if raw == "" {
		return 0
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil {
		return 0
	}
	return n
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

func (s *Server) handleListDocuments(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		var where map[string]any
		if rawWhere := r.URL.Query().Get("where"); rawWhere != "" {
			var parsed any
			if err := json.Unmarshal([]byte(rawWhere), &parsed); err != nil {
				return 0, nil, apperr.BadRequest("'where' must be a JSON object of equality filters", "INVALID_WHERE")
			}
			obj, ok := parsed.(map[string]any)
			if !ok || obj == nil {
				return 0, nil, apperr.BadRequest("'where' must be a JSON object of equality filters", "INVALID_WHERE")
			}
			where = obj
		}
		order := r.URL.Query().Get("order")
		if order != "asc" && order != "desc" {
			order = ""
		}
		result, err := s.svc.ListDocuments(r.Context(), projectID, r.PathValue("collection"), service.ListDocumentsOptions{
			Limit:  parseLimit(r.URL.Query().Get("limit")),
			Cursor: r.URL.Query().Get("cursor"),
			Order:  order,
			Where:  where,
		}, access.Auth, access.BypassRules)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, result, nil
	})
}

func (s *Server) handleCreateDocument(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		body, err := decodeBody(r)
		if err != nil {
			return 0, nil, err
		}
		if _, ok := body["data"]; !ok {
			return 0, nil, apperr.Validation("Expected data property")
		}
		id, _, err := optString(body, "id")
		if err != nil {
			return 0, nil, err
		}
		doc, err := s.svc.CreateDocument(r.Context(), projectID, r.PathValue("collection"), id, body["data"], access.Auth, access.BypassRules)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, map[string]any{"document": doc}, nil
	})
}

func (s *Server) handleGetDocument(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		doc, err := s.svc.GetDocument(r.Context(), projectID, r.PathValue("collection"), r.PathValue("docId"), access.Auth, access.BypassRules)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"document": doc}, nil
	})
}

func decodeUpdateBody(r *http.Request, allowMerge bool) (map[string]any, bool, error) {
	body, err := decodeBody(r)
	if err != nil {
		return nil, false, err
	}
	if _, ok := body["data"]; !ok {
		return nil, false, apperr.Validation("Expected data property")
	}
	merge := true
	if allowMerge {
		if v, ok, err := optBool(body, "merge"); err != nil {
			return nil, false, err
		} else if ok {
			merge = v
		}
	}
	return body, merge, nil
}

func (s *Server) handlePatchDocument(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		body, merge, err := decodeUpdateBody(r, true)
		if err != nil {
			return 0, nil, err
		}
		doc, err := s.svc.UpdateDocument(r.Context(), projectID, r.PathValue("collection"), r.PathValue("docId"), body["data"], merge, "PATCH", access.Auth, access.BypassRules)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"document": doc}, nil
	})
}

func (s *Server) handlePutDocument(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		body, _, err := decodeUpdateBody(r, false)
		if err != nil {
			return 0, nil, err
		}
		doc, err := s.svc.UpdateDocument(r.Context(), projectID, r.PathValue("collection"), r.PathValue("docId"), body["data"], false, "PUT", access.Auth, access.BypassRules)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"document": doc}, nil
	})
}

func (s *Server) handleDeleteDocument(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		if _, err := s.svc.DeleteDocument(r.Context(), projectID, r.PathValue("collection"), r.PathValue("docId"), access.Auth, access.BypassRules); err != nil {
			return 0, nil, err
		}
		return http.StatusNoContent, nil, nil
	})
}

// ---------------------------------------------------------------------------
// Project end-user auth
// ---------------------------------------------------------------------------

func (s *Server) handleProjectSignUp(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		if _, err := s.svc.RequireProjectApiKey(r.Context(), projectID, apiKeyFromHeaders(r), false); err != nil {
			return 0, nil, err
		}
		body, err := decodeBody(r)
		if err != nil {
			return 0, nil, err
		}
		email, err := requireString(body, "email")
		if err != nil {
			return 0, nil, err
		}
		password, err := requireString(body, "password")
		if err != nil {
			return 0, nil, err
		}
		var extra map[string]any
		if raw, ok := body["data"]; ok && raw != nil {
			obj, ok := raw.(map[string]any)
			if !ok {
				return 0, nil, apperr.Validation("Expected data to be object")
			}
			extra = obj
		}
		session, err := s.svc.SignUpProjectUser(r.Context(), projectID, email, password, extra)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, session, nil
	})
}

func (s *Server) handleProjectSignIn(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		if _, err := s.svc.RequireProjectApiKey(r.Context(), projectID, apiKeyFromHeaders(r), false); err != nil {
			return 0, nil, err
		}
		body, err := decodeBody(r)
		if err != nil {
			return 0, nil, err
		}
		email, err := requireString(body, "email")
		if err != nil {
			return 0, nil, err
		}
		password, err := requireString(body, "password")
		if err != nil {
			return 0, nil, err
		}
		session, err := s.svc.SignInProjectUser(r.Context(), projectID, email, password)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, session, nil
	})
}

func (s *Server) handleProjectMe(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		if _, err := s.svc.RequireProjectApiKey(r.Context(), projectID, apiKeyFromHeaders(r), false); err != nil {
			return 0, nil, err
		}
		token := security.ExtractBearer(r.Header.Get("Authorization"))
		if token == "" {
			return 0, nil, apperr.Unauthorized("Missing project user token", "MISSING_TOKEN")
		}
		claims, err := s.svc.VerifyProjectUserToken(token, projectID)
		if err != nil {
			return 0, nil, err
		}
		uid, _ := claims["sub"].(string)
		if uid == "" {
			uid, _ = claims["uid"].(string)
		}
		user, err := s.svc.GetProjectUser(r.Context(), projectID, uid)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"user": map[string]any{
			"id":        user.ID,
			"projectId": projectID,
			"email":     user.Email,
			"data":      user.Data,
			"createdAt": user.CreatedAt,
		}}, nil
	})
}

func (s *Server) handleListProjectUsers(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		limit := parseLimit(r.URL.Query().Get("limit"))
		users, err := s.svc.ListProjectUsers(r.Context(), projectID, limit)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"users": users}, nil
	})
}

func (s *Server) handleUpdateProjectUser(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		body, err := decodeBody(r)
		if err != nil {
			return 0, nil, err
		}
		dataRaw, ok := body["data"]
		if !ok {
			return 0, nil, apperr.Validation("Expected data property")
		}
		dataObj, ok := dataRaw.(map[string]any)
		if !ok || dataObj == nil {
			return 0, nil, apperr.Validation("Expected data to be object")
		}
		user, err := s.svc.UpdateProjectUserData(r.Context(), projectID, r.PathValue("userId"), dataObj)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"user": user}, nil
	})
}

// ---------------------------------------------------------------------------
// Realtime nodes (HTTP path API)
// ---------------------------------------------------------------------------

func realtimePathFromRequest(r *http.Request, projectID string) string {
	prefix := "/v1/projects/" + projectID + "/realtime/path"
	rest := strings.TrimPrefix(r.URL.Path, prefix)
	if rest == "" {
		return "/"
	}
	if !strings.HasPrefix(rest, "/") {
		rest = "/" + rest
	}
	return rest
}

func (s *Server) handleRealtimePath(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		projectID := r.PathValue("projectId")
		access, err := s.svc.AuthenticateProjectRequest(r.Context(), projectID, apiKeyFromHeaders(r), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		path := realtimePathFromRequest(r, projectID)
		switch r.Method {
		case http.MethodGet:
			node, err := s.svc.GetRealtimeNode(r.Context(), projectID, path, access.Auth, access.BypassRules)
			if err != nil {
				return 0, nil, err
			}
			return http.StatusOK, map[string]any{"node": node}, nil
		case http.MethodPut, http.MethodPatch:
			body, err := decodeBody(r)
			if err != nil {
				return 0, nil, err
			}
			value, hasValue := body["value"]
			if !hasValue {
				return 0, nil, apperr.Validation("Expected value property")
			}
			method := "PUT"
			merge := false
			if r.Method == http.MethodPatch {
				method = "PATCH"
				merge = true
			}
			node, err := s.svc.SetRealtimeNode(r.Context(), projectID, path, value, hasValue, access.Auth, merge, method, access.BypassRules)
			if err != nil {
				return 0, nil, err
			}
			return http.StatusOK, map[string]any{"node": node}, nil
		case http.MethodDelete:
			if err := s.svc.DeleteRealtimeNode(r.Context(), projectID, path, access.Auth, access.BypassRules); err != nil {
				return 0, nil, err
			}
			return http.StatusNoContent, nil, nil
		default:
			return 0, nil, apperr.NotFound("Route not found", "NOT_FOUND")
		}
	})
}

var _ = errors.Is
