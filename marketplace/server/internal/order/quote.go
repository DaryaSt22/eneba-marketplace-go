package order

import (
	"context"
	"database/sql"
)

// QuoteLine describes a requested seller offer with current price and stock.
type QuoteLine struct {
	Selection
	ProductSlug string `json:"productSlug"`
	Title       string `json:"title"`
	Platform    string `json:"platform"`
	Region      string `json:"region"`
	SellerName  string `json:"sellerName"`
	PriceCents  *int64 `json:"priceCents"`
	Available   bool   `json:"available"`
}

// Quote contains one response line per selection and the available subtotal.
type Quote struct {
	Items      []QuoteLine `json:"items"`
	TotalCents int64       `json:"totalCents"`
	Currency   string      `json:"currency"`
}

// PriceCart calculates the server subtotal from one PostgreSQL snapshot.
// Unknown offers remain identifiable in the response so they can be removed.
func PriceCart(ctx context.Context, database *sql.DB, selections []Selection) (Quote, error) {
	var quote Quote
	if err := validateSelections(selections); err != nil {
		return quote, err
	}
	quote.Currency = currency
	quote.Items = make([]QuoteLine, len(selections))
	if len(selections) == 0 {
		return quote, nil
	}

	// Match database rows to input positions, preserving the order of the cart.
	ids := make([]int64, len(selections))
	positions := make(map[int64]int, len(selections))
	for i, selection := range selections {
		ids[i] = selection.OfferID
		positions[selection.OfferID] = i
		quote.Items[i].Selection = selection
	}
	rows, err := database.QueryContext(ctx, `
		SELECT offer.id, product.slug, product.title, product.platform,
			product.region, seller.name, offer.price_cents,
			offer.active AND EXISTS (
				SELECT 1 FROM digital_keys AS key
				WHERE key.offer_id = offer.id AND key.issued_at IS NULL
			)
		FROM offers AS offer
		JOIN products AS product ON product.id = offer.product_id
		JOIN sellers AS seller ON seller.id = offer.seller_id
		WHERE offer.id = ANY($1)
	`, ids)
	if err != nil {
		return Quote{}, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		line := QuoteLine{Selection: Selection{Quantity: 1}}
		err = rows.Scan(&line.OfferID, &line.ProductSlug, &line.Title, &line.Platform,
			&line.Region, &line.SellerName, &line.PriceCents, &line.Available)
		if err != nil {
			return Quote{}, err
		}
		quote.Items[positions[line.OfferID]] = line
		if line.Available {
			if *line.PriceCents > maxPriceCents {
				return Quote{}, ErrInvalidRequest
			}
			quote.TotalCents += *line.PriceCents
		}
	}
	return quote, rows.Err()
}
