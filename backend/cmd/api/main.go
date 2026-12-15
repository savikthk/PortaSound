package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"audio-store/internal/httpapi"
	"audio-store/internal/shop"

	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		slog.Error("shop", "error", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 1 && args[0] == "health" {
		return checkHealth()
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	db, err := pgxpool.New(startup, os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer db.Close()
	store := shop.New(db)
	if len(args) > 0 {
		return manage(startup, store, args)
	}
	if err := store.Migrate(startup); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	cancel()
	srv := &http.Server{
		Addr:              ":8080",
		Handler:           httpapi.Handler(store, os.Getenv("ADMIN_TOKEN")),
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       8 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	done := make(chan error, 1)
	go func() {
		slog.Info("PortaSound API listening", "address", srv.Addr)
		done <- srv.ListenAndServe()
	}()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		return srv.Shutdown(shutdown)
	}
}

func manage(ctx context.Context, store *shop.Store, args []string) error {
	switch {
	case len(args) == 1 && args[0] == "import":
		return store.ImportCatalog(ctx, os.Stdin)
	case len(args) == 1 && args[0] == "orders":
		orders, err := store.OpenOrders(ctx)
		if err != nil {
			return err
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(orders)
	case len(args) == 2 && args[0] == "cancel":
		return store.CloseOrder(ctx, args[1], "cancelled")
	case len(args) == 2 && args[0] == "complete":
		return store.CloseOrder(ctx, args[1], "completed")
	default:
		return errors.New("usage: /shop [import | orders | cancel ORDER_ID | complete ORDER_ID]")
	}
}

func checkHealth() error {
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:8080/health")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errors.New(resp.Status)
	}
	return nil
}
