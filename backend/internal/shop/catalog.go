package shop

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
)

type Product struct {
	Slug        string          `json:"slug"`
	Category    string          `json:"category"`
	Brand       string          `json:"brand"`
	Model       string          `json:"model"`
	Description string          `json:"description"`
	Specs       json.RawMessage `json:"specs"`
	Variants    []Variant       `json:"variants"`
	Photo       string          `json:"photo,omitempty"`
}

type Variant struct {
	SKU          string `json:"sku"`
	Label        string `json:"label"`
	Connector    string `json:"connector,omitempty"`
	Plug         string `json:"plug,omitempty"`
	PriceKopecks int64  `json:"price_kopecks"`
	InStock      bool   `json:"in_stock"`
}

type Filter struct {
	Slug, Category, Brand, Query    string
	Connector, Plug, CompatibleWith string
	InStock                         bool
	MinPrice, MaxPrice              int64
	Limit, Offset                   int
}

type Page struct {
	Items   []Product `json:"items"`
	HasMore bool      `json:"has_more"`
}

// Apply all filters to the same SKU before grouping and paging by model.
func (s *Store) Catalog(ctx context.Context, f Filter) (Page, error) {
	const query = `
	SELECT p.slug, p.category, p.brand, p.model, p.description, p.specs,
	       jsonb_agg(jsonb_build_object(
	           'sku',v.sku, 'label',v.label, 'connector',v.connector, 'plug',v.plug,
	           'price_kopecks',v.price_kopecks, 'in_stock',v.stock > 0
	       ) ORDER BY v.price_kopecks, v.sku) AS variants,
	       ` + photoURL + `
	FROM products p JOIN variants v ON v.product_slug = p.slug
	WHERE p.active AND v.active
	  AND ($1 = '' OR p.slug = $1)
	  AND ($2 = '' OR p.category = $2)
	  AND ($3 = '' OR lower(p.brand) = lower($3))
	  AND ($4 = '' OR strpos(lower(p.brand || ' ' || p.model || ' ' || v.sku || ' ' || v.label),lower($4)) > 0)
	  AND ($5 = '' OR v.connector = $5)
	  AND ($6 = '' OR v.plug = $6)
	  AND ($7 = '' OR (p.category = 'cable' AND EXISTS (
	      SELECT FROM verified_cables c JOIN products h ON h.slug = c.headphone_slug
	      WHERE c.headphone_slug = $7 AND c.cable_sku = v.sku
	        AND h.active AND h.category IN ('iem','headphones')
	  )))
	  AND (NOT $8 OR v.stock > 0)
	  AND v.price_kopecks >= $9
	  AND ($10::bigint = 0 OR v.price_kopecks <= $10)
	GROUP BY p.slug
	ORDER BY p.slug
	LIMIT $11 OFFSET $12`
	rows, err := s.db.Query(ctx, query, f.Slug, f.Category, f.Brand, f.Query,
		f.Connector, f.Plug, f.CompatibleWith, f.InStock, f.MinPrice, f.MaxPrice, f.Limit+1, f.Offset)
	if err != nil {
		return Page{}, err
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Product])
	if err != nil {
		return Page{}, err
	}
	if len(items) > f.Limit {
		return Page{Items: items[:f.Limit], HasMore: true}, nil
	}
	if items == nil {
		items = []Product{}
	}
	return Page{Items: items}, nil
}
