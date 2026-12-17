package shop

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var ErrInvalidPurchase = errors.New("invalid purchase")

// UnitMinor is in fen or kopecks per unit. Extras are ruble kopecks for the whole lot.
type PurchaseInput struct {
	SKU          string `json:"sku"`
	Quantity     int    `json:"quantity"`
	Currency     string `json:"currency"`
	UnitMinor    int64  `json:"unit_minor"`
	RateMicros   int64  `json:"rate_micros"`
	RateSource   string `json:"rate_source"`
	RateDate     string `json:"rate_date"`
	ExtraKopecks int64  `json:"extra_kopecks"`
	Note         string `json:"note"`
}

type Purchase struct {
	PurchaseInput
	TotalKopecks int64     `json:"total_kopecks"`
	Stock        int       `json:"stock"`
	CreatedAt    time.Time `json:"created_at"`
}

func (p PurchaseInput) total() (int64, error) {
	const scale = 1_000_000
	if !skuPattern.MatchString(p.SKU) || p.Quantity < 1 || p.Quantity > 1_000_000 ||
		p.UnitMinor < 1 || p.UnitMinor > 1_000_000_000 || p.RateMicros < 1 || p.RateMicros > 1_000_000_000 ||
		p.ExtraKopecks < 0 || p.ExtraKopecks > 1_000_000_000 || utf8.RuneCountInString(p.Note) > 200 ||
		strings.IndexFunc(p.Note, unicode.IsControl) >= 0 {
		return 0, ErrInvalidPurchase
	}
	switch {
	case p.Currency == "RUB" && p.RateSource == "rub" && p.RateMicros == scale && p.RateDate == "":
	case p.Currency == "CNY" && p.RateSource == "manual" && p.RateDate == "":
	case p.Currency == "CNY" && p.RateSource == "cbr":
		if date, err := time.Parse(time.DateOnly, p.RateDate); err != nil || date.Year() < 1 {
			return 0, ErrInvalidPurchase
		}
	default:
		return 0, ErrInvalidPurchase
	}
	// Split before multiplying by quantity to avoid int64 overflow. Round once per lot.
	unit := p.UnitMinor * p.RateMicros
	n := int64(p.Quantity)
	total := unit/scale*n + (unit%scale*n+scale/2)/scale + p.ExtraKopecks
	if total < n || total > n*1_000_000_000 {
		return 0, ErrInvalidPurchase
	}
	return total, nil
}

const purchaseFields = `sku,quantity,currency,unit_minor,rate_micros,rate_source,
	coalesce(to_char(rate_date,'YYYY-MM-DD'),''),extra_kopecks,note,total_kopecks,stock,created_at`

func (s *Store) Purchases(ctx context.Context, limit, offset int) ([]Purchase, error) {
	rows, err := s.db.Query(ctx, `SELECT `+purchaseFields+` FROM purchases
		ORDER BY created_at DESC,idempotency_key LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Purchase])
}

func (s *Store) RecordPurchase(ctx context.Context, key string, input PurchaseInput) (Purchase, bool, error) {
	input.Note = strings.TrimSpace(input.Note)
	total, err := input.total()
	if !uuidPattern.MatchString(key) || err != nil {
		return Purchase{}, false, ErrInvalidPurchase
	}
	var p Purchase
	var created bool
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(39420643, hashtext($1::uuid::text))", key); err != nil {
			return err
		}
		var found bool
		p, found, err = replayPurchase(ctx, tx, key, input)
		if err != nil || found {
			return err
		}
		stock, err := adjustInventory(ctx, tx, input.SKU, input.Quantity, total)
		if err != nil {
			return err
		}
		p = Purchase{PurchaseInput: input, Stock: stock, TotalKopecks: total}
		created = true
		return tx.QueryRow(ctx, `INSERT INTO purchases
			(idempotency_key,sku,quantity,currency,unit_minor,rate_micros,rate_source,
			 rate_date,extra_kopecks,note,total_kopecks,stock)
			VALUES ($1,$2,$3,$4,$5,$6,$7,NULLIF($8,'')::date,$9,$10,$11,$12)
			RETURNING created_at`, key, p.SKU, p.Quantity, p.Currency, p.UnitMinor, p.RateMicros,
			p.RateSource, p.RateDate, p.ExtraKopecks, p.Note, p.TotalKopecks, p.Stock).Scan(&p.CreatedAt)
	})
	if err != nil {
		return Purchase{}, false, err
	}
	return p, created, nil
}

// ReplayPurchase lets a retry return its original snapshot before contacting an exchange-rate provider.
func (s *Store) ReplayPurchase(ctx context.Context, key string, input PurchaseInput) (Purchase, bool, error) {
	input.Note = strings.TrimSpace(input.Note)
	if !uuidPattern.MatchString(key) {
		return Purchase{}, false, ErrInvalidPurchase
	}
	return replayPurchase(ctx, s.db, key, input)
}

func replayPurchase(ctx context.Context, db interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, key string, input PurchaseInput) (Purchase, bool, error) {
	rows, err := db.Query(ctx, "SELECT "+purchaseFields+" FROM purchases WHERE idempotency_key=$1", key)
	if err != nil {
		return Purchase{}, false, err
	}
	p, err := pgx.CollectOneRow(rows, pgx.RowToStructByPos[Purchase])
	if errors.Is(err, pgx.ErrNoRows) {
		return Purchase{}, false, nil
	}
	if err != nil {
		return Purchase{}, false, err
	}
	if p.PurchaseInput != input {
		return Purchase{}, false, ErrKeyReused
	}
	return p, true, nil
}
