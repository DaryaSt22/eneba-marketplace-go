-- Serialize the seed until the transaction commits or rolls back.
SELECT pg_advisory_xact_lock(hashtextextended('marketplace:seed-demo', 0));

INSERT INTO products (slug, title, description, platform, region)
VALUES
    ('crystal-harbor', 'Crystal Harbor', 'A fictional puzzle game.', 'Steam', 'EU'),
    ('lunar-circuit', 'Lunar Circuit', 'Race across the moon in a fictional arcade tournament.', 'GOG', 'NA'),
    ('echo-summit', 'Echo Summit', 'Explore an abandoned mountaintop research station.', 'Steam', 'NA'),
    ('paper-orbit', 'Paper Orbit', 'Build a fleet from folded paper and explore a miniature galaxy.', 'GOG', 'EU'),
    ('ember-atlas', 'Ember Atlas', 'Chart a world of volcanic islands and forgotten ruins.', 'Steam', 'EU'),
    ('tidal-vault', 'Tidal Vault', 'Solve puzzles in a vault revealed by the receding tide.', 'GOG', 'NA')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO sellers (slug, name)
VALUES ('harbor-games', 'Harbor Games'), ('north-shore-keys', 'North Shore Keys')
ON CONFLICT (slug) DO NOTHING;

WITH demo_offers (product_slug, seller_slug, price_cents) AS (
    VALUES
        ('crystal-harbor', 'harbor-games', 899),
        ('crystal-harbor', 'north-shore-keys', 1099),
        ('lunar-circuit', 'north-shore-keys', 799),
        ('echo-summit', 'harbor-games', 1299),
        ('paper-orbit', 'north-shore-keys', 599),
        ('ember-atlas', 'harbor-games', 1499),
        ('tidal-vault', 'north-shore-keys', 949)
)
INSERT INTO offers (product_id, seller_id, price_cents)
SELECT products.id, sellers.id, demo_offers.price_cents
FROM demo_offers
JOIN products ON products.slug = demo_offers.product_slug
JOIN sellers ON sellers.slug = demo_offers.seller_slug
ON CONFLICT (product_id, seller_id) DO NOTHING;

-- Leave Lunar Circuit visible with an offer and no stock.
WITH stocked_offers (product_slug, seller_slug) AS (
    VALUES
        ('crystal-harbor', 'harbor-games'),
        ('crystal-harbor', 'north-shore-keys'),
        ('echo-summit', 'harbor-games'),
        ('paper-orbit', 'north-shore-keys'),
        ('ember-atlas', 'harbor-games'),
        ('tidal-vault', 'north-shore-keys')
)
INSERT INTO digital_keys (offer_id, code)
SELECT offers.id, format('DEMO-%s-%s-%s', products.slug, sellers.slug, stock.number)
FROM stocked_offers
JOIN products ON products.slug = stocked_offers.product_slug
JOIN sellers ON sellers.slug = stocked_offers.seller_slug
JOIN offers ON offers.product_id = products.id AND offers.seller_id = sellers.id
CROSS JOIN generate_series(1, 3) AS stock(number)
ON CONFLICT (code) DO NOTHING;

INSERT INTO featured_products (product_id, position)
SELECT products.id, selection.position
FROM (VALUES ('lunar-circuit', 1), ('crystal-harbor', 2), ('paper-orbit', 3)) AS selection (slug, position)
JOIN products ON products.slug = selection.slug
ON CONFLICT DO NOTHING;

INSERT INTO campaigns (code, headline, body, image_url, cta_label, cta_href, active)
VALUES (
    'welcome',
    'Find your next game.',
    'Discover PC games and compare offers from different sellers.',
    '/assets/keyharbor-hero.jpg',
    'Browse games',
    '/store',
    TRUE
)
ON CONFLICT DO NOTHING;

INSERT INTO promotions (product_id, position)
SELECT products.id, selection.position
FROM (VALUES ('echo-summit', 1), ('crystal-harbor', 2), ('ember-atlas', 3)) AS selection (slug, position)
JOIN products ON products.slug = selection.slug
ON CONFLICT DO NOTHING;
