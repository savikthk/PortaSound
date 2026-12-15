CREATE TABLE products (
    slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 120),
    category text NOT NULL CHECK (category IN ('iem','headphones','cable','dac','accessory')),
    brand text NOT NULL CHECK (btrim(brand) <> ''),
    model text NOT NULL CHECK (btrim(model) <> ''),
    description text NOT NULL DEFAULT '',
    specs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(specs) = 'object'),
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE variants (
    sku text PRIMARY KEY CHECK (sku ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$'),
    product_slug text NOT NULL REFERENCES products(slug),
    label text NOT NULL CHECK (btrim(label) <> ''),
    connector text, -- earphone side
    plug text,      -- source side
    price_kopecks bigint NOT NULL CHECK (price_kopecks BETWEEN 1 AND 1000000000),
    stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
    active boolean NOT NULL DEFAULT true
);
CREATE INDEX variants_product_idx ON variants(product_slug);

-- The seller can approve a specific cable termination and socket fit for a model.
CREATE TABLE verified_cables (
    headphone_slug text NOT NULL REFERENCES products(slug),
    cable_sku text NOT NULL REFERENCES variants(sku),
    PRIMARY KEY (headphone_slug, cable_sku)
);
