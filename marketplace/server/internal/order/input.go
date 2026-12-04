// Package order prices selections and commits purchases against PostgreSQL.
package order

import (
	"cmp"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"slices"
)

var (
	// ErrInvalidRequest means the selection or payment request is incomplete or invalid.
	ErrInvalidRequest = errors.New("invalid purchase request")
	// ErrPriceChanged means a confirmed price differs from the current offer.
	ErrPriceChanged = errors.New("offer price changed")
	// ErrOfferUnavailable means an offer is missing, inactive, or out of stock.
	ErrOfferUnavailable = errors.New("offer unavailable")
	// ErrIdempotencyConflict means the request key already belongs to different input.
	ErrIdempotencyConflict = errors.New("idempotency key conflict")
	// ErrPaymentDeclined means the simulated payment failed without placing an order.
	ErrPaymentDeclined = errors.New("payment declined")
)

const (
	currency      = "EUR"
	maxSelections = 30
	maxPriceCents = ((1 << 53) - 1) / maxSelections
)

// Selection identifies one seller offer and the requested quantity.
type Selection struct {
	OfferID  int64 `json:"offerId"`
	Quantity int   `json:"quantity"`
}

// PurchaseLine contains the selection and the price the buyer confirmed.
type PurchaseLine struct {
	Selection
	PriceCents *int64 `json:"priceCents"`
}

// validateSelections rejects invalid quantities, duplicate IDs, and oversize carts.
func validateSelections(selections []Selection) error {
	if len(selections) > maxSelections {
		return ErrInvalidRequest
	}
	seen := make(map[int64]bool, len(selections))
	for _, selection := range selections {
		if selection.OfferID < 1 || selection.Quantity != 1 || seen[selection.OfferID] {
			return ErrInvalidRequest
		}
		seen[selection.OfferID] = true
	}
	return nil
}

// normalizePurchase validates the request and fingerprints it in offer ID order.
// The returned lines are a sorted copy and can be locked in that same order.
func normalizePurchase(lines []PurchaseLine, payment string) ([]PurchaseLine, [32]byte, error) {
	var empty [32]byte
	if len(lines) == 0 || len(lines) > maxSelections || (payment != "success" && payment != "declined") {
		return nil, empty, ErrInvalidRequest
	}
	selections := make([]Selection, len(lines))
	for i, line := range lines {
		if line.PriceCents == nil || *line.PriceCents < 0 || *line.PriceCents > maxPriceCents {
			return nil, empty, ErrInvalidRequest
		}
		selections[i] = line.Selection
	}
	if err := validateSelections(selections); err != nil {
		return nil, empty, err
	}

	// Fixed-width IDs and prices, in a stable order, make retries deterministic.
	ordered := slices.Clone(lines)
	slices.SortFunc(ordered, func(a, b PurchaseLine) int { return cmp.Compare(a.OfferID, b.OfferID) })
	data := append([]byte(payment), 0)
	for _, line := range ordered {
		data = binary.BigEndian.AppendUint64(data, uint64(line.OfferID))
		data = binary.BigEndian.AppendUint64(data, uint64(*line.PriceCents))
	}
	return ordered, sha256.Sum256(data), nil
}
