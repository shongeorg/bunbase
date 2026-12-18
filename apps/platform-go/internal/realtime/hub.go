// Package realtime contains the in-process WebSocket fan-out hub.
package realtime

import (
	"context"
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/ids"
)

type Envelope struct {
	ID        int64          `json:"id,omitempty"`
	EventID   string         `json:"eventId"`
	ProjectID string         `json:"projectId"`
	Channel   string         `json:"channel"`
	EventType string         `json:"eventType"`
	Payload   map[string]any `json:"payload"`
	CreatedAt string         `json:"createdAt"`
}

type Client struct {
	ID         string
	ProjectID  string
	Send       func(string)
	subs       map[string]struct{}
	registered bool
}

type projectListener struct {
	pubsub *redis.PubSub
	cancel context.CancelFunc
}

type Hub struct {
	mu            sync.RWMutex
	clients       map[string]*Client
	listeners     map[string]*projectListener
	rdb           *redis.Client
	onDelivered   func()
	onDropMessage func()
}

func NewHub(rdb *redis.Client, onDelivered func()) *Hub {
	return &Hub{
		clients:     map[string]*Client{},
		listeners:   map[string]*projectListener{},
		rdb:         rdb,
		onDelivered: onDelivered,
	}
}

func channelName(projectID string) string { return "bb:realtime:" + projectID }

func (h *Hub) ensureListener(projectID string) error {
	h.mu.Lock()
	if _, ok := h.listeners[projectID]; ok {
		h.mu.Unlock()
		return nil
	}
	h.mu.Unlock()

	// Subscribe outside the lock, then install if another goroutine did not race us.
	ctx, cancel := context.WithCancel(context.Background())
	pubsub := h.rdb.Subscribe(ctx, channelName(projectID))
	// Wait for the subscription confirmation so events published right after
	// register() are not missed.
	if _, err := pubsub.Receive(ctx); err != nil {
		cancel()
		_ = pubsub.Close()
		return err
	}

	h.mu.Lock()
	if _, exists := h.listeners[projectID]; exists {
		h.mu.Unlock()
		cancel()
		_ = pubsub.Close()
		return nil
	}
	listener := &projectListener{pubsub: pubsub, cancel: cancel}
	h.listeners[projectID] = listener
	h.mu.Unlock()

	go func() {
		ch := pubsub.Channel()
		for {
			select {
			case <-ctx.Done():
				return
			case msg, ok := <-ch:
				if !ok {
					return
				}
				h.handleRedisMessage(projectID, msg.Payload)
			}
		}
	}()
	_ = time.Now
	return nil
}

func (h *Hub) releaseIfIdle(projectID string) {
	h.mu.Lock()
	for _, client := range h.clients {
		if client.ProjectID == projectID {
			h.mu.Unlock()
			return
		}
	}
	listener, ok := h.listeners[projectID]
	if ok {
		delete(h.listeners, projectID)
	}
	h.mu.Unlock()
	if ok {
		listener.cancel()
		_ = listener.pubsub.Close()
	}
}

func (h *Hub) Register(projectID string, send func(string)) (*Client, error) {
	client := &Client{
		ID:        ids.Generate("ws", 12),
		ProjectID: projectID,
		Send:      send,
		subs:      map[string]struct{}{},
	}
	h.mu.Lock()
	h.clients[client.ID] = client
	h.mu.Unlock()
	if err := h.ensureListener(projectID); err != nil {
		h.mu.Lock()
		delete(h.clients, client.ID)
		h.mu.Unlock()
		return nil, err
	}
	return client, nil
}

func (h *Hub) Unregister(clientID string) {
	h.mu.Lock()
	client, ok := h.clients[clientID]
	if ok {
		delete(h.clients, clientID)
	}
	h.mu.Unlock()
	if ok {
		go h.releaseIfIdle(client.ProjectID)
	}
}

func (h *Hub) Subscribe(clientID, subscription string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if client, ok := h.clients[clientID]; ok {
		client.subs[subscription] = struct{}{}
	}
}

func (h *Hub) Unsubscribe(clientID, subscription string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	client, ok := h.clients[clientID]
	if !ok {
		return
	}
	if subscription != "" {
		delete(client.subs, subscription)
	} else {
		client.subs = map[string]struct{}{}
	}
}

func (h *Hub) ProjectStats(projectID string) (connections int, subscriptions int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, client := range h.clients {
		if client.ProjectID != projectID {
			continue
		}
		connections++
		subscriptions += len(client.subs)
	}
	return
}

func (h *Hub) TotalStats() (connections int, subscriptions int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, client := range h.clients {
		connections++
		subscriptions += len(client.subs)
	}
	return
}

func subscriptionMatches(subscription, channel string) bool {
	if len(subscription) >= len("collection:") && subscription[:len("collection:")] == "collection:" {
		return subscription == channel
	}
	if len(subscription) >= len("path:") && subscription[:len("path:")] == "path:" &&
		len(channel) >= len("path:") && channel[:len("path:")] == "path:" {
		subscribedPath := subscription[len("path:"):]
		eventPath := channel[len("path:"):]
		if subscribedPath == "/" {
			return true
		}
		return eventPath == subscribedPath || (len(eventPath) > len(subscribedPath) && eventPath[:len(subscribedPath)+1] == subscribedPath+"/")
	}
	return false
}

type delivery struct {
	send    func(string)
	payload string
}

func (h *Hub) handleRedisMessage(projectID, raw string) {
	var envelope Envelope
	if err := json.Unmarshal([]byte(raw), &envelope); err != nil {
		return
	}
	if envelope.ProjectID != projectID || envelope.Channel == "" {
		return
	}

	type target struct {
		send   func(string)
		subKey string
	}
	targets := []target{}
	h.mu.RLock()
	for _, client := range h.clients {
		if client.ProjectID != projectID {
			continue
		}
		for subscription := range client.subs {
			if subscriptionMatches(subscription, envelope.Channel) {
				targets = append(targets, target{send: client.Send, subKey: subscription})
			}
		}
	}
	h.mu.RUnlock()

	// Cache serialized event frames by subscription to avoid repeated marshaling.
	frames := map[string]string{}
	for _, t := range targets {
		payload, ok := frames[t.subKey]
		if !ok {
			msg := map[string]any{
				"type":         "event",
				"subscription": t.subKey,
				"channel":      envelope.Channel,
				"eventId":      envelope.EventID,
				"eventType":    envelope.EventType,
				"data":         envelope.Payload,
				"createdAt":    envelope.CreatedAt,
			}
			encoded, err := json.Marshal(msg)
			if err != nil {
				continue
			}
			payload = string(encoded)
			frames[t.subKey] = payload
		}
		safeSend(t.send, payload)
		if h.onDelivered != nil {
			h.onDelivered()
		}
	}
}

func safeSend(send func(string), payload string) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[realtime] send panic: %v", r)
		}
	}()
	send(payload)
}

// PublishRealtime publishes an envelope to the project's Redis Pub/Sub channel.
func (h *Hub) PublishRealtime(ctx context.Context, projectID string, envelope Envelope) error {
	raw, err := json.Marshal(envelope)
	if err != nil {
		return err
	}
	return h.rdb.Publish(ctx, channelName(projectID), raw).Err()
}
