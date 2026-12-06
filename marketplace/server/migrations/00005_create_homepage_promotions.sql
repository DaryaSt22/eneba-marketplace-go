-- +goose Up
CREATE TABLE promotions (
    product_id BIGINT PRIMARY KEY REFERENCES products (id),
    position INTEGER NOT NULL UNIQUE CHECK (position > 0),
    active BOOLEAN NOT NULL DEFAULT TRUE
);

-- +goose Down
DROP TABLE promotions;
