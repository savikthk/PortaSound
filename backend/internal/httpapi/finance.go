package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"audio-store/internal/cny"
	"audio-store/internal/shop"
)

type currentRate func(context.Context) (cny.Rate, error)

func (a api) registerFinance(mux *http.ServeMux, rate currentRate) {
	mux.HandleFunc("GET /api/v1/admin/cny", func(w http.ResponseWriter, r *http.Request) {
		quote, err := rate(r.Context())
		if err != nil {
			fail(w, 503, "rate_unavailable")
			return
		}
		respond(w, 200, quote)
	})
	mux.HandleFunc("GET /api/v1/admin/analytics", func(w http.ResponseWriter, r *http.Request) {
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || len(q) != 2 || len(q["from"]) != 1 || len(q["to"]) != 1 {
			fail(w, 400, "invalid_period")
			return
		}
		report, err := a.store.Analytics(r.Context(), q.Get("from"), q.Get("to"))
		if errors.Is(err, shop.ErrInvalidPeriod) {
			fail(w, 400, "invalid_period")
			return
		}
		if err != nil {
			serverError(w, err)
			return
		}
		respond(w, 200, report)
	})
	mux.HandleFunc("GET /api/v1/admin/purchases", func(w http.ResponseWriter, r *http.Request) {
		p, err := parseList(r.URL.RawQuery, false)
		if err != nil {
			fail(w, 400, "invalid_filter")
			return
		}
		rows, err := a.store.Purchases(r.Context(), p.limit+1, p.offset)
		sendList(w, rows, p.limit, err)
	})
	mux.HandleFunc("POST /api/v1/admin/purchases", func(w http.ResponseWriter, r *http.Request) {
		key := requestKey(w, r)
		var in shop.PurchaseInput
		if key == "" || !readJSON(w, r, &in) {
			return
		}
		if in.RateSource == "cbr" {
			old, exists, err := a.store.ReplayPurchase(r.Context(), key, in)
			if err != nil {
				purchaseError(w, err)
				return
			}
			if exists {
				auditObject(w, in.SKU)
				respond(w, 200, old)
				return
			}
			quote, err := rate(r.Context())
			if err != nil {
				fail(w, 503, "rate_unavailable")
				return
			}
			if in.RateMicros != quote.Micros || in.RateDate != quote.Date {
				fail(w, 409, "rate_changed")
				return
			}
		}
		row, created, err := a.store.RecordPurchase(r.Context(), key, in)
		if err != nil {
			purchaseError(w, err)
			return
		}
		auditObject(w, in.SKU)
		if created {
			respond(w, 201, row)
		} else {
			respond(w, 200, row)
		}
	})
}

func purchaseError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, shop.ErrInvalidPurchase):
		fail(w, 400, "invalid_purchase")
	case errors.Is(err, shop.ErrUnknownSKU):
		fail(w, 404, "sku_not_found")
	case errors.Is(err, shop.ErrKeyReused):
		fail(w, 409, "idempotency_key_reused")
	case errors.Is(err, shop.ErrStockConflict):
		fail(w, 409, "stock_conflict")
	default:
		serverError(w, err)
	}
}
