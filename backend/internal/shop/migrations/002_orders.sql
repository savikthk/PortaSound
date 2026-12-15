CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key uuid UNIQUE NOT NULL,
    request_hash bytea NOT NULL,
    customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 100),
    phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','completed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    CHECK ((status = 'new') = (closed_at IS NULL))
);
CREATE INDEX orders_created_idx ON orders(created_at DESC);

CREATE TABLE order_items (
    order_id uuid NOT NULL REFERENCES orders(id),
    sku text NOT NULL REFERENCES variants(sku),
    product_name text NOT NULL,
    variant_label text NOT NULL,
    unit_price_kopecks bigint NOT NULL CHECK (unit_price_kopecks > 0),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    PRIMARY KEY (order_id, sku)
);
