// Package account owns marketplace identities, password verification, and sessions.
package account

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net/mail"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

const (
	argonMemory  = 19 * 1024
	argonTime    = 2
	argonThreads = 1
	argonKeySize = 32
	saltSize     = 16
)

var errInvalidCredentials = errors.New("invalid account credentials")
var passwordWorkSlots = make(chan struct{}, 2)

// NormalizeEmail returns the stable account identifier used by registration and login.
func NormalizeEmail(value string) (string, error) {
	normalized := strings.ToLower(strings.TrimSpace(value))
	if normalized == "" || len(normalized) > 254 || strings.IndexFunc(normalized, func(character rune) bool {
		return character < 0x20 || character == 0x7f
	}) >= 0 {
		return "", errInvalidCredentials
	}
	address, err := mail.ParseAddress(normalized)
	if err != nil || address.Address != normalized || !strings.Contains(normalized, "@") {
		return "", errInvalidCredentials
	}
	return normalized, nil
}

// HashPassword encodes a password using Argon2id and a fresh random salt.
func HashPassword(password string) (string, error) {
	characters := utf8.RuneCountInString(password)
	if !utf8.ValidString(password) || characters < 8 || characters > 128 {
		return "", errInvalidCredentials
	}
	salt := make([]byte, saltSize)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generate password salt: %w", err)
	}
	return encodePassword(password, salt), nil
}

// VerifyPassword reports whether password matches an encoded Argon2id value.
func VerifyPassword(encoded, password string) bool {
	salt, expected, ok := decodePassword(encoded)
	if !ok {
		return false
	}
	var actual []byte
	withPasswordWork(func() {
		actual = argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeySize)
	})
	return subtle.ConstantTimeCompare(actual, expected) == 1
}

// NewSessionToken returns a browser token and the SHA-256 digest stored in PostgreSQL.
func NewSessionToken() (string, []byte, error) {
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		return "", nil, fmt.Errorf("generate session token: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(random)
	return token, SessionTokenDigest(token), nil
}

// SessionTokenDigest converts a browser session value to its database representation.
func SessionTokenDigest(token string) []byte {
	digest := sha256.Sum256([]byte(token))
	return digest[:]
}

// encodePassword serializes the fixed password parameters, salt, and derived key.
func encodePassword(password string, salt []byte) string {
	var key []byte
	withPasswordWork(func() {
		key = argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeySize)
	})
	return fmt.Sprintf(
		"$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version,
		argonMemory,
		argonTime,
		argonThreads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key),
	)
}

// withPasswordWork caps simultaneous Argon2id memory use for a small free-tier instance.
func withPasswordWork(work func()) {
	passwordWorkSlots <- struct{}{}
	defer func() { <-passwordWorkSlots }()
	work()
}

// decodePassword accepts only the version and cost parameters emitted by this service.
func decodePassword(encoded string) ([]byte, []byte, bool) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" || parts[2] != "v="+strconv.Itoa(argon2.Version) ||
		parts[3] != fmt.Sprintf("m=%d,t=%d,p=%d", argonMemory, argonTime, argonThreads) {
		return nil, nil, false
	}
	salt, saltErr := base64.RawStdEncoding.DecodeString(parts[4])
	key, keyErr := base64.RawStdEncoding.DecodeString(parts[5])
	if saltErr != nil || keyErr != nil || len(salt) != saltSize || len(key) != argonKeySize {
		return nil, nil, false
	}
	return salt, key, true
}
