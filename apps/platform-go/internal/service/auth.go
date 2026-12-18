package service

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/database"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/ids"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
)

type Account struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	CreatedAt string `json:"createdAt"`
}

type Session struct {
	Account            Account `json:"account"`
	AccessToken        string  `json:"accessToken"`
	ExpiresIn          int64   `json:"expiresIn"`
	RefreshToken       string  `json:"refreshToken"`
	RefreshTokenMaxAge int     `json:"refreshTokenMaxAge"`
}

func accountFromRow(id, email, name, role string, createdAt pgtype.Timestamptz) Account {
	return Account{ID: id, Email: email, Name: name, Role: role, CreatedAt: isoPG(createdAt)}
}

var emailRe = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)

func NormalizeEmail(raw string) (string, error) {
	normalized := strings.ToLower(strings.TrimSpace(raw))
	if len(normalized) > 254 || !emailRe.MatchString(normalized) {
		return "", apperr.BadRequest("Invalid email address", "INVALID_EMAIL")
	}
	return normalized, nil
}

func ValidatePassword(password string) error {
	if len(password) < 8 || len(password) > 256 {
		return apperr.BadRequest("Password must be between 8 and 256 characters", "INVALID_PASSWORD")
	}
	return nil
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

func (s *Service) issueSession(ctx context.Context, id, email, name, role string, createdAt pgtype.Timestamptz) (Session, error) {
	token, exp, err := security.SignJWT(s.Cfg.JWTSecret, map[string]any{
		"sub":   id,
		"typ":   "platform",
		"email": email,
		"role":  role,
	}, s.Cfg.AccessTokenTTLSeconds)
	if err != nil {
		return Session{}, err
	}
	refreshToken := security.RandomToken(32)
	refreshID := ids.NewRefreshTokenID()
	expiresAt := time.Now().UTC().Add(time.Duration(s.Cfg.RefreshTokenTTLSeconds) * time.Second)
	q := s.DB.AdminQueries()
	err = q.InsertRefreshToken(ctx, sqlc.InsertRefreshTokenParams{
		ID:        refreshID,
		AccountID: id,
		TokenHash: security.Sha256Hex(refreshToken),
		ExpiresAt: pgtype.Timestamptz{Time: expiresAt, Valid: true},
	})
	if err != nil {
		return Session{}, err
	}
	expiresIn := exp - time.Now().Unix()
	if expiresIn < 0 {
		expiresIn = 0
	}
	return Session{
		Account:            accountFromRow(id, email, name, role, createdAt),
		AccessToken:        token,
		ExpiresIn:          expiresIn,
		RefreshToken:       refreshToken,
		RefreshTokenMaxAge: s.Cfg.RefreshTokenTTLSeconds,
	}, nil
}

func (s *Service) SignUp(ctx context.Context, email, password, name string) (Session, error) {
	normalized, err := NormalizeEmail(email)
	if err != nil {
		return Session{}, err
	}
	if err := ValidatePassword(password); err != nil {
		return Session{}, err
	}
	cleanName := truncateRunes(strings.TrimSpace(name), 120)
	q := s.DB.AdminQueries()
	if _, err := q.GetAccountByEmail(ctx, normalized); err == nil {
		return Session{}, apperr.Conflict("An account with this email already exists", "EMAIL_TAKEN")
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return Session{}, err
	}
	id := ids.NewAccountID()
	hash, err := security.HashPassword(password)
	if err != nil {
		return Session{}, err
	}
	account, err := q.CreateAccount(ctx, sqlc.CreateAccountParams{
		ID:           id,
		Email:        normalized,
		Name:         cleanName,
		PasswordHash: hash,
		Role:         "user",
	})
	if err != nil {
		return Session{}, err
	}
	return s.issueSession(ctx, account.ID, account.Email, account.Name, account.Role, account.CreatedAt)
}

func (s *Service) SignIn(ctx context.Context, email, password string) (Session, error) {
	normalized, err := NormalizeEmail(email)
	if err != nil {
		return Session{}, err
	}
	if password == "" {
		return Session{}, apperr.Unauthorized("Invalid email or password", "INVALID_CREDENTIALS")
	}
	q := s.DB.AdminQueries()
	account, err := q.GetAccountByEmail(ctx, normalized)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, apperr.Unauthorized("Invalid email or password", "INVALID_CREDENTIALS")
		}
		return Session{}, err
	}
	if !security.VerifyPassword(password, account.PasswordHash) {
		return Session{}, apperr.Unauthorized("Invalid email or password", "INVALID_CREDENTIALS")
	}
	return s.issueSession(ctx, account.ID, account.Email, account.Name, account.Role, account.CreatedAt)
}

func (s *Service) RefreshSession(ctx context.Context, refreshToken string) (Session, error) {
	if refreshToken == "" {
		return Session{}, apperr.Unauthorized("Missing refresh token", "MISSING_REFRESH_TOKEN")
	}
	q := s.DB.AdminQueries()
	row, err := q.GetRefreshTokenWithAccount(ctx, security.Sha256Hex(refreshToken))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, apperr.Unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN")
		}
		return Session{}, err
	}
	if row.RevokedAt.Valid || !row.ExpiresAt.Valid || !row.ExpiresAt.Time.After(time.Now()) {
		return Session{}, apperr.Unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN")
	}
	if err := q.RevokeRefreshTokenByID(ctx, row.TokenID); err != nil {
		return Session{}, err
	}
	return s.issueSession(ctx, row.ID, row.Email, row.Name, row.Role, row.CreatedAt)
}

func (s *Service) RevokeRefreshToken(ctx context.Context, refreshToken string) error {
	if refreshToken == "" {
		return nil
	}
	return s.DB.AdminQueries().RevokeRefreshTokenByHash(ctx, security.Sha256Hex(refreshToken))
}

func (s *Service) FindAccountByID(ctx context.Context, accountID string) (*Account, error) {
	row, err := s.DB.AdminQueries().GetAccountByID(ctx, accountID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	a := accountFromRow(row.ID, row.Email, row.Name, row.Role, row.CreatedAt)
	return &a, nil
}

// ---------------------------------------------------------------------------
// Project end-users (project-scoped auth)
// ---------------------------------------------------------------------------

const projectTokenTTLSeconds = 3600
const DefaultProjectUserRole = "customer"

type ProjectUser struct {
	ID        string         `json:"id"`
	ProjectID string         `json:"projectId"`
	Email     string         `json:"email"`
	Data      map[string]any `json:"data"`
	CreatedAt string         `json:"createdAt"`
}

type ProjectUserSummary struct {
	ID        string         `json:"id"`
	Email     string         `json:"email"`
	Data      map[string]any `json:"data"`
	CreatedAt string         `json:"createdAt"`
}

type ProjectUserSession struct {
	User        ProjectUser `json:"user"`
	AccessToken string      `json:"accessToken"`
	TokenType   string      `json:"tokenType"`
	ExpiresIn   int64       `json:"expiresIn"`
}

func roleFromData(data map[string]any) string {
	if v, ok := data["role"].(string); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return DefaultProjectUserRole
}

func (s *Service) issueProjectToken(user ProjectUser) (ProjectUserSession, error) {
	token, exp, err := security.SignJWT(s.Cfg.JWTSecret, map[string]any{
		"sub":   user.ID,
		"typ":   "project_user",
		"aud":   user.ProjectID,
		"uid":   user.ID,
		"email": user.Email,
		"role":  roleFromData(user.Data),
	}, projectTokenTTLSeconds)
	if err != nil {
		return ProjectUserSession{}, err
	}
	expiresIn := exp - time.Now().Unix()
	if expiresIn < 0 {
		expiresIn = 0
	}
	return ProjectUserSession{
		User:        user,
		AccessToken: token,
		TokenType:   "Bearer",
		ExpiresIn:   expiresIn,
	}, nil
}

func (s *Service) SignUpProjectUser(ctx context.Context, projectID, email, password string, extra map[string]any) (ProjectUserSession, error) {
	normalized, err := NormalizeEmail(email)
	if err != nil {
		return ProjectUserSession{}, err
	}
	if err := ValidatePassword(password); err != nil {
		return ProjectUserSession{}, err
	}
	safeData := map[string]any{}
	for k, v := range extra {
		safeData[k] = v
	}
	safeData["role"] = DefaultProjectUserRole
	hash, err := security.HashPassword(password)
	if err != nil {
		return ProjectUserSession{}, err
	}
	id := ids.NewProjectUserID()
	var user ProjectUser
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		var existing string
		err := tx.QueryRow(ctx,
			"select id from project_data.project_users where project_id = $1 and lower(email) = $2 limit 1",
			projectID, normalized).Scan(&existing)
		if err == nil {
			return apperr.Conflict("A project user with this email already exists", "PROJECT_USER_EXISTS")
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		var createdAt pgtype.Timestamptz
		err = tx.QueryRow(ctx,
			`insert into project_data.project_users (id, project_id, email, password_hash, data)
			 values ($1,$2,$3,$4,$5::jsonb)
			 returning created_at`,
			id, projectID, normalized, hash, string(mustJSON(safeData))).Scan(&createdAt)
		if err != nil {
			return err
		}
		user = ProjectUser{
			ID:        id,
			ProjectID: projectID,
			Email:     normalized,
			Data:      safeData,
			CreatedAt: isoPG(createdAt),
		}
		return nil
	})
	if err != nil {
		return ProjectUserSession{}, err
	}
	return s.issueProjectToken(user)
}

func (s *Service) SignInProjectUser(ctx context.Context, projectID, email, password string) (ProjectUserSession, error) {
	normalized, err := NormalizeEmail(email)
	if err != nil {
		return ProjectUserSession{}, err
	}
	if password == "" {
		return ProjectUserSession{}, apperr.Unauthorized("Invalid email or password", "INVALID_CREDENTIALS")
	}
	var user ProjectUser
	var hash string
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		var dataRaw []byte
		var createdAt pgtype.Timestamptz
		err := tx.QueryRow(ctx,
			`select id, email, password_hash, data, created_at from project_data.project_users
			 where project_id = $1 and lower(email) = $2 limit 1`,
			projectID, normalized).Scan(&user.ID, &user.Email, &hash, &dataRaw, &createdAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.Unauthorized("Invalid email or password", "INVALID_CREDENTIALS")
		}
		if err != nil {
			return err
		}
		user.ProjectID = projectID
		user.Data = decodeObject(dataRaw)
		user.CreatedAt = isoPG(createdAt)
		return nil
	})
	if err != nil {
		return ProjectUserSession{}, err
	}
	if !security.VerifyPassword(password, hash) {
		return ProjectUserSession{}, apperr.Unauthorized("Invalid email or password", "INVALID_CREDENTIALS")
	}
	return s.issueProjectToken(user)
}

func (s *Service) GetProjectUser(ctx context.Context, projectID, userID string) (ProjectUserSummary, error) {
	var out ProjectUserSummary
	err := s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		var dataRaw []byte
		var createdAt pgtype.Timestamptz
		err := tx.QueryRow(ctx,
			"select id, email, data, created_at from project_data.project_users where project_id = $1 and id = $2 limit 1",
			projectID, userID).Scan(&out.ID, &out.Email, &dataRaw, &createdAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("Project user not found", "PROJECT_USER_NOT_FOUND")
		}
		if err != nil {
			return err
		}
		out.Data = decodeObject(dataRaw)
		out.CreatedAt = isoPG(createdAt)
		return nil
	})
	return out, err
}

func (s *Service) ListProjectUsers(ctx context.Context, projectID string, limit int) ([]ProjectUserSummary, error) {
	if limit == 0 {
		limit = 100
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 500 {
		limit = 500
	}
	users := []ProjectUserSummary{}
	err := s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		rows, err := tx.Query(ctx,
			"select id, email, data, created_at from project_data.project_users where project_id = $1 order by created_at desc limit $2",
			projectID, limit)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var u ProjectUserSummary
			var dataRaw []byte
			var createdAt pgtype.Timestamptz
			if err := rows.Scan(&u.ID, &u.Email, &dataRaw, &createdAt); err != nil {
				return err
			}
			u.Data = decodeObject(dataRaw)
			u.CreatedAt = isoPG(createdAt)
			users = append(users, u)
		}
		return rows.Err()
	})
	return users, err
}

func (s *Service) UpdateProjectUserData(ctx context.Context, projectID, userID string, patch map[string]any) (ProjectUserSummary, error) {
	if patch == nil {
		return ProjectUserSummary{}, apperr.Conflict("Profile data must be an object", "INVALID_PROJECT_USER_DATA")
	}
	var out ProjectUserSummary
	err := s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		var existingRaw []byte
		var email string
		var createdAt pgtype.Timestamptz
		err := tx.QueryRow(ctx,
			"select email, data, created_at from project_data.project_users where project_id = $1 and id = $2 limit 1",
			projectID, userID).Scan(&email, &existingRaw, &createdAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("Project user not found", "PROJECT_USER_NOT_FOUND")
		}
		if err != nil {
			return err
		}
		next := decodeObject(existingRaw)
		for k, v := range patch {
			next[k] = v
		}
		if role, ok := next["role"].(string); !ok || strings.TrimSpace(role) == "" {
			next["role"] = DefaultProjectUserRole
		}
		if _, err := tx.Exec(ctx,
			"update project_data.project_users set data = $3::jsonb where project_id = $1 and id = $2",
			projectID, userID, string(mustJSON(next))); err != nil {
			return err
		}
		out = ProjectUserSummary{ID: userID, Email: email, Data: next, CreatedAt: isoPG(createdAt)}
		return nil
	})
	return out, err
}

// VerifyProjectUserToken validates a project-scoped end-user JWT.
func (s *Service) VerifyProjectUserToken(token, projectID string) (map[string]any, error) {
	claims, err := security.VerifyJWT(s.Cfg.JWTSecret, token)
	if err != nil {
		return nil, err
	}
	if claims.String("typ") != "project_user" || claims.String("aud") != projectID {
		return nil, apperr.Unauthorized("Token is not valid for this project", "INVALID_PROJECT_TOKEN")
	}
	return map[string]any(claims), nil
}

var _ = database.Timestamptz
