-- +goose Up
CREATE TABLE users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    token_hash BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE orders (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users (id),
    idempotency_key UUID NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
    total_cents BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, idempotency_key)
);

CREATE INDEX orders_history_idx ON orders (user_id, created_at DESC, id DESC);

CREATE TABLE order_items (
    order_id BIGINT NOT NULL REFERENCES orders (id),
    offer_id BIGINT NOT NULL REFERENCES offers (id),
    digital_key_id BIGINT NOT NULL UNIQUE REFERENCES digital_keys (id),
    quantity INTEGER NOT NULL CHECK (quantity = 1),
    price_cents BIGINT NOT NULL CHECK (price_cents >= 0),
    product_title TEXT NOT NULL,
    platform TEXT NOT NULL,
    region TEXT NOT NULL,
    seller_name TEXT NOT NULL,
    PRIMARY KEY (order_id, offer_id)
);

-- +goose Down
-- The previous schema cannot retain accounts or identify the owners of sold keys.
LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM users) THEN
        RAISE EXCEPTION 'Purchase schema downgrade would discard account or order data';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP TABLE order_items;
DROP TABLE orders;
DROP TABLE sessions;
DROP TABLE users;
