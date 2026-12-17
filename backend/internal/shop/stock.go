package shop

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var (
	ErrInvalidAdjustment = errors.New("invalid stock adjustment")
	ErrStockConflict     = errors.New("stock out of range")
	ErrUnknownSKU        = errors.New("unknown SKU")
)

type StockItem struct {
	SKU          string `json:"sku"`
	Slug         string `json:"slug"`
	Brand        string `json:"brand"`
	Model        string `json:"model"`
	Label        string `json:"label"`
	PriceKopecks int64  `json:"price_kopecks"`
	Stock        int    `json:"stock"`
	Active       bool   `json:"active"`
}

type Adjustment struct {
	SKU    string `json:"sku"`
	Delta  int    `json:"delta"`
	Reason string `json:"reason"`
}

type StockChange struct {
	Adjustment
	Stock     int       `json:"stock"`
	CreatedAt time.Time `json:"created_at"`
}

func (s *Store) Stock(ctx context.Context, limit, offset int) ([]StockItem, error) {
	rows, err := s.db.Query(ctx, `
		SELECT v.sku, p.slug, p.brand, p.model, v.label, v.price_kopecks,
			v.stock, p.active AND v.active
		FROM variants v JOIN products p ON p.slug = v.product_slug
		ORDER BY p.slug, v.sku LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[StockItem])
}

func (s *Store) StockChanges(ctx context.Context, limit, offset int) ([]StockChange, error) {
	rows, err := s.db.Query(ctx, `
		SELECT sku, delta, reason, stock, created_at
		FROM stock_adjustments
		ORDER BY created_at DESC, idempotency_key LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[StockChange])
}

// AdjustStock records an immutable receipt together with the new available stock.
// A retry must return the original result, even if later orders have changed it.
func (s *Store) AdjustStock(ctx context.Context, key string, input Adjustment) (StockChange, bool, error) {
	input.Reason = strings.TrimSpace(input.Reason)
	if !uuidPattern.MatchString(key) || !skuPattern.MatchString(input.SKU) || input.Delta == 0 ||
		input.Delta < -1_000_000 || input.Delta > 1_000_000 || input.Reason == "" ||
		utf8.RuneCountInString(input.Reason) > 200 || strings.IndexFunc(input.Reason, unicode.IsControl) >= 0 {
		return StockChange{}, false, ErrInvalidAdjustment
	}

	var change StockChange
	var created bool
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		// Serialize even conflicting retries with the same UUID but different SKUs.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(39420642, hashtext($1::uuid::text))", key); err != nil {
			return err
		}
		err := tx.QueryRow(ctx, `SELECT sku,delta,reason,stock,created_at
			FROM stock_adjustments WHERE idempotency_key=$1`, key).
			Scan(&change.SKU, &change.Delta, &change.Reason, &change.Stock, &change.CreatedAt)
		if err == nil {
			if change.Adjustment != input {
				return ErrKeyReused
			}
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}

		var old int64
		err = tx.QueryRow(ctx, "SELECT stock FROM variants WHERE sku=$1 FOR NO KEY UPDATE", input.SKU).Scan(&old)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrUnknownSKU
		}
		if err != nil {
			return err
		}
		next := old + int64(input.Delta)
		if next < 0 || next > math.MaxInt32 {
			return ErrStockConflict
		}
		if input.Delta > 0 {
			// A later cancellation must be able to return every currently reserved unit.
			var reserved int64
			err = tx.QueryRow(ctx, `SELECT COALESCE(sum(i.quantity),0)
				FROM order_items i JOIN orders o ON o.id=i.order_id
				WHERE i.sku=$1 AND o.status IN ('new','processing')`, input.SKU).Scan(&reserved)
			if err != nil {
				return err
			}
			if next+reserved > math.MaxInt32 {
				return ErrStockConflict
			}
		}

		if _, err := tx.Exec(ctx, "UPDATE variants SET stock=$2 WHERE sku=$1", input.SKU, next); err != nil {
			return err
		}
		change = StockChange{Adjustment: input, Stock: int(next)}
		created = true
		return tx.QueryRow(ctx, `INSERT INTO stock_adjustments(idempotency_key,sku,delta,reason,stock)
			VALUES ($1,$2,$3,$4,$5) RETURNING created_at`,
			key, change.SKU, change.Delta, change.Reason, change.Stock).Scan(&change.CreatedAt)
	})
	if err != nil {
		return StockChange{}, false, err
	}
	return change, created, nil
}
