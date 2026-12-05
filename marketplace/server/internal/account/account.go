package account

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

const sessionLifetime = 24 * time.Hour

var (
	// ErrAccountExists means registration used an existing normalized email.
	ErrAccountExists = errors.New("account exists")
	// ErrInvalidCredentials means credentials are malformed or do not match an account.
	ErrInvalidCredentials = errors.New("invalid credentials")
)

var dummyHash string

// init prepares the fixed nonexistent-account hash before login requests arrive.
func init() {
	dummyHash = encodePassword("unavailable-account-password", []byte("fixed-login-salt"))
}

// User is the public account identity returned by authentication endpoints.
type User struct {
	ID    int64  `json:"id"`
	Email string `json:"email"`
}

// Service persists accounts and opaque server-side sessions.
type Service struct {
	database *sql.DB
}

// NewService binds account operations to database.
func NewService(database *sql.DB) *Service {
	return &Service{database: database}
}

// Register creates an account and returns its first session token.
func (service *Service) Register(ctx context.Context, email, password, previousToken string) (User, string, error) {
	normalized, err := NormalizeEmail(email)
	if err != nil {
		return User{}, "", ErrInvalidCredentials
	}
	passwordHash, err := HashPassword(password)
	if err != nil {
		return User{}, "", ErrInvalidCredentials
	}
	transaction, err := service.database.BeginTx(ctx, nil)
	if err != nil {
		return User{}, "", fmt.Errorf("begin registration: %w", err)
	}
	defer func() { _ = transaction.Rollback() }()

	var user User
	err = transaction.QueryRowContext(ctx, `
		INSERT INTO users (email, password_hash)
		VALUES ($1, $2)
		RETURNING id, email
	`, normalized, passwordHash).Scan(&user.ID, &user.Email)
	if err != nil {
		var postgresError *pgconn.PgError
		if errors.As(err, &postgresError) && postgresError.Code == "23505" {
			return User{}, "", ErrAccountExists
		}
		return User{}, "", fmt.Errorf("insert account: %w", err)
	}
	if err := deleteSession(ctx, transaction, previousToken); err != nil {
		return User{}, "", err
	}
	token, err := createSession(ctx, transaction, user.ID)
	if err != nil {
		return User{}, "", err
	}
	if err := transaction.Commit(); err != nil {
		return User{}, "", fmt.Errorf("commit registration: %w", err)
	}
	return user, token, nil
}

// Login verifies credentials and returns a fresh session token.
func (service *Service) Login(ctx context.Context, email, password, previousToken string) (User, string, error) {
	normalized, normalizedErr := NormalizeEmail(email)
	var user User
	var passwordHash string
	err := normalizedErr
	if err == nil {
		err = service.database.QueryRowContext(ctx, `
			SELECT id, email, password_hash
			FROM users
			WHERE email = $1
		`, normalized).Scan(&user.ID, &user.Email, &passwordHash)
	}
	if err != nil {
		if normalizedErr == nil && !errors.Is(err, sql.ErrNoRows) {
			return User{}, "", fmt.Errorf("read account: %w", err)
		}
		passwordHash = unavailableAccountHash()
	}
	if !VerifyPassword(passwordHash, password) || err != nil {
		return User{}, "", ErrInvalidCredentials
	}

	transaction, err := service.database.BeginTx(ctx, nil)
	if err != nil {
		return User{}, "", fmt.Errorf("begin login: %w", err)
	}
	defer func() { _ = transaction.Rollback() }()
	if err := deleteSession(ctx, transaction, previousToken); err != nil {
		return User{}, "", err
	}
	token, err := createSession(ctx, transaction, user.ID)
	if err != nil {
		return User{}, "", err
	}
	if err := transaction.Commit(); err != nil {
		return User{}, "", fmt.Errorf("commit login: %w", err)
	}
	return user, token, nil
}

// CurrentUser resolves an unexpired session token without extending it.
func (service *Service) CurrentUser(ctx context.Context, token string) (User, error) {
	if token == "" {
		return User{}, sql.ErrNoRows
	}
	var user User
	err := service.database.QueryRowContext(ctx, `
		SELECT users.id, users.email
		FROM sessions
		JOIN users ON users.id = sessions.user_id
		WHERE sessions.token_hash = $1 AND sessions.expires_at > now()
	`, SessionTokenDigest(token)).Scan(&user.ID, &user.Email)
	if errors.Is(err, sql.ErrNoRows) {
		// Expired sessions are safe to remove without changing the authentication result.
		_, _ = service.database.ExecContext(ctx, `
			DELETE FROM sessions
			WHERE token_hash = $1 AND expires_at <= now()
		`, SessionTokenDigest(token))
	}
	return user, err
}

// Logout deletes the current server-side session when one is present.
func (service *Service) Logout(ctx context.Context, token string) error {
	if token == "" {
		return nil
	}
	if _, err := service.database.ExecContext(ctx, `
		DELETE FROM sessions WHERE token_hash = $1
	`, SessionTokenDigest(token)); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// createSession creates a token inside registration's account transaction.
func createSession(ctx context.Context, transaction *sql.Tx, userID int64) (string, error) {
	token, digest, err := NewSessionToken()
	if err != nil {
		return "", err
	}
	if _, err := transaction.ExecContext(ctx, `
		INSERT INTO sessions (token_hash, user_id, expires_at)
		VALUES ($1, $2, $3)
	`, digest, userID, time.Now().UTC().Add(sessionLifetime)); err != nil {
		return "", fmt.Errorf("insert registration session: %w", err)
	}
	return token, nil
}

// deleteSession removes a previous browser session as part of session rotation.
func deleteSession(ctx context.Context, transaction *sql.Tx, token string) error {
	if token == "" {
		return nil
	}
	if _, err := transaction.ExecContext(ctx, `
		DELETE FROM sessions WHERE token_hash = $1
	`, SessionTokenDigest(token)); err != nil {
		return fmt.Errorf("rotate session: %w", err)
	}
	return nil
}

// unavailableAccountHash provides equal-cost password verification for unknown accounts.
func unavailableAccountHash() string {
	return dummyHash
}
