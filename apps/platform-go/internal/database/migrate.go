package database

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/migrations"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/security"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
)

// RunMigrations applies embedded SQL migrations in name order, exactly like the
// Bun implementation's public.schema_migrations ledger.
func (db *DB) RunMigrations(ctx context.Context) ([]string, error) {
	if _, err := db.Admin.Exec(ctx, `
		create table if not exists public.schema_migrations (
			name text primary key,
			applied_at timestamptz not null default now()
		)`); err != nil {
		return nil, err
	}

	applied := map[string]bool{}
	rows, err := db.Admin.Query(ctx, "select name from public.schema_migrations order by name")
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			rows.Close()
			return nil, err
		}
		applied[name] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	entries, err := fs.ReadDir(migrations.FS, ".")
	if err != nil {
		return nil, err
	}
	files := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".sql") {
			files = append(files, entry.Name())
		}
	}
	sort.Strings(files)

	newlyApplied := []string{}
	for _, file := range files {
		if applied[file] {
			continue
		}
		sqlText, err := fs.ReadFile(migrations.FS, file)
		if err != nil {
			return nil, err
		}
		err = db.AdminTx(ctx, func(q *sqlc.Queries, tx pgx.Tx) error {
			// PgConn.Exec uses the simple protocol so multi-statement migration
			// files run inside the surrounding transaction.
			if _, err := tx.Conn().PgConn().Exec(ctx, string(sqlText)).ReadAll(); err != nil {
				return fmt.Errorf("apply %s: %w", file, err)
			}
			_, err := tx.Exec(ctx, "insert into public.schema_migrations (name) values ($1)", file)
			return err
		})
		if err != nil {
			return newlyApplied, err
		}
		newlyApplied = append(newlyApplied, file)
	}
	return newlyApplied, nil
}

// SeedAdmin idempotently creates the pre-registered admin account and default workspace.
func (db *DB) SeedAdmin(ctx context.Context, email, password string) (accountID string, workspaceID string, created bool, err error) {
	email = strings.ToLower(strings.TrimSpace(email))
	q := sqlc.New(db.Admin)
	var account sqlc.PlatformAccount
	account, err = q.GetAccountByEmail(ctx, email)
	switch {
	case err == nil:
		accountID = account.ID
	case errors.Is(err, pgx.ErrNoRows):
		hash, hashErr := security.HashPassword(password)
		if hashErr != nil {
			return "", "", false, hashErr
		}
		accountID = "acc_admin"
		_, err = db.Admin.Exec(ctx,
			"insert into platform.accounts (id, email, name, password_hash, role) values ($1,$2,$3,$4,$5)",
			accountID, email, "BunBase Admin", hash, "admin")
		if err != nil {
			return "", "", false, err
		}
		created = true
	default:
		return "", "", false, err
	}

	// Pick the first workspace owned by the admin account, or seed the default one.
	var existingWS string
	err = db.Admin.QueryRow(ctx,
		"select id from platform.workspaces where account_id = $1 order by created_at asc limit 1", accountID).
		Scan(&existingWS)
	switch {
	case err == nil:
		workspaceID = existingWS
	case errors.Is(err, pgx.ErrNoRows):
		workspaceID = "ws_admin"
		_, err = db.Admin.Exec(ctx,
			"insert into platform.workspaces (id, account_id, name) values ($1,$2,$3)",
			workspaceID, accountID, "Personal")
		if err != nil {
			return "", "", false, err
		}
	default:
		return "", "", false, err
	}
	return accountID, workspaceID, created, nil
}

// Timestamptz converts a pgtype timestamp to UTC time.
func Timestamptz(v pgtype.Timestamptz) time.Time {
	if !v.Valid {
		return time.Time{}
	}
	return v.Time.UTC()
}
