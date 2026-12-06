package httpapi

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
)

func TestCatalogReturnsPublicErrorWhenDatabaseFails(t *testing.T) {
	for _, test := range []struct {
		path    string
		arrange func(sqlmock.Sqlmock, error)
	}{
		{"/api/v1/products", func(mock sqlmock.Sqlmock, err error) {
			mock.ExpectQuery("FROM products AS product").WillReturnError(err)
		}},
		{"/api/v1/products/crystal-harbor", func(mock sqlmock.Sqlmock, err error) {
			mock.ExpectBegin().WillReturnError(err)
		}},
		{"/api/v1/home/bestsellers", func(mock sqlmock.Sqlmock, err error) {
			mock.ExpectQuery("JOIN featured_products").WillReturnError(err)
		}},
		{"/api/v1/home/banner", func(mock sqlmock.Sqlmock, err error) {
			mock.ExpectQuery("FROM campaigns").WillReturnError(err)
		}},
		{"/api/v1/home/deals", func(mock sqlmock.Sqlmock, err error) {
			mock.ExpectQuery("JOIN promotions").WillReturnError(err)
		}},
	} {
		t.Run(test.path, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = db.Close() })
			failure := errors.New("private storage diagnostic")
			test.arrange(mock, failure)
			response := httptest.NewRecorder()
			handler := NewHandler(db, http.Dir(t.TempDir()))
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
			body := response.Body.String()
			if response.Code != http.StatusServiceUnavailable ||
				!strings.Contains(body, `"code":"catalog_unavailable"`) || strings.Contains(body, failure.Error()) {
				t.Fatalf("catalog failure = %d %q; want a public 503 error", response.Code, body)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestCatalogRejectsMalformedFilterEncodingBeforeQuerying(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	handler := NewHandler(db, http.Dir(t.TempDir()))
	for _, query := range []string{"platform=%GG", "q=%FF", "platform=%FF", "region=%FF"} {
		t.Run(query, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/products?"+query, nil))
			if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), `"code":"invalid_catalog_filters"`) {
				t.Fatalf("malformed catalog request = %d %q; want a public 400 error", response.Code, response.Body)
			}
		})
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestHealthHandlesAnInterruptedResponse(t *testing.T) {
	response := interruptedResponse{ResponseRecorder: httptest.NewRecorder()}
	handler := NewHandler(nil, http.Dir(t.TempDir()))
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if response.Code != http.StatusOK || response.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("interrupted response = %d %v; want committed health response headers", response.Code, response.Header())
	}
}

type interruptedResponse struct{ *httptest.ResponseRecorder }

func (interruptedResponse) Write([]byte) (int, error) {
	return 0, errors.New("client disconnected")
}
