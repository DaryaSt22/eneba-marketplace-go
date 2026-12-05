package order

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
)

type quoteArgumentConverter struct{}

func (quoteArgumentConverter) ConvertValue(value any) (driver.Value, error) {
	if ids, ok := value.([]int64); ok {
		return fmt.Sprint(ids), nil
	}
	return driver.DefaultParameterConverter.ConvertValue(value)
}

func mockOrders(t *testing.T) (*sql.DB, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New(sqlmock.ValueConverterOption(quoteArgumentConverter{}))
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

func TestPriceCartHandlesEmptyAndUnavailableQuotes(t *testing.T) {
	ctx := context.Background()
	empty, err := PriceCart(ctx, nil, nil)
	if err != nil || len(empty.Items) != 0 || empty.TotalCents != 0 || empty.Currency != "EUR" {
		t.Fatalf("empty cart = %v, %v", empty, err)
	}
	columns := []string{"id", "slug", "title", "platform", "region", "seller", "price", "available"}
	failure := errors.New("cart query interrupted")
	for _, test := range []struct {
		name string
		set  func(*sqlmock.ExpectedQuery)
		want string
	}{
		{"query", func(query *sqlmock.ExpectedQuery) { query.WillReturnError(failure) }, failure.Error()},
		{"row format", func(query *sqlmock.ExpectedQuery) {
			query.WillReturnRows(sqlmock.NewRows(columns).AddRow("invalid id", "harbor", "Harbor", "Steam", "EU", "Seller", 899, true))
		}, "Scan error"},
		{"out-of-range price", func(query *sqlmock.ExpectedQuery) {
			query.WillReturnRows(sqlmock.NewRows(columns).AddRow(7, "harbor", "Harbor", "Steam", "EU", "Seller", int64(maxPriceCents+1), true))
		}, ErrInvalidRequest.Error()},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, mock := mockOrders(t)
			test.set(mock.ExpectQuery("FROM offers AS offer").WithArgs("[7]"))
			result, err := PriceCart(ctx, db, []Selection{{OfferID: 7, Quantity: 1}})
			if result.Items != nil || err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("PriceCart = %v, %v; want an empty result and %q", result, err, test.want)
			}
		})
	}
}

func TestListAndReadRejectDatabaseFailures(t *testing.T) {
	failure := errors.New("order storage unavailable")
	for _, test := range []struct {
		name string
		set  func(sqlmock.Sqlmock)
		read func(*sql.DB) error
		want string
	}{
		{"list query", func(mock sqlmock.Sqlmock) {
			mock.ExpectQuery("FROM orders").WithArgs(int64(9)).WillReturnError(failure)
		}, func(db *sql.DB) error { _, err := List(context.Background(), db, 9); return err }, failure.Error()},
		{"list row", func(mock sqlmock.Sqlmock) {
			mock.ExpectQuery("FROM orders").WithArgs(int64(9)).WillReturnRows(
				sqlmock.NewRows([]string{"id", "total_cents", "created_at"}).AddRow("bad id", 999, time.Now()),
			)
		}, func(db *sql.DB) error { _, err := List(context.Background(), db, 9); return err }, "Scan error"},
		{"items query", func(mock sqlmock.Sqlmock) {
			expectOrderSummary(mock)
			mock.ExpectQuery("FROM order_items AS item").WithArgs(int64(9), int64(7)).WillReturnError(failure)
		}, func(db *sql.DB) error { _, err := Read(context.Background(), db, 9, 7); return err }, failure.Error()},
		{"items row", func(mock sqlmock.Sqlmock) {
			expectOrderSummary(mock)
			mock.ExpectQuery("FROM order_items AS item").WithArgs(int64(9), int64(7)).WillReturnRows(
				sqlmock.NewRows([]string{"offer", "quantity", "title", "platform", "region", "seller", "price", "code"}).
					AddRow("bad id", 1, "Harbor", "Steam", "EU", "Seller", 999, "demo-key"),
			)
		}, func(db *sql.DB) error { _, err := Read(context.Background(), db, 9, 7); return err }, "Scan error"},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, mock := mockOrders(t)
			test.set(mock)
			if err := test.read(db); err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("order history error = %v; want %q", err, test.want)
			}
		})
	}
}

func expectOrderSummary(mock sqlmock.Sqlmock) {
	mock.ExpectQuery("FROM orders WHERE user_id").WithArgs(int64(9), int64(7)).WillReturnRows(
		sqlmock.NewRows([]string{"id", "total_cents", "created_at"}).AddRow(7, 999, time.Now()),
	)
}

func TestPlacePropagatesTransactionFailures(t *testing.T) {
	failure := errors.New("purchase transaction interrupted")
	const key = "12345678-9abc-4def-8123-456789abcdef"
	cents := int64(899)
	lines := []PurchaseLine{{Selection: Selection{OfferID: 7, Quantity: 1}, PriceCents: &cents}}
	for _, name := range []string{"begin", "insert", "replay", "lock offer", "read key", "issue key", "update total", "commit"} {
		t.Run(name, func(t *testing.T) {
			db, mock := mockOrders(t)
			if name == "begin" {
				mock.ExpectBegin().WillReturnError(failure)
			} else {
				mock.ExpectBegin()
				expectPurchaseFailure(mock, name, key, failure)
				if name != "commit" {
					mock.ExpectRollback()
				}
			}
			id, replay, err := Place(context.Background(), db, 9, key, lines, "success")
			if id != 0 || replay != (name == "replay") || !errors.Is(err, failure) {
				t.Fatalf("Place = %d, replay=%t, %v; want no order and the injected failure", id, replay, err)
			}
		})
	}
}

func expectPurchaseFailure(mock sqlmock.Sqlmock, step, key string, failure error) {
	insert := mock.ExpectQuery("INSERT INTO orders").WithArgs(int64(9), key, sqlmock.AnyArg())
	switch step {
	case "insert":
		insert.WillReturnError(failure)
		return
	case "replay":
		insert.WillReturnRows(sqlmock.NewRows([]string{"id"}))
		mock.ExpectQuery("SELECT id, request_hash FROM orders").WithArgs(int64(9), key).WillReturnError(failure)
		return
	}
	insert.WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(3))
	offer := mock.ExpectQuery("FOR UPDATE OF offer").WithArgs(int64(7))
	if step == "lock offer" {
		offer.WillReturnError(failure)
		return
	}
	offer.WillReturnRows(sqlmock.NewRows([]string{"price", "active", "title", "platform", "region", "seller"}).
		AddRow(899, true, "Harbor", "Steam", "EU", "Seller"))
	readKey := mock.ExpectQuery("SELECT id FROM digital_keys").WithArgs(int64(7))
	if step == "read key" {
		readKey.WillReturnError(failure)
		return
	}
	readKey.WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(6))
	issue := mock.ExpectExec("UPDATE digital_keys").WithArgs(int64(6))
	if step == "issue key" {
		issue.WillReturnError(failure)
		return
	}
	issue.WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec("INSERT INTO order_items").WithArgs(
		int64(3), int64(7), int64(6), int64(899), "Harbor", "Steam", "EU", "Seller",
	).WillReturnResult(sqlmock.NewResult(0, 1))
	total := mock.ExpectExec("UPDATE orders").WithArgs(int64(3), int64(899))
	if step == "update total" {
		total.WillReturnError(failure)
		return
	}
	total.WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit().WillReturnError(failure)
}

func TestPlaceRejectsMissingOrInactiveOfferBeforeIssuingKey(t *testing.T) {
	const key = "12345678-9abc-4def-8123-456789abcdef"
	for _, name := range []string{"missing offer", "inactive offer"} {
		t.Run(name, func(t *testing.T) {
			db, mock := mockOrders(t)
			mock.ExpectBegin()
			mock.ExpectQuery("INSERT INTO orders").WithArgs(int64(9), key, sqlmock.AnyArg()).
				WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(3))
			rows := sqlmock.NewRows([]string{"price", "active", "title", "platform", "region", "seller"})
			if name == "inactive offer" {
				rows.AddRow(899, false, "Harbor", "Steam", "EU", "Seller")
			}
			mock.ExpectQuery("FOR UPDATE OF offer").WithArgs(int64(7)).WillReturnRows(rows)
			mock.ExpectRollback()

			lines := []PurchaseLine{{Selection: Selection{OfferID: 7, Quantity: 1}, PriceCents: new(int64(899))}}
			id, replay, err := Place(context.Background(), db, 9, key, lines, "success")
			if id != 0 || replay || !errors.Is(err, ErrOfferUnavailable) {
				t.Fatalf("Place = %d, replay=%t, %v; want no order and an unavailable offer", id, replay, err)
			}
		})
	}
}
