// Package database owns the PostgreSQL connections and RLS-aware helpers.
package database

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
)

type DB struct {
	// Admin connects as the database owner (migrations, seeding, control plane).
	Admin *pgxpool.Pool
	// App connects as the non-superuser bunbase_app role so RLS is enforced.
	App *pgxpool.Pool
}

func Open(ctx context.Context, adminURL, appURL string) (*DB, error) {
	adminCfg, err := pgxpool.ParseConfig(adminURL)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	appCfg, err := pgxpool.ParseConfig(appURL)
	if err != nil {
		return nil, fmt.Errorf("parse APP_DATABASE_URL: %w", err)
	}
	adminCfg.MaxConns = 20
	appCfg.MaxConns = 30
	adminPool, err := pgxpool.NewWithConfig(ctx, adminCfg)
	if err != nil {
		return nil, fmt.Errorf("connect admin pool: %w", err)
	}
	appPool, err := pgxpool.NewWithConfig(ctx, appCfg)
	if err != nil {
		adminPool.Close()
		return nil, fmt.Errorf("connect app pool: %w", err)
	}
	return &DB{Admin: adminPool, App: appPool}, nil
}

func (db *DB) Close() {
	if db.Admin != nil {
		db.Admin.Close()
	}
	if db.App != nil {
		db.App.Close()
	}
}

func (db *DB) AdminQueries() *sqlc.Queries { return sqlc.New(db.Admin) }
func (db *DB) AppQueries() *sqlc.Queries   { return sqlc.New(db.App) }

// Ping verifies the runtime connection.
func (db *DB) Ping(ctx context.Context) bool {
	cctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	var one int
	if err := db.App.QueryRow(cctx, "select 1").Scan(&one); err != nil {
		return false
	}
	return one == 1
}

// WithProject runs fn inside a transaction on the runtime role with the
// `app.project_id` GUC set locally so every RLS policy matches this tenant.
func (db *DB) WithProject(ctx context.Context, projectID string, fn func(q *sqlc.Queries, tx pgx.Tx) error) error {
	tx, err := db.App.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "select set_config('app.project_id', $1, true)", projectID); err != nil {
		return err
	}
	if err := fn(sqlc.New(tx), tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AdminTx is a convenience wrapper for control-plane transactions.
func (db *DB) AdminTx(ctx context.Context, fn func(q *sqlc.Queries, tx pgx.Tx) error) error {
	tx, err := db.Admin.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(sqlc.New(tx), tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
