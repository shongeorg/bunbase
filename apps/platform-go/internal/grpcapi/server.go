// Package grpcapi implements the BunBase gRPC ControlPlane and DataPlane services.
package grpcapi

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/structpb"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/analytics"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	pb "github.com/shongeorg/bunbase/apps/platform-go/internal/gen/bunbase/v1"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/service"
)

type Server struct {
	pb.UnimplementedControlPlaneServer
	pb.UnimplementedDataPlaneServer
	svc           *service.Service
	eventsHealthy func() bool
}

func NewServer(svc *service.Service, eventsHealthy func() bool) *Server {
	return &Server{svc: svc, eventsHealthy: eventsHealthy}
}

func Register(grpcServer *grpc.Server, srv *Server) {
	pb.RegisterControlPlaneServer(grpcServer, srv)
	pb.RegisterDataPlaneServer(grpcServer, srv)
}

func toStatus(err error) error {
	if err == nil {
		return nil
	}
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		code := codes.Internal
		switch appErr.Status {
		case 400:
			code = codes.InvalidArgument
		case 401:
			code = codes.Unauthenticated
		case 403:
			code = codes.PermissionDenied
		case 404:
			code = codes.NotFound
		case 409:
			code = codes.AlreadyExists
		case 422:
			code = codes.InvalidArgument
		case 429:
			code = codes.ResourceExhausted
		}
		return status.Error(code, appErr.Code+": "+appErr.Message)
	}
	return status.Error(codes.Internal, "Internal server error")
}

func metadataValue(ctx context.Context, key string) string {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return ""
	}
	vals := md.Get(key)
	if len(vals) == 0 {
		return ""
	}
	return vals[0]
}

func (s *Server) requirePlatform(ctx context.Context) (service.PlatformAuth, error) {
	return s.svc.RequirePlatformAuth(ctx, metadataValue(ctx, "authorization"))
}

func (s *Server) projectAuth(ctx context.Context, projectID string) (service.ProjectRequestAuth, error) {
	return s.svc.AuthenticateProjectRequest(ctx, projectID, metadataValue(ctx, "x-api-key"), metadataValue(ctx, "authorization"))
}

// ---------------------------------------------------------------------------
// Converters
// ---------------------------------------------------------------------------

func accountToPB(a *service.Account) *pb.Account {
	if a == nil {
		return nil
	}
	return &pb.Account{Id: a.ID, Email: a.Email, Name: a.Name, Role: a.Role, CreatedAt: a.CreatedAt}
}

func sessionToPB(s service.Session) *pb.AuthSession {
	return &pb.AuthSession{
		Account:            accountToPB(&s.Account),
		AccessToken:        s.AccessToken,
		TokenType:          "Bearer",
		ExpiresIn:          s.ExpiresIn,
		RefreshToken:       s.RefreshToken,
		RefreshTokenMaxAge: int64(s.RefreshTokenMaxAge),
	}
}

func workspaceToPB(w service.Workspace) *pb.Workspace {
	return &pb.Workspace{Id: w.ID, AccountId: w.AccountID, Name: w.Name, CreatedAt: w.CreatedAt}
}

func projectToPB(p service.Project) *pb.Project {
	return &pb.Project{Id: p.ID, WorkspaceId: p.WorkspaceID, Name: p.Name, Status: p.Status, CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt}
}

func apiKeyToPB(k service.ApiKeyRecord) *pb.ApiKeyRecord {
	return &pb.ApiKeyRecord{
		Id:         k.ID,
		ProjectId:  k.ProjectID,
		Type:       k.Type,
		Name:       k.Name,
		Prefix:     k.Prefix,
		PublicKey:  k.PublicKey,
		Key:        k.Key,
		CreatedAt:  k.CreatedAt,
		RevokedAt:  k.RevokedAt,
		LastUsedAt: k.LastUsedAt,
	}
}

func rulesStateToPB(r service.RulesState) (*pb.RulesState, error) {
	draft, err := json.Marshal(r.Draft)
	if err != nil {
		return nil, err
	}
	published, err := json.Marshal(r.Published)
	if err != nil {
		return nil, err
	}
	return &pb.RulesState{
		ProjectId:     r.ProjectID,
		DraftJson:     string(draft),
		PublishedJson: string(published),
		Version:       int32(r.Version),
		UpdatedAt:     r.UpdatedAt,
		PublishedAt:   r.PublishedAt,
	}, nil
}

func documentToPB(d service.DocumentRecord) (*pb.Document, error) {
	data, err := structpb.NewStruct(d.Data)
	if err != nil {
		return nil, err
	}
	return &pb.Document{
		Id: d.ID, ProjectId: d.ProjectID, Collection: d.Collection, Data: data,
		Version: int32(d.Version), CreatedAt: d.CreatedAt, UpdatedAt: d.UpdatedAt,
	}, nil
}

func nodeToPB(n service.RealtimeNodeRecord) (*pb.RealtimeNode, error) {
	val, err := structpb.NewValue(n.Value)
	if err != nil {
		val = structpb.NewNullValue()
	}
	return &pb.RealtimeNode{
		Path: n.Path, Value: val, Version: int32(n.Version), UpdatedAt: n.UpdatedAt, Exists: n.Exists,
	}, nil
}

// ---------------------------------------------------------------------------
// ControlPlane
// ---------------------------------------------------------------------------

func (s *Server) Health(ctx context.Context, _ *pb.HealthRequest) (*pb.HealthResponse, error) {
	postgres := s.svc.DB.Ping(ctx)
	redisOK := false
	if s.svc.Redis != nil {
		cctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		redisOK = s.svc.Redis.Ping(cctx).Err() == nil
		cancel()
	}
	natsOK := s.eventsHealthy != nil && s.eventsHealthy()
	chOK := s.svc.Analytics != nil && s.svc.Analytics.Healthy()
	temporalOK := s.svc.Temporal != nil && s.svc.Temporal.Healthy()
	healthy := postgres && redisOK && natsOK
	st := "degraded"
	if healthy {
		st = "ok"
	}
	return &pb.HealthResponse{
		Status: st,
		Services: &pb.ServiceStatus{
			Postgres: postgres, Redis: redisOK, Kafka: natsOK, Dragonfly: redisOK,
			Nats: natsOK, Clickhouse: chOK, Temporal: temporalOK,
		},
		Timestamp: time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		Version:   "0.1.0-go",
	}, nil
}

func (s *Server) SignUp(ctx context.Context, req *pb.SignUpRequest) (*pb.AuthSessionResponse, error) {
	session, err := s.svc.SignUp(ctx, req.GetEmail(), req.GetPassword(), req.GetName())
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.AuthSessionResponse{Session: sessionToPB(session)}, nil
}

func (s *Server) SignIn(ctx context.Context, req *pb.SignInRequest) (*pb.AuthSessionResponse, error) {
	session, err := s.svc.SignIn(ctx, req.GetEmail(), req.GetPassword())
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.AuthSessionResponse{Session: sessionToPB(session)}, nil
}

func (s *Server) GetMe(ctx context.Context, _ *pb.GetMeRequest) (*pb.GetMeResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	account, err := s.svc.FindAccountByID(ctx, auth.Account.ID)
	if err != nil {
		return nil, toStatus(err)
	}
	if account == nil {
		return nil, status.Error(codes.Unauthenticated, "INVALID_TOKEN: Account no longer exists")
	}
	return &pb.GetMeResponse{Account: accountToPB(account)}, nil
}

func (s *Server) ListWorkspaces(ctx context.Context, _ *pb.ListWorkspacesRequest) (*pb.ListWorkspacesResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	items, err := s.svc.ListWorkspaces(ctx, auth.Account.ID)
	if err != nil {
		return nil, toStatus(err)
	}
	out := make([]*pb.Workspace, 0, len(items))
	for _, w := range items {
		out = append(out, workspaceToPB(w))
	}
	return &pb.ListWorkspacesResponse{Workspaces: out}, nil
}

func (s *Server) CreateWorkspace(ctx context.Context, req *pb.CreateWorkspaceRequest) (*pb.CreateWorkspaceResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	w, err := s.svc.CreateWorkspace(ctx, auth.Account.ID, req.GetName())
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.CreateWorkspaceResponse{Workspace: workspaceToPB(w)}, nil
}

func (s *Server) ListProjects(ctx context.Context, req *pb.ListProjectsRequest) (*pb.ListProjectsResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	items, err := s.svc.ListProjects(ctx, auth.Account.ID, req.GetWorkspaceId())
	if err != nil {
		return nil, toStatus(err)
	}
	out := make([]*pb.Project, 0, len(items))
	for _, p := range items {
		out = append(out, projectToPB(p))
	}
	return &pb.ListProjectsResponse{Projects: out}, nil
}

func (s *Server) CreateProject(ctx context.Context, req *pb.CreateProjectRequest) (*pb.CreateProjectResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	created, err := s.svc.CreateProject(ctx, auth.Account.ID, req.GetWorkspaceId(), req.GetName())
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.CreateProjectResponse{Created: &pb.CreatedProject{
		Project:   projectToPB(created.Project),
		PublicKey: apiKeyToPB(created.APIKeys.Public),
		SecretKey: apiKeyToPB(created.APIKeys.Secret),
	}}, nil
}

func (s *Server) GetProject(ctx context.Context, req *pb.GetProjectRequest) (*pb.GetProjectResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	overview, err := s.svc.GetProjectOverview(ctx, auth.Account.ID, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	publicKeys := make([]*pb.PublicKey, 0, len(overview.PublicKeys))
	for _, k := range overview.PublicKeys {
		publicKeys = append(publicKeys, &pb.PublicKey{Id: k.ID, Name: k.Name, Key: k.Key, CreatedAt: k.CreatedAt})
	}
	return &pb.GetProjectResponse{Project: &pb.ProjectOverview{
		Project: projectToPB(overview.Project),
		Stats: &pb.ProjectStats{
			Collections: int32(overview.Stats.Collections), Documents: int32(overview.Stats.Documents),
			RealtimeNodes: int32(overview.Stats.RealtimeNodes), ApiKeys: int32(overview.Stats.APIKeys),
		},
		PublicKeys: publicKeys,
	}}, nil
}

func (s *Server) DeleteProject(ctx context.Context, req *pb.DeleteProjectRequest) (*pb.DeleteProjectResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if err := s.svc.DeleteProject(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	return &pb.DeleteProjectResponse{}, nil
}

func (s *Server) ListApiKeys(ctx context.Context, req *pb.ListApiKeysRequest) (*pb.ListApiKeysResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	keys, err := s.svc.ListApiKeys(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	out := make([]*pb.ApiKeyRecord, 0, len(keys))
	for _, k := range keys {
		out = append(out, apiKeyToPB(k))
	}
	return &pb.ListApiKeysResponse{ApiKeys: out}, nil
}

func (s *Server) CreateApiKey(ctx context.Context, req *pb.CreateApiKeyRequest) (*pb.CreateApiKeyResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	key, err := s.svc.CreateApiKey(ctx, req.GetProjectId(), req.GetType(), req.GetName())
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.CreateApiKeyResponse{ApiKey: apiKeyToPB(key)}, nil
}

func (s *Server) RevokeApiKey(ctx context.Context, req *pb.RevokeApiKeyRequest) (*pb.RevokeApiKeyResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	if err := s.svc.RevokeApiKey(ctx, req.GetProjectId(), req.GetKeyId()); err != nil {
		return nil, toStatus(err)
	}
	return &pb.RevokeApiKeyResponse{}, nil
}

func (s *Server) GetRules(ctx context.Context, req *pb.GetRulesRequest) (*pb.RulesResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	state, err := s.svc.GetRulesState(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	pbState, err := rulesStateToPB(state)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.RulesResponse{Rules: pbState}, nil
}

func (s *Server) SaveDraftRules(ctx context.Context, req *pb.SaveDraftRulesRequest) (*pb.RulesResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	state, err := s.svc.SaveDraftRules(ctx, req.GetProjectId(), json.RawMessage(req.GetRulesJson()))
	if err != nil {
		return nil, toStatus(err)
	}
	pbState, err := rulesStateToPB(state)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.RulesResponse{Rules: pbState}, nil
}

func (s *Server) PublishRules(ctx context.Context, req *pb.PublishRulesRequest) (*pb.RulesResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	state, err := s.svc.PublishDraftRules(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	pbState, err := rulesStateToPB(state)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.RulesResponse{Rules: pbState}, nil
}

func (s *Server) TestRules(ctx context.Context, req *pb.TestRulesRequest) (*pb.TestRulesResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	input := service.RuleTestInput{
		Action:     req.GetAction(),
		Collection: req.GetCollection(),
		Path:       req.GetPath(),
		Method:     req.GetMethod(),
	}
	if req.GetRulesJson() != "" {
		input.Rules = json.RawMessage(req.GetRulesJson())
	}
	if req.GetHasUseDraft() {
		v := req.GetUseDraft()
		input.UseDraft = &v
	}
	if req.GetHasAuth() && req.GetAuth() != nil {
		input.Auth = &service.RuleTestAuth{UID: req.GetAuth().GetUid(), Email: req.GetAuth().GetEmail()}
	}
	if req.GetDocumentJson() != "" {
		var doc any
		if err := json.Unmarshal([]byte(req.GetDocumentJson()), &doc); err == nil {
			input.Document = doc
		}
	}
	if req.GetRequestDataJson() != "" {
		var data any
		if err := json.Unmarshal([]byte(req.GetRequestDataJson()), &data); err == nil {
			input.RequestData = data
		}
	}
	result, err := s.svc.TestRules(ctx, req.GetProjectId(), input)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.TestRulesResponse{Result: &pb.RuleTestResult{
		Allowed: result.Allowed, Reason: result.Reason, Action: result.Action, Evaluated: result.Evaluated,
	}}, nil
}

func (s *Server) ListCollections(ctx context.Context, req *pb.ListCollectionsRequest) (*pb.ListCollectionsResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	cols, err := s.svc.ListCollections(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	out := make([]*pb.CollectionRecord, 0, len(cols))
	for _, c := range cols {
		out = append(out, &pb.CollectionRecord{Id: c.ID, ProjectId: c.ProjectID, Name: c.Name, CreatedAt: c.CreatedAt})
	}
	return &pb.ListCollectionsResponse{Collections: out}, nil
}

func (s *Server) CreateCollection(ctx context.Context, req *pb.CreateCollectionRequest) (*pb.CreateCollectionResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	col, err := s.svc.CreateCollection(ctx, req.GetProjectId(), req.GetName())
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.CreateCollectionResponse{Collection: &pb.CollectionRecord{
		Id: col.ID, ProjectId: col.ProjectID, Name: col.Name, CreatedAt: col.CreatedAt,
	}}, nil
}

func (s *Server) DeleteCollection(ctx context.Context, req *pb.DeleteCollectionRequest) (*pb.DeleteCollectionResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	if err := s.svc.DeleteCollection(ctx, req.GetProjectId(), req.GetName()); err != nil {
		return nil, toStatus(err)
	}
	return &pb.DeleteCollectionResponse{}, nil
}

func (s *Server) ListProjectUsers(ctx context.Context, req *pb.ListProjectUsersRequest) (*pb.ListProjectUsersResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	users, err := s.svc.ListProjectUsers(ctx, req.GetProjectId(), int(req.GetLimit()))
	if err != nil {
		return nil, toStatus(err)
	}
	out := make([]*pb.ProjectUser, 0, len(users))
	for _, u := range users {
		data, _ := structpb.NewStruct(u.Data)
		out = append(out, &pb.ProjectUser{Id: u.ID, ProjectId: req.GetProjectId(), Email: u.Email, Data: data, CreatedAt: u.CreatedAt})
	}
	return &pb.ListProjectUsersResponse{Users: out}, nil
}

func (s *Server) UpdateProjectUser(ctx context.Context, req *pb.UpdateProjectUserRequest) (*pb.UpdateProjectUserResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	user, err := s.svc.UpdateProjectUserData(ctx, req.GetProjectId(), req.GetUserId(), req.GetData().AsMap())
	if err != nil {
		return nil, toStatus(err)
	}
	data, _ := structpb.NewStruct(user.Data)
	return &pb.UpdateProjectUserResponse{User: &pb.ProjectUser{
		Id: user.ID, ProjectId: req.GetProjectId(), Email: user.Email, Data: data, CreatedAt: user.CreatedAt,
	}}, nil
}

func (s *Server) GetAnalyticsOverview(ctx context.Context, req *pb.GetAnalyticsOverviewRequest) (*pb.GetAnalyticsOverviewResponse, error) {
	auth, err := s.requirePlatform(ctx)
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.AssertProjectOwned(ctx, auth.Account.ID, req.GetProjectId()); err != nil {
		return nil, toStatus(err)
	}
	window, err := analytics.ParseWindow(req.GetWindow())
	if err != nil {
		return nil, toStatus(err)
	}
	overview, err := s.svc.Analytics.Overview(ctx, req.GetProjectId(), window)
	if err != nil {
		return nil, toStatus(err)
	}
	series := make([]*pb.AnalyticsSeriesPoint, 0, len(overview.Series))
	for _, p := range overview.Series {
		series = append(series, &pb.AnalyticsSeriesPoint{
			Timestamp: p.Timestamp, Requests: int32(p.Requests), Errors: int32(p.Errors), AvgLatencyMs: p.AvgLatencyMs,
		})
	}
	endpoints := make([]*pb.AnalyticsEndpoint, 0, len(overview.Endpoints))
	for _, e := range overview.Endpoints {
		endpoints = append(endpoints, &pb.AnalyticsEndpoint{
			Method: e.Method, Path: e.Path, Requests: int32(e.Requests), Errors: int32(e.Errors), AvgLatencyMs: e.AvgLatencyMs,
		})
	}
	statusCodes := make([]*pb.AnalyticsStatusCount, 0, len(overview.StatusCodes))
	for _, s := range overview.StatusCodes {
		statusCodes = append(statusCodes, &pb.AnalyticsStatusCount{Status: int32(s.Status), Count: int32(s.Count)})
	}
	recentErrors := make([]*pb.AnalyticsRecentError, 0, len(overview.RecentErrors))
	for _, e := range overview.RecentErrors {
		recentErrors = append(recentErrors, &pb.AnalyticsRecentError{
			Method: e.Method, Path: e.Path, Status: int32(e.Status), DurationMs: int32(e.DurationMs), CreatedAt: e.CreatedAt,
		})
	}
	return &pb.GetAnalyticsOverviewResponse{Analytics: &pb.AnalyticsOverview{
		Window:              string(overview.Window),
		WindowMs:            overview.WindowMs,
		Requests:            int32(overview.Requests),
		Errors:              int32(overview.Errors),
		ErrorRate:           overview.ErrorRate,
		AvgLatencyMs:        overview.AvgLatencyMs,
		P95LatencyMs:        overview.P95LatencyMs,
		ActiveConnections:   int32(overview.ActiveConnections),
		ActiveSubscriptions: int32(overview.ActiveSubscriptions),
		Series:              series,
		Endpoints:           endpoints,
		StatusCodes:         statusCodes,
		RecentErrors:        recentErrors,
	}}, nil
}

// ---------------------------------------------------------------------------
// DataPlane
// ---------------------------------------------------------------------------

func structToMap(s *structpb.Struct) map[string]any {
	if s == nil {
		return nil
	}
	return s.AsMap()
}

func (s *Server) GetDocument(ctx context.Context, req *pb.GetDocumentRequest) (*pb.DocumentResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	doc, err := s.svc.GetDocument(ctx, req.GetProjectId(), req.GetCollection(), req.GetDocId(), access.Auth, access.BypassRules)
	if err != nil {
		return nil, toStatus(err)
	}
	pbDoc, err := documentToPB(doc)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.DocumentResponse{Document: pbDoc}, nil
}

func (s *Server) ListDocuments(ctx context.Context, req *pb.ListDocumentsRequest) (*pb.ListDocumentsResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	var where map[string]any
	if req.GetWhereJson() != "" {
		var parsed any
		if err := json.Unmarshal([]byte(req.GetWhereJson()), &parsed); err != nil {
			return nil, toStatus(apperr.BadRequest("'where' must be a JSON object of equality filters", "INVALID_WHERE"))
		}
		obj, ok := parsed.(map[string]any)
		if !ok {
			return nil, toStatus(apperr.BadRequest("'where' must be a JSON object of equality filters", "INVALID_WHERE"))
		}
		where = obj
	}
	result, err := s.svc.ListDocuments(ctx, req.GetProjectId(), req.GetCollection(), service.ListDocumentsOptions{
		Limit: int(req.GetLimit()), Cursor: req.GetCursor(), Order: req.GetOrder(), Where: where,
	}, access.Auth, access.BypassRules)
	if err != nil {
		return nil, toStatus(err)
	}
	out := make([]*pb.Document, 0, len(result.Documents))
	for _, d := range result.Documents {
		pbDoc, err := documentToPB(d)
		if err != nil {
			return nil, toStatus(err)
		}
		out = append(out, pbDoc)
	}
	return &pb.ListDocumentsResponse{Documents: out, NextCursor: result.NextCursor}, nil
}

func (s *Server) CreateDocument(ctx context.Context, req *pb.CreateDocumentRequest) (*pb.DocumentResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	doc, err := s.svc.CreateDocument(ctx, req.GetProjectId(), req.GetCollection(), req.GetId(), structToMap(req.GetData()), access.Auth, access.BypassRules)
	if err != nil {
		return nil, toStatus(err)
	}
	pbDoc, err := documentToPB(doc)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.DocumentResponse{Document: pbDoc}, nil
}

func (s *Server) UpdateDocument(ctx context.Context, req *pb.UpdateDocumentRequest) (*pb.DocumentResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	method := "PATCH"
	if req.GetReplace() {
		method = "PUT"
	}
	merge := true
	if method == "PUT" {
		merge = false
	}
	doc, err := s.svc.UpdateDocument(ctx, req.GetProjectId(), req.GetCollection(), req.GetDocId(), structToMap(req.GetData()), merge, method, access.Auth, access.BypassRules)
	if err != nil {
		return nil, toStatus(err)
	}
	pbDoc, err := documentToPB(doc)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.DocumentResponse{Document: pbDoc}, nil
}

func (s *Server) DeleteDocument(ctx context.Context, req *pb.DeleteDocumentRequest) (*pb.DeleteDocumentResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	if _, err := s.svc.DeleteDocument(ctx, req.GetProjectId(), req.GetCollection(), req.GetDocId(), access.Auth, access.BypassRules); err != nil {
		return nil, toStatus(err)
	}
	return &pb.DeleteDocumentResponse{}, nil
}

func (s *Server) GetRealtimeNode(ctx context.Context, req *pb.GetRealtimeNodeRequest) (*pb.RealtimeNodeResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	node, err := s.svc.GetRealtimeNode(ctx, req.GetProjectId(), req.GetPath(), access.Auth, access.BypassRules)
	if err != nil {
		return nil, toStatus(err)
	}
	pbNode, err := nodeToPB(node)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.RealtimeNodeResponse{Node: pbNode}, nil
}

func (s *Server) SetRealtimeNode(ctx context.Context, req *pb.SetRealtimeNodeRequest) (*pb.RealtimeNodeResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	var value any
	if req.GetValue() != nil {
		value = req.GetValue().AsInterface()
	}
	method := "PUT"
	if req.GetMerge() {
		method = "PATCH"
	}
	node, err := s.svc.SetRealtimeNode(ctx, req.GetProjectId(), req.GetPath(), value, true, access.Auth, req.GetMerge(), method, access.BypassRules)
	if err != nil {
		return nil, toStatus(err)
	}
	pbNode, err := nodeToPB(node)
	if err != nil {
		return nil, toStatus(err)
	}
	return &pb.RealtimeNodeResponse{Node: pbNode}, nil
}

func (s *Server) DeleteRealtimeNode(ctx context.Context, req *pb.DeleteRealtimeNodeRequest) (*pb.DeleteRealtimeNodeResponse, error) {
	access, err := s.projectAuth(ctx, req.GetProjectId())
	if err != nil {
		return nil, toStatus(err)
	}
	if err := s.svc.DeleteRealtimeNode(ctx, req.GetProjectId(), req.GetPath(), access.Auth, access.BypassRules); err != nil {
		return nil, toStatus(err)
	}
	return &pb.DeleteRealtimeNodeResponse{}, nil
}

var _ = security.ExtractBearer
