package shop

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var (
	ErrOrderNotFound     = errors.New("order not found")
	ErrInvalidTransition = errors.New("invalid order transition")
)

func ValidOrderStatus(status string) bool {
	switch status {
	case "new", "processing", "shipped", "completed", "cancelled":
		return true
	}
	return false
}

// Keep contact information out of public receipts.
type ManagedOrder struct {
	Receipt
	Name     string `json:"name"`
	Phone    string `json:"phone"`
	Delivery string `json:"delivery,omitempty"`
	City     string `json:"city,omitempty"`
	Address  string `json:"address,omitempty"`
}

func (s *Store) OpenOrders(ctx context.Context) ([]ManagedOrder, error) {
	return s.listOrders(ctx, []string{"new", "processing", "shipped"}, 0, 0)
}

func (s *Store) Orders(ctx context.Context, status string, limit, offset int) ([]ManagedOrder, error) {
	return s.listOrders(ctx, []string{status}, limit, offset)
}

// The local CLI uses limit 0 for all open orders.
func (s *Store) listOrders(ctx context.Context, statuses []string, limit, offset int) ([]ManagedOrder, error) {
	rows, err := s.db.Query(ctx, `
		WITH page AS (
			SELECT id,status,created_at,customer_name,phone,delivery,city,address FROM orders
			WHERE status = ANY($1::text[]) ORDER BY created_at,id
			LIMIT NULLIF($2::integer,0) OFFSET $3
		)
		SELECT o.id::text, o.status, o.created_at,
		       jsonb_agg(to_jsonb(i) - 'order_id' ORDER BY i.sku),
		       sum(i.quantity * i.unit_price_kopecks)::bigint, o.customer_name, o.phone, o.delivery, o.city, o.address
		FROM page o JOIN order_items i ON i.order_id = o.id
		GROUP BY o.id, o.status, o.created_at, o.customer_name, o.phone, o.delivery, o.city, o.address
		ORDER BY o.created_at, o.id`, statuses, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ManagedOrder])
}

func (s *Store) CloseOrder(ctx context.Context, id, status string) error {
	if status != "completed" && status != "cancelled" {
		return ErrInvalidOrder
	}
	return s.SetOrderStatus(ctx, id, status)
}

func (s *Store) SetOrderStatus(ctx context.Context, id, status string) error {
	if !uuidPattern.MatchString(id) || !ValidOrderStatus(status) || status == "new" {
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
		if current == "completed" || current == "cancelled" {
			return ErrClosed
		}
		// In-person pickup can complete directly. Never release stock already shipped.
		if (current == "new" && status == "shipped") || (current == "shipped" && status != "completed") {
			return ErrInvalidTransition
		}
		if status == "cancelled" {
			r := Receipt{ID: id}
			if err := r.loadItems(ctx, tx); err != nil {
				return err
			}
			for _, item := range r.Items {
				if _, err := tx.Exec(ctx, `
					UPDATE variants v SET stock=v.stock+i.quantity,
						costed_stock=v.costed_stock+i.costed_quantity,
						cost_kopecks=v.cost_kopecks+i.cost_kopecks
					FROM order_items i WHERE i.order_id=$1 AND i.sku=$2 AND v.sku=i.sku`, id, item.SKU); err != nil {
					return err
				}
			}
		}
		_, err = tx.Exec(ctx, `
			UPDATE orders SET status=$2,
				closed_at=CASE WHEN $2 IN ('completed','cancelled') THEN clock_timestamp() END
			WHERE id=$1`, id, status)
		return err
	})
}
