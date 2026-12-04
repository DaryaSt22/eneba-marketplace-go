INSERT INTO products (slug, title, description, platform, region)
VALUES ('crystal-harbor', 'Crystal Harbor', 'A fictional puzzle game.', 'Steam', 'EU')
ON CONFLICT (slug) DO NOTHING;
