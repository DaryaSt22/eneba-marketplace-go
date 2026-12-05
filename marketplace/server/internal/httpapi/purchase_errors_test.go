package httpapi

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"marketplace/internal/account"
)

const storedSession = "unit-session"
const requestKey = "12345678-9abc-4def-8123-456789abcdef"

func TestPurchaseAPIValidatesInputsAndHidesDatabaseFailures(t *testing.T) {
	failure := errors.New("private database failure")
	for _, test := range []struct {
		name        string
		method      string
		path        string
		body        string
		contentType string
		key         string
		session     bool
		arrange     func(sqlmock.Sqlmock)
		status      int
		code        string
	}{
		{name: "registration body", method: "POST", path: "/api/v1/auth/register", body: "{", contentType: "application/json", status: 400, code: "invalid_request"},
		{name: "registration validation", method: "POST", path: "/api/v1/auth/register", body: `{"email":"invalid","password":"correct-length"}`, contentType: "application/json", status: 400, code: "invalid_request"},
		{name: "registration database", method: "POST", path: "/api/v1/auth/register", body: goodCredentialJSON, contentType: "application/json", arrange: func(mock sqlmock.Sqlmock) {
			mock.ExpectBegin().WillReturnError(failure)
		}, status: 503, code: "purchase_unavailable"},
		{name: "login body", method: "POST", path: "/api/v1/auth/login", body: goodCredentialJSON, contentType: "text/plain", status: 400, code: "invalid_request"},
		{name: "login database", method: "POST", path: "/api/v1/auth/login", body: goodCredentialJSON, contentType: "application/json", arrange: func(mock sqlmock.Sqlmock) {
			mock.ExpectQuery("FROM users").WillReturnError(failure)
		}, status: 503, code: "purchase_unavailable"},
		{name: "logout database", method: "POST", path: "/api/v1/auth/logout", session: true, arrange: func(mock sqlmock.Sqlmock) {
			mock.ExpectExec("DELETE FROM sessions").WithArgs(account.SessionTokenDigest(storedSession)).WillReturnError(failure)
		}, status: 503, code: "purchase_unavailable"},
		{name: "unknown session", method: "GET", path: "/api/v1/auth/me", status: 401, code: "sign_in_required"},
		{name: "session database", method: "GET", path: "/api/v1/auth/me", session: true, arrange: func(mock sqlmock.Sqlmock) {
			mock.ExpectQuery("FROM sessions").WillReturnError(failure)
		}, status: 503, code: "purchase_unavailable"},
		{name: "quote type", method: "POST", path: "/api/v1/cart/quote", body: `{"items":[]}`, status: 400, code: "invalid_request"},
		{name: "quote extra body", method: "POST", path: "/api/v1/cart/quote", body: `{"items":[]} {}`, contentType: "application/json", status: 400, code: "invalid_request"},
		{name: "quote missing items", method: "POST", path: "/api/v1/cart/quote", body: `{}`, contentType: "application/json", status: 400, code: "invalid_request"},
		{name: "checkout invalid key", method: "POST", path: "/api/v1/checkout", session: true, arrange: expectActiveSession, status: 400, code: "invalid_request"},
		{name: "checkout invalid JSON", method: "POST", path: "/api/v1/checkout", body: "{", key: requestKey, contentType: "application/json", session: true, arrange: expectActiveSession, status: 400, code: "invalid_request"},
		{name: "checkout database", method: "POST", path: "/api/v1/checkout", body: `{"items":[{"offerId":7,"quantity":1,"priceCents":899}],"payment":"success"}`, key: requestKey, contentType: "application/json", session: true, arrange: func(mock sqlmock.Sqlmock) {
			expectActiveSession(mock)
			mock.ExpectBegin().WillReturnError(failure)
		}, status: 503, code: "purchase_unavailable"},
		{name: "order list guest", method: "GET", path: "/api/v1/orders", status: 401, code: "sign_in_required"},
		{name: "order list database", method: "GET", path: "/api/v1/orders", session: true, arrange: func(mock sqlmock.Sqlmock) {
			expectActiveSession(mock)
			mock.ExpectQuery("FROM orders").WillReturnError(failure)
		}, status: 503, code: "purchase_unavailable"},
		{name: "order detail guest", method: "GET", path: "/api/v1/orders/7", status: 401, code: "sign_in_required"},
		{name: "order detail malformed ID", method: "GET", path: "/api/v1/orders/invalid", session: true, arrange: expectActiveSession, status: 404, code: "order_not_found"},
		{name: "order detail zero ID", method: "GET", path: "/api/v1/orders/0", session: true, arrange: expectActiveSession, status: 404, code: "order_not_found"},
	} {
		t.Run(test.name, func(t *testing.T) {
			database, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = database.Close() })
			if test.arrange != nil {
				test.arrange(mock)
			}
			request := httptest.NewRequest(test.method, test.path, strings.NewReader(test.body))
			request.Header.Set("Content-Type", test.contentType)
			request.Header.Set("Idempotency-Key", test.key)
			if test.session {
				request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: storedSession})
			}
			response := httptest.NewRecorder()
			NewHandler(database, http.Dir(t.TempDir())).ServeHTTP(response, request)
			if response.Code != test.status ||
				!strings.Contains(response.Body.String(), `"code":"`+test.code+`"`) ||
				strings.Contains(response.Body.String(), failure.Error()) {
				t.Fatalf("response = %d %q; want public error %d %q", response.Code, response.Body.String(), test.status, test.code)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}

const goodCredentialJSON = `{"email":"buyer@example.test","password":"correct-length"}`

func TestRegistrationSetsSecureCookieBehindConfiguredHTTPSOrigin(t *testing.T) {
	t.Setenv("MARKETPLACE_PUBLIC_ORIGIN", "https://store.example.test/")
	t.Setenv("RENDER_EXTERNAL_URL", "http://legacy.example.test")
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectBegin()
	mock.ExpectQuery("INSERT INTO users").WithArgs("buyer@example.test", sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "email"}).AddRow(9, "buyer@example.test"))
	mock.ExpectExec("INSERT INTO sessions").WithArgs(sqlmock.AnyArg(), int64(9), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	request := httptest.NewRequest(http.MethodPost, "/api/v1/auth/register", strings.NewReader(goodCredentialJSON))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	NewHandler(db, http.Dir(t.TempDir())).ServeHTTP(response, request)
	result := response.Result()
	defer func() { _ = result.Body.Close() }()
	cookies := result.Cookies()
	if result.StatusCode != http.StatusCreated || len(cookies) != 1 {
		t.Fatalf("registration status %d, cookie count %d; want 201 and one session cookie", result.StatusCode, len(cookies))
	}
	if cookie := cookies[0]; cookie.Name != sessionCookieName || !cookie.Secure || !cookie.HttpOnly || cookie.Value == "" {
		t.Fatal("registration did not issue an opaque, Secure, HttpOnly session cookie")
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func expectActiveSession(mock sqlmock.Sqlmock) {
	mock.ExpectQuery("FROM sessions").WithArgs(account.SessionTokenDigest(storedSession)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "email"}).AddRow(9, "buyer@example.test"))
}

func TestAuthenticationBlocksBothFormsWhenAttemptBudgetIsUsed(t *testing.T) {
	auth := newAuthentication(nil, false)
	auth.attempts.clients["account:buyer@example.test"] = attemptWindow{start: time.Now(), count: authAttemptLimit}
	for _, handle := range []http.HandlerFunc{auth.register, auth.login} {
		request := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(goodCredentialJSON))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		handle(response, request)
		if response.Code != http.StatusTooManyRequests || !strings.Contains(response.Body.String(), `"code":"rate_limited"`) {
			t.Fatalf("limited response = %d %q", response.Code, response.Body.String())
		}
	}
}

func TestDirectPeerAcceptsAnAddressWithoutAPort(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.RemoteAddr = "192.0.2.1"
	request.Header.Set("X-Forwarded-For", "192.0.2.2")
	if got := directPeer(request); got != request.RemoteAddr {
		t.Fatalf("directPeer = %q; want %q", got, request.RemoteAddr)
	}
}
