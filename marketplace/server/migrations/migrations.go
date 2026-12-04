// Package migrations owns the versioned SQL schema for the marketplace.
package migrations

import (
	"context"
	"database/sql"
	"embed"
	"fmt"

	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

//go:embed *.sql
var files embed.FS

// Apply runs pending embedded migrations on database within ctx.
// A PostgreSQL session lock serializes startup when replicas overlap.
func Apply(ctx context.Context, database *sql.DB) error {
	locker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		return fmt.Errorf("configure migration lock: %w", err)
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, database, files, goose.WithSessionLocker(locker))
	if err != nil {
		return fmt.Errorf("prepare migration provider: %w", err)
	}
	_, err = provider.Up(ctx)
	return err
}
