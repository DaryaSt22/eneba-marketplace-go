package account

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
)

const knownEmail = "buyer@example.test"
const knownPassword = "a-valid-password"

func mockAccounts(t *testing.T) (*Service, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
		_ = db.Close()
	})
	return NewService(db), mock
}

func TestRegisterAndLoginRejectInvalidCredentials(t *testing.T) {
	service, mock := mockAccounts(t)
	ctx := context.Background()
	for _, input := range []struct{ email, password string }{
		{"invalid-email", knownPassword},
		{knownEmail, "short"},
	} {
		if _, _, err := service.Register(ctx, input.email, input.password, ""); !errors.Is(err, ErrInvalidCredentials) {
			t.Fatalf("Register = %v; want invalid credentials", err)
		}
	}
	if _, _, err := service.Login(ctx, "invalid-email", knownPassword, ""); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("Login = %v; want invalid credentials", err)
	}
	mock.ExpectQuery("FROM users").WithArgs(knownEmail).WillReturnError(sql.ErrNoRows)
	if _, _, err := service.Login(ctx, knownEmail, knownPassword, ""); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("unknown account Login = %v; want invalid credentials", err)
	}
}

func TestRegisterRollsBackOnFailedWrites(t *testing.T) {
	failure := errors.New("registration storage unavailable")
	for _, name := range []string{"begin registration", "insert account", "rotate session", "insert registration session", "commit registration"} {
		t.Run(name, func(t *testing.T) {
			service, mock := mockAccounts(t)
			if name == "begin registration" {
				mock.ExpectBegin().WillReturnError(failure)
			} else {
				mock.ExpectBegin()
				insert := mock.ExpectQuery("INSERT INTO users").WithArgs(knownEmail, sqlmock.AnyArg())
				if name == "insert account" {
					insert.WillReturnError(failure)
				} else {
					insert.WillReturnRows(sqlmock.NewRows([]string{"id", "email"}).AddRow(9, knownEmail))
					expectSessionWriteFailure(mock, name, failure)
				}
				if name != "commit registration" {
					mock.ExpectRollback()
				}
			}
			user, token, err := service.Register(context.Background(), knownEmail, knownPassword, "old-session")
			if user != (User{}) || token != "" || !errors.Is(err, failure) || !strings.Contains(err.Error(), name) {
				t.Fatalf("Register = %v, token present %t, %v; want wrapped %q error", user, token != "", err, name)
			}
		})
	}
}

func TestLoginRollsBackOnFailedWrites(t *testing.T) {
	failure := errors.New("login storage unavailable")
	passwordHash := encodePassword(knownPassword, []byte("static-test-salt"))
	for _, name := range []string{"read account", "begin login", "rotate session", "insert registration session", "commit login"} {
		t.Run(name, func(t *testing.T) {
			service, mock := mockAccounts(t)
			read := mock.ExpectQuery("FROM users").WithArgs(knownEmail)
			if name == "read account" {
				read.WillReturnError(failure)
			} else {
				read.WillReturnRows(sqlmock.NewRows([]string{"id", "email", "password_hash"}).AddRow(9, knownEmail, passwordHash))
				if name == "begin login" {
					mock.ExpectBegin().WillReturnError(failure)
				} else {
					mock.ExpectBegin()
					expectSessionWriteFailure(mock, name, failure)
					if name != "commit login" {
						mock.ExpectRollback()
					}
				}
			}
			user, token, err := service.Login(context.Background(), knownEmail, knownPassword, "old-session")
			if user != (User{}) || token != "" || !errors.Is(err, failure) || !strings.Contains(err.Error(), name) {
				t.Fatalf("Login = %v, token present %t, %v; want wrapped %q error", user, token != "", err, name)
			}
		})
	}
}

func expectSessionWriteFailure(mock sqlmock.Sqlmock, step string, failure error) {
	rotate := mock.ExpectExec("DELETE FROM sessions").WithArgs(SessionTokenDigest("old-session"))
	if step == "rotate session" {
		rotate.WillReturnError(failure)
		return
	}
	rotate.WillReturnResult(sqlmock.NewResult(0, 1))
	insert := mock.ExpectExec("INSERT INTO sessions").WithArgs(sqlmock.AnyArg(), int64(9), sqlmock.AnyArg())
	if step == "insert registration session" {
		insert.WillReturnError(failure)
		return
	}
	insert.WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit().WillReturnError(failure)
}

func TestLogoutReportsStorageFailure(t *testing.T) {
	service, mock := mockAccounts(t)
	failure := errors.New("session storage unavailable")
	mock.ExpectExec("DELETE FROM sessions").WithArgs(SessionTokenDigest("session")).WillReturnError(failure)
	if err := service.Logout(context.Background(), "session"); !errors.Is(err, failure) {
		t.Fatalf("Logout = %v; want wrapped storage error", err)
	}
}

func TestCurrentUserRejectsAndCleansUpExpiredSessions(t *testing.T) {
	for _, name := range []string{"cleanup succeeds", "cleanup fails"} {
		t.Run(name, func(t *testing.T) {
			service, mock := mockAccounts(t)
			const token = "expired-session"
			mock.ExpectQuery("FROM sessions").WithArgs(SessionTokenDigest(token)).WillReturnError(sql.ErrNoRows)
			cleanup := mock.ExpectExec("DELETE FROM sessions WHERE token_hash = \\$1 AND expires_at <= now").
				WithArgs(SessionTokenDigest(token))
			if name == "cleanup fails" {
				cleanup.WillReturnError(errors.New("session cleanup unavailable"))
			} else {
				cleanup.WillReturnResult(sqlmock.NewResult(0, 1))
			}
			user, err := service.CurrentUser(context.Background(), token)
			if user != (User{}) || !errors.Is(err, sql.ErrNoRows) {
				t.Fatalf("CurrentUser = %v, %v; want no authenticated session", user, err)
			}
		})
	}
}

func TestVerifyPasswordRejectsMalformedEncodings(t *testing.T) {
	valid := strings.Split(encodePassword(knownPassword, []byte("static-test-salt")), "$")
	for _, invalid := range []string{
		"invalid",
		strings.Join(append(append([]string{}, valid[:4]...), "bad", valid[5]), "$"),
		strings.Join(append(append([]string{}, valid[:4]...), "!", valid[5]), "$"),
		strings.Join(append(append([]string{}, valid[:5]...), "!"), "$"),
	} {
		if VerifyPassword(invalid, knownPassword) {
			t.Fatalf("VerifyPassword accepted a malformed Argon2id encoding")
		}
	}
}
