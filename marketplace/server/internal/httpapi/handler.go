// Package httpapi serves the public marketplace HTTP contract.
package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"marketplace/internal/catalog"
)

const catalogTimeout = 5 * time.Second

// productList represents the products returned by one catalog request.
type productList struct {
	Items []catalog.Product `json:"items"`
	Total int               `json:"total"`
}

type homepageBanner struct {
	Item *catalog.HomepageBanner `json:"item"`
}

// NewHandler routes marketplace API requests to PostgreSQL and static requests to assets.
// Call it after startup checks and migrations have completed successfully.
func NewHandler(database *sql.DB, assets http.FileSystem) http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET /api/v1/products", listProducts(database))
	api.HandleFunc("GET /api/v1/products/{slug}", getProduct(database))
	api.HandleFunc("GET /api/v1/home/bestsellers", listBestsellers(database))
	api.HandleFunc("GET /api/v1/home/banner", getHomepageBanner(database))
	api.HandleFunc("GET /api/v1/home/deals", listHomepageDeals(database))
	registerPurchaseRoutes(api, database)

	root := http.NewServeMux()
	root.HandleFunc("GET /healthz", health)
	root.Handle("/api/", api)

	// Serve the application for known browser routes while retaining normal asset responses.
	static := http.FileServer(assets)
	for _, path := range []string{
		"/store", "/search", "/products/{slug}", "/cart", "/login", "/register", "/checkout", "/orders", "/orders/{id}",
	} {
		root.HandleFunc("GET "+path, storefrontRoute(static))
		root.HandleFunc("GET "+path+"/{$}", redirectStorefrontRoute)
	}
	root.Handle("/", static)
	return root
}

// redirectStorefrontRoute strips the final slash while preserving the escaped path and query.
func redirectStorefrontRoute(response http.ResponseWriter, request *http.Request) {
	canonical := *request.URL
	canonical.Path = strings.TrimSuffix(canonical.Path, "/")
	canonical.RawPath = strings.TrimSuffix(canonical.RawPath, "/")
	http.Redirect(response, request, canonical.RequestURI(), http.StatusPermanentRedirect)
}

// storefrontRoute serves the React entry point for a registered browser route.
func storefrontRoute(static http.Handler) http.HandlerFunc {
	return func(response http.ResponseWriter, request *http.Request) {
		entry := request.Clone(request.Context())
		entry.URL.Path = "/"
		entry.URL.RawPath = ""
		static.ServeHTTP(response, entry)
	}
}

// health reports that application startup has completed.
func health(response http.ResponseWriter, _ *http.Request) {
	writeJSON(response, http.StatusOK, map[string]string{"status": "ok"})
}

// listProducts builds the HTTP operation that reads product summaries from database.
func listProducts(database *sql.DB) http.HandlerFunc {
	return func(response http.ResponseWriter, request *http.Request) {
		filters, ok := parseProductFilters(request.URL.RawQuery)
		if !ok {
			writeJSON(response, http.StatusBadRequest, map[string]string{
				"code":    "invalid_catalog_filters",
				"message": "Check the catalog filters.",
			})
			return
		}

		ctx, cancel := context.WithTimeout(request.Context(), catalogTimeout)
		defer cancel()
		page, err := catalog.ListProducts(ctx, database, filters)
		if err != nil {
			writeCatalogUnavailable(response, err)
			return
		}
		writeJSON(response, http.StatusOK, page)
	}
}

// getProduct builds the HTTP operation that reads one product and its offers.
func getProduct(database *sql.DB) http.HandlerFunc {
	return func(response http.ResponseWriter, request *http.Request) {
		ctx, cancel := context.WithTimeout(request.Context(), catalogTimeout)
		defer cancel()
		product, err := catalog.GetProduct(ctx, database, request.PathValue("slug"))
		switch {
		case errors.Is(err, sql.ErrNoRows):
			writeJSON(response, http.StatusNotFound, map[string]string{
				"code":    "product_not_found",
				"message": "Product not found.",
			})
		case err != nil:
			writeCatalogUnavailable(response, err)
		default:
			writeJSON(response, http.StatusOK, product)
		}
	}
}

// listBestsellers builds the HTTP operation that reads the homepage selection.
func listBestsellers(database *sql.DB) http.HandlerFunc {
	return func(response http.ResponseWriter, request *http.Request) {
		ctx, cancel := context.WithTimeout(request.Context(), catalogTimeout)
		defer cancel()
		products, err := catalog.ListBestsellers(ctx, database)
		writeProductList(response, products, err)
	}
}

// getHomepageBanner reads the optional active campaign from the database.
func getHomepageBanner(database *sql.DB) http.HandlerFunc {
	return func(response http.ResponseWriter, request *http.Request) {
		ctx, cancel := context.WithTimeout(request.Context(), catalogTimeout)
		defer cancel()
		banner, err := catalog.GetHomepageBanner(ctx, database)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			writeJSON(response, http.StatusOK, homepageBanner{})
		case err != nil:
			writeCatalogUnavailable(response, err)
		default:
			writeJSON(response, http.StatusOK, homepageBanner{Item: &banner})
		}
	}
}

// listHomepageDeals reads the configured homepage promotions and their available prices.
func listHomepageDeals(database *sql.DB) http.HandlerFunc {
	return func(response http.ResponseWriter, request *http.Request) {
		ctx, cancel := context.WithTimeout(request.Context(), catalogTimeout)
		defer cancel()
		products, err := catalog.ListHomepageDeals(ctx, database)
		writeProductList(response, products, err)
	}
}

// writeProductList sends the product summaries or the catalog error.
func writeProductList(response http.ResponseWriter, products []catalog.Product, err error) {
	if err != nil {
		writeCatalogUnavailable(response, err)
		return
	}
	writeJSON(response, http.StatusOK, productList{Items: products, Total: len(products)})
}

// writeCatalogUnavailable logs an internal failure and sends a public error.
func writeCatalogUnavailable(response http.ResponseWriter, err error) {
	log.Printf("Read catalog: %v", err)
	writeJSON(response, http.StatusServiceUnavailable, map[string]string{
		"code":    "catalog_unavailable",
		"message": "The catalog is temporarily unavailable.",
	})
}

// writeJSON writes payload to response using the supplied HTTP status.
func writeJSON(response http.ResponseWriter, status int, payload any) {
	response.Header().Set("Content-Type", "application/json")
	response.WriteHeader(status)
	if err := json.NewEncoder(response).Encode(payload); err != nil {
		log.Printf("Write API response: %v", err)
	}
}
