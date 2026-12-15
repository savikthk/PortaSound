package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"time"

	"audio-store/internal/shop"

	"github.com/jackc/pgx/v5/pgconn"
)

type api struct{ store *shop.Store }

func Handler(s *shop.Store, adminToken string) http.Handler {
	a := api{store: s}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", a.health)
	mux.HandleFunc("GET /api/v1/products", a.catalog)
	mux.HandleFunc("GET /api/v1/products/{slug}", a.product)
	mux.HandleFunc("POST /api/v1/orders", a.checkout)
	a.registerAdmin(mux, adminToken)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		mux.ServeHTTP(w, r.WithContext(ctx))
	})
}

func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(data); err != nil {
		slog.Error("encode response", "error", err)
	}
}

func fail(w http.ResponseWriter, status int, code string) {
	respond(w, status, map[string]string{"error": code})
}

func serverError(w http.ResponseWriter, err error) {
	// Database error details can contain customer data. Log only diagnostic codes.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		slog.Error("store request failed", "sqlstate", pgErr.Code)
	} else {
		slog.Error("store request failed", "type", fmt.Sprintf("%T", err))
	}
	fail(w, http.StatusInternalServerError, "internal_error")
}

func (a api) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), time.Second)
	defer cancel()
	if a.store.Ping(ctx) != nil {
		fail(w, http.StatusServiceUnavailable, "db_unavailable")
		return
	}
	respond(w, http.StatusOK, map[string]string{"status": "ok"})
}

func readJSON(w http.ResponseWriter, r *http.Request, out any) bool {
	if media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || media != "application/json" || len(r.Header.Values("Content-Type")) != 1 {
		fail(w, http.StatusUnsupportedMediaType, "json_required")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(out); err != nil || dec.Decode(new(any)) != io.EOF {
		fail(w, http.StatusBadRequest, "invalid_json")
		return false
	}
	return true
}

func requestKey(w http.ResponseWriter, r *http.Request) string {
	keys := r.Header.Values("Idempotency-Key")
	if len(keys) != 1 || keys[0] == "" {
		fail(w, http.StatusBadRequest, "idempotency_key_required")
		return ""
	}
	return keys[0]
}

func (a api) checkout(w http.ResponseWriter, r *http.Request) {
	key := requestKey(w, r)
	var order shop.Checkout
	if key == "" || !readJSON(w, r, &order) {
		return
	}
	receipt, created, err := a.store.Place(r.Context(), key, order)
	switch {
	case errors.Is(err, shop.ErrInvalidOrder):
		fail(w, http.StatusBadRequest, "invalid_order")
	case errors.Is(err, shop.ErrUnavailable):
		fail(w, http.StatusConflict, "item_unavailable")
	case errors.Is(err, shop.ErrPriceChanged):
		fail(w, http.StatusConflict, "price_changed")
	case errors.Is(err, shop.ErrKeyReused):
		fail(w, http.StatusConflict, "idempotency_key_reused")
	case err != nil:
		serverError(w, err)
	case created:
		respond(w, http.StatusCreated, receipt)
	default:
		respond(w, http.StatusOK, receipt)
	}
}
