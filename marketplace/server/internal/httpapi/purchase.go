package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"marketplace/internal/order"
)

const purchaseTimeout = 12 * time.Second
const purchaseBodyLimit = 16 * 1024

var idempotencyKeyPattern = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// purchaseHandlers connects the purchase and account operations to HTTP.
type purchaseHandlers struct {
	database *sql.DB
	auth     *authentication
}

// registerPurchaseRoutes installs the account, cart, checkout and history API.
// Production HTTPS is identified through the configured public service origin.
func registerPurchaseRoutes(router *http.ServeMux, database *sql.DB) {
	origin := os.Getenv("MARKETPLACE_PUBLIC_ORIGIN")
	if origin == "" {
		origin = os.Getenv("RENDER_EXTERNAL_URL")
	}
	origin = strings.TrimRight(origin, "/")
	protection := http.NewCrossOriginProtection()
	secureCookies := strings.HasPrefix(origin, "https://")
	if secureCookies {
		// Browser metadata normally suffices. The configured origin also covers older clients behind the proxy.
		_ = protection.AddTrustedOrigin(origin)
	}
	protection.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writePurchaseError(w, http.StatusForbidden, "forbidden_origin", "Request origin is not allowed.")
	}))
	auth := newAuthentication(database, secureCookies)
	purchase := purchaseHandlers{database: database, auth: auth}

	for _, route := range []struct {
		pattern string
		handle  http.HandlerFunc
	}{
		{"POST /api/v1/auth/register", auth.register},
		{"POST /api/v1/auth/login", auth.login},
		{"POST /api/v1/auth/logout", auth.logout},
		{"GET /api/v1/auth/me", auth.currentUser},
		{"POST /api/v1/cart/quote", purchase.quote},
		{"POST /api/v1/checkout", purchase.checkout},
		{"GET /api/v1/orders", purchase.listOrders},
		{"GET /api/v1/orders/{id}", purchase.readOrder},
	} {
		handler := protection.Handler(route.handle)
		router.HandleFunc(route.pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			handler.ServeHTTP(w, r)
		})
	}
}

// quote reads current prices and stock for the submitted cart, including guests.
func (p purchaseHandlers) quote(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Items []order.Selection `json:"items"`
	}
	if !decodePurchaseJSON(w, r, &request) {
		return
	}
	if request.Items == nil {
		writeInvalidPurchaseRequest(w)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), purchaseTimeout)
	defer cancel()
	quote, err := order.PriceCart(ctx, p.database, request.Items)
	if err != nil {
		writeOrderError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, quote)
}

// checkout authenticates the buyer and submits the confirmed cart as one purchase.
func (p purchaseHandlers) checkout(w http.ResponseWriter, r *http.Request) {
	user, ok := p.auth.requireUser(w, r)
	if !ok {
		return
	}
	requestKey := r.Header.Get("Idempotency-Key")
	if !idempotencyKeyPattern.MatchString(requestKey) {
		writeInvalidPurchaseRequest(w)
		return
	}
	var request struct {
		Items   []order.PurchaseLine `json:"items"`
		Payment string               `json:"payment"`
	}
	if !decodePurchaseJSON(w, r, &request) {
		return
	}

	// Report a replay as success and reserve Created for a new committed purchase.
	ctx, cancel := context.WithTimeout(r.Context(), purchaseTimeout)
	defer cancel()
	id, replay, err := order.Place(ctx, p.database, user.ID, requestKey, request.Items, request.Payment)
	if err != nil {
		writeOrderError(w, err)
		return
	}
	status := http.StatusCreated
	if replay {
		status = http.StatusOK
	}
	writeJSON(w, status, map[string]int64{"orderId": id})
}

// listOrders returns purchase summaries for the current account.
func (p purchaseHandlers) listOrders(w http.ResponseWriter, r *http.Request) {
	user, ok := p.auth.requireUser(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), purchaseTimeout)
	defer cancel()
	items, err := order.List(ctx, p.database, user.ID)
	if err != nil {
		purchaseUnavailable(w)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]order.Summary{"items": items})
}

// readOrder returns the requested purchase and its keys only to its owner.
func (p purchaseHandlers) readOrder(w http.ResponseWriter, r *http.Request) {
	user, ok := p.auth.requireUser(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		writeOrderError(w, sql.ErrNoRows)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), purchaseTimeout)
	defer cancel()
	detail, err := order.Read(ctx, p.database, user.ID, id)
	if err != nil {
		writeOrderError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

// decodePurchaseJSON accepts exactly one bounded JSON payload and writes 400 otherwise.
func decodePurchaseJSON(w http.ResponseWriter, r *http.Request, destination any) bool {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeInvalidPurchaseRequest(w)
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, purchaseBodyLimit))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil || !errors.Is(decoder.Decode(new(any)), io.EOF) {
		writeInvalidPurchaseRequest(w)
		return false
	}
	return true
}

// writeOrderError translates safe business outcomes without revealing database details.
func writeOrderError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, order.ErrInvalidRequest):
		writeInvalidPurchaseRequest(w)
	case errors.Is(err, order.ErrPriceChanged):
		writePurchaseError(w, http.StatusConflict, "price_changed", "An offer price changed. Review your cart and try again.")
	case errors.Is(err, order.ErrOfferUnavailable):
		writePurchaseError(w, http.StatusConflict, "offer_unavailable", "An offer is no longer available.")
	case errors.Is(err, order.ErrIdempotencyConflict):
		writePurchaseError(w, http.StatusConflict, "idempotency_conflict", "This purchase attempt was used with different selections.")
	case errors.Is(err, order.ErrPaymentDeclined):
		writePurchaseError(w, http.StatusUnprocessableEntity, "payment_declined", "The simulated payment was declined.")
	case errors.Is(err, sql.ErrNoRows):
		writePurchaseError(w, http.StatusNotFound, "order_not_found", "Order not found.")
	default:
		purchaseUnavailable(w)
	}
}

// writeInvalidPurchaseRequest sends a generic form validation response.
func writeInvalidPurchaseRequest(w http.ResponseWriter) {
	writePurchaseError(w, http.StatusBadRequest, "invalid_request", "Check the supplied information.")
}

// purchaseUnavailable sends a temporary failure without including private data.
func purchaseUnavailable(w http.ResponseWriter) {
	writePurchaseError(w, http.StatusServiceUnavailable, "purchase_unavailable", "Please try again shortly.")
}

// writePurchaseError sends a stable machine code and a display-safe message.
func writePurchaseError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{"code": code, "message": message})
}
