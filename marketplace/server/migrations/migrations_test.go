package migrations

import (
	"context"
	"strings"
	"testing"
)

func TestApplyRequiresAnOpenDatabaseHandle(t *testing.T) {
	if err := Apply(context.Background(), nil); err == nil || !strings.Contains(err.Error(), "prepare migration provider") {
		t.Fatalf("Apply = %v; want a migration provider error for a nil database", err)
	}
}
