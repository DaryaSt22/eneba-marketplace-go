package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCheckHealthReportsRedirectsAndUnhealthyResponses(t *testing.T) {
	for _, test := range []struct {
		name   string
		status int
		want   string
	}{
		{"ready", http.StatusOK, ""},
		{"unavailable", http.StatusServiceUnavailable, "startup check returned HTTP 503"},
		{"redirect", http.StatusFound, "startup check returned HTTP 302"},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/healthz" {
					t.Errorf("health check followed an unexpected path %q", r.URL.Path)
				}
				w.Header().Set("Location", "/redirected")
				w.WriteHeader(test.status)
			}))
			t.Cleanup(server.Close)
			_, port, _ := strings.Cut(strings.TrimPrefix(server.URL, "http://"), ":")
			got := checkHealth(port)
			if test.want == "" {
				if got != nil {
					t.Fatal(got)
				}
			} else if got == nil || got.Error() != test.want {
				t.Fatalf("checkHealth = %v; want %q", got, test.want)
			}
		})
	}
	if err := checkHealth("invalid-port"); err == nil {
		t.Fatal("checkHealth accepted an invalid startup port")
	}
}
