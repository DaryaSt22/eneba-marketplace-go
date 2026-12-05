// Package account verifies the authentication rules for marketplace users.
//
// Requirements:
//   - P-01 normalizes email addresses and stores passwords with Argon2id.
//   - P-05 keeps passwords and session tokens out of persistent storage.
package account

import (
	"bytes"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// TestNormalizeEmail verifies P-01 by canonicalizing an accepted address.
func TestNormalizeEmail(t *testing.T) {
	// Normalize surrounding whitespace and the case-insensitive email value.
	email, err := NormalizeEmail("  Shopper@Example.COM ")

	// The account identifier must be stable for registration and login.
	if err != nil {
		t.Fatalf("NormalizeEmail returned %v", err)
	}
	if email != "shopper@example.com" {
		t.Fatalf("NormalizeEmail = %q, want shopper@example.com", email)
	}
}

// TestPasswordWorkIsMemoryBounded verifies P-05 under concurrent authentication load.
func TestPasswordWorkIsMemoryBounded(t *testing.T) {
	// Hold two password operations and then queue a third one.
	release := make(chan struct{})
	started := make(chan struct{}, 3)
	var active atomic.Int32
	for range 3 {
		go withPasswordWork(func() {
			active.Add(1)
			started <- struct{}{}
			<-release
			active.Add(-1)
		})
	}

	// Only two 19 MiB Argon2id operations may run concurrently.
	<-started
	<-started
	select {
	case <-started:
		t.Fatal("a third password operation exceeded the memory bound")
	case <-time.After(50 * time.Millisecond):
	}
	if active.Load() != 2 {
		t.Fatalf("active password operations = %d, want 2", active.Load())
	}

	// Releasing a slot must let the queued operation run without deadlock.
	release <- struct{}{}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("queued password operation did not acquire a released slot")
	}
	close(release)
}

// TestNormalizeEmailRejectsInvalidInput verifies P-01 validation boundaries.
func TestNormalizeEmailRejectsInvalidInput(t *testing.T) {
	// Check empty, malformed, control-character, and oversized addresses.
	addresses := []string{"", "shopper", "shopper@\nexample.com", strings.Repeat("a", 250) + "@x.test"}

	// Every invalid address must be rejected before reaching PostgreSQL.
	for _, address := range addresses {
		if _, err := NormalizeEmail(address); err == nil {
			t.Fatalf("NormalizeEmail(%q) succeeded, want an error", address)
		}
	}
}

// TestPasswordHashUsesRandomArgon2idSalt verifies P-01 and P-05.
func TestPasswordHashUsesRandomArgon2idSalt(t *testing.T) {
	// Hash the same valid password twice.
	first, err := HashPassword("correct horse battery staple")
	if err != nil {
		t.Fatalf("first HashPassword returned %v", err)
	}
	second, err := HashPassword("correct horse battery staple")
	if err != nil {
		t.Fatalf("second HashPassword returned %v", err)
	}

	// Encoded hashes identify Argon2id and use independent salts.
	if first == second {
		t.Fatal("HashPassword reused its salt")
	}
	if !strings.HasPrefix(first, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Fatalf("HashPassword prefix = %q", first)
	}
	if !VerifyPassword(first, "correct horse battery staple") {
		t.Fatal("VerifyPassword rejected the matching password")
	}
	if VerifyPassword(first, "different password") {
		t.Fatal("VerifyPassword accepted a different password")
	}
}

// TestPasswordHashCountsUnicodeCharactersForMinimum verifies P-01 length validation.
func TestPasswordHashCountsUnicodeCharactersForMinimum(t *testing.T) {
	// Submit four Cyrillic characters whose UTF-8 encoding occupies eight bytes.
	_, err := HashPassword("парл")

	// Character length remains below the eight-character contract.
	if err == nil {
		t.Fatal("HashPassword accepted four Unicode characters")
	}
}

func TestPasswordHashRejectsInvalidUTF8(t *testing.T) {
	if hash, err := HashPassword("long-but-invalid\xff"); err == nil || hash != "" {
		t.Fatal("HashPassword accepted a password containing invalid UTF-8")
	}
}

// TestPasswordHashCountsUnicodeCharactersForMaximum verifies P-01 length validation.
func TestPasswordHashCountsUnicodeCharactersForMaximum(t *testing.T) {
	// Submit exactly 128 Cyrillic characters whose UTF-8 encoding exceeds 128 bytes.
	password := strings.Repeat("я", 128)
	encoded, err := HashPassword(password)

	// The contract permits 128 characters and the resulting hash must verify.
	if err != nil {
		t.Fatalf("HashPassword returned %v for 128 Unicode characters", err)
	}
	if !VerifyPassword(encoded, password) {
		t.Fatal("VerifyPassword rejected 128 Unicode characters")
	}
}

// TestNewSessionTokenStoresOnlyDigest verifies P-05 token storage.
func TestNewSessionTokenStoresOnlyDigest(t *testing.T) {
	// Create two independent browser session values.
	firstToken, firstDigest := NewSessionToken()
	secondToken, secondDigest := NewSessionToken()

	// Tokens must be unpredictable, and database digests must not expose them.
	if firstToken == secondToken || bytes.Equal(firstDigest, secondDigest) {
		t.Fatal("NewSessionToken returned repeated session material")
	}
	if len(firstDigest) != 32 || bytes.Contains(firstDigest, []byte(firstToken)) {
		t.Fatal("session digest has an unsafe representation")
	}
	if !bytes.Equal(firstDigest, SessionTokenDigest(firstToken)) {
		t.Fatal("SessionTokenDigest did not reproduce the stored digest")
	}
}
