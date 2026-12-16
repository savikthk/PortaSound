ALTER TABLE products
    ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    ADD COLUMN photo bytea,
    ADD COLUMN photo_type text,
    ADD CONSTRAINT product_photo CHECK (
        (photo IS NULL AND photo_type IS NULL)
        OR (photo IS NOT NULL AND octet_length(photo) BETWEEN 1 AND 5242880
            AND photo_type IS NOT NULL AND photo_type IN ('image/jpeg', 'image/png'))
    );
