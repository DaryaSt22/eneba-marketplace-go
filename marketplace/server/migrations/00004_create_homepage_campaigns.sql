-- +goose Up
CREATE TABLE campaigns (
    code TEXT PRIMARY KEY,
    headline TEXT NOT NULL CHECK (btrim(headline) <> ''),
    body TEXT NOT NULL CHECK (btrim(body) <> ''),
    image_url TEXT NOT NULL CHECK (image_url ~ '^/assets/[A-Za-z0-9_-][A-Za-z0-9_.-]*$'),
    cta_label TEXT NOT NULL CHECK (btrim(cta_label) <> ''),
    cta_href TEXT NOT NULL CHECK (cta_href ~ '^/(store|products/[a-z0-9]+(-[a-z0-9]+)*)$'),
    active BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE UNIQUE INDEX campaigns_active_idx ON campaigns (active) WHERE active;

-- +goose Down
DROP TABLE campaigns;
