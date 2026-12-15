package shop

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var ErrOrderNotFound = errors.New("order not found")

// Keep contact information out of public receipts.
type ManagedOrder struct {
	Receipt
	Name  string `json:"name"`
	Phone string `json:"phone"`
}

func (s *Store) OpenOrders(ctx context.Context) ([]ManagedOrder, error) {
	return s.Orders(ctx, "new", 0, 0)
}

// Orders serves the seller UI and the local CLI. The CLI uses limit 0 for all rows.
func (s *Store) Orders(ctx context.Context, status string, limit, offset int) ([]ManagedOrder, error) {
	rows, err := s.db.Query(ctx, `
		WITH page AS (
			SELECT id,status,created_at,customer_name,phone FROM orders
			WHERE status = $1 ORDER BY created_at,id
			LIMIT NULLIF($2::integer,0) OFFSET $3
		)
		SELECT o.id::text, o.status, o.created_at,
		       jsonb_agg(to_jsonb(i) - 'order_id' ORDER BY i.sku),
		       sum(i.quantity * i.unit_price_kopecks)::bigint, o.customer_name, o.phone
		FROM page o JOIN order_items i ON i.order_id = o.id
		GROUP BY o.id, o.status, o.created_at, o.customer_name, o.phone
		ORDER BY o.created_at, o.id`, status, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ManagedOrder])
}

func (s *Store) CloseOrder(ctx context.Context, id, status string) error {
	if !uuidPattern.MatchString(id) || (status != "completed" && status != "cancelled") {
		return ErrInvalidOrder
	}
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var current string
		err := tx.QueryRow(ctx, "SELECT status FROM orders WHERE id=$1 FOR UPDATE", id).Scan(&current)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrOrderNotFound
		}
		if err != nil || current == status {
			return err
		}
		if current != "new" {
			return ErrClosed
		}
		if status == "cancelled" {
			r := Receipt{ID: id}
			if err := r.loadItems(ctx, tx); err != nil {
				return err
			}
			for _, item := range r.Items {
				if _, err := tx.Exec(ctx, "UPDATE variants SET stock=stock+$2 WHERE sku=$1", item.SKU, item.Quantity); err != nil {
					return err
				}
			}
		}
		_, err = tx.Exec(ctx, "UPDATE orders SET status=$2, closed_at=now() WHERE id=$1", id, status)
		return err
	})
}
