// Package catalog reads the marketplace's product catalog.
package catalog

import (
	"context"
	"database/sql"
	"strings"
)

// Product is the summary returned for a product in the catalog list.
type Product struct {
	ID            int64   `json:"id"`
	Slug          string  `json:"slug"`
	Title         string  `json:"title"`
	Platform      string  `json:"platform"`
	Region        string  `json:"region"`
	CoverURL      *string `json:"coverUrl,omitempty"`
	MinPriceCents *int64  `json:"minPriceCents"`
}

// ProductDetail describes a product and the seller offers available for display.
type ProductDetail struct {
	Product
	Description string  `json:"description"`
	Offers      []Offer `json:"offers"`
}

// Offer identifies a seller's listing and its current price and stock status.
type Offer struct {
	ID         int64  `json:"id"`
	SellerID   int64  `json:"sellerId"`
	SellerName string `json:"sellerName"`
	PriceCents int64  `json:"priceCents"`
	Available  bool   `json:"available"`
}

const offerAvailable = `offer.active AND EXISTS (
	SELECT 1 FROM digital_keys AS key
	WHERE key.offer_id = offer.id AND key.issued_at IS NULL
)`

const productSummarySource = `
	FROM products AS product
	LEFT JOIN LATERAL (
		SELECT MIN(offer.price_cents) AS min_price_cents
		FROM offers AS offer
		WHERE offer.product_id = product.id AND ` + offerAvailable + `
	) AS prices ON TRUE
`

const productSummaries = `
	SELECT product.id, product.slug, product.title, product.platform,
		product.region, product.cover_url, prices.min_price_cents
` + productSummarySource

// The count and the page use the same search match and filter conditions.
const productConditions = `
	CROSS JOIN LATERAL (
		SELECT strpos(lower(product.title), lower($1)) AS match_position,
			CASE WHEN $1 ~ '^[[:alnum:][:space:]]+$'
				AND char_length(regexp_replace($1, '[[:space:]]', '', 'g')) >= 4
				THEN word_similarity(lower($1), lower(product.title))
				ELSE 0::real
			END AS similarity
	) AS search
	WHERE ($1 = '' OR search.match_position > 0 OR search.similarity >= 0.65::real)
		AND ($2 = '' OR lower(product.platform) = lower($2))
		AND ($3 = '' OR lower(product.region) = lower($3))
		AND ($4::bigint IS NULL OR prices.min_price_cents >= $4)
		AND ($5::bigint IS NULL OR prices.min_price_cents <= $5)
`

// ProductFilters filters, sorts, and pages product summaries.
// A nil price bound is absent, while a non-nil zero is a valid bound.
type ProductFilters struct {
	Query         string
	Platform      string
	Region        string
	MinPriceCents *int64
	MaxPriceCents *int64
	Sort          string
	Page          int64
	PageSize      int64
}

// ProductPage contains the requested products and totals for all matches.
type ProductPage struct {
	Items      []Product `json:"items"`
	Total      int64     `json:"total"`
	Page       int64     `json:"page"`
	PageSize   int64     `json:"pageSize"`
	TotalPages int64     `json:"totalPages"`
}

// ListProducts reads a page with ID as the tie-breaker in the requested order.
// The caller supplies a validated, positive page number and page size.
func ListProducts(ctx context.Context, database *sql.DB, filters ProductFilters) (ProductPage, error) {
	page := ProductPage{Items: []Product{}, Page: filters.Page, PageSize: filters.PageSize}
	// PostgreSQL text cannot contain NUL, so this query cannot match any title.
	if strings.ContainsRune(filters.Query, '\x00') {
		return page, nil
	}

	// Count and read from the same snapshot if inventory or prices change concurrently.
	transaction, err := database.BeginTx(ctx, &sql.TxOptions{
		Isolation: sql.LevelRepeatableRead,
		ReadOnly:  true,
	})
	if err != nil {
		return ProductPage{}, err
	}
	defer func() { _ = transaction.Rollback() }()

	args := []any{strings.TrimSpace(filters.Query), filters.Platform, filters.Region, filters.MinPriceCents, filters.MaxPriceCents}
	if err := transaction.QueryRowContext(ctx, "SELECT COUNT(*)"+productSummarySource+productConditions, args...).Scan(&page.Total); err != nil {
		return ProductPage{}, err
	}
	if page.Total > 0 {
		page.TotalPages = (page.Total-1)/page.PageSize + 1
	}

	offset := (page.Page - 1) * page.PageSize
	if offset < page.Total {
		args = append(args, filters.Sort, page.PageSize, offset)
		page.Items, err = readProducts(ctx, transaction, productSummaries+`
			LEFT JOIN featured_products AS featured
				ON featured.product_id = product.id AND $6 = 'popular'
		`+productConditions+`
			ORDER BY featured.position NULLS LAST,
				CASE WHEN $6 IN ('', 'relevance') AND $1 <> '' THEN
					CASE
						WHEN lower(product.title) = lower($1) THEN 0
						WHEN search.match_position = 1 THEN 1
						WHEN search.match_position > 0 THEN 2
						ELSE 3
					END
				END,
				CASE WHEN $6 IN ('', 'relevance') AND $1 <> '' AND search.match_position = 0
					THEN search.similarity
				END DESC NULLS LAST,
				CASE WHEN $6 = 'price_asc' THEN prices.min_price_cents END ASC NULLS LAST,
				CASE WHEN $6 = 'price_desc' THEN prices.min_price_cents END DESC NULLS LAST,
				product.id
			LIMIT $7 OFFSET $8
		`, args...)
		if err != nil {
			return ProductPage{}, err
		}
	}
	if err := transaction.Commit(); err != nil {
		return ProductPage{}, err
	}
	return page, nil
}

// ListBestsellers reads summaries in the configured homepage order within ctx.
func ListBestsellers(ctx context.Context, database *sql.DB) ([]Product, error) {
	return readProducts(ctx, database, productSummaries+`
		JOIN featured_products AS featured ON featured.product_id = product.id
		ORDER BY featured.position
	`)
}

// ListHomepageDeals reads active promotions with available offers in their configured order.
func ListHomepageDeals(ctx context.Context, database *sql.DB) ([]Product, error) {
	return readProducts(ctx, database, productSummaries+`
		JOIN promotions AS promotion ON promotion.product_id = product.id
		WHERE promotion.active AND prices.min_price_cents IS NOT NULL
		ORDER BY promotion.position
	`)
}

// GetProduct reads a product by slug and its offers from one database snapshot.
// It returns sql.ErrNoRows when the slug does not exist.
func GetProduct(ctx context.Context, database *sql.DB, slug string) (ProductDetail, error) {
	// PostgreSQL text cannot contain NUL, so this slug cannot exist.
	if strings.ContainsRune(slug, '\x00') {
		return ProductDetail{}, sql.ErrNoRows
	}

	// Keep the card and stock data consistent if offers change during the read.
	transaction, err := database.BeginTx(ctx, &sql.TxOptions{
		Isolation: sql.LevelRepeatableRead,
		ReadOnly:  true,
	})
	if err != nil {
		return ProductDetail{}, err
	}
	defer func() { _ = transaction.Rollback() }()

	// Resolve the slug before reading the seller offers.
	var product ProductDetail
	err = transaction.QueryRowContext(ctx, `
		SELECT id, slug, title, platform, region, cover_url, description
		FROM products
		WHERE slug = $1
	`, slug).Scan(&product.ID, &product.Slug, &product.Title, &product.Platform,
		&product.Region, &product.CoverURL, &product.Description)
	if err != nil {
		return ProductDetail{}, err
	}
	product.Offers, err = readOffers(ctx, transaction, product.ID)
	if err != nil {
		return ProductDetail{}, err
	}

	// Pick the least expensive available offer from the price-ordered results.
	for _, offer := range product.Offers {
		if offer.Available {
			product.MinPriceCents = &offer.PriceCents
			break
		}
	}
	if err := transaction.Commit(); err != nil {
		return ProductDetail{}, err
	}
	return product, nil
}

type productQueryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// readProducts executes a summary query with its arguments and returns a JSON-ready list.
func readProducts(ctx context.Context, database productQueryer, statement string, args ...any) ([]Product, error) {
	rows, err := database.QueryContext(ctx, statement, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	products := make([]Product, 0)
	for rows.Next() {
		var product Product
		if err := rows.Scan(&product.ID, &product.Slug, &product.Title, &product.Platform,
			&product.Region, &product.CoverURL, &product.MinPriceCents); err != nil {
			return nil, err
		}
		products = append(products, product)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return products, nil
}

// readOffers lists the sellers for productID in ascending price and ID order.
func readOffers(ctx context.Context, transaction *sql.Tx, productID int64) ([]Offer, error) {
	rows, err := transaction.QueryContext(ctx, `
		SELECT offer.id, seller.id, seller.name, offer.price_cents, `+offerAvailable+`
		FROM offers AS offer
		JOIN sellers AS seller ON seller.id = offer.seller_id
		WHERE offer.product_id = $1
		ORDER BY offer.price_cents, offer.id
	`, productID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	offers := make([]Offer, 0)
	for rows.Next() {
		var offer Offer
		if err := rows.Scan(&offer.ID, &offer.SellerID, &offer.SellerName, &offer.PriceCents, &offer.Available); err != nil {
			return nil, err
		}
		offers = append(offers, offer)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return offers, nil
}
