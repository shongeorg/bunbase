package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/ids"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
)

// ---------------------------------------------------------------------------
// Workspaces
// ---------------------------------------------------------------------------

type Workspace struct {
	ID        string `json:"id"`
	AccountID string `json:"accountId"`
	Name      string `json:"name"`
	CreatedAt string `json:"createdAt"`
}

func mapWorkspace(w sqlc.PlatformWorkspace) Workspace {
	return Workspace{ID: w.ID, AccountID: w.AccountID, Name: w.Name, CreatedAt: isoPG(w.CreatedAt)}
}

func (s *Service) ListWorkspaces(ctx context.Context, accountID string) ([]Workspace, error) {
	rows, err := s.DB.AdminQueries().ListWorkspacesByAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	out := make([]Workspace, 0, len(rows))
	for _, row := range rows {
		out = append(out, mapWorkspace(row))
	}
	return out, nil
}

func (s *Service) CreateWorkspace(ctx context.Context, accountID, name string) (Workspace, error) {
	clean := strings.TrimSpace(name)
	if len(clean) < 1 || len(clean) > 120 {
		return Workspace{}, apperr.BadRequest("Workspace name must be 1-120 characters", "INVALID_NAME")
	}
	row, err := s.DB.AdminQueries().CreateWorkspace(ctx, sqlc.CreateWorkspaceParams{
		ID:        ids.NewWorkspaceID(),
		AccountID: accountID,
		Name:      clean,
	})
	if err != nil {
		return Workspace{}, err
	}
	return mapWorkspace(row), nil
}

func (s *Service) AssertWorkspaceOwned(ctx context.Context, accountID, workspaceID string) error {
	_, err := s.DB.AdminQueries().GetWorkspaceOwned(ctx, sqlc.GetWorkspaceOwnedParams{ID: workspaceID, AccountID: accountID})
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.NotFound("Workspace not found", "WORKSPACE_NOT_FOUND")
	}
	return err
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

type ApiKeyRecord struct {
	ID         string  `json:"id"`
	ProjectID  string  `json:"projectId"`
	Type       string  `json:"type"`
	Name       string  `json:"name"`
	Prefix     string  `json:"prefix"`
	PublicKey  *string `json:"publicKey,omitempty"`
	Key        *string `json:"key,omitempty"`
	CreatedAt  string  `json:"createdAt"`
	RevokedAt  *string `json:"revokedAt"`
	LastUsedAt *string `json:"lastUsedAt"`
}

func mapKeyRow(row sqlc.PlatformApiKey, includeKey *string) ApiKeyRecord {
	rec := ApiKeyRecord{
		ID:         row.ID,
		ProjectID:  row.ProjectID,
		Type:       row.Type,
		Name:       row.Name,
		Prefix:     row.KeyPrefix,
		CreatedAt:  isoPG(row.CreatedAt),
		RevokedAt:  isoPGOpt(row.RevokedAt),
		LastUsedAt: isoPGOpt(row.LastUsedAt),
	}
	if row.Type == "public" && row.PublicValue != nil {
		v := *row.PublicValue
		rec.PublicKey = &v
	}
	if includeKey != nil {
		v := *includeKey
		rec.Key = &v
	}
	return rec
}

func generateApiKey(keyType string) (key, prefix, hash string) {
	kind := "pk"
	if keyType == "secret" {
		kind = "sk"
	}
	key = "bb_" + kind + "_live_" + security.RandomToken(24)
	prefix = key
	if len(prefix) > 16 {
		prefix = prefix[:16]
	}
	hash = security.Sha256Hex(key)
	return
}

func (s *Service) CreateApiKey(ctx context.Context, projectID, keyType, name string) (ApiKeyRecord, error) {
	if keyType != "public" && keyType != "secret" {
		return ApiKeyRecord{}, apperr.BadRequest("Key type must be 'public' or 'secret'", "INVALID_KEY_TYPE")
	}
	clean := "default"
	if strings.TrimSpace(name) != "" {
		clean = truncateRunes(strings.TrimSpace(name), 80)
	}
	id := ids.NewAPIKeyID()
	key, prefix, hash := generateApiKey(keyType)
	var publicValue *string
	if keyType == "public" {
		v := key
		publicValue = &v
	}
	var row sqlc.PlatformApiKey
	err := s.DB.Admin.QueryRow(ctx,
		`insert into platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value)
		 values ($1,$2,$3,$4,$5,$6,$7)
		 returning id, project_id, type, name, key_prefix, key_hash, public_value, created_at, last_used_at, revoked_at`,
		id, projectID, keyType, clean, prefix, hash, publicValue).
		Scan(&row.ID, &row.ProjectID, &row.Type, &row.Name, &row.KeyPrefix, &row.KeyHash, &row.PublicValue, &row.CreatedAt, &row.LastUsedAt, &row.RevokedAt)
	if err != nil {
		return ApiKeyRecord{}, err
	}
	return mapKeyRow(row, &key), nil
}

func (s *Service) ListApiKeys(ctx context.Context, projectID string) ([]ApiKeyRecord, error) {
	rows, err := s.DB.AdminQueries().ListApiKeys(ctx, projectID)
	if err != nil {
		return nil, err
	}
	out := make([]ApiKeyRecord, 0, len(rows))
	for _, row := range rows {
		out = append(out, mapKeyRow(row, nil))
	}
	return out, nil
}

func (s *Service) RevokeApiKey(ctx context.Context, projectID, keyID string) error {
	affected, err := s.DB.AdminQueries().RevokeApiKey(ctx, sqlc.RevokeApiKeyParams{ID: keyID, ProjectID: projectID})
	if err != nil {
		return err
	}
	if affected == 0 {
		return apperr.NotFound("API key not found", "API_KEY_NOT_FOUND")
	}
	return nil
}

type ResolvedApiKey struct {
	KeyID       string
	KeyType     string
	ProjectID   string
	WorkspaceID string
	AccountID   string
}

func (s *Service) ResolveApiKey(ctx context.Context, rawKey string) (ResolvedApiKey, error) {
	if rawKey == "" || !strings.HasPrefix(rawKey, "bb_") {
		return ResolvedApiKey{}, apperr.Unauthorized("Invalid API key", "INVALID_API_KEY")
	}
	row, err := s.DB.AdminQueries().GetApiKeyForResolve(ctx, security.Sha256Hex(rawKey))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ResolvedApiKey{}, apperr.Unauthorized("Invalid or revoked API key", "INVALID_API_KEY")
		}
		return ResolvedApiKey{}, err
	}
	if row.Status != "active" {
		return ResolvedApiKey{}, apperr.Unauthorized("Invalid or revoked API key", "INVALID_API_KEY")
	}
	go func(id string) {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = s.DB.AdminQueries().TouchAPIKeyLastUsed(ctx, id)
	}(row.ID)
	return ResolvedApiKey{
		KeyID:       row.ID,
		KeyType:     row.Type,
		ProjectID:   row.ProjectID,
		WorkspaceID: row.WorkspaceID,
		AccountID:   row.AccountID,
	}, nil
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

type Project struct {
	ID          string `json:"id"`
	WorkspaceID string `json:"workspaceId"`
	Name        string `json:"name"`
	Status      string `json:"status"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

type ProjectStats struct {
	Collections   int `json:"collections"`
	Documents     int `json:"documents"`
	RealtimeNodes int `json:"realtimeNodes"`
	APIKeys       int `json:"apiKeys"`
}

type PublicKey struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Key       string `json:"key"`
	CreatedAt string `json:"createdAt"`
}

type ProjectOverview struct {
	Project
	Stats      ProjectStats `json:"stats"`
	PublicKeys []PublicKey  `json:"publicKeys"`
}

func mapProject(row sqlc.PlatformProject) Project {
	return Project{
		ID:          row.ID,
		WorkspaceID: row.WorkspaceID,
		Name:        row.Name,
		Status:      row.Status,
		CreatedAt:   isoPG(row.CreatedAt),
		UpdatedAt:   isoPG(row.UpdatedAt),
	}
}

func (s *Service) ListProjects(ctx context.Context, accountID, workspaceID string) ([]Project, error) {
	if err := s.AssertWorkspaceOwned(ctx, accountID, workspaceID); err != nil {
		return nil, err
	}
	rows, err := s.DB.AdminQueries().ListProjectsByWorkspace(ctx, sqlc.ListProjectsByWorkspaceParams{
		WorkspaceID: workspaceID,
		AccountID:   accountID,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Project, 0, len(rows))
	for _, row := range rows {
		out = append(out, mapProject(row))
	}
	return out, nil
}

type CreatedAPIKeys struct {
	Public ApiKeyRecord `json:"public"`
	Secret ApiKeyRecord `json:"secret"`
}

type CreatedProject struct {
	Project Project        `json:"project"`
	APIKeys CreatedAPIKeys `json:"apiKeys"`
}

func (s *Service) CreateProject(ctx context.Context, accountID, workspaceID, name string) (CreatedProject, error) {
	if err := s.AssertWorkspaceOwned(ctx, accountID, workspaceID); err != nil {
		return CreatedProject{}, err
	}
	clean := strings.TrimSpace(name)
	if len(clean) < 1 || len(clean) > 120 {
		return CreatedProject{}, apperr.BadRequest("Project name must be 1-120 characters", "INVALID_NAME")
	}
	projectID := ids.NewProjectID()
	publicKeyID := ids.NewAPIKeyID()
	secretKeyID := ids.NewAPIKeyID()
	pubKey, pubPrefix, pubHash := generateApiKey("public")
	secKey, secPrefix, secHash := generateApiKey("secret")
	var project Project
	var createdAt time.Time
	err := s.DB.AdminTx(ctx, func(q *sqlc.Queries, tx pgx.Tx) error {
		var row sqlc.PlatformProject
		err := tx.QueryRow(ctx,
			"insert into platform.projects (id, workspace_id, name) values ($1,$2,$3) returning id, workspace_id, name, status, created_at, updated_at",
			projectID, workspaceID, clean).
			Scan(&row.ID, &row.WorkspaceID, &row.Name, &row.Status, &row.CreatedAt, &row.UpdatedAt)
		if err != nil {
			return err
		}
		project = mapProject(row)
		createdAt = row.CreatedAt.Time
		if _, err := tx.Exec(ctx,
			"insert into platform.security_rules (project_id, draft_rules, published_rules, version) values ($1, '{}'::jsonb, '{}'::jsonb, 0)",
			projectID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx,
			"insert into platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value) values ($1,$2,'public','default',$3,$4,$5)",
			publicKeyID, projectID, pubPrefix, pubHash, pubKey); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx,
			"insert into platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value) values ($1,$2,'secret','default',$3,$4,null)",
			secretKeyID, projectID, secPrefix, secHash); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return CreatedProject{}, err
	}
	nowIso := iso(createdAt)
	return CreatedProject{
		Project: project,
		APIKeys: CreatedAPIKeys{
			Public: ApiKeyRecord{
				ID: publicKeyID, ProjectID: projectID, Type: "public", Name: "default", Prefix: pubPrefix,
				PublicKey: &pubKey, Key: &pubKey, CreatedAt: nowIso,
			},
			Secret: ApiKeyRecord{
				ID: secretKeyID, ProjectID: projectID, Type: "secret", Name: "default", Prefix: secPrefix,
				Key: &secKey, CreatedAt: nowIso,
			},
		},
	}, nil
}

func (s *Service) AssertProjectOwned(ctx context.Context, accountID, projectID string) (Project, error) {
	row, err := s.DB.AdminQueries().GetProjectOwned(ctx, sqlc.GetProjectOwnedParams{ID: projectID, AccountID: accountID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, apperr.NotFound("Project not found", "PROJECT_NOT_FOUND")
	}
	if err != nil {
		return Project{}, err
	}
	return mapProject(row), nil
}

func (s *Service) GetProjectOverview(ctx context.Context, accountID, projectID string) (ProjectOverview, error) {
	project, err := s.AssertProjectOwned(ctx, accountID, projectID)
	if err != nil {
		return ProjectOverview{}, err
	}
	var stats ProjectStats
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		return tx.QueryRow(ctx, `select
			(select count(*)::int from project_data.collections where project_id = $1),
			(select count(*)::int from project_data.documents where project_id = $1),
			(select count(*)::int from project_data.realtime_nodes where project_id = $1)`,
			projectID).Scan(&stats.Collections, &stats.Documents, &stats.RealtimeNodes)
	})
	if err != nil {
		return ProjectOverview{}, err
	}
	apiKeys, err := s.DB.AdminQueries().CountActiveAPIKeys(ctx, projectID)
	if err != nil {
		return ProjectOverview{}, err
	}
	stats.APIKeys = int(apiKeys)
	keyRows, err := s.DB.AdminQueries().ListPublicKeys(ctx, projectID)
	if err != nil {
		return ProjectOverview{}, err
	}
	publicKeys := make([]PublicKey, 0, len(keyRows))
	for _, k := range keyRows {
		val := ""
		if k.PublicValue != nil {
			val = *k.PublicValue
		}
		publicKeys = append(publicKeys, PublicKey{ID: k.ID, Name: k.Name, Key: val, CreatedAt: isoPG(k.CreatedAt)})
	}
	return ProjectOverview{Project: project, Stats: stats, PublicKeys: publicKeys}, nil
}

func (s *Service) DeleteProject(ctx context.Context, accountID, projectID string) error {
	if _, err := s.AssertProjectOwned(ctx, accountID, projectID); err != nil {
		return err
	}
	if err := s.DB.AdminQueries().DeleteProject(ctx, projectID); err != nil {
		return err
	}
	s.invalidateRulesCache(projectID)
	if s.Temporal != nil {
		s.Temporal.StartAudit(auditEvent(projectID, "project.deleted"))
	}
	return nil
}

var _ = pgtype.Timestamptz{}
