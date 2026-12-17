package httpapi_test

import (
	"audio-store/internal/cny"
	"audio-store/internal/httpapi"
	"context"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFinanceRateAndRetry(t *testing.T) {
	f := setup(t)
	quote := cny.Rate{Date: "2026-01-03", Micros: 12000000}
	h := httpapi.FinanceFixture(f.store, func(ctx context.Context) (cny.Rate, error) { return quote, nil })
	const input = `{"sku":"REED-BLUE","quantity":2,"currency":"CNY","unit_minor":1000,"rate_micros":12000000,"rate_source":"cbr","rate_date":"2026-01-03","extra_kopecks":120}`
	post := func(body string, status int) {
		req := httptest.NewRequest("POST", "/api/v1/admin/purchases", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", "ba300401-2333-465a-8834-123456789012")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		wantResponse(t, w, status, nil)
	}
	post(strings.Replace(input, "12000000", "11000000", 1), 409)
	f.stock(t, "REED-BLUE", 0)
	post(input, 201)
	quote.Micros++
	post(input, 200)
	post(strings.Replace(input, "12000000", "12000001", 1), 409)
	f.stock(t, "REED-BLUE", 2)
	for _, path := range []string{"purchases", "cny", "analytics"} {
		f.get(t, "/api/v1/admin/"+path, 404, nil)
	}
}
