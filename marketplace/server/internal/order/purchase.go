package order

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
)

// Place purchases the selected offers or returns an already committed order.
// A replay is recognized before any price or stock check. All changes to the
// order, purchased snapshots, and issued keys commit in one transaction.
func Place(ctx context.Context, database *sql.DB, userID int64, requestKey string, lines []PurchaseLine, payment string) (int64, bool, error) {
	ordered, fingerprint, err := normalizePurchase(lines, payment)
	if err != nil {
		return 0, false, err
	}
	tx, err := database.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return 0, false, err
	}
	defer func() { _ = tx.Rollback() }()

	// A conflicting insertion waits for its transaction to commit or roll back.
	var orderID int64
	err = tx.QueryRowContext(ctx, `
		INSERT INTO orders (user_id, idempotency_key, request_hash)
		VALUES ($1, $2, $3)
		ON CONFLICT (user_id, idempotency_key) DO NOTHING
		RETURNING id
	`, userID, requestKey, fingerprint[:]).Scan(&orderID)
	if errors.Is(err, sql.ErrNoRows) {
		previousID, replayErr := replayPurchase(ctx, tx, userID, requestKey, fingerprint)
		return previousID, true, replayErr
	}
	if err != nil {
		return 0, false, err
	}

	// Lock offers in sorted order and issue one key per selected line.
	var total int64
	for _, line := range ordered {
		if err := issueOffer(ctx, tx, orderID, line); err != nil {
			return 0, false, err
		}
		total += *line.PriceCents
	}
	if payment == "declined" {
		return 0, false, ErrPaymentDeclined
	}

	// Persist the confirmed total before the purchase becomes visible.
	if _, err := tx.ExecContext(ctx, "UPDATE orders SET total_cents = $2 WHERE id = $1", orderID, total); err != nil {
		return 0, false, err
	}
	if err := tx.Commit(); err != nil {
		return 0, false, err
	}
	return orderID, false, nil
}

// replayPurchase reads the winning row in a fresh READ COMMITTED statement.
func replayPurchase(ctx context.Context, tx *sql.Tx, userID int64, requestKey string, fingerprint [32]byte) (int64, error) {
	var orderID int64
	var savedFingerprint []byte
	err := tx.QueryRowContext(ctx, `
		SELECT id, request_hash FROM orders WHERE user_id = $1 AND idempotency_key = $2
	`, userID, requestKey).Scan(&orderID, &savedFingerprint)
	if err != nil {
		return 0, err
	}
	if !bytes.Equal(savedFingerprint, fingerprint[:]) {
		return 0, ErrIdempotencyConflict
	}
	return orderID, nil
}

// issueOffer validates the locked offer and associates one available key with
// its saved order line. Both writes use the caller's purchase transaction.
func issueOffer(ctx context.Context, tx *sql.Tx, orderID int64, line PurchaseLine) error {
	var price int64
	var available bool
	var title, platform, region, seller string
	err := tx.QueryRowContext(ctx, `
		SELECT offer.price_cents, offer.active, product.title, product.platform, product.region, seller.name
		FROM offers AS offer
		JOIN products AS product ON product.id = offer.product_id
		JOIN sellers AS seller ON seller.id = offer.seller_id
		WHERE offer.id = $1
		FOR UPDATE OF offer
	`, line.OfferID).Scan(&price, &available, &title, &platform, &region, &seller)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !available) {
		return ErrOfferUnavailable
	}
	if err != nil {
		return err
	}
	if price != *line.PriceCents {
		return ErrPriceChanged
	}

	// The offer lock makes a second buyer wait for the first stock decision.
	var keyID int64
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM digital_keys
		WHERE offer_id = $1 AND issued_at IS NULL
		ORDER BY id LIMIT 1 FOR UPDATE
	`, line.OfferID).Scan(&keyID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrOfferUnavailable
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE digital_keys SET issued_at = now() WHERE id = $1", keyID); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO order_items (order_id, offer_id, digital_key_id, quantity, price_cents,
			product_title, platform, region, seller_name)
		VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8)
	`, orderID, line.OfferID, keyID, price, title, platform, region, seller)
	return err
}
