package httpapi

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

// TestAuthenticationAttemptsBoundStorage verifies P-05 abuse controls.
func TestAuthenticationAttemptsBoundStorage(t *testing.T) {
	// Present more distinct account identifiers than the limiter retains.
	auth := newAuthentication(nil, false)
	for client := 0; client < 4097; client++ {
		request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
		auth.allowAttempt(request, fmt.Sprintf("shopper-%d@example.test", client))
	}

	// Account state must remain bounded even under identifier churn.
	if len(auth.attempts.clients) > 4096 {
		t.Fatalf("authentication buckets = %d, want at most 4096", len(auth.attempts.clients))
	}
}

// TestAuthenticationAttemptsEvictExpiredClients verifies P-05 limiter recovery.
func TestAuthenticationAttemptsEvictExpiredClients(t *testing.T) {
	// Fill the limiter and make one retained entry old enough to expire.
	auth := newAuthentication(nil, false)
	for client := 0; client < 4096; client++ {
		request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
		auth.allowAttempt(request, fmt.Sprintf("shopper-%d@example.test", client))
	}
	for client, window := range auth.attempts.clients {
		window.start = time.Now().Add(-2 * authAttemptWindow)
		auth.attempts.clients[client] = window
		break
	}

	// A new client may use the expired slot without growing retained state.
	request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	if !auth.allowAttempt(request, "new-shopper@example.test") {
		t.Fatal("new authentication client was rejected despite an expired slot")
	}
	if len(auth.attempts.clients) > 4096 {
		t.Fatalf("authentication buckets = %d, want at most 4096", len(auth.attempts.clients))
	}
}

// TestAuthenticationAttemptsRenewKnownAccountAfterExpiry verifies P-05 limiter recovery.
func TestAuthenticationAttemptsRenewKnownAccountAfterExpiry(t *testing.T) {
	auth := newAuthentication(nil, false)
	const email = "returning@example.test"
	const bucket = "account:" + email
	expired := time.Now().Add(-2 * authAttemptWindow)
	auth.attempts.clients[bucket] = attemptWindow{start: expired, count: authAttemptLimit}
	request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	if !auth.allowAttempt(request, email) {
		t.Fatal("an existing account remained blocked after its attempt window expired")
	}
	window := auth.attempts.clients[bucket]
	if window.count != 1 || !window.start.After(expired) {
		t.Fatalf("new attempt window = %+v; want a fresh window with one attempt", window)
	}
}

// TestAuthenticationAttemptsSeparateAccountsBehindOneProxy verifies P-05 deployment behavior.
func TestAuthenticationAttemptsSeparateAccountsBehindOneProxy(t *testing.T) {
	// Exhaust one account from the same direct peer used by all proxied requests.
	auth := newAuthentication(nil, false)
	for attempt := 0; attempt < authAttemptLimit; attempt++ {
		request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
		request.RemoteAddr = "192.0.2.10:443"
		if !auth.allowAttempt(request, "first@example.test") {
			t.Fatalf("first account was rejected on attempt %d", attempt+1)
		}
	}
	blocked := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	blocked.RemoteAddr = "192.0.2.10:443"
	if auth.allowAttempt(blocked, "first@example.test") {
		t.Fatal("exhausted account received another password attempt")
	}

	// Another account behind that peer retains its own attempt budget.
	independent := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	independent.RemoteAddr = "192.0.2.10:443"
	if !auth.allowAttempt(independent, "second@example.test") {
		t.Fatal("one account exhausted another account behind the same proxy")
	}
}

// TestAuthenticationAttemptsNormalizeAccountIdentity verifies P-05 limiter consistency.
func TestAuthenticationAttemptsNormalizeAccountIdentity(t *testing.T) {
	// Spend one account's budget through case and whitespace variants.
	auth := newAuthentication(nil, false)
	for attempt := 0; attempt < authAttemptLimit; attempt++ {
		email := "SHOPPER@example.test"
		if attempt%2 == 0 {
			email = "  shopper@EXAMPLE.TEST "
		}
		if !auth.allowAttempt(httptest.NewRequest("POST", "/api/v1/auth/login", nil), email) {
			t.Fatalf("email variant was rejected on attempt %d", attempt+1)
		}
	}

	// Canonical spelling must observe the same exhausted budget.
	if auth.allowAttempt(
		httptest.NewRequest("POST", "/api/v1/auth/login", nil),
		"shopper@example.test",
	) {
		t.Fatal("email variants did not share one authentication budget")
	}
}

// TestAuthenticationAttemptsIgnoreForwardedAddress verifies P-05 proxy input handling.
func TestAuthenticationAttemptsIgnoreForwardedAddress(t *testing.T) {
	// Exhaust a malformed identity while changing the client-supplied forwarding header.
	auth := newAuthentication(nil, false)
	for attempt := 0; attempt < authAttemptLimit; attempt++ {
		request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
		request.RemoteAddr = "198.51.100.10:443"
		request.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", attempt))
		if !auth.allowAttempt(request, "malformed") {
			t.Fatalf("fallback bucket was rejected on attempt %d", attempt+1)
		}
	}

	// A new forwarding value cannot reset the direct peer's fallback budget.
	request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
	request.RemoteAddr = "198.51.100.10:443"
	request.Header.Set("X-Forwarded-For", "203.0.113.250")
	if auth.allowAttempt(request, "still-malformed") {
		t.Fatal("client-supplied forwarding header reset the fallback budget")
	}
}
