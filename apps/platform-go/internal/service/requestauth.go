package service

import (
	"context"
	"strings"
	"time"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/rules"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
)

type PlatformAuth struct {
	Account Account
	Claims  security.JwtClaims
}

func (s *Service) verifyJWT(token string) (security.JwtClaims, error) {
	return security.VerifyJWT(s.Cfg.JWTSecret, token)
}

// RequirePlatformAuth requires a valid platform access token (Authorization: Bearer <JWT>).
func (s *Service) RequirePlatformAuth(ctx context.Context, authHeader string) (PlatformAuth, error) {
	token := security.ExtractBearer(authHeader)
	if token == "" {
		return PlatformAuth{}, apperr.Unauthorized("Missing Authorization: Bearer <access token>", "MISSING_TOKEN")
	}
	claims, err := s.verifyJWT(token)
	if err != nil {
		return PlatformAuth{}, err
	}
	if claims.String("typ") != "platform" {
		return PlatformAuth{}, apperr.Unauthorized("Expected a platform access token", "INVALID_TOKEN_TYPE")
	}
	account, err := s.FindAccountByID(ctx, claims.Subject())
	if err != nil {
		return PlatformAuth{}, err
	}
	if account == nil {
		return PlatformAuth{}, apperr.Unauthorized("Account no longer exists", "INVALID_TOKEN")
	}
	return PlatformAuth{Account: *account, Claims: claims}, nil
}

func (s *Service) rateLimit(ctx context.Context, key string, limit, windowSeconds int) (bool, error) {
	if s.Redis == nil {
		return true, nil
	}
	redisKey := "bb:ratelimit:" + key
	cctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	count, err := s.Redis.Incr(cctx, redisKey).Result()
	if err != nil {
		return true, nil
	}
	if count == 1 {
		_ = s.Redis.Expire(cctx, redisKey, time.Duration(windowSeconds)*time.Second).Err()
	}
	return count <= int64(limit), nil
}

// RequireProjectApiKey resolves the API key for a project-scoped request and applies rate limiting.
func (s *Service) RequireProjectApiKey(ctx context.Context, projectID, rawKey string, skipRateLimit bool) (ResolvedApiKey, error) {
	if rawKey == "" {
		return ResolvedApiKey{}, apperr.Unauthorized("Missing API key (send x-api-key header)", "MISSING_API_KEY")
	}
	resolved, err := s.ResolveApiKey(ctx, rawKey)
	if err != nil {
		return ResolvedApiKey{}, err
	}
	if resolved.ProjectID != projectID {
		return ResolvedApiKey{}, apperr.Forbidden("API key does not belong to this project", "API_KEY_PROJECT_MISMATCH")
	}
	if !skipRateLimit {
		allowed, err := s.rateLimit(ctx, "key:"+resolved.KeyID, s.Cfg.RateLimitMax, 60)
		if err != nil {
			return ResolvedApiKey{}, err
		}
		if !allowed {
			return ResolvedApiKey{}, apperr.TooManyRequests("Rate limit exceeded ("+itoa(s.Cfg.RateLimitMax)+" requests/minute)", "RATE_LIMITED")
		}
	}
	return resolved, nil
}

type ProjectRequestAuth struct {
	ProjectID   string
	KeyID       string
	KeyType     string
	Auth        map[string]any
	BypassRules bool
}

// AuthenticateProjectRequest authenticates a data-plane request.
func (s *Service) AuthenticateProjectRequest(ctx context.Context, projectID, rawKey, authHeader string) (ProjectRequestAuth, error) {
	bearer := security.ExtractBearer(authHeader)
	if rawKey == "" {
		if bearer != "" {
			claims, err := s.verifyJWT(bearer)
			if err == nil && claims.String("typ") == "platform" {
				if _, err := s.AssertProjectOwned(ctx, claims.Subject(), projectID); err != nil {
					return ProjectRequestAuth{}, err
				}
				return ProjectRequestAuth{
					ProjectID:   projectID,
					KeyID:       "platform",
					KeyType:     "secret",
					Auth:        nil,
					BypassRules: true,
				}, nil
			}
		}
		return ProjectRequestAuth{}, apperr.Unauthorized("Missing API key (send x-api-key header)", "MISSING_API_KEY")
	}

	resolved, err := s.RequireProjectApiKey(ctx, projectID, rawKey, false)
	if err != nil {
		return ProjectRequestAuth{}, err
	}
	var auth map[string]any
	bypass := resolved.KeyType == "secret"
	if bearer != "" {
		claims, err := s.verifyJWT(bearer)
		if err != nil {
			return ProjectRequestAuth{}, err
		}
		switch claims.String("typ") {
		case "project_user":
			if claims.String("aud") != projectID {
				return ProjectRequestAuth{}, apperr.Unauthorized("Token is not valid for this project", "INVALID_PROJECT_TOKEN")
			}
			auth = rules.AuthContextFromClaims(map[string]any(claims))
		case "platform":
			if _, err := s.AssertProjectOwned(ctx, claims.Subject(), projectID); err != nil {
				return ProjectRequestAuth{}, err
			}
			bypass = true
		default:
			return ProjectRequestAuth{}, apperr.Unauthorized("Unsupported token type", "INVALID_TOKEN_TYPE")
		}
	}
	return ProjectRequestAuth{
		ProjectID:   projectID,
		KeyID:       resolved.KeyID,
		KeyType:     resolved.KeyType,
		Auth:        auth,
		BypassRules: bypass,
	}, nil
}

var _ = strings.TrimSpace
