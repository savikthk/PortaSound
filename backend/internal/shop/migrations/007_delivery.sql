ALTER TABLE orders
    ADD COLUMN delivery text NOT NULL DEFAULT '',
    ADD COLUMN city text NOT NULL DEFAULT '',
    ADD COLUMN address text NOT NULL DEFAULT '',
    ADD CONSTRAINT order_delivery CHECK (
        (delivery IN ('', 'pickup') AND city='' AND address='') OR
        (delivery='courier' AND length(btrim(city)) BETWEEN 1 AND 100
                            AND length(btrim(address)) BETWEEN 1 AND 300)
    );
