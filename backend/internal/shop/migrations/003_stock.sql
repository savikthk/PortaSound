CREATE TABLE stock_adjustments (
    idempotency_key uuid PRIMARY KEY,
    sku text NOT NULL REFERENCES variants(sku),
    delta integer NOT NULL CHECK (delta BETWEEN -1000000 AND 1000000 AND delta <> 0),
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 200),
    stock integer NOT NULL CHECK (stock >= 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX stock_adjustment_date_idx ON stock_adjustments (created_at DESC, idempotency_key);
CREATE INDEX orders_status_date_idx ON orders(status, created_at, id);
CREATE INDEX order_items_sku_idx ON order_items(sku);
