-- Replace both original checks in one statement so existing reservations stay open.
ALTER TABLE orders
    DROP CONSTRAINT orders_status_check,
    DROP CONSTRAINT orders_check,
    ADD CONSTRAINT orders_status_check
        CHECK (status IN ('new', 'processing', 'shipped', 'completed', 'cancelled')),
    ADD CONSTRAINT orders_closed_at_check
        CHECK ((status IN ('completed', 'cancelled')) = (closed_at IS NOT NULL));
