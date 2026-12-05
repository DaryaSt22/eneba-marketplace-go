// Package main starts the marketplace HTTP server.
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"

	"marketplace/internal/catalog"
	"marketplace/internal/httpapi"
	"marketplace/migrations"
)

// main starts the server, probes startup, or inserts the demo catalog.
func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	if len(os.Args) == 2 {
		switch os.Args[1] {
		case "healthcheck":
			if err := checkHealth(port); err != nil {
				log.Fatal(err)
			}
			return
		case "seed-demo":
			if err := runSeedDemo(); err != nil {
				log.Fatal(err)
			}
			log.Print("Demo catalog seeded")
			return
		}
	}
	if err := run(port); err != nil {
		log.Fatal(err)
	}
}

// checkHealth checks whether the server on port has finished startup.
// It returns an error when the local startup endpoint fails or redirects.
func checkHealth(port string) error {
	client := &http.Client{
		Timeout: 2 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	response, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("startup check returned HTTP %d", response.StatusCode)
	}
	return nil
}

// run initializes PostgreSQL before serving the React bundle and catalog API.
// It listens on port and returns an error on initialization or server failure.
func run(port string) error {
	// Complete database startup within a deadline before serving requests.
	startup, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	database, err := openDatabase(startup)
	cancel()
	if err != nil {
		return err
	}
	defer func() { _ = database.Close() }()

	// Serve the frontend bundle and the API from the same origin.
	server := &http.Server{
		Addr:              "0.0.0.0:" + port,
		Handler:           httpapi.NewHandler(database, http.Dir("web")),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Printf("Serving marketplace on %s", server.Addr)
	return server.ListenAndServe()
}

// runSeedDemo applies migrations and seeds the configured database before exiting.
func runSeedDemo() error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	database, err := openDatabase(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = database.Close() }()
	return catalog.SeedDemo(ctx, database)
}

// openDatabase opens and migrates the configured database within ctx.
// The caller owns the returned database handle.
func openDatabase(ctx context.Context) (*sql.DB, error) {
	// Resolve the runtime configuration without logging the database URL.
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		return nil, errors.New("DATABASE_URL is required")
	}
	config, err := pgx.ParseConfig(databaseURL)
	if err != nil {
		return nil, errors.New("DATABASE_URL has an invalid PostgreSQL configuration")
	}
	// Confirm connectivity and apply pending migrations before returning the handle.
	database := stdlib.OpenDB(*config)
	database.SetMaxOpenConns(5)
	if err := database.PingContext(ctx); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("connect to PostgreSQL: %w", err)
	}
	if err := migrations.Apply(ctx, database); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("apply database migrations: %w", err)
	}
	return database, nil
}
