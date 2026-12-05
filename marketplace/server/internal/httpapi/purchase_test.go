package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestPurchaseRejectsForeignOrigin verifies P-01 and P-05 by blocking writes
// from another browser origin before consulting session or account data.
func TestPurchaseRejectsForeignOrigin(t *testing.T) {
	// Issue a browser-style checkout request from another origin.
	handler := NewHandler(nil, http.Dir(t.TempDir()))
	request := httptest.NewRequest(http.MethodPost, "http://example.test/api/v1/checkout", nil)
	request.Header.Set("Origin", "https://another.test")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	// The endpoint must reject the source before accessing any purchase data.
	if response.Code != http.StatusForbidden {
		t.Fatalf("checkout status = %d, want 403", response.Code)
	}
}

// TestCheckoutRequiresSession verifies P-01 by denying anonymous confirmation.
func TestCheckoutRequiresSession(t *testing.T) {
	// Submit a checkout request without a session cookie.
	handler := NewHandler(nil, http.Dir(t.TempDir()))
	request := httptest.NewRequest(http.MethodPost, "/api/v1/checkout", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	// Authentication must be checked before processing the cart.
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("checkout status = %d, want 401", response.Code)
	}
}

// TestLogoutExpiresSecureCookie verifies P-01 behind Render's TLS termination.
func TestLogoutExpiresSecureCookie(t *testing.T) {
	// Configure the Render HTTPS origin while simulating its plain HTTP upstream.
	t.Setenv("RENDER_EXTERNAL_URL", "https://store.example.test")
	handler := NewHandler(nil, http.Dir(t.TempDir()))
	request := httptest.NewRequest(http.MethodPost, "http://store.example.test/api/v1/auth/logout", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	// Logout remains safe for an absent session and expires the HTTPS cookie.
	result := response.Result()
	t.Cleanup(func() { _ = result.Body.Close() })
	if result.StatusCode != http.StatusNoContent {
		t.Fatalf("logout status = %d, want 204", result.StatusCode)
	}
	cookies := result.Cookies()
	if len(cookies) != 1 || cookies[0].Name != "marketplace_session" ||
		!cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].MaxAge >= 0 {
		t.Fatal("logout did not expire an HttpOnly Secure session cookie")
	}
}
