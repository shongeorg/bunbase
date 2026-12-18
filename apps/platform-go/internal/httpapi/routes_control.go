package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/analytics"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/service"
)

func sessionBody(session service.Session) map[string]any {
	return map[string]any{
		"account":     session.Account,
		"accessToken": session.AccessToken,
		"tokenType":   "Bearer",
		"expiresIn":   session.ExpiresIn,
	}
}

func (s *Server) handleSignUp(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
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
		name, _, err := optString(body, "name")
		if err != nil {
			return 0, nil, err
		}
		session, err := s.svc.SignUp(r.Context(), email, password, name)
		if err != nil {
			return 0, nil, err
		}
		w.Header().Set("Set-Cookie", security.BuildRefreshCookie(session.RefreshToken, session.RefreshTokenMaxAge, s.svc.Cfg.IsProduction()))
		return http.StatusCreated, sessionBody(session), nil
	})
}

func (s *Server) handleSignIn(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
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
		session, err := s.svc.SignIn(r.Context(), email, password)
		if err != nil {
			return 0, nil, err
		}
		w.Header().Set("Set-Cookie", security.BuildRefreshCookie(session.RefreshToken, session.RefreshTokenMaxAge, s.svc.Cfg.IsProduction()))
		return http.StatusOK, sessionBody(session), nil
	})
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		cookies := security.ParseCookies(r.Header.Get("Cookie"))
		session, err := s.svc.RefreshSession(r.Context(), cookies[security.RefreshCookieName])
		if err != nil {
			return 0, nil, err
		}
		w.Header().Set("Set-Cookie", security.BuildRefreshCookie(session.RefreshToken, session.RefreshTokenMaxAge, s.svc.Cfg.IsProduction()))
		return http.StatusOK, sessionBody(session), nil
	})
}

func (s *Server) handleSignOut(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		cookies := security.ParseCookies(r.Header.Get("Cookie"))
		if err := s.svc.RevokeRefreshToken(r.Context(), cookies[security.RefreshCookieName]); err != nil {
			return 0, nil, err
		}
		w.Header().Set("Set-Cookie", security.ClearRefreshCookie(s.svc.Cfg.IsProduction()))
		return http.StatusOK, map[string]any{"ok": true}, nil
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		account, err := s.svc.FindAccountByID(r.Context(), auth.Account.ID)
		if err != nil {
			return 0, nil, err
		}
		if account == nil {
			return 0, nil, apperr.Unauthorized("Account no longer exists", "INVALID_TOKEN")
		}
		return http.StatusOK, map[string]any{"account": account}, nil
	})
}

// ---------------------------------------------------------------------------
// Workspaces & projects
// ---------------------------------------------------------------------------

func (s *Server) handleListWorkspaces(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		ws, err := s.svc.ListWorkspaces(r.Context(), auth.Account.ID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"workspaces": ws}, nil
	})
}

func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		body, err := decodeBody(r)
		if err != nil {
			return 0, nil, err
		}
		name, err := requireString(body, "name")
		if err != nil {
			return 0, nil, err
		}
		ws, err := s.svc.CreateWorkspace(r.Context(), auth.Account.ID, name)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, map[string]any{"workspace": ws}, nil
	})
}

func (s *Server) handleListProjects(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projects, err := s.svc.ListProjects(r.Context(), auth.Account.ID, r.PathValue("workspaceId"))
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"projects": projects}, nil
	})
}

func (s *Server) handleCreateProject(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		body, err := decodeBody(r)
		if err != nil {
			return 0, nil, err
		}
		name, err := requireString(body, "name")
		if err != nil {
			return 0, nil, err
		}
		created, err := s.svc.CreateProject(r.Context(), auth.Account.ID, r.PathValue("workspaceId"), name)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, created, nil
	})
}

func (s *Server) handleGetProject(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		project, err := s.svc.GetProjectOverview(r.Context(), auth.Account.ID, r.PathValue("projectId"))
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"project": project}, nil
	})
}

func (s *Server) handleDeleteProject(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		if err := s.svc.DeleteProject(r.Context(), auth.Account.ID, r.PathValue("projectId")); err != nil {
			return 0, nil, err
		}
		return http.StatusNoContent, nil, nil
	})
}

func (s *Server) handleListApiKeys(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		keys, err := s.svc.ListApiKeys(r.Context(), projectID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"apiKeys": keys}, nil
	})
}

func (s *Server) handleCreateApiKey(w http.ResponseWriter, r *http.Request) {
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
		keyType, err := requireString(body, "type")
		if err != nil {
			return 0, nil, err
		}
		if keyType != "public" && keyType != "secret" {
			return 0, nil, apperr.Validation("Expected type to be public or secret")
		}
		name, _, err := optString(body, "name")
		if err != nil {
			return 0, nil, err
		}
		key, err := s.svc.CreateApiKey(r.Context(), projectID, keyType, name)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, map[string]any{"apiKey": key}, nil
	})
}

func (s *Server) handleRevokeApiKey(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		if err := s.svc.RevokeApiKey(r.Context(), projectID, r.PathValue("keyId")); err != nil {
			return 0, nil, err
		}
		return http.StatusNoContent, nil, nil
	})
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

func (s *Server) handleGetRules(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		state, err := s.svc.GetRulesState(r.Context(), projectID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"rules": state}, nil
	})
}

func (s *Server) handleSaveRules(w http.ResponseWriter, r *http.Request) {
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
		rulesVal, ok := body["rules"]
		if !ok {
			return 0, nil, apperr.Validation("Expected rules property")
		}
		raw, err := json.Marshal(rulesVal)
		if err != nil {
			return 0, nil, apperr.BadRequest("Rules must be a JSON object", "INVALID_RULES")
		}
		state, err := s.svc.SaveDraftRules(r.Context(), projectID, raw)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"rules": state}, nil
	})
}

func (s *Server) handlePublishRules(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		state, err := s.svc.PublishDraftRules(r.Context(), projectID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"rules": state}, nil
	})
}

func (s *Server) handleTestRules(w http.ResponseWriter, r *http.Request) {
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
		action, err := requireString(body, "action")
		if err != nil {
			return 0, nil, err
		}
		input := service.RuleTestInput{Action: action}
		if raw, ok := body["rules"]; ok && raw != nil {
			b, err := json.Marshal(raw)
			if err != nil {
				return 0, nil, apperr.Validation("Invalid rules")
			}
			input.Rules = b
		}
		if useDraft, ok, err := optBool(body, "useDraft"); err != nil {
			return 0, nil, err
		} else if ok {
			v := useDraft
			input.UseDraft = &v
		}
		if v, ok, err := optString(body, "collection"); err != nil {
			return 0, nil, err
		} else if ok {
			input.Collection = v
		}
		if v, ok, err := optString(body, "path"); err != nil {
			return 0, nil, err
		} else if ok {
			input.Path = v
		}
		if v, ok, err := optString(body, "method"); err != nil {
			return 0, nil, err
		} else if ok {
			input.Method = v
		}
		if authRaw, ok := body["auth"]; ok && authRaw != nil {
			obj, ok := authRaw.(map[string]any)
			if !ok {
				return 0, nil, apperr.Validation("Expected auth to be object or null")
			}
			ta := &service.RuleTestAuth{}
			if v, ok := obj["uid"].(string); ok {
				ta.UID = v
			}
			if v, ok := obj["email"].(string); ok {
				ta.Email = v
			}
			input.Auth = ta
		}
		if v, ok := body["document"]; ok {
			input.Document = v
		}
		if v, ok := body["requestData"]; ok {
			input.RequestData = v
		}
		result, err := s.svc.TestRules(r.Context(), projectID, input)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"result": result}, nil
	})
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

func (s *Server) handleListCollections(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		cols, err := s.svc.ListCollections(r.Context(), projectID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"collections": cols}, nil
	})
}

func (s *Server) handleCreateCollection(w http.ResponseWriter, r *http.Request) {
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
		name, err := requireString(body, "name")
		if err != nil {
			return 0, nil, err
		}
		col, err := s.svc.CreateCollection(r.Context(), projectID, name)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, map[string]any{"collection": col}, nil
	})
}

func (s *Server) handleDeleteCollection(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		if err := s.svc.DeleteCollection(r.Context(), projectID, r.PathValue("collection")); err != nil {
			return 0, nil, err
		}
		return http.StatusNoContent, nil, nil
	})
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

func (s *Server) handleAnalyticsOverview(w http.ResponseWriter, r *http.Request) {
	listenAndServe(w, r, func() (int, any, error) {
		auth, err := s.svc.RequirePlatformAuth(r.Context(), r.Header.Get("Authorization"))
		if err != nil {
			return 0, nil, err
		}
		projectID := r.PathValue("projectId")
		if _, err := s.svc.AssertProjectOwned(r.Context(), auth.Account.ID, projectID); err != nil {
			return 0, nil, err
		}
		window, err := analytics.ParseWindow(r.URL.Query().Get("window"))
		if err != nil {
			return 0, nil, err
		}
		overview, err := s.svc.Analytics.Overview(r.Context(), projectID, window)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"analytics": overview}, nil
	})
}

var (
	_ = errors.Is
	_ = security.ExtractBearer
)
