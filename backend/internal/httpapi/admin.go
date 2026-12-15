package httpapi

import (
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"audio-store/internal/shop"
)

var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9._~+/-]+={0,2}$`)

func (a api) registerAdmin(mux *http.ServeMux, token string) {
	if token == "" {
		return
	}
	if len(token) < 32 || len(token) > 512 || !tokenPattern.MatchString(token) {
		slog.Warn("admin routes disabled: invalid ADMIN_TOKEN configuration")
		return
	}
	admin := http.NewServeMux()
	admin.HandleFunc("GET /api/v1/admin/orders", a.orders)
	admin.HandleFunc("POST /api/v1/admin/orders/{id}", a.closeOrder)
	admin.HandleFunc("GET /api/v1/admin/stock", a.stock)
	admin.HandleFunc("POST /api/v1/admin/stock", a.adjustStock)
	admin.HandleFunc("GET /api/v1/admin/stock/adjustments", a.stockChanges)

	expected := sha256.Sum256([]byte(token))
	mux.HandleFunc("/api/v1/admin/", func(w http.ResponseWriter, r *http.Request) {
		scheme, value, ok := strings.Cut(r.Header.Get("Authorization"), " ")
		got := sha256.Sum256([]byte(value))
		if len(r.Header.Values("Authorization")) != 1 || !ok || !strings.EqualFold(scheme, "Bearer") ||
			subtle.ConstantTimeCompare(got[:], expected[:]) != 1 {
			w.Header().Set("WWW-Authenticate", `Bearer realm="seller"`)
			fail(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		admin.ServeHTTP(w, r)
	})
}

type listParams struct {
	limit, offset int
	status        string
}

func parseList(query string, orders bool) (listParams, error) {
	p := listParams{limit: 50, status: "new"}
	q, err := url.ParseQuery(query)
	if err != nil {
		return p, errFilter
	}
	for key, values := range q {
		if len(values) != 1 {
			return p, errFilter
		}
		switch key {
		case "status":
			if !orders || (values[0] != "new" && values[0] != "completed" && values[0] != "cancelled") {
				return p, errFilter
			}
			p.status = values[0]
		case "limit":
			p.limit, err = strconv.Atoi(values[0])
			if err != nil || p.limit < 1 || p.limit > 100 {
				return p, errFilter
			}
		case "offset":
			p.offset, err = strconv.Atoi(values[0])
			if err != nil || p.offset < 0 || p.offset > 1_000_000 {
				return p, errFilter
			}
		default:
			return p, errFilter
		}
	}
	return p, nil
}

func sendList[T any](w http.ResponseWriter, items []T, limit int, err error) {
	if err != nil {
		serverError(w, err)
		return
	}
	if items == nil {
		items = []T{}
	}
	respond(w, http.StatusOK, struct {
		Items   []T  `json:"items"`
		HasMore bool `json:"has_more"`
	}{items[:min(limit, len(items))], len(items) > limit})
}

func (a api) orders(w http.ResponseWriter, r *http.Request) {
	p, err := parseList(r.URL.RawQuery, true)
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_filter")
		return
	}
	items, err := a.store.Orders(r.Context(), p.status, p.limit+1, p.offset)
	sendList(w, items, p.limit, err)
}

func (a api) closeOrder(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Status string `json:"status"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	id := r.PathValue("id")
	err := a.store.CloseOrder(r.Context(), id, body.Status)
	switch {
	case errors.Is(err, shop.ErrInvalidOrder):
		fail(w, http.StatusBadRequest, "invalid_order")
	case errors.Is(err, shop.ErrOrderNotFound):
		fail(w, http.StatusNotFound, "order_not_found")
	case errors.Is(err, shop.ErrClosed):
		fail(w, http.StatusConflict, "order_closed")
	case err != nil:
		serverError(w, err)
	default:
		respond(w, http.StatusOK, map[string]string{"id": id, "status": body.Status})
	}
}

func (a api) stock(w http.ResponseWriter, r *http.Request) {
	p, err := parseList(r.URL.RawQuery, false)
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_filter")
		return
	}
	items, err := a.store.Stock(r.Context(), p.limit+1, p.offset)
	sendList(w, items, p.limit, err)
}

func (a api) stockChanges(w http.ResponseWriter, r *http.Request) {
	p, err := parseList(r.URL.RawQuery, false)
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_filter")
		return
	}
	items, err := a.store.StockChanges(r.Context(), p.limit+1, p.offset)
	sendList(w, items, p.limit, err)
}

func (a api) adjustStock(w http.ResponseWriter, r *http.Request) {
	key := requestKey(w, r)
	var input shop.Adjustment
	if key == "" || !readJSON(w, r, &input) {
		return
	}
	change, created, err := a.store.AdjustStock(r.Context(), key, input)
	switch {
	case errors.Is(err, shop.ErrInvalidAdjustment):
		fail(w, http.StatusBadRequest, "invalid_adjustment")
	case errors.Is(err, shop.ErrUnknownSKU):
		fail(w, http.StatusNotFound, "sku_not_found")
	case errors.Is(err, shop.ErrKeyReused):
		fail(w, http.StatusConflict, "idempotency_key_reused")
	case errors.Is(err, shop.ErrStockConflict):
		fail(w, http.StatusConflict, "stock_conflict")
	case err != nil:
		serverError(w, err)
	case created:
		respond(w, http.StatusCreated, change)
	default:
		respond(w, http.StatusOK, change)
	}
}
