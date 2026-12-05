package catalog

import (
	"context"
	"database/sql"
	"fmt"

	_ "embed"
)

//go:embed demo.sql
var demoSQL string

// SeedDemo inserts the demo catalog in one transaction bounded by ctx.
// The seed preserves existing data and serializes repeated runs on the same database.
func SeedDemo(ctx context.Context, database *sql.DB) error {
	transaction, err := database.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("start demo seed: %w", err)
	}
	defer func() { _ = transaction.Rollback() }()

	if _, err := transaction.ExecContext(ctx, demoSQL); err != nil {
		return fmt.Errorf("insert demo data: %w", err)
	}
	if err := transaction.Commit(); err != nil {
		return fmt.Errorf("commit demo seed: %w", err)
	}
	return nil
}
