CREATE TABLE staff_codes (
    actor text PRIMARY KEY,
    last_step bigint NOT NULL
);
CREATE TABLE staff_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor text NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    status integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
