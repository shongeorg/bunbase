package service

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/ids"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/rules"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
)

var (
	collectionNameRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)
	documentIDRe     = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	realtimePathRe   = regexp.MustCompile(`^/[A-Za-z0-9_\-./]*$`)
)

func ValidateCollectionName(name string) error {
	if !collectionNameRe.MatchString(name) {
		return apperr.BadRequest("Collection name must start with a letter and contain only letters, digits, '_' or '-' (max 64 chars)", "INVALID_COLLECTION_NAME")
	}
	return nil
}

func ValidateDocumentID(id string) error {
	if !documentIDRe.MatchString(id) {
		return apperr.BadRequest("Document id must be 1-128 chars of letters, digits, '_' or '-'", "INVALID_DOCUMENT_ID")
	}
	return nil
}

func normalizeRealtimePath(rawPath string) (string, error) {
	path := strings.TrimSpace(rawPath)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	for strings.Contains(path, "//") {
		path = strings.ReplaceAll(path, "//", "/")
	}
	if len(path) > 1 && strings.HasSuffix(path, "/") {
		path = path[:len(path)-1]
	}
	if strings.Contains(path, "..") || !realtimePathRe.MatchString(path) {
		return "", apperr.BadRequest("Realtime path must start with '/' and contain only letters, digits, '_', '-', '.' and '/'", "INVALID_PATH")
	}
	return path, nil
}

// NormalizeRealtimePath is the exported helper used by transports.
func NormalizeRealtimePath(rawPath string) (string, error) { return normalizeRealtimePath(rawPath) }

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

type CollectionRecord struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	Name      string `json:"name"`
	CreatedAt string `json:"createdAt"`
}

func (s *Service) ListCollections(ctx context.Context, projectID string) ([]CollectionRecord, error) {
	out := []CollectionRecord{}
	err := s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		rows, err := tx.Query(ctx,
			"select id, project_id, name, created_at from project_data.collections where project_id = $1 order by name asc", projectID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r CollectionRecord
			var created time.Time
			if err := rows.Scan(&r.ID, &r.ProjectID, &r.Name, &created); err != nil {
				return err
			}
			r.CreatedAt = iso(created)
			out = append(out, r)
		}
		return rows.Err()
	})
	return out, err
}

func (s *Service) CreateCollection(ctx context.Context, projectID, name string) (CollectionRecord, error) {
	if err := ValidateCollectionName(name); err != nil {
		return CollectionRecord{}, err
	}
	var out CollectionRecord
	err := s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		var created time.Time
		err := tx.QueryRow(ctx,
			`insert into project_data.collections (id, project_id, name) values ($1,$2,$3)
			 on conflict (project_id, name) do nothing returning id, project_id, name, created_at`,
			ids.NewCollectionID(), projectID, name).Scan(&out.ID, &out.ProjectID, &out.Name, &created)
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.Conflict("Collection already exists", "COLLECTION_EXISTS")
		}
		if err != nil {
			return err
		}
		out.CreatedAt = iso(created)
		return nil
	})
	return out, err
}

func (s *Service) DeleteCollection(ctx context.Context, projectID, name string) error {
	if err := ValidateCollectionName(name); err != nil {
		return err
	}
	return s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		var id string
		err := tx.QueryRow(ctx,
			"select id from project_data.collections where project_id = $1 and name = $2 limit 1", projectID, name).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("Collection not found", "COLLECTION_NOT_FOUND")
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "delete from project_data.documents where project_id = $1 and collection = $2", projectID, name); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "delete from project_data.collections where project_id = $1 and name = $2", projectID, name)
		return err
	})
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

type DocumentRecord struct {
	ID         string         `json:"id"`
	ProjectID  string         `json:"projectId"`
	Collection string         `json:"collection"`
	Data       map[string]any `json:"data"`
	Version    int            `json:"version"`
	CreatedAt  string         `json:"createdAt"`
	UpdatedAt  string         `json:"updatedAt"`
}

func scanDocument(row interface{ Scan(...any) error }) (DocumentRecord, error) {
	var doc DocumentRecord
	var raw []byte
	var created, updated time.Time
	var version int64
	if err := row.Scan(&doc.ID, &doc.ProjectID, &doc.Collection, &raw, &version, &created, &updated); err != nil {
		return DocumentRecord{}, err
	}
	doc.Data = decodeObject(raw)
	doc.Version = int(version)
	doc.CreatedAt = iso(created)
	doc.UpdatedAt = iso(updated)
	return doc, nil
}

func ensurePlainObjectJSON(value any, message, code string) (map[string]any, error) {
	m, ok := value.(map[string]any)
	if !ok || m == nil {
		return nil, apperr.BadRequest(message, code)
	}
	return m, nil
}

func (s *Service) buildRuleContext(auth map[string]any, document any, request map[string]any) rules.RuleContext {
	if document == nil {
		document = nil
	}
	// A typed nil map placed in an `any` field is not JSON null, so anonymous
	// callers would satisfy `auth != null`. Collapse empty auth to untyped nil.
	if len(auth) == 0 {
		return rules.RuleContext{Auth: nil, Document: document, Request: request}
	}
	return rules.RuleContext{Auth: auth, Document: document, Request: request}
}

func (s *Service) CreateDocument(ctx context.Context, projectID, collection string, inputID string, dataInput any, auth map[string]any, bypassRules bool) (DocumentRecord, error) {
	if err := ValidateCollectionName(collection); err != nil {
		return DocumentRecord{}, err
	}
	data, err := ensurePlainObjectJSON(dataInput, "Document data must be a JSON object", "INVALID_DOCUMENT_DATA")
	if err != nil {
		return DocumentRecord{}, err
	}
	id := ""
	if inputID != "" {
		if err := ValidateDocumentID(inputID); err != nil {
			return DocumentRecord{}, err
		}
		id = inputID
	} else {
		id = ids.NewDocumentID()
	}

	if !bypassRules {
		compiled, err := s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return DocumentRecord{}, err
		}
		decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionCreate, s.buildRuleContext(auth, data, map[string]any{
			"method":     "POST",
			"path":       "/v1/projects/" + projectID + "/collections/" + collection + "/documents",
			"data":       data,
			"collection": collection,
			"docId":      id,
		}))
		if !decision.Allowed {
			return DocumentRecord{}, apperr.RuleDenied(decision.Reason)
		}
	}

	var out DocumentRecord
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		if _, err := tx.Exec(ctx,
			`insert into project_data.collections (id, project_id, name) values ($1,$2,$3)
			 on conflict (project_id, name) do nothing`,
			ids.NewCollectionID(), projectID, collection); err != nil {
			return err
		}
		doc, err := scanDocument(tx.QueryRow(ctx,
			`insert into project_data.documents (id, project_id, collection, data) values ($1,$2,$3,$4::jsonb)
			 on conflict (project_id, collection, id) do nothing returning *`,
			id, projectID, collection, string(mustJSON(data))))
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.Conflict("Document already exists", "DOCUMENT_EXISTS")
		}
		if err != nil {
			return err
		}
		out = doc
		return insertOutbox(ctx, q, projectID, "collection:"+collection, "document.created", map[string]any{
			"collection": collection,
			"documentId": id,
			"document":   doc,
			"operation":  "created",
		})
	})
	return out, err
}

func (s *Service) GetDocument(ctx context.Context, projectID, collection, docID string, auth map[string]any, bypassRules bool) (DocumentRecord, error) {
	if err := ValidateCollectionName(collection); err != nil {
		return DocumentRecord{}, err
	}
	if err := ValidateDocumentID(docID); err != nil {
		return DocumentRecord{}, err
	}
	var compiled *rules.CompiledRules
	var err error
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return DocumentRecord{}, err
		}
	}
	var out DocumentRecord
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		doc, err := scanDocument(tx.QueryRow(ctx,
			"select * from project_data.documents where project_id = $1 and collection = $2 and id = $3 limit 1",
			projectID, collection, docID))
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("Document not found", "DOCUMENT_NOT_FOUND")
		}
		if err != nil {
			return err
		}
		if compiled != nil {
			decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionRead, s.buildRuleContext(auth, doc.Data, map[string]any{
				"method":     "GET",
				"path":       "/v1/projects/" + projectID + "/collections/" + collection + "/documents/" + docID,
				"collection": collection,
				"docId":      docID,
			}))
			if !decision.Allowed {
				return apperr.RuleDenied(decision.Reason)
			}
		}
		out = doc
		return nil
	})
	return out, err
}

type ListDocumentsOptions struct {
	Limit  int
	Cursor string
	Order  string
	Where  map[string]any
}

type ListDocumentsResult struct {
	Documents  []DocumentRecord `json:"documents"`
	NextCursor *string          `json:"nextCursor"`
}

type decodedCursor struct {
	CreatedAt string `json:"createdAt"`
	ID        string `json:"id"`
}

func encodeCursor(createdAt, id string) string {
	raw, _ := json.Marshal(map[string]string{"createdAt": createdAt, "id": id})
	return base64.RawURLEncoding.EncodeToString(raw)
}

func decodeCursor(cursor string) (decodedCursor, error) {
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(cursor))
	if err != nil {
		if raw2, err2 := base64.URLEncoding.DecodeString(strings.TrimSpace(cursor)); err2 == nil {
			raw = raw2
		} else {
			return decodedCursor{}, apperr.BadRequest("Invalid cursor", "INVALID_CURSOR")
		}
	}
	var parsed decodedCursor
	if err := json.Unmarshal(raw, &parsed); err != nil || parsed.CreatedAt == "" || parsed.ID == "" {
		return decodedCursor{}, apperr.BadRequest("Invalid cursor", "INVALID_CURSOR")
	}
	return parsed, nil
}

func (s *Service) ListDocuments(ctx context.Context, projectID, collection string, opts ListDocumentsOptions, auth map[string]any, bypassRules bool) (ListDocumentsResult, error) {
	if err := ValidateCollectionName(collection); err != nil {
		return ListDocumentsResult{}, err
	}
	limit := opts.Limit
	if limit == 0 {
		limit = 20
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 100 {
		limit = 100
	}
	order := "desc"
	comparator := "<"
	if opts.Order == "asc" {
		order = "asc"
		comparator = ">"
	}
	var cursor *decodedCursor
	if opts.Cursor != "" {
		c, err := decodeCursor(opts.Cursor)
		if err != nil {
			return ListDocumentsResult{}, err
		}
		cursor = &c
	}
	var compiled *rules.CompiledRules
	var err error
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return ListDocumentsResult{}, err
		}
	}

	result := ListDocumentsResult{Documents: []DocumentRecord{}}
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		clauses := []string{"project_id = $1", "collection = $2"}
		params := []any{projectID, collection}
		if cursor != nil {
			params = append(params, cursor.CreatedAt, cursor.ID)
			p1 := len(params) - 1
			p2 := len(params)
			clauses = append(clauses, "(created_at, id) "+comparator+" ($"+itoa(p1)+"::timestamptz, $"+itoa(p2)+")")
		}
		if opts.Where != nil {
			params = append(params, string(mustJSON(opts.Where)))
			clauses = append(clauses, "data @> $"+itoa(len(params))+"::jsonb")
		}
		params = append(params, limit)
		query := `select id, project_id, collection, data, version, created_at, updated_at,
			to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
			from project_data.documents where ` + strings.Join(clauses, " and ") +
			` order by created_at ` + order + `, id ` + order + ` limit $` + itoa(len(params))
		rows, err := tx.Query(ctx, query, params...)
		if err != nil {
			return err
		}
		type rowWithCursor struct {
			doc    DocumentRecord
			cursor string
		}
		rowsOut := []rowWithCursor{}
		for rows.Next() {
			var doc DocumentRecord
			var raw []byte
			var created, updated time.Time
			var version int64
			var cursorTime string
			if err := rows.Scan(&doc.ID, &doc.ProjectID, &doc.Collection, &raw, &version, &created, &updated, &cursorTime); err != nil {
				rows.Close()
				return err
			}
			doc.Data = decodeObject(raw)
			doc.Version = int(version)
			doc.CreatedAt = iso(created)
			doc.UpdatedAt = iso(updated)
			rowsOut = append(rowsOut, rowWithCursor{doc: doc, cursor: cursorTime})
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		path := "/v1/projects/" + projectID + "/collections/" + collection + "/documents"
		allowed := rowsOut
		if compiled != nil {
			filtered := make([]rowWithCursor, 0, len(rowsOut))
			for _, r := range rowsOut {
				decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionRead, s.buildRuleContext(auth, r.doc.Data, map[string]any{
					"method":     "GET",
					"path":       path,
					"collection": collection,
				}))
				if decision.Allowed {
					filtered = append(filtered, r)
				}
			}
			allowed = filtered
			if len(rowsOut) == 0 {
				decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionRead, s.buildRuleContext(auth, nil, map[string]any{
					"method":     "GET",
					"path":       path,
					"collection": collection,
				}))
				if !decision.Allowed {
					return apperr.RuleDenied(decision.Reason)
				}
			}
		}
		for _, r := range allowed {
			result.Documents = append(result.Documents, r.doc)
		}
		hasMore := len(rowsOut) == limit
		if hasMore && len(allowed) > 0 {
			last := allowed[len(allowed)-1]
			c := encodeCursor(last.cursor, last.doc.ID)
			result.NextCursor = &c
		}
		return nil
	})
	return result, err
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	buf := [24]byte{}
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

func (s *Service) UpdateDocument(ctx context.Context, projectID, collection, docID string, dataInput any, merge bool, method string, auth map[string]any, bypassRules bool) (DocumentRecord, error) {
	if err := ValidateCollectionName(collection); err != nil {
		return DocumentRecord{}, err
	}
	if err := ValidateDocumentID(docID); err != nil {
		return DocumentRecord{}, err
	}
	patch, err := ensurePlainObjectJSON(dataInput, "Document data must be a JSON object", "INVALID_DOCUMENT_DATA")
	if err != nil {
		return DocumentRecord{}, err
	}
	var compiled *rules.CompiledRules
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return DocumentRecord{}, err
		}
	}
	var out DocumentRecord
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		existing, err := scanDocument(tx.QueryRow(ctx,
			"select * from project_data.documents where project_id = $1 and collection = $2 and id = $3 limit 1",
			projectID, collection, docID))
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("Document not found", "DOCUMENT_NOT_FOUND")
		}
		if err != nil {
			return err
		}
		doMerge := method == "PATCH" && merge
		nextData := map[string]any{}
		if doMerge {
			for k, v := range existing.Data {
				nextData[k] = v
			}
		}
		for k, v := range patch {
			nextData[k] = v
		}
		if compiled != nil {
			decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionUpdate, s.buildRuleContext(auth, existing.Data, map[string]any{
				"method":     method,
				"path":       "/v1/projects/" + projectID + "/collections/" + collection + "/documents/" + docID,
				"data":       nextData,
				"collection": collection,
				"docId":      docID,
			}))
			if !decision.Allowed {
				return apperr.RuleDenied(decision.Reason)
			}
		}
		updated, err := scanDocument(tx.QueryRow(ctx,
			`update project_data.documents set data = $4::jsonb, version = version + 1, updated_at = now()
			 where project_id = $1 and collection = $2 and id = $3 returning *`,
			projectID, collection, docID, string(mustJSON(nextData))))
		if err != nil {
			return err
		}
		out = updated
		return insertOutbox(ctx, q, projectID, "collection:"+collection, "document.updated", map[string]any{
			"collection":         collection,
			"documentId":         docID,
			"document":           updated,
			"previousDocument":   existing,
			"operation":          "updated",
		})
	})
	return out, err
}

func (s *Service) DeleteDocument(ctx context.Context, projectID, collection, docID string, auth map[string]any, bypassRules bool) (DocumentRecord, error) {
	if err := ValidateCollectionName(collection); err != nil {
		return DocumentRecord{}, err
	}
	if err := ValidateDocumentID(docID); err != nil {
		return DocumentRecord{}, err
	}
	var compiled *rules.CompiledRules
	var err error
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return DocumentRecord{}, err
		}
	}
	var existing DocumentRecord
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		doc, err := scanDocument(tx.QueryRow(ctx,
			"select * from project_data.documents where project_id = $1 and collection = $2 and id = $3 limit 1",
			projectID, collection, docID))
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.NotFound("Document not found", "DOCUMENT_NOT_FOUND")
		}
		if err != nil {
			return err
		}
		if compiled != nil {
			decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionDelete, s.buildRuleContext(auth, doc.Data, map[string]any{
				"method":     "DELETE",
				"path":       "/v1/projects/" + projectID + "/collections/" + collection + "/documents/" + docID,
				"collection": collection,
				"docId":      docID,
			}))
			if !decision.Allowed {
				return apperr.RuleDenied(decision.Reason)
			}
		}
		existing = doc
		if _, err := tx.Exec(ctx,
			"delete from project_data.documents where project_id = $1 and collection = $2 and id = $3",
			projectID, collection, docID); err != nil {
			return err
		}
		return insertOutbox(ctx, q, projectID, "collection:"+collection, "document.deleted", map[string]any{
			"collection":       collection,
			"documentId":       docID,
			"document":         nil,
			"previousDocument": doc,
			"operation":        "deleted",
		})
	})
	return existing, err
}

// ---------------------------------------------------------------------------
// Realtime nodes
// ---------------------------------------------------------------------------

type RealtimeNodeRecord struct {
	Path      string  `json:"path"`
	Value     any     `json:"value"`
	Version   int     `json:"version"`
	UpdatedAt *string `json:"updatedAt"`
	Exists    bool    `json:"exists"`
}

func scanNode(row interface{ Scan(...any) error }) (RealtimeNodeRecord, bool, error) {
	var path string
	var raw []byte
	var version int64
	var updated time.Time
	if err := row.Scan(&path, &raw, &version, &updated); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return RealtimeNodeRecord{}, false, nil
		}
		return RealtimeNodeRecord{}, false, err
	}
	ts := iso(updated)
	return RealtimeNodeRecord{
		Path:      path,
		Value:     decodeAny(raw),
		Version:   int(version),
		UpdatedAt: &ts,
		Exists:    true,
	}, true, nil
}

func (s *Service) GetRealtimeNode(ctx context.Context, projectID, rawPath string, auth map[string]any, bypassRules bool) (RealtimeNodeRecord, error) {
	path, err := normalizeRealtimePath(rawPath)
	if err != nil {
		return RealtimeNodeRecord{}, err
	}
	var compiled *rules.CompiledRules
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return RealtimeNodeRecord{}, err
		}
	}
	out := RealtimeNodeRecord{Path: path, Value: nil, Version: 0, UpdatedAt: nil, Exists: false}
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		node, exists, err := scanNode(tx.QueryRow(ctx,
			"select path, value, version, updated_at from project_data.realtime_nodes where project_id = $1 and path = $2 limit 1",
			projectID, path))
		if err != nil {
			return err
		}
		if exists {
			out = node
		}
		if compiled != nil {
			docVal := any(nil)
			if exists {
				docVal = node.Value
			}
			decision := rules.EvaluateRealtimeRule(compiled, path, rules.RealtimeRead, s.buildRuleContext(auth, docVal, map[string]any{
				"method": "GET",
				"path":   path,
				"data":   nil,
			}))
			if !decision.Allowed {
				return apperr.RuleDenied(decision.Reason)
			}
		}
		return nil
	})
	return out, err
}

func (s *Service) SetRealtimeNode(ctx context.Context, projectID, rawPath string, value any, hasValue bool, auth map[string]any, merge bool, method string, bypassRules bool) (RealtimeNodeRecord, error) {
	path, err := normalizeRealtimePath(rawPath)
	if err != nil {
		return RealtimeNodeRecord{}, err
	}
	if !hasValue {
		return RealtimeNodeRecord{}, apperr.BadRequest("Missing 'value'", "INVALID_VALUE")
	}
	var compiled *rules.CompiledRules
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return RealtimeNodeRecord{}, err
		}
	}
	doMerge := merge || method == "PATCH"
	var out RealtimeNodeRecord
	err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		existing, exists, err := scanNode(tx.QueryRow(ctx,
			"select path, value, version, updated_at from project_data.realtime_nodes where project_id = $1 and path = $2 limit 1",
			projectID, path))
		if err != nil {
			return err
		}
		var existingValue any = nil
		if exists {
			existingValue = existing.Value
		}
		nextValue := value
		if doMerge {
			if existingObj, ok := existingValue.(map[string]any); ok {
				patchObj, err := ensurePlainObjectJSON(value, "PATCH value must be a JSON object", "INVALID_DOCUMENT_DATA")
				if err != nil {
					return err
				}
				merged := map[string]any{}
				for k, v := range existingObj {
					merged[k] = v
				}
				for k, v := range patchObj {
					merged[k] = v
				}
				nextValue = merged
			}
		}
		if compiled != nil {
			decision := rules.EvaluateRealtimeRule(compiled, path, rules.RealtimeWrite, s.buildRuleContext(auth, existingValue, map[string]any{
				"method": method,
				"path":   path,
				"data":   nextValue,
			}))
			if !decision.Allowed {
				return apperr.RuleDenied(decision.Reason)
			}
		}
		// Setting null removes the node (Firebase-like), emitting a delete event.
		if nextValue == nil {
			if !exists {
				out = RealtimeNodeRecord{Path: path, Value: nil, Version: 0, UpdatedAt: nil, Exists: false}
				return nil
			}
			if _, err := tx.Exec(ctx,
				"delete from project_data.realtime_nodes where project_id = $1 and path = $2", projectID, path); err != nil {
				return err
			}
			if err := insertOutbox(ctx, q, projectID, "path:"+path, "realtime.deleted", map[string]any{
				"path":          path,
				"value":         nil,
				"previousValue": existingValue,
				"operation":     "deleted",
			}); err != nil {
				return err
			}
			out = RealtimeNodeRecord{Path: path, Value: nil, Version: existing.Version + 1, UpdatedAt: nil, Exists: false}
			return nil
		}
		node, _, err := scanNode(tx.QueryRow(ctx,
			`insert into project_data.realtime_nodes (project_id, path, value, version)
			 values ($1,$2,$3::jsonb,1)
			 on conflict (project_id, path) do update
			   set value = excluded.value, version = project_data.realtime_nodes.version + 1, updated_at = now()
			 returning path, value, version, updated_at`,
			projectID, path, string(mustJSON(nextValue))))
		if err != nil {
			return err
		}
		if err := insertOutbox(ctx, q, projectID, "path:"+path, "realtime.updated", map[string]any{
			"path":      path,
			"value":     node.Value,
			"version":   node.Version,
			"operation": map[bool]string{true: "updated", false: "created"}[exists],
		}); err != nil {
			return err
		}
		out = node
		return nil
	})
	return out, err
}

func (s *Service) DeleteRealtimeNode(ctx context.Context, projectID, rawPath string, auth map[string]any, bypassRules bool) error {
	path, err := normalizeRealtimePath(rawPath)
	if err != nil {
		return err
	}
	var compiled *rules.CompiledRules
	if !bypassRules {
		compiled, err = s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return err
		}
	}
	return s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
		node, exists, err := scanNode(tx.QueryRow(ctx,
			"select path, value, version, updated_at from project_data.realtime_nodes where project_id = $1 and path = $2 limit 1",
			projectID, path))
		if err != nil {
			return err
		}
		if !exists {
			return apperr.NotFound("Realtime node not found", "NODE_NOT_FOUND")
		}
		existingValue := node.Value
		if compiled != nil {
			decision := rules.EvaluateRealtimeRule(compiled, path, rules.RealtimeWrite, s.buildRuleContext(auth, existingValue, map[string]any{
				"method": "DELETE",
				"path":   path,
				"data":   nil,
			}))
			if !decision.Allowed {
				return apperr.RuleDenied(decision.Reason)
			}
		}
		if _, err := tx.Exec(ctx,
			"delete from project_data.realtime_nodes where project_id = $1 and path = $2", projectID, path); err != nil {
			return err
		}
		return insertOutbox(ctx, q, projectID, "path:"+path, "realtime.deleted", map[string]any{
			"path":          path,
			"value":         nil,
			"previousValue": existingValue,
			"operation":     "deleted",
		})
	})
}

// AuthorizeSubscription checks whether a WS client may subscribe to a collection or
// realtime path. Returns an optional snapshot for path subscriptions.
func (s *Service) AuthorizeSubscription(ctx context.Context, projectID string, collection, rawPath string, auth map[string]any, bypassRules bool) (*RealtimeNodeRecord, error) {
	if bypassRules {
		if rawPath != "" {
			path, err := normalizeRealtimePath(rawPath)
			if err != nil {
				return nil, err
			}
			node, err := s.GetRealtimeNode(ctx, projectID, path, nil, true)
			if err != nil {
				return nil, err
			}
			return &node, nil
		}
		return nil, nil
	}
	if collection != "" {
		if err := ValidateCollectionName(collection); err != nil {
			return nil, err
		}
		compiled, err := s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return nil, err
		}
		decision := rules.EvaluateCollectionRule(compiled, collection, rules.ActionRead, s.buildRuleContext(auth, nil, map[string]any{
			"method":     "SUBSCRIBE",
			"path":       "/v1/projects/" + projectID + "/collections/" + collection,
			"collection": collection,
		}))
		if !decision.Allowed {
			return nil, apperr.RuleDenied(decision.Reason)
		}
		return nil, nil
	}
	if rawPath != "" {
		path, err := normalizeRealtimePath(rawPath)
		if err != nil {
			return nil, err
		}
		compiled, err := s.GetPublishedCompiledRules(ctx, projectID)
		if err != nil {
			return nil, err
		}
		var snapshot *RealtimeNodeRecord
		err = s.DB.WithProject(ctx, projectID, func(q *sqlc.Queries, tx pgx.Tx) error {
			node, exists, err := scanNode(tx.QueryRow(ctx,
				"select path, value, version, updated_at from project_data.realtime_nodes where project_id = $1 and path = $2 limit 1",
				projectID, path))
			if err != nil {
				return err
			}
			if exists {
				snapshot = &node
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		var docVal any = nil
		if snapshot != nil {
			docVal = snapshot.Value
		}
		decision := rules.EvaluateRealtimeRule(compiled, path, rules.RealtimeRead, s.buildRuleContext(auth, docVal, map[string]any{
			"method": "SUBSCRIBE",
			"path":   path,
			"data":   nil,
		}))
		if !decision.Allowed {
			return nil, apperr.RuleDenied(decision.Reason)
		}
		if snapshot == nil {
			return &RealtimeNodeRecord{Path: path, Value: nil, Version: 0, UpdatedAt: nil, Exists: false}, nil
		}
		return snapshot, nil
	}
	return nil, apperr.BadRequest("Subscribe requires either 'collection' or 'path'", "INVALID_SUBSCRIPTION")
}

var _ = pgtype.Timestamptz{}
