package catalog

import "testing"

func TestCoverageReviewFixture(t *testing.T) {
	if got := coverageReviewFixture(true); got != "selected" {
		t.Fatalf("coverage review fixture = %q; want selected", got)
	}
}
