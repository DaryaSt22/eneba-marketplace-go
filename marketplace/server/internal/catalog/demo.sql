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

-- Create the additional demo games, offers, and stock from one collection of facts.
-- PostgreSQL's statement snapshot exposes new rows through RETURNING and existing rows through the tables.
WITH additional_games (slug, title, description, platform, region, seller_slug, price_cents) AS (
    VALUES
        ('aurora-relay', 'Aurora Relay', 'Reconnect arctic radio stations beneath a changing night sky.', 'Steam', 'Global', 'harbor-games', 1199),
        ('brass-meridian', 'Brass Meridian', 'Pilot a brass airship between trading posts at the edge of a storm.', 'GOG', 'Global', 'north-shore-keys', 1599),
        ('canyon-signal', 'Canyon Signal', 'Trace a scattered radio message through a maze of desert canyons.', 'Epic Games', 'Global', 'harbor-games', 999),
        ('clockwork-fen', 'Clockwork Fen', 'Repair a hidden network of machines while crossing a misty wetland.', 'Steam', 'Global', 'north-shore-keys', 1399),
        ('copper-dunes', 'Copper Dunes', 'Recover lost maps from shifting dunes and submerged desert ruins.', 'GOG', 'Global', 'harbor-games', 1099),
        ('drift-observatory', 'Drift Observatory', 'Restore a drifting observatory and listen for signals from deep space.', 'Epic Games', 'Global', 'north-shore-keys', 1899),
        ('frostline-courier', 'Frostline Courier', 'Deliver essential supplies along a changing winter mountain route.', 'Steam', 'Global', 'harbor-games', 1299),
        ('glasswood-trail', 'Glasswood Trail', 'Follow the lights through a forest whose branches turn to glass at night.', 'GOG', 'Global', 'north-shore-keys', 899),
        ('hollow-voltage', 'Hollow Voltage', 'Restore power to an underground station before its tunnels go dark.', 'Epic Games', 'Global', 'harbor-games', 1799),
        ('inkstone-isles', 'Inkstone Isles', 'Navigate dark island channels using hand-drawn maps and tides.', 'Steam', 'Global', 'north-shore-keys', 1499),
        ('lantern-transit', 'Lantern Transit', 'Keep the last lantern train running through a city after midnight.', 'GOG', 'Global', 'harbor-games', 799),
        ('mossbound-ruins', 'Mossbound Ruins', 'Read carved signs and rebuild paths through a forgotten forest city.', 'Epic Games', 'Global', 'north-shore-keys', 1699),
        ('neon-switchyard', 'Neon Switchyard', 'Route freight trains through a crowded neon rail yard.', 'Steam', 'Global', 'harbor-games', 1599),
        ('quartz-colony', 'Quartz Colony', 'Build and resupply a research colony set among lunar quartz fields.', 'GOG', 'Global', 'north-shore-keys', 2299),
        ('red-mesa-archive', 'Red Mesa Archive', 'Recover records from an archive carved into red cliffs.', 'Epic Games', 'Global', 'harbor-games', 1199),
        ('sable-skyway', 'Sable Skyway', 'Glide between cliffside settlements above a sea of clouds.', 'Steam', 'Global', 'north-shore-keys', 1999),
        ('velvet-monsoon', 'Velvet Monsoon', 'Explore a flooded palace and reopen its waterways before the rains return.', 'GOG', 'Global', 'harbor-games', 1399),
        ('windmill-protocol', 'Windmill Protocol', 'Balance a remote microgrid of wind turbines during unpredictable weather.', 'Epic Games', 'Global', 'north-shore-keys', 2199)
),
created_products AS (
    INSERT INTO products (slug, title, description, platform, region)
    SELECT slug, title, description, platform, region
    FROM additional_games
    ORDER BY title
    ON CONFLICT (slug) DO NOTHING
    RETURNING id, slug
),
demo_products AS (
    SELECT id, slug FROM created_products
    UNION ALL
    SELECT product.id, product.slug
    FROM products AS product
    JOIN additional_games AS game ON game.slug = product.slug
),
created_offers AS (
    INSERT INTO offers (product_id, seller_id, price_cents)
    SELECT product.id, seller.id, game.price_cents
    FROM additional_games AS game
    JOIN demo_products AS product ON product.slug = game.slug
    JOIN sellers AS seller ON seller.slug = game.seller_slug
    ON CONFLICT (product_id, seller_id) DO NOTHING
    RETURNING id, product_id, seller_id
),
demo_offers AS (
    SELECT id, product_id, seller_id FROM created_offers
    UNION ALL
    SELECT offer.id, offer.product_id, offer.seller_id
    FROM additional_games AS game
    JOIN demo_products AS product ON product.slug = game.slug
    JOIN sellers AS seller ON seller.slug = game.seller_slug
    JOIN offers AS offer ON offer.product_id = product.id AND offer.seller_id = seller.id
)
INSERT INTO digital_keys (offer_id, code)
SELECT offer.id, format('DEMO-%s-%s-%s', product.slug, seller.slug, stock.number)
FROM demo_offers AS offer
JOIN demo_products AS product ON product.id = offer.product_id
JOIN sellers AS seller ON seller.id = offer.seller_id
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
