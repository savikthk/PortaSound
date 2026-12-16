package shop

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var (
	ErrProductNotFound = errors.New("product not found")
	ErrProductConflict = errors.New("product conflict")
	ErrInvalidProduct  = errors.New("invalid product")
	slugPattern        = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
)

// ManagedProduct includes unpublished variants. Stock and photo are read-only
// here: changing either has its own endpoint.
type ManagedProduct struct {
	Slug        string           `json:"slug"`
	Category    string           `json:"category"`
	Brand       string           `json:"brand"`
	Model       string           `json:"model"`
	Description string           `json:"description"`
	Specs       json.RawMessage  `json:"specs"`
	Active      bool             `json:"active"`
	Revision    int64            `json:"revision"`
	Photo       string           `json:"photo,omitempty"`
	Variants    []ManagedVariant `json:"variants"`
}

type ManagedVariant struct {
	stockEntry
	Stock  int  `json:"stock"`
	Active bool `json:"active"`
}

const photoURL = `CASE WHEN p.photo IS NULL THEN '' ELSE '/api/v1/products/' || p.slug || '/photo?v=' || p.revision END`

type catalogDB interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func managedProducts(ctx context.Context, db catalogDB, slug string, limit, offset int) ([]ManagedProduct, error) {
	rows, err := db.Query(ctx, `
		SELECT p.slug,p.category,p.brand,p.model,p.description,p.specs,p.active,p.revision,
		       `+photoURL+`,
		       jsonb_agg(jsonb_build_object(
		           'sku',v.sku, 'label',v.label, 'connector',v.connector, 'plug',v.plug,
		           'price_kopecks',v.price_kopecks, 'stock',v.stock, 'active',v.active,
		           'verified_for',ARRAY(SELECT headphone_slug FROM verified_cables
		                                WHERE cable_sku=v.sku ORDER BY headphone_slug)
		       ) ORDER BY v.sku)
		FROM products p JOIN variants v ON v.product_slug=p.slug
		WHERE $1='' OR p.slug=$1
		GROUP BY p.slug ORDER BY p.slug LIMIT $2 OFFSET $3`, slug, limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ManagedProduct])
}

func (s *Store) ManagedProducts(ctx context.Context, limit, offset int) ([]ManagedProduct, error) {
	return managedProducts(ctx, s.db, "", limit, offset)
}

func productText(s string, maxLen int) bool {
	return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= maxLen && !strings.ContainsRune(s, 0)
}

func validSlug(s string) bool {
	return len(s) <= 120 && slugPattern.MatchString(s)
}

func (p *ManagedProduct) validate() bool {
	switch p.Category {
	case "iem", "headphones", "cable", "dac", "accessory":
	default:
		return false
	}
	if !validSlug(p.Slug) || p.Revision < 0 || !productText(p.Brand, 120) || !productText(p.Model, 120) ||
		(p.Description != "" && !productText(p.Description, 2000)) ||
		len(p.Variants) < 1 || len(p.Variants) > 50 {
		return false
	}
	if p.Specs == nil {
		p.Specs = json.RawMessage("{}")
	}
	var specs map[string]any
	if json.Unmarshal(p.Specs, &specs) != nil || specs == nil || len(specs) > 40 {
		return false
	}
	for name, value := range specs {
		if !productText(name, 60) {
			return false
		}
		switch v := value.(type) {
		case float64:
		case string:
			if !productText(v, 300) {
				return false
			}
		default:
			return false
		}
	}
	seen := map[string]bool{}
	for _, v := range p.Variants {
		if !skuPattern.MatchString(v.SKU) || seen[v.SKU] || !productText(v.Label, 120) ||
			v.PriceKopecks < 1 || v.PriceKopecks > 1_000_000_000 ||
			v.InitialStock < 0 || v.InitialStock > 1_000_000 ||
			(v.Connector != "" && !productText(v.Connector, 120)) ||
			(v.Plug != "" && !productText(v.Plug, 120)) ||
			(len(v.VerifiedFor) > 0 && p.Category != "cable") {
			return false
		}
		seen[v.SKU] = true
		verified := map[string]bool{}
		for _, slug := range v.VerifiedFor {
			if !validSlug(slug) || verified[slug] {
				return false
			}
			verified[slug] = true
		}
	}
	return true
}

// mutateProduct reads back exactly this edit (including stock levels and new
// revision) before releasing the product lock to another seller.
func (s *Store) mutateProduct(ctx context.Context, slug string, write func(pgx.Tx) error) (ManagedProduct, error) {
	var saved ManagedProduct
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if err := write(tx); err != nil {
			return err
		}
		rows, err := managedProducts(ctx, tx, slug, 1, 0)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return ErrProductNotFound
		}
		saved = rows[0]
		return nil
	})
	return saved, err
}

func (s *Store) SaveProduct(ctx context.Context, p ManagedProduct) (ManagedProduct, error) {
	if !p.validate() {
		return ManagedProduct{}, ErrInvalidProduct
	}
	return s.mutateProduct(ctx, p.Slug, func(tx pgx.Tx) error {
		if p.Revision == 0 {
			tag, err := tx.Exec(ctx, `
				INSERT INTO products(slug,category,brand,model,description,specs,active)
				VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
				p.Slug, p.Category, p.Brand, p.Model, p.Description, p.Specs, p.Active)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return ErrProductConflict
			}
		} else {
			tag, err := tx.Exec(ctx, `
				UPDATE products SET brand=$3, model=$4, description=$5, specs=$6, active=$7,
				                    revision=revision+1
				WHERE slug=$1 AND category=$2 AND revision=$8`,
				p.Slug, p.Category, p.Brand, p.Model, p.Description, p.Specs, p.Active, p.Revision)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return ErrProductConflict
			}
		}

		// Follow the same SKU lock order as checkout. Reuse import's checks
		// for immutable connectors and its non-destructive stock upsert.
		meta := catalogEntry{Slug: p.Slug, Category: p.Category}
		variants := slices.Clone(p.Variants)
		slices.SortFunc(variants, func(a, b ManagedVariant) int { return strings.Compare(a.SKU, b.SKU) })
		for _, v := range variants {
			if p.Category != "cable" {
				v.VerifiedFor = nil
			}
			if err := saveVariant(ctx, tx, meta, v.stockEntry); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE variants SET active=$2 WHERE sku=$1 AND active IS DISTINCT FROM $2`, v.SKU, v.Active); err != nil {
				return err
			}
		}
		// Existing SKUs can be hidden, never removed or silently renamed.
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM variants WHERE product_slug=$1`, p.Slug).Scan(&count); err != nil {
			return err
		}
		if count != len(variants) {
			return ErrInvalidProduct
		}
		return nil
	})
}

func (s *Store) SavePhoto(ctx context.Context, slug string, revision int64, mime string, body []byte) (ManagedProduct, error) {
	return s.mutateProduct(ctx, slug, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE products SET photo_type=$3, photo=$4, revision=revision+1
			WHERE slug=$1 AND revision=$2`, slug, revision, mime, body)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrProductConflict
		}
		return nil
	})
}

func (s *Store) Photo(ctx context.Context, slug string, includeHidden bool) (string, []byte, error) {
	if !validSlug(slug) {
		return "", nil, ErrProductNotFound
	}
	var data []byte
	var mime string
	err := s.db.QueryRow(ctx, `SELECT photo_type,photo FROM products p
		WHERE p.slug=$1 AND photo IS NOT NULL
		  AND ($2 OR (p.active AND EXISTS (SELECT FROM variants WHERE product_slug=p.slug AND active)))`,
		slug, includeHidden).Scan(&mime, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, ErrProductNotFound
	}
	return mime, data, err
}
