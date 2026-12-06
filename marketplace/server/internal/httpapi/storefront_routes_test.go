package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestStorefrontTrailingSlashRedirects(t *testing.T) {
	handler := NewHandler(nil, http.FS(fstest.MapFS{
		"index.html": {Data: []byte("storefront entry")},
	}))
	for _, test := range []struct {
		method, path, location string
	}{
		{http.MethodGet, "/store/", "/store"},
		{http.MethodGet, "/search/?q=Crystal%20Harbor&tag=a%2Fb", "/search?q=Crystal%20Harbor&tag=a%2Fb"},
		{http.MethodGet, "/products/crystal%2Dharbor/", "/products/crystal%2Dharbor"},
		{http.MethodGet, "/cart/?", "/cart?"},
		{http.MethodGet, "/login/?returnTo=%2Forders%2F17", "/login?returnTo=%2Forders%2F17"},
		{http.MethodGet, "/register/", "/register"},
		{http.MethodHead, "/checkout/", "/checkout"},
		{http.MethodGet, "/orders/", "/orders"},
		{http.MethodGet, "/orders/17/", "/orders/17"},
	} {
		t.Run(test.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(test.method, test.path, nil))
			if response.Code != http.StatusPermanentRedirect || response.Header().Get("Location") != test.location {
				t.Fatalf("%s %s returned %d and Location %q; want 308 and %q",
					test.method, test.path, response.Code, response.Header().Get("Location"), test.location)
			}
		})
	}
}

func TestStorefrontRedirectLeavesUnregisteredPathsAlone(t *testing.T) {
	handler := NewHandler(nil, http.FS(fstest.MapFS{
		"index.html":       {Data: []byte("storefront entry")},
		"assets/sample.js": {Data: []byte("/* sample */")},
	}))
	for _, test := range []struct {
		path   string
		status int
	}{
		{"/", http.StatusOK},
		{"/assets/sample.js", http.StatusOK},
		{"/assets/nonexistent.js/", http.StatusNotFound},
		{"/api/v1/home/bestsellers/", http.StatusNotFound},
		{"/healthz/", http.StatusNotFound},
		{"/cart/items/", http.StatusNotFound},
		{"/products/crystal-harbor/extra/", http.StatusNotFound},
	} {
		t.Run(test.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
			if response.Code != test.status || response.Header().Get("Location") != "" {
				t.Fatalf("%s returned %d and Location %q; want %d without a redirect",
					test.path, response.Code, response.Header().Get("Location"), test.status)
			}
		})
	}
}
