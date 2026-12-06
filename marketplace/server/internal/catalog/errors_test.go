package catalog

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
)

func openCatalogMock(t *testing.T) (*sql.DB, sqlmock.Sqlmock) {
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
	return db, mock
}

func TestListProductsPropagatesDatabaseErrors(t *testing.T) {
	columns := []string{"id", "slug", "title", "platform", "region", "cover_url", "min_price_cents"}
	failure := errors.New("catalog read interrupted")
	readPage := func(mock sqlmock.Sqlmock) *sqlmock.ExpectedQuery {
		mock.ExpectBegin()
		mock.ExpectQuery("SELECT COUNT").WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(1))
		return mock.ExpectQuery("SELECT product.id")
	}
	for _, test := range []struct {
		name    string
		arrange func(sqlmock.Sqlmock)
		want    string
	}{
		{"begin", func(mock sqlmock.Sqlmock) { mock.ExpectBegin().WillReturnError(failure) }, failure.Error()},
		{"count", func(mock sqlmock.Sqlmock) {
			mock.ExpectBegin()
			mock.ExpectQuery("SELECT COUNT").WillReturnError(failure)
			mock.ExpectRollback()
		}, failure.Error()},
		{"page query", func(mock sqlmock.Sqlmock) {
			readPage(mock).WillReturnError(failure)
			mock.ExpectRollback()
		}, failure.Error()},
		{"invalid row", func(mock sqlmock.Sqlmock) {
			readPage(mock).WillReturnRows(
				sqlmock.NewRows(columns).AddRow("bad id", "harbor", "Harbor", "Steam", "EU", nil, nil),
			)
			mock.ExpectRollback()
		}, "Scan error"},
		{"iteration", func(mock sqlmock.Sqlmock) {
			readPage(mock).WillReturnRows(
				sqlmock.NewRows(columns).AddRow(1, "harbor", "Harbor", "Steam", "EU", nil, nil).RowError(0, failure),
			)
			mock.ExpectRollback()
		}, failure.Error()},
		{"commit", func(mock sqlmock.Sqlmock) {
			readPage(mock).WillReturnRows(
				sqlmock.NewRows(columns).AddRow(1, "harbor", "Harbor", "Steam", "EU", nil, nil),
			)
			mock.ExpectCommit().WillReturnError(failure)
		}, failure.Error()},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, mock := openCatalogMock(t)
			test.arrange(mock)
			filters := ProductFilters{Query: "harbor", Page: 1, PageSize: 24}
			page, err := ListProducts(context.Background(), db, filters)
			if page.Items != nil || page.Total != 0 || err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("ListProducts = %v, %v; want no partial page and error containing %q", page, err, test.want)
			}
		})
	}
}

func TestGetProductPropagatesSnapshotErrors(t *testing.T) {
	failure := errors.New("catalog snapshot interrupted")
	productColumns := []string{"id", "slug", "title", "platform", "region", "cover_url", "description"}
	offerColumns := []string{"id", "seller_id", "name", "price_cents", "available"}
	product := func(mock sqlmock.Sqlmock) *sqlmock.ExpectedQuery {
		mock.ExpectBegin()
		mock.ExpectQuery("FROM products WHERE slug").WithArgs("harbor").WillReturnRows(
			sqlmock.NewRows(productColumns).AddRow(1, "harbor", "Harbor", "Steam", "EU", nil, "A game"),
		)
		return mock.ExpectQuery("FROM offers AS offer").WithArgs(int64(1))
	}
	for _, test := range []struct {
		name    string
		arrange func(sqlmock.Sqlmock)
		want    string
	}{
		{"begin", func(mock sqlmock.Sqlmock) { mock.ExpectBegin().WillReturnError(failure) }, failure.Error()},
		{"offers query", func(mock sqlmock.Sqlmock) {
			product(mock).WillReturnError(failure)
			mock.ExpectRollback()
		}, failure.Error()},
		{"invalid offer row", func(mock sqlmock.Sqlmock) {
			product(mock).WillReturnRows(sqlmock.NewRows(offerColumns).AddRow(2, 1, "Seller", "bad price", true))
			mock.ExpectRollback()
		}, "Scan error"},
		{"offers iteration", func(mock sqlmock.Sqlmock) {
			product(mock).WillReturnRows(sqlmock.NewRows(offerColumns).AddRow(2, 1, "Seller", 999, true).RowError(0, failure))
			mock.ExpectRollback()
		}, failure.Error()},
		{"commit", func(mock sqlmock.Sqlmock) {
			product(mock).WillReturnRows(sqlmock.NewRows(offerColumns))
			mock.ExpectCommit().WillReturnError(failure)
		}, failure.Error()},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, mock := openCatalogMock(t)
			test.arrange(mock)
			item, err := GetProduct(context.Background(), db, "harbor")
			if item.ID != 0 || err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("GetProduct = %v, %v; want no partial product and error containing %q", item, err, test.want)
			}
		})
	}
}

func TestSeedDemoReportsFailedTransactionStep(t *testing.T) {
	failure := errors.New("seed transaction interrupted")
	for _, test := range []struct {
		step    string
		arrange func(sqlmock.Sqlmock)
	}{
		{"start demo seed", func(mock sqlmock.Sqlmock) { mock.ExpectBegin().WillReturnError(failure) }},
		{"insert demo data", func(mock sqlmock.Sqlmock) {
			mock.ExpectBegin()
			mock.ExpectExec("SELECT pg_advisory_xact_lock").WillReturnError(failure)
			mock.ExpectRollback()
		}},
		{"commit demo seed", func(mock sqlmock.Sqlmock) {
			mock.ExpectBegin()
			mock.ExpectExec("SELECT pg_advisory_xact_lock").WillReturnResult(sqlmock.NewResult(0, 0))
			mock.ExpectCommit().WillReturnError(failure)
		}},
	} {
		t.Run(test.step, func(t *testing.T) {
			db, mock := openCatalogMock(t)
			test.arrange(mock)
			err := SeedDemo(context.Background(), db)
			if !errors.Is(err, failure) || !strings.HasPrefix(err.Error(), test.step+":") {
				t.Fatalf("SeedDemo = %v; want wrapped error for %q", err, test.step)
			}
		})
	}
}
