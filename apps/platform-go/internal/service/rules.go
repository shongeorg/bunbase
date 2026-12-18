package service

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/ids"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/rules"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/temporalx"
)

func auditEvent(projectID, eventType string) temporalx.AuditEvent {
	return temporalx.AuditEvent{
		EventID:   ids.Generate("audit", 20),
		ProjectID: projectID,
		Channel:   "platform",
		EventType: eventType,
		Payload:   "{}",
		CreatedAt: time.Now().UTC(),
	}
}

func (s *Service) invalidateRulesCache(projectID string) {
	s.rulesMu.Lock()
	delete(s.rulesCache, projectID)
	s.rulesMu.Unlock()
}

type RulesState struct {
	ProjectID   string `json:"projectId"`
	Draft       any    `json:"draft"`
	Published   any    `json:"published"`
	Version     int    `json:"version"`
	UpdatedAt   string `json:"updatedAt"`
	PublishedAt *string `json:"publishedAt"`
}

func mapRulesState(projectID string, row sqlc.PlatformSecurityRule) RulesState {
	var publishedAt *string
	if row.PublishedAt.Valid {
		v := isoPG(row.PublishedAt)
		publishedAt = &v
	}
	return RulesState{
		ProjectID:   projectID,
		Draft:       decodeAny(row.DraftRules),
		Published:   decodeAny(row.PublishedRules),
		Version:     int(row.Version),
		UpdatedAt:   isoPG(row.UpdatedAt),
		PublishedAt: publishedAt,
	}
}

func rulesError(err error) error {
	var re *rules.RulesError
	if errors.As(err, &re) {
		pos := 0
		if re.Position != nil {
			pos = *re.Position
		}
		return apperr.BadRequest(re.Message, "INVALID_RULES", map[string]any{"position": pos})
	}
	return err
}

func (s *Service) ensureRulesRow(ctx context.Context, projectID string) error {
	_, err := s.DB.Admin.Exec(ctx,
		`insert into platform.security_rules (project_id, draft_rules, published_rules, version)
		 values ($1, '{}'::jsonb, '{}'::jsonb, 0)
		 on conflict (project_id) do nothing`, projectID)
	return err
}

func (s *Service) GetRulesState(ctx context.Context, projectID string) (RulesState, error) {
	if err := s.ensureRulesRow(ctx, projectID); err != nil {
		return RulesState{}, err
	}
	row, err := s.DB.AdminQueries().GetRules(ctx, projectID)
	if errors.Is(err, pgx.ErrNoRows) {
		return RulesState{}, apperr.NotFound("Rules not found", "RULES_NOT_FOUND")
	}
	if err != nil {
		return RulesState{}, err
	}
	return mapRulesState(projectID, row), nil
}

func (s *Service) SaveDraftRules(ctx context.Context, projectID string, raw json.RawMessage) (RulesState, error) {
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return RulesState{}, apperr.BadRequest("Rules must be a JSON object", "INVALID_RULES")
	}
	obj, ok := parsed.(map[string]any)
	if !ok || obj == nil {
		return RulesState{}, apperr.BadRequest("Rules must be a JSON object", "INVALID_RULES")
	}
	if _, err := rules.CompileRules(obj); err != nil {
		return RulesState{}, rulesError(err)
	}
	if err := s.ensureRulesRow(ctx, projectID); err != nil {
		return RulesState{}, err
	}
	row, err := s.DB.AdminQueries().SaveDraftRules(ctx, sqlc.SaveDraftRulesParams{
		ProjectID:  projectID,
		DraftRules: raw,
	})
	if err != nil {
		return RulesState{}, err
	}
	return mapRulesState(projectID, row), nil
}

func (s *Service) PublishDraftRules(ctx context.Context, projectID string) (RulesState, error) {
	current, err := s.GetRulesState(ctx, projectID)
	if err != nil {
		return RulesState{}, err
	}
	if _, err := rules.CompileRules(current.Draft); err != nil {
		return RulesState{}, rulesError(err)
	}
	row, err := s.DB.AdminQueries().PublishRules(ctx, projectID)
	if err != nil {
		return RulesState{}, err
	}
	s.invalidateRulesCache(projectID)
	if s.Temporal != nil {
		s.Temporal.StartAudit(auditEvent(projectID, "rules.published"))
	}
	return mapRulesState(projectID, row), nil
}

func (s *Service) GetPublishedCompiledRules(ctx context.Context, projectID string) (*rules.CompiledRules, error) {
	raw, err := s.DB.AdminQueries().GetPublishedRules(ctx, projectID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return rules.CompileRules(map[string]any{})
		}
		return nil, err
	}
	serialized := strings.TrimSpace(string(raw))
	if serialized == "" || serialized == "null" {
		serialized = "{}"
	}
	s.rulesMu.RLock()
	cached, ok := s.rulesCache[projectID]
	s.rulesMu.RUnlock()
	if ok && cached.publishedJSON == serialized {
		return cached.compiled, nil
	}
	var published any
	if err := json.Unmarshal([]byte(serialized), &published); err != nil {
		published = map[string]any{}
	}
	compiled, err := rules.CompileRules(published)
	if err != nil {
		log.Printf("[rules] failed to compile published rules for %s: %v", projectID, err)
		compiled, _ = rules.CompileRules(map[string]any{})
	}
	s.rulesMu.Lock()
	s.rulesCache[projectID] = cachedRules{publishedJSON: serialized, compiled: compiled}
	s.rulesMu.Unlock()
	return compiled, nil
}

type RuleTestAuth struct {
	UID   string `json:"uid"`
	Email string `json:"email"`
}

type RuleTestInput struct {
	Rules       json.RawMessage `json:"rules"`
	UseDraft    *bool           `json:"useDraft"`
	Action      string          `json:"action"`
	Collection  string          `json:"collection"`
	Path        string          `json:"path"`
	Auth        *RuleTestAuth   `json:"auth"`
	Document    any             `json:"document"`
	RequestData any             `json:"requestData"`
	Method      string          `json:"method"`
}

type RuleTestResult struct {
	Allowed   bool   `json:"allowed"`
	Reason    string `json:"reason"`
	Action    string `json:"action"`
	Evaluated string `json:"evaluated"`
}

func TestCompiledRules(compiled *rules.CompiledRules, input RuleTestInput) (RuleTestResult, error) {
	var auth any
	if input.Auth != nil {
		uid := input.Auth.UID
		if uid == "" {
			uid = "simulated-user"
		}
		m := map[string]any{"uid": uid}
		if input.Auth.Email != "" {
			m["email"] = input.Auth.Email
		}
		auth = m
	}
	if input.Collection != "" {
		action := rules.RuleAction(input.Action)
		method := input.Method
		if method == "" {
			method = strings.ToUpper(input.Action)
		}
		reqData := input.RequestData
		if reqData == nil {
			reqData = input.Document
		}
		ctx := rules.RuleContext{
			Auth:     auth,
			Document: input.Document,
			Request: map[string]any{
				"method":     method,
				"path":       "/collections/" + input.Collection,
				"data":       reqData,
				"collection": input.Collection,
			},
		}
		res := rules.EvaluateCollectionRule(compiled, input.Collection, action, ctx)
		return RuleTestResult{Allowed: res.Allowed, Reason: res.Reason, Action: input.Action, Evaluated: "collection"}, nil
	}
	if input.Path != "" {
		action := rules.RealtimeAction("read")
		switch input.Action {
		case "write", "create", "update", "delete":
			action = "write"
		}
		method := input.Method
		if method == "" {
			method = "PUT"
		}
		ctx := rules.RuleContext{
			Auth:     auth,
			Document: input.Document,
			Request: map[string]any{
				"method": method,
				"path":   input.Path,
				"data":   input.RequestData,
			},
		}
		res := rules.EvaluateRealtimeRule(compiled, input.Path, action, ctx)
		return RuleTestResult{Allowed: res.Allowed, Reason: res.Reason, Action: input.Action, Evaluated: "realtime"}, nil
	}
	return RuleTestResult{}, apperr.BadRequest("Rule test requires either 'collection' or 'path'", "INVALID_RULE_TEST")
}

func (s *Service) TestRules(ctx context.Context, projectID string, input RuleTestInput) (RuleTestResult, error) {
	var compiled *rules.CompiledRules
	var err error
	if len(input.Rules) > 0 && string(input.Rules) != "null" {
		var parsed any
		if err := json.Unmarshal(input.Rules, &parsed); err != nil {
			return RuleTestResult{}, apperr.BadRequest("Rules must be a JSON object", "INVALID_RULES")
		}
		compiled, err = rules.CompileRules(parsed)
		if err != nil {
			return RuleTestResult{}, rulesError(err)
		}
	} else if input.UseDraft == nil || *input.UseDraft {
		state, err := s.GetRulesState(ctx, projectID)
		if err != nil {
			return RuleTestResult{}, err
		}
		compiled, err = rules.CompileRules(state.Draft)
		if err != nil {
			return RuleTestResult{}, rulesError(err)
		}
	} else {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return RuleTestResult{}, err
		}
	}
	return TestCompiledRules(compiled, input)
}

var _ = pgtype.Timestamptz{}
