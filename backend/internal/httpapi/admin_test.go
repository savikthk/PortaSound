package httpapi_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"audio-store/internal/httpapi"
	"audio-store/internal/shop"
)

const (
	token      = "only-for-local-tests-1234567890123456789"
	prefix     = "/api/v1/admin"
	adjustment = `{"sku":"REED-CLEAR","delta":3,"reason":"Поставка"}`
)

func sellerRequest(h http.Handler, method, path, key, body string, auth ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, prefix+path, strings.NewReader(body))
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	for _, value := range auth {
		r.Header.Add("Authorization", value)
	}
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func wantResponse(t *testing.T, w *httptest.ResponseRecorder, code int, out any) {
	t.Helper()
	if w.Code != code || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("want HTTP %d no-store, got %d %v %s", code, w.Code, w.Header(), w.Body)
	}
	if out != nil {
		check(t, json.Unmarshal(w.Body.Bytes(), out))
	}
}

func TestAdminAuth(t *testing.T) {
	for _, config := range []string{"", "short", strings.Repeat("x", 513), token + " ", token + ",wrong"} {
		h := httpapi.Handler(nil, config)
		wantResponse(t, sellerRequest(h, "GET", "/orders", "", "", "Bearer "+config), 404, nil)
	}
	h := httpapi.Handler(nil, token)
	valid := "Bearer " + token
	for _, auth := range [][]string{nil, {"Basic " + token}, {"Bearer " + token + "x"}, {valid, valid}, {valid + ", " + valid}, {"Bearer  " + token}} {
		r := sellerRequest(h, "GET", "/orders?token="+token, "", "", auth...)
		wantResponse(t, r, 401, nil)
		if r.Header().Get("WWW-Authenticate") == "" || strings.Contains(r.Body.String(), token) {
			t.Fatal("invalid authentication challenge")
		}
	}
	for _, path := range []string{"/stock", "/stock/adjustments", "/orders", "/orders/" + key} {
		wantResponse(t, sellerRequest(h, "POST", path, key, adjustment), 401, nil)
	}
}

func TestAdminOrders(t *testing.T) {
	f := setup(t)
	h := httpapi.Handler(f.store, token)
	var receipt shop.Receipt
	wantResponse(t, f.order(key, cart), 201, &receipt)
	denied := sellerRequest(h, "GET", "/orders", "", "", "Bearer invalid")
	wantResponse(t, denied, 401, nil)
	if strings.Contains(denied.Body.String(), "70000000000") || strings.Contains(denied.Body.String(), receipt.ID) {
		t.Fatal("seller information exposed")
	}
	get := func(path string) *httptest.ResponseRecorder {
		return sellerRequest(h, "GET", path, "", "", "Bearer "+token)
	}
	closeOrder := func(id, status string) *httptest.ResponseRecorder {
		return sellerRequest(h, "POST", "/orders/"+id, "", `{"status":"`+status+`"}`, "Bearer "+token)
	}

	var page struct {
		Items []shop.ManagedOrder `json:"items"`
	}
	wantResponse(t, get("/orders"), 200, &page)
	if len(page.Items) != 1 || page.Items[0].ID != receipt.ID || page.Items[0].Phone != "+70000000000" || len(page.Items[0].Items) != 2 {
		t.Fatalf("missing order details: %+v", page)
	}
	wantResponse(t, get("/orders?status=unknown"), 400, nil)
	wantResponse(t, closeOrder(key, "cancelled"), 404, nil)
	wantResponse(t, closeOrder(receipt.ID, "new"), 400, nil)
	wantResponse(t, sellerRequest(h, "POST", "/orders/"+receipt.ID, "", `{"status":"cancelled"}`), 401, nil)
	f.stock(t, "REED-CLEAR", 3)
	wantResponse(t, closeOrder(receipt.ID, "cancelled"), 200, nil)
	wantResponse(t, closeOrder(receipt.ID, "cancelled"), 200, nil)
	wantResponse(t, closeOrder(receipt.ID, "completed"), 409, nil)
	f.stock(t, "REED-CLEAR", 4)
	wantResponse(t, get("/orders"), 200, &page)
	if page.Items == nil || len(page.Items) != 0 {
		t.Fatal("expected empty array")
	}
	wantResponse(t, get("/orders?status=cancelled"), 200, &page)
	if len(page.Items) != 1 || page.Items[0].Status != "cancelled" {
		t.Fatal("missing cancelled order")
	}
}

func TestAdminStock(t *testing.T) {
	f := setup(t)
	h := httpapi.Handler(f.store, token)
	get := func(path string) *httptest.ResponseRecorder {
		return sellerRequest(h, "GET", "/stock"+path, "", "", "Bearer "+token)
	}
	post := func(k, body string) *httptest.ResponseRecorder {
		return sellerRequest(h, "POST", "/stock", k, body, "Bearer "+token)
	}
	var page struct {
		Items   []shop.StockItem `json:"items"`
		HasMore bool             `json:"has_more"`
	}
	wantResponse(t, get("?limit=2&offset=0"), 200, &page)
	if !page.HasMore || len(page.Items) != 2 || page.Items[0].SKU == "" || !page.Items[0].Active {
		t.Fatalf("invalid stock page: %+v", page)
	}
	for _, query := range []string{"?limit=0", "?limit=101", "?offset=-1", "?status=new", "?offset=0&offset=1", "?extra=1"} {
		wantResponse(t, get(query), 400, nil)
	}
	wantResponse(t, sellerRequest(h, "POST", "/stock", key, adjustment, "Bearer invalid"), 401, nil)
	wantResponse(t, post("", adjustment), 400, nil)
	wantResponse(t, post("bad", adjustment), 400, nil)
	wantResponse(t, post(key, adjustment+"{}"), 400, nil)
	wantResponse(t, post(key, strings.Replace(adjustment, "Поставка", " ", 1)), 400, nil)
	wantResponse(t, post(key, strings.Replace(adjustment, "Поставка", strings.Repeat("я", 201), 1)), 400, nil)
	wantResponse(t, post(key, strings.Replace(adjustment, "REED-CLEAR", "UNKNOWN", 1)), 404, nil)
	wantResponse(t, post(key, strings.Replace(adjustment, "3", "0", 1)), 400, nil)
	wantResponse(t, post(key, strings.Replace(adjustment, "3", "1000001", 1)), 400, nil)
	wantResponse(t, post(key, strings.Replace(adjustment, "3", "-5", 1)), 409, nil)
	f.stock(t, "REED-CLEAR", 4)

	var change shop.StockChange
	first := post(key, adjustment)
	wantResponse(t, first, 201, &change)
	if change.Stock != 7 || change.SKU != "REED-CLEAR" || change.Delta != 3 || change.CreatedAt.IsZero() {
		t.Fatalf("invalid stock receipt: %+v", change)
	}
	wantResponse(t, post(key, strings.Replace(adjustment, "3", "4", 1)), 409, nil)
	wantResponse(t, post("00000000-0000-4000-8000-000000000022", strings.Replace(adjustment, "3", "-2", 1)), 201, nil)
	replay := post(key, adjustment)
	wantResponse(t, replay, 200, nil)
	if replay.Body.String() != first.Body.String() {
		t.Fatal("changed stock receipt")
	}
	f.stock(t, "REED-CLEAR", 5)
	var log struct {
		Items []shop.StockChange `json:"items"`
	}
	wantResponse(t, get("/adjustments"), 200, &log)
	if len(log.Items) != 2 || log.Items[0].Stock != 5 || log.Items[1].Stock != 7 {
		t.Fatalf("stock history: %+v", log)
	}
}

func TestConcurrentAdjustments(t *testing.T) {
	for _, sameKey := range []bool{false, true} {
		t.Run(fmt.Sprintf("same_key_%t", sameKey), func(t *testing.T) {
			f := setup(t)
			h := httpapi.Handler(f.store, token)
			const n = 8
			var wg sync.WaitGroup
			start := make(chan struct{})
			codes := make(chan int, n)
			for i := range n {
				wg.Go(func() {
					k := key
					if !sameKey {
						k = fmt.Sprintf("10000000-0000-4000-8000-%012d", i)
					}
					<-start
					codes <- sellerRequest(h, "POST", "/stock", k, `{"sku":"TIDE-GRAPHITE","delta":-1,"reason":"Брак"}`, "Bearer "+token).Code
				})
			}
			close(start)
			wg.Wait()
			close(codes)
			counts := map[int]int{}
			for code := range codes {
				counts[code]++
			}
			if counts[201] != 1 || (sameKey && counts[200] != n-1) || (!sameKey && counts[409] != n-1) {
				t.Fatalf("unexpected results: %v", counts)
			}
			f.stock(t, "TIDE-GRAPHITE", 0)
		})
	}
}
