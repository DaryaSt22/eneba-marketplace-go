package httpapi

import (
	"context"
	"database/sql"
	"errors"
	"net"
	"net/http"
	"sync"
	"time"

	"marketplace/internal/account"
)

const (
	sessionCookieName = "marketplace_session"
	authAttemptLimit  = 20
	authAttemptWindow = time.Minute
	authClientLimit   = 4096
	authTimeout       = 5 * time.Second
)

// authentication serves account endpoints and resolves the current session.
type authentication struct {
	accounts      *account.Service
	secureCookies bool
	attempts      authenticationAttempts
}

// authenticationAttempts bounds password work per normalized account identifier.
type authenticationAttempts struct {
	mutex   sync.Mutex
	clients map[string]attemptWindow
}

// attemptWindow counts authentication attempts within one fixed interval.
type attemptWindow struct {
	start time.Time
	count int
}

// credentials is the bounded JSON shape accepted by registration and login.
type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// newAuthentication binds HTTP account operations to database.
func newAuthentication(database *sql.DB, secureCookies bool) *authentication {
	return &authentication{
		accounts:      account.NewService(database),
		secureCookies: secureCookies,
		attempts: authenticationAttempts{
			clients: make(map[string]attemptWindow),
		},
	}
}

// register creates an account, establishes a session, and returns its identity.
func (auth *authentication) register(response http.ResponseWriter, request *http.Request) {
	var input credentials
	if !decodePurchaseJSON(response, request, &input) {
		return
	}
	if !auth.allowAttempt(request, input.Email) {
		writePurchaseError(response, http.StatusTooManyRequests, "rate_limited", "Try again in a minute.")
		return
	}

	ctx, cancel := context.WithTimeout(request.Context(), authTimeout)
	defer cancel()
	user, token, err := auth.accounts.Register(ctx, input.Email, input.Password, sessionToken(request))
	switch {
	case errors.Is(err, account.ErrInvalidCredentials):
		writePurchaseError(response, http.StatusBadRequest, "invalid_request", "Check the supplied information.")
	case errors.Is(err, account.ErrAccountExists):
		writePurchaseError(response, http.StatusConflict, "account_exists", "An account already exists for that email.")
	case err != nil:
		purchaseUnavailable(response)
	default:
		auth.setSessionCookie(response, request, token)
		noStore(response)
		writeJSON(response, http.StatusCreated, user)
	}
}

// login verifies credentials, establishes a fresh session, and returns its identity.
func (auth *authentication) login(response http.ResponseWriter, request *http.Request) {
	var input credentials
	if !decodePurchaseJSON(response, request, &input) {
		return
	}
	if !auth.allowAttempt(request, input.Email) {
		writePurchaseError(response, http.StatusTooManyRequests, "rate_limited", "Try again in a minute.")
		return
	}

	ctx, cancel := context.WithTimeout(request.Context(), authTimeout)
	defer cancel()
	user, token, err := auth.accounts.Login(ctx, input.Email, input.Password, sessionToken(request))
	switch {
	case errors.Is(err, account.ErrInvalidCredentials):
		writePurchaseError(response, http.StatusUnauthorized, "invalid_credentials", "Email or password is incorrect.")
	case err != nil:
		purchaseUnavailable(response)
	default:
		auth.setSessionCookie(response, request, token)
		noStore(response)
		writeJSON(response, http.StatusOK, user)
	}
}

// logout revokes the current server session and always expires the browser cookie.
func (auth *authentication) logout(response http.ResponseWriter, request *http.Request) {
	ctx, cancel := context.WithTimeout(request.Context(), authTimeout)
	defer cancel()
	token := sessionToken(request)
	if err := auth.accounts.Logout(ctx, token); err != nil {
		purchaseUnavailable(response)
		return
	}
	auth.expireSessionCookie(response, request)
	noStore(response)
	response.WriteHeader(http.StatusNoContent)
}

// currentUser returns the signed-in identity without extending its session.
func (auth *authentication) currentUser(response http.ResponseWriter, request *http.Request) {
	user, ok := auth.requireUser(response, request)
	if !ok {
		return
	}
	writeJSON(response, http.StatusOK, user)
}

// requireUser writes the shared authentication error and returns the current user.
func (auth *authentication) requireUser(response http.ResponseWriter, request *http.Request) (account.User, bool) {
	noStore(response)
	ctx, cancel := context.WithTimeout(request.Context(), authTimeout)
	defer cancel()
	user, err := auth.accounts.CurrentUser(ctx, sessionToken(request))
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writePurchaseError(response, http.StatusUnauthorized, "sign_in_required", "Sign in to continue.")
		return account.User{}, false
	case err != nil:
		purchaseUnavailable(response)
		return account.User{}, false
	default:
		return user, true
	}
}

// allowAttempt limits password work by account, using the direct peer for malformed identities.
func (auth *authentication) allowAttempt(request *http.Request, email string) bool {
	bucket, err := account.NormalizeEmail(email)
	if err == nil {
		bucket = "account:" + bucket
	} else {
		bucket = "peer:" + directPeer(request)
	}
	now := time.Now()
	auth.attempts.mutex.Lock()
	defer auth.attempts.mutex.Unlock()

	window, known := auth.attempts.clients[bucket]
	if window.start.IsZero() || now.Sub(window.start) >= authAttemptWindow {
		if !known && len(auth.attempts.clients) >= authClientLimit {
			for client, candidate := range auth.attempts.clients {
				if now.Sub(candidate.start) >= authAttemptWindow {
					delete(auth.attempts.clients, client)
				}
			}
			if len(auth.attempts.clients) >= authClientLimit {
				return false
			}
		}
		auth.attempts.clients[bucket] = attemptWindow{start: now, count: 1}
		return true
	}
	if window.count >= authAttemptLimit {
		return false
	}
	window.count++
	auth.attempts.clients[bucket] = window
	return true
}

// directPeer returns only the transport peer and ignores client-supplied forwarding headers.
func directPeer(request *http.Request) string {
	host, _, err := net.SplitHostPort(request.RemoteAddr)
	if err != nil {
		host = request.RemoteAddr
	}
	return host
}

// setSessionCookie sends the opaque session only through browser cookie handling.
func (auth *authentication) setSessionCookie(response http.ResponseWriter, request *http.Request, token string) {
	http.SetCookie(response, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   auth.secureCookies || request.TLS != nil,
		SameSite: http.SameSiteLaxMode,
	})
}

// expireSessionCookie removes the browser cookie independently from server state.
func (auth *authentication) expireSessionCookie(response http.ResponseWriter, request *http.Request) {
	http.SetCookie(response, &http.Cookie{
		Name:     sessionCookieName,
		Path:     "/",
		HttpOnly: true,
		Secure:   auth.secureCookies || request.TLS != nil,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
		Expires:  time.Unix(1, 0).UTC(),
	})
}

// sessionToken reads the opaque session value without logging or returning it.
func sessionToken(request *http.Request) string {
	cookie, err := request.Cookie(sessionCookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

// noStore prevents browsers and intermediaries from caching account or order data.
func noStore(response http.ResponseWriter) {
	response.Header().Set("Cache-Control", "no-store")
}
