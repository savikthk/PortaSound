package shop

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

func (s *Store) ConsumeCode(ctx context.Context, actor string, step int64) (bool, error) {
	tag, err := s.db.Exec(ctx, `INSERT INTO staff_codes(actor,last_step) VALUES($1,$2)
 ON CONFLICT(actor) DO UPDATE SET last_step=excluded.last_step
 WHERE staff_codes.last_step<excluded.last_step`, actor, step)
	return tag.RowsAffected() == 1, err
}

type AuditEntry struct {
	Actor   string    `json:"actor"`
	Action  string    `json:"action"`
	Target  string    `json:"target"`
	Status  int       `json:"status"`
	Created time.Time `json:"created_at"`
}

func (s *Store) Record(ctx context.Context, actor, action, target string, status int) (int64, error) {
	var id int64
	err := s.db.QueryRow(ctx, `INSERT INTO staff_audit (actor,action,target,status) VALUES ($1,$2,$3,$4) RETURNING id`, actor, action, target, status).Scan(&id)
	return id, err
}

func (s *Store) FinishRecord(ctx context.Context, id int64, status int, target string) error {
	_, err := s.db.Exec(ctx, "UPDATE staff_audit SET status=$2,target=$3 WHERE id=$1", id, status, target)
	return err
}

func (s *Store) Audit(ctx context.Context, limit, offset int) ([]AuditEntry, error) {
	rows, err := s.db.Query(ctx, `SELECT actor,action,target,status,created_at FROM staff_audit ORDER BY id DESC LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[AuditEntry])
}
