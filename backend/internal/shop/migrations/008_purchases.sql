-- Existing inventory, manual additions and historical orders lack a cost basis.
-- Track known quantities explicitly instead of treating these units as free.
ALTER TABLE variants
    ADD COLUMN costed_stock integer NOT NULL DEFAULT 0 CHECK (costed_stock BETWEEN 0 AND stock),
    ADD COLUMN cost_kopecks bigint NOT NULL DEFAULT 0
        CHECK (cost_kopecks BETWEEN costed_stock AND costed_stock::bigint * 1000000000);

ALTER TABLE order_items
    ADD COLUMN costed_quantity integer NOT NULL DEFAULT 0 CHECK (costed_quantity BETWEEN 0 AND quantity),
    ADD COLUMN cost_kopecks bigint NOT NULL DEFAULT 0
        CHECK (cost_kopecks BETWEEN costed_quantity AND costed_quantity::bigint * 1000000000);

CREATE TABLE purchases (
    idempotency_key uuid PRIMARY KEY,
    sku text NOT NULL REFERENCES variants(sku),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
    currency text NOT NULL,
    unit_minor bigint NOT NULL CHECK (unit_minor BETWEEN 1 AND 1000000000),
    rate_micros bigint NOT NULL CHECK (rate_micros BETWEEN 1 AND 1000000000),
    rate_source text NOT NULL,
    rate_date date,
    extra_kopecks bigint NOT NULL CHECK (extra_kopecks BETWEEN 0 AND 1000000000),
    note text NOT NULL CHECK (length(note) <= 200),
    total_kopecks bigint NOT NULL CHECK (total_kopecks BETWEEN quantity AND quantity::bigint * 1000000000),
    stock integer NOT NULL CHECK (stock >= quantity),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((currency='RUB' AND rate_source='rub' AND rate_micros=1000000 AND rate_date IS NULL)
        OR (currency='CNY' AND rate_source='manual' AND rate_date IS NULL)
        OR (currency='CNY' AND rate_source='cbr' AND rate_date IS NOT NULL)),
    CHECK (total_kopecks = round(unit_minor::numeric * quantity * rate_micros * 0.000001) + extra_kopecks)
);
CREATE INDEX purchases_date_idx ON purchases (created_at DESC, idempotency_key);
