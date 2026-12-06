package httpapi

import (
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"marketplace/internal/catalog"
)

const (
	defaultCatalogPageSize = 24
	maxCatalogPage         = 1<<31 - 1
	maxCatalogPageSize     = 100
)

// parseProductFilters validates catalog input before it is sent to PostgreSQL.
func parseProductFilters(rawQuery string) (catalog.ProductFilters, bool) {
	query, err := url.ParseQuery(rawQuery)
	if err != nil {
		return catalog.ProductFilters{}, false
	}

	filters := catalog.ProductFilters{
		Query:    query.Get("q"),
		Platform: strings.TrimSpace(query.Get("platform")),
		Region:   strings.TrimSpace(query.Get("region")),
		Sort:     query.Get("sort"),
	}
	if !utf8.ValidString(filters.Query) || !validCatalogFacet(filters.Platform) || !validCatalogFacet(filters.Region) {
		return catalog.ProductFilters{}, false
	}

	minimum, ok := readPriceBound(query, "minPriceCents")
	if !ok {
		return catalog.ProductFilters{}, false
	}
	maximum, ok := readPriceBound(query, "maxPriceCents")
	if !ok || (minimum != nil && maximum != nil && *minimum > *maximum) {
		return catalog.ProductFilters{}, false
	}
	filters.MinPriceCents = minimum
	filters.MaxPriceCents = maximum

	page, ok := readCatalogPageValue(query, "page", 1, maxCatalogPage)
	if !ok {
		return catalog.ProductFilters{}, false
	}
	pageSize, ok := readCatalogPageValue(query, "pageSize", defaultCatalogPageSize, maxCatalogPageSize)
	if !ok {
		return catalog.ProductFilters{}, false
	}
	filters.Page = page
	filters.PageSize = pageSize

	switch filters.Sort {
	case "", "relevance", "popular", "price_asc", "price_desc":
		return filters, true
	default:
		return catalog.ProductFilters{}, false
	}
}

// validCatalogFacet checks whether an exact-match filter can be stored as PostgreSQL text.
func validCatalogFacet(value string) bool {
	return utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

// readPriceBound distinguishes an absent bound from zero and rejects invalid euro cents.
func readPriceBound(query url.Values, name string) (*int64, bool) {
	if !query.Has(name) {
		return nil, true
	}

	// PostgreSQL stores prices as nonnegative signed 64-bit integers.
	value, err := strconv.ParseUint(query.Get(name), 10, 63)
	if err != nil {
		return nil, false
	}
	cents := int64(value)
	return &cents, true
}

// readCatalogPageValue uses the default only when the query parameter is absent.
func readCatalogPageValue(query url.Values, name string, fallback, maximum int64) (int64, bool) {
	if !query.Has(name) {
		return fallback, true
	}
	value, err := strconv.ParseUint(query.Get(name), 10, 31)
	if err != nil || value == 0 || value > uint64(maximum) {
		return 0, false
	}
	return int64(value), true
}
