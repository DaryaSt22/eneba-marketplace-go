-- +goose Up
ALTER TABLE products ADD COLUMN cover_url TEXT;

CREATE TABLE sellers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
);

CREATE TABLE offers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products (id),
    seller_id BIGINT NOT NULL REFERENCES sellers (id),
    price_cents BIGINT NOT NULL CHECK (price_cents >= 0),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (product_id, seller_id)
);

CREATE TABLE digital_keys (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    offer_id BIGINT NOT NULL REFERENCES offers (id),
    code TEXT NOT NULL UNIQUE,
    issued_at TIMESTAMPTZ
);

CREATE INDEX digital_keys_available_idx ON digital_keys (offer_id) WHERE issued_at IS NULL;

CREATE TABLE featured_products (
    product_id BIGINT PRIMARY KEY REFERENCES products (id),
    position INTEGER NOT NULL UNIQUE CHECK (position > 0)
);

-- +goose Down
DROP TABLE featured_products;
DROP TABLE digital_keys;
DROP TABLE offers;
DROP TABLE sellers;
ALTER TABLE products DROP COLUMN cover_url;
