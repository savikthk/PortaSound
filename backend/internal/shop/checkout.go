package shop

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var (
	ErrInvalidOrder = errors.New("invalid order")
	ErrKeyReused    = errors.New("idempotency key reused")
	ErrUnavailable  = errors.New("item unavailable")
	ErrPriceChanged = errors.New("price changed")
	ErrClosed       = errors.New("order already closed")

	phonePattern = regexp.MustCompile(`^\+[1-9][0-9]{7,14}$`)
	skuPattern   = regexp.MustCompile(`^[A-Z0-9][A-Z0-9._-]{0,63}$`)
	uuidPattern  = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

type Checkout struct {
	Name  string     `json:"name"`
	Phone string     `json:"phone"`
	Items []CartItem `json:"items"`
	// Omit empty fields to preserve the request hashes of existing orders.
	Delivery string `json:"delivery,omitempty"`
	City     string `json:"city,omitempty"`
	Address  string `json:"address,omitempty"`
}

type CartItem struct {
	SKU           string `json:"sku"`
	Quantity      int    `json:"quantity"`
	ExpectedPrice int64  `json:"expected_unit_price_kopecks"`
}

type OrderItem struct {
	SKU          string `json:"sku"`
	ProductName  string `json:"product_name"`
	VariantLabel string `json:"variant_label"`
	UnitPrice    int64  `json:"unit_price_kopecks"`
	Quantity     int    `json:"quantity"`
}

type Receipt struct {
	ID           string      `json:"id"`
	Status       string      `json:"status"`
	CreatedAt    time.Time   `json:"created_at"`
	Items        []OrderItem `json:"items"`
	TotalKopecks int64       `json:"total_kopecks"`
}

func (c *Checkout) normalize() error {
	c.Name = strings.TrimSpace(c.Name)
	c.Phone = strings.TrimSpace(c.Phone)
	if c.Name == "" || utf8.RuneCountInString(c.Name) > 100 || strings.IndexFunc(c.Name, unicode.IsControl) >= 0 ||
		!phonePattern.MatchString(c.Phone) || len(c.Items) < 1 || len(c.Items) > 30 {
		return ErrInvalidOrder
	}
	c.City, c.Address = strings.TrimSpace(c.City), strings.TrimSpace(c.Address)
	switch c.Delivery {
	case "", "pickup":
		if c.City != "" || c.Address != "" {
			return ErrInvalidOrder
		}
	case "courier":
		if c.City == "" || c.Address == "" || utf8.RuneCountInString(c.City) > 100 || utf8.RuneCountInString(c.Address) > 300 ||
			strings.IndexFunc(c.City+c.Address, unicode.IsControl) >= 0 {
			return ErrInvalidOrder
		}
	default:
		return ErrInvalidOrder
	}
	// The same SKU order keeps the hash stable and avoids locking rows in opposite order.
	slices.SortFunc(c.Items, func(a, b CartItem) int { return strings.Compare(a.SKU, b.SKU) })
	for i, item := range c.Items {
		if !skuPattern.MatchString(item.SKU) || item.Quantity < 1 || item.Quantity > 20 ||
			item.ExpectedPrice < 1 || item.ExpectedPrice > 1_000_000_000 ||
			(i > 0 && c.Items[i-1].SKU == item.SKU) {
			return ErrInvalidOrder
		}
	}
	return nil
}

// Place returns the saved receipt and reports whether this request created it.
func (s *Store) Place(ctx context.Context, key string, c Checkout) (Receipt, bool, error) {
	c.Items = slices.Clone(c.Items)
	if !uuidPattern.MatchString(key) || c.normalize() != nil {
		return Receipt{}, false, ErrInvalidOrder
	}
	body, err := json.Marshal(c)
	if err != nil {
		return Receipt{}, false, err
	}
	hash := sha256.Sum256(body)
	var receipt Receipt
	var created bool
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `
			INSERT INTO orders(idempotency_key, request_hash, customer_name, phone, delivery, city, address)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
			ON CONFLICT (idempotency_key) DO NOTHING
			RETURNING id::text, status, created_at`,
			key, hash[:], c.Name, c.Phone, c.Delivery, c.City, c.Address).Scan(&receipt.ID, &receipt.Status, &receipt.CreatedAt)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			// A conflicting INSERT waits for the original transaction to commit or roll back.
			var stored []byte
			err := tx.QueryRow(ctx, `SELECT id::text, status, created_at, request_hash
				FROM orders WHERE idempotency_key=$1`, key).
				Scan(&receipt.ID, &receipt.Status, &receipt.CreatedAt, &stored)
			if err != nil {
				return err
			}
			if !bytes.Equal(stored, hash[:]) {
				return ErrKeyReused
			}
		case err != nil:
			return err
		default:
			created = true
			for _, item := range c.Items {
				if err := reserve(ctx, tx, receipt.ID, item); err != nil {
					return err
				}
			}
		}
		return receipt.loadItems(ctx, tx)
	})
	if err != nil {
		return Receipt{}, false, err
	}
	return receipt, created, nil
}

func reserve(ctx context.Context, tx pgx.Tx, orderID string, item CartItem) error {
	var price int64
	var product, label string
	var available inventory
	err := tx.QueryRow(ctx, `
		SELECT v.price_kopecks, p.brand || ' ' || p.model, v.label, v.stock, v.costed_stock, v.cost_kopecks
		FROM variants v JOIN products p ON v.product_slug = p.slug
		WHERE v.sku = $1 AND v.active AND p.active AND v.stock >= $2
		FOR NO KEY UPDATE OF v`, item.SKU, item.Quantity).
		Scan(&price, &product, &label, &available.stock, &available.known, &available.cost)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrUnavailable
	}
	if err != nil {
		return err
	}
	if item.ExpectedPrice != price {
		return ErrPriceChanged
	}
	known, cost := available.withdrawal(item.Quantity)
	if _, err := tx.Exec(ctx, `UPDATE variants SET stock=stock-$2, costed_stock=costed_stock-$3,
		cost_kopecks=cost_kopecks-$4 WHERE sku=$1`, item.SKU, item.Quantity, known, cost); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO order_items(order_id, sku, product_name, variant_label, unit_price_kopecks,
			quantity, costed_quantity, cost_kopecks)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, orderID, item.SKU, product, label, price, item.Quantity, known, cost)
	return err
}

func (r *Receipt) loadItems(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `SELECT sku, product_name, variant_label, unit_price_kopecks, quantity
		FROM order_items WHERE order_id = $1 ORDER BY sku`, r.ID)
	if err != nil {
		return err
	}
	r.Items, err = pgx.CollectRows(rows, pgx.RowToStructByPos[OrderItem])
	if err != nil {
		return err
	}
	for _, item := range r.Items {
		r.TotalKopecks += item.UnitPrice * int64(item.Quantity)
	}
	return nil
}
