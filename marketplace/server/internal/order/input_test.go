package order

import (
	"context"
	"errors"
	"testing"
)

// TestPurchaseFingerprintUsesCanonicalOffers verifies P-04. Reordering the same
// offers preserves the request fingerprint, while changing a price changes it.
func TestPurchaseFingerprintUsesCanonicalOffers(t *testing.T) {
	// Prepare two offers with their confirmed prices.
	first := PurchaseLine{Selection: Selection{OfferID: 1, Quantity: 1}, PriceCents: new(int64(899))}
	second := PurchaseLine{Selection: Selection{OfferID: 2, Quantity: 1}, PriceCents: new(int64(1099))}

	// Normalize the request in different orders, then with one edited price.
	_, original, err := normalizePurchase([]PurchaseLine{first, second}, "success")
	_, reordered, reorderErr := normalizePurchase([]PurchaseLine{second, first}, "success")
	second.PriceCents = new(int64(1199))
	_, changed, changeErr := normalizePurchase([]PurchaseLine{first, second}, "success")

	// Only the changed price represents a new payload.
	if err != nil || reorderErr != nil || changeErr != nil {
		t.Fatal("valid purchase data was rejected")
	}
	if original != reordered || original == changed {
		t.Fatal("fingerprint does not match the confirmed offers and prices")
	}
}

// TestQuoteRejectsInvalidSelections verifies P-02 by rejecting duplicate offers,
// unknown quantities and nonpositive IDs before reading PostgreSQL.
func TestQuoteRejectsInvalidSelections(t *testing.T) {
	oversizeCart := make([]Selection, maxSelections+1)
	for index := range oversizeCart {
		oversizeCart[index] = Selection{OfferID: int64(index + 1), Quantity: 1}
	}
	// Set up malformed selections with a distinct scenario for each rule.
	cases := map[string][]Selection{
		"duplicate offer": {{OfferID: 2, Quantity: 1}, {OfferID: 2, Quantity: 1}},
		"quantity two":    {{OfferID: 2, Quantity: 2}},
		"zero offer id":   {{OfferID: 0, Quantity: 1}},
		"oversize cart":   oversizeCart,
	}
	for name, selections := range cases {
		t.Run(name, func(t *testing.T) {
			// Validate the incoming quote and check the domain error.
			if err := validateSelections(selections); !errors.Is(err, ErrInvalidRequest) {
				t.Fatalf("validation error = %v, want invalid request", err)
			}
		})
	}
}

func TestPlaceRejectsInvalidInputBeforeOpeningATransaction(t *testing.T) {
	ctx := context.Background()
	tooLarge := make([]PurchaseLine, maxSelections+1)
	price := int64(899)
	for _, lines := range [][]PurchaseLine{
		nil,
		tooLarge,
		{{Selection: Selection{OfferID: 7, Quantity: 1}}},
		{{Selection: Selection{OfferID: 7, Quantity: 2}, PriceCents: &price}},
	} {
		if _, _, err := Place(ctx, nil, 9, "test-request", lines, "success"); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("Place returned %v; want invalid request before database access", err)
		}
	}
}
