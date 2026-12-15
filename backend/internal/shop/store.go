package shop

import (
	"context"
	"embed"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct {
	db *pgxpool.Pool
}

func New(db *pgxpool.Pool) *Store {
	return &Store{db: db}
}

func (s *Store) Ping(ctx context.Context) error {
	return s.db.Ping(ctx)
}

//go:embed migrations/*.sql
var migrations embed.FS

// Migrate runs the numbered scripts in filename order, once per database.
func (s *Store) Migrate(ctx context.Context) error {
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `
			SELECT pg_advisory_xact_lock(39420641);
			CREATE TABLE IF NOT EXISTS schema_migrations (
				filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
			)`); err != nil {
			return err
		}
		files, err := migrations.ReadDir("migrations")
		if err != nil {
			return err
		}
		for _, file := range files {
			var done bool
			err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM schema_migrations WHERE filename=$1)", file.Name()).Scan(&done)
			if err != nil {
				return err
			}
			if done {
				continue
			}
			body, err := migrations.ReadFile("migrations/" + file.Name())
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, string(body)); err != nil {
				return fmt.Errorf("%s: %w", file.Name(), err)
			}
			if _, err := tx.Exec(ctx, "INSERT INTO schema_migrations(filename) VALUES ($1)", file.Name()); err != nil {
				return err
			}
		}
		return nil
	})
}
