-- +goose Up
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- +goose Down
-- Leave pg_trgm installed because it may already be used by other database objects.
SELECT 1;
