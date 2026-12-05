package order

import (
	"context"
	"database/sql"
	"time"
)

// Summary identifies an order and shows its paid total and creation date.
type Summary struct {
	ID         int64     `json:"id"`
	TotalCents int64     `json:"totalCents"`
	Currency   string    `json:"currency"`
	CreatedAt  time.Time `json:"createdAt"`
}

// PurchasedLine shows the immutable checkout snapshot and its issued demo key.
type PurchasedLine struct {
	Selection
	Title      string `json:"title"`
	Platform   string `json:"platform"`
	Region     string `json:"region"`
	SellerName string `json:"sellerName"`
	PriceCents int64  `json:"priceCents"`
	Key        string `json:"key"`
}

// Detail contains an owner's order together with its issued keys.
type Detail struct {
	Summary
	Items []PurchasedLine `json:"items"`
}

// List returns summaries for userID from newest to oldest without reading keys.
func List(ctx context.Context, database *sql.DB, userID int64) ([]Summary, error) {
	rows, err := database.QueryContext(ctx, `
		SELECT id, total_cents, created_at FROM orders
		WHERE user_id = $1 ORDER BY created_at DESC, id DESC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	items := make([]Summary, 0)
	for rows.Next() {
		summary := Summary{Currency: currency}
		if err := rows.Scan(&summary.ID, &summary.TotalCents, &summary.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, summary)
	}
	return items, rows.Err()
}

// Read loads the requested order only if it belongs to userID.
// It returns sql.ErrNoRows for missing and foreign orders.
func Read(ctx context.Context, database *sql.DB, userID, orderID int64) (Detail, error) {
	detail := Detail{Summary: Summary{Currency: currency}, Items: make([]PurchasedLine, 0)}
	err := database.QueryRowContext(ctx, `
		SELECT id, total_cents, created_at FROM orders WHERE user_id = $1 AND id = $2
	`, userID, orderID).Scan(&detail.ID, &detail.TotalCents, &detail.CreatedAt)
	if err != nil {
		return Detail{}, err
	}

	// Join ownership again before reading any key from the purchased lines.
	rows, err := database.QueryContext(ctx, `
		SELECT item.offer_id, item.quantity, item.product_title, item.platform,
			item.region, item.seller_name, item.price_cents, key.code
		FROM order_items AS item
		JOIN orders AS purchase ON purchase.id = item.order_id
		JOIN digital_keys AS key ON key.id = item.digital_key_id
		WHERE purchase.user_id = $1 AND purchase.id = $2
		ORDER BY item.offer_id
	`, userID, orderID)
	if err != nil {
		return Detail{}, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var line PurchasedLine
		if err := rows.Scan(&line.OfferID, &line.Quantity, &line.Title, &line.Platform,
			&line.Region, &line.SellerName, &line.PriceCents, &line.Key); err != nil {
			return Detail{}, err
		}
		detail.Items = append(detail.Items, line)
	}
	return detail, rows.Err()
}
