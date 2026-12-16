package shop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"github.com/jackc/pgx/v5"
)

type catalogEntry struct {
	Slug        string          `json:"slug"`
	Category    string          `json:"category"`
	Brand       string          `json:"brand"`
	Model       string          `json:"model"`
	Description string          `json:"description"`
	Specs       json.RawMessage `json:"specs"`
	Variants    []stockEntry    `json:"variants"`
}

type stockEntry struct {
	SKU          string   `json:"sku"`
	Label        string   `json:"label"`
	Connector    string   `json:"connector"`
	Plug         string   `json:"plug"`
	PriceKopecks int64    `json:"price_kopecks"`
	InitialStock int      `json:"initial_stock,omitempty"`
	VerifiedFor  []string `json:"verified_for"`
}

// ImportCatalog is a local CLI operation. Re-imports never overwrite live stock.
func (s *Store) ImportCatalog(ctx context.Context, input io.Reader) error {
	var products []catalogEntry
	decoder := json.NewDecoder(input)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&products); err != nil {
		return err
	}
	if len(products) == 0 || decoder.Decode(new(any)) != io.EOF {
		return errors.New("expected a single non-empty array of products")
	}

	slugs, skus := map[string]bool{}, map[string]bool{}
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		// Insert all models first so a cable may refer to a model later in the file.
		for _, p := range products {
			if slugs[p.Slug] || len(p.Variants) == 0 {
				return fmt.Errorf("%q: repeated model or missing variants", p.Slug)
			}
			slugs[p.Slug] = true
			if p.Specs == nil {
				p.Specs = json.RawMessage("{}")
			}
			tag, err := tx.Exec(ctx, `
				INSERT INTO products(slug, category, brand, model, description, specs)
				VALUES ($1,$2,$3,$4,$5,$6)
				ON CONFLICT (slug) DO UPDATE SET
					brand=excluded.brand, model=excluded.model,
					description=excluded.description, specs=excluded.specs, revision=products.revision+1
				WHERE products.category=excluded.category`,
				p.Slug, p.Category, p.Brand, p.Model, p.Description, p.Specs)
			if err != nil {
				return fmt.Errorf("product %q: %w", p.Slug, err)
			}
			if tag.RowsAffected() != 1 {
				return fmt.Errorf("%q: cannot change product category", p.Slug)
			}
		}
		for _, p := range products {
			for _, v := range p.Variants {
				if skus[v.SKU] {
					return fmt.Errorf("%q: duplicate SKU", v.SKU)
				}
				skus[v.SKU] = true
				if err := saveVariant(ctx, tx, p, v); err != nil {
					return fmt.Errorf("SKU %q: %w", v.SKU, err)
				}
			}
		}
		return nil
	})
}

func saveVariant(ctx context.Context, tx pgx.Tx, p catalogEntry, v stockEntry) error {
	tag, err := tx.Exec(ctx, `
		INSERT INTO variants(sku, product_slug, label, connector, plug, price_kopecks, stock)
		VALUES ($1,$2,$3,NULLIF($4,''),NULLIF($5,''),$6,$7)
		ON CONFLICT (sku) DO UPDATE SET
			label=excluded.label, price_kopecks=excluded.price_kopecks
		WHERE variants.product_slug=excluded.product_slug
		  AND variants.connector IS NOT DISTINCT FROM excluded.connector
		  AND variants.plug IS NOT DISTINCT FROM excluded.plug`,
		v.SKU, p.Slug, v.Label, v.Connector, v.Plug, v.PriceKopecks, v.InitialStock)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return fmt.Errorf("%w: a different model or connector needs a new SKU", ErrProductConflict)
	}
	if v.VerifiedFor == nil {
		return nil
	}
	if p.Category != "cable" {
		return errors.New("verified_for is only valid on cables")
	}
	if _, err := tx.Exec(ctx, "DELETE FROM verified_cables WHERE cable_sku=$1", v.SKU); err != nil {
		return err
	}
	if len(v.VerifiedFor) == 0 {
		return nil
	}
	tag, err = tx.Exec(ctx, `
		INSERT INTO verified_cables(headphone_slug,cable_sku)
		SELECT slug,$2 FROM products
		WHERE slug=ANY($1::text[]) AND category IN ('iem','headphones')`, v.VerifiedFor, v.SKU)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != int64(len(v.VerifiedFor)) {
		return fmt.Errorf("%w: unknown or duplicate headphone model", ErrInvalidProduct)
	}
	return nil
}
