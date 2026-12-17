package httpapi_test

import (
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"

	"audio-store/internal/httpapi"
	"audio-store/internal/shop"
)

func TestOrderLifecycleAndStats(t *testing.T) {
	f := setup(t)
	h := httpapi.SellerFixture(f.store, token)
	get := func(path string) *httptest.ResponseRecorder {
		return sellerRequest(h, "GET", path, "", "", "Bearer "+token)
	}
	wantResponse(t, sellerRequest(h, "GET", "/stats", "", ""), 401, nil)
	wantResponse(t, get("/stats?status=completed"), 400, nil)
	// Decode exactly the allowed fields, including zero totals and no personal data.
	checkStats := func(want shop.SalesStats) {
		t.Helper()
		var got map[string]int64
		wantResponse(t, get("/stats"), 200, &got)
		expected := map[string]int64{
			"new": want.New, "processing": want.Processing, "shipped": want.Shipped,
			"completed": want.Completed, "cancelled": want.Cancelled,
			"units_sold": want.UnitsSold, "revenue_kopecks": want.RevenueKopecks,
		}
		if !reflect.DeepEqual(got, expected) {
			t.Fatalf("stats = %v, want %v", got, expected)
		}
	}
	checkStats(shop.SalesStats{})
	var sale, cancelled shop.Receipt
	wantResponse(t, f.order(key, cart), 201, &sale)
	wantResponse(t, f.order("30000000-0000-4000-8000-000000000002", lastPair), 201, &cancelled)
	checkStats(shop.SalesStats{New: 2})

	set := func(id, status string, code int) {
		t.Helper()
		res := sellerRequest(h, "POST", "/orders/"+id, "", `{"status":"`+status+`"}`, "Bearer "+token)
		wantResponse(t, res, code, nil)
	}
	checkOpen := func(status string) {
		t.Helper()
		var page struct {
			Items []shop.ManagedOrder `json:"items"`
		}
		wantResponse(t, get("/orders?status="+status), 200, &page)
		if len(page.Items) != 1 || page.Items[0].ID != sale.ID || page.Items[0].Status != status {
			t.Fatalf("unexpected %s order page", status)
		}
		open, err := f.store.OpenOrders(t.Context())
		check(t, err)
		if len(open) != 2 {
			t.Fatalf("CLI lost an open order after %s", status)
		}
	}
	set(sale.ID, "shipped", 409)
	set(sale.ID, "processing", 200)
	set(sale.ID, "processing", 200)
	checkOpen("processing")
	checkStats(shop.SalesStats{New: 1, Processing: 1})
	set(sale.ID, "shipped", 200)
	set(sale.ID, "processing", 409)
	set(sale.ID, "cancelled", 409)
	checkOpen("shipped")
	checkStats(shop.SalesStats{New: 1, Shipped: 1})
	f.stock(t, "REED-CLEAR", 3)
	f.stock(t, "LINE-2P-35", 6)

	set(cancelled.ID, "processing", 200)
	set(cancelled.ID, "cancelled", 200)
	set(cancelled.ID, "shipped", 409)
	_, err := f.db.Exec(t.Context(), "UPDATE variants SET price_kopecks=100 WHERE sku='REED-CLEAR'")
	check(t, err)
	set(sale.ID, "completed", 200)
	set(sale.ID, "completed", 200)
	set(sale.ID, "cancelled", 409)
	checkStats(shop.SalesStats{Completed: 1, Cancelled: 1, UnitsSold: 3, RevenueKopecks: 1197000})
	f.stock(t, "REED-CLEAR", 3)
	f.stock(t, "LINE-2P-35", 6)
	f.stock(t, "TIDE-GRAPHITE", 1)
}

func TestConcurrentProcessedOrderCancellation(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	var sale shop.Receipt
	wantResponse(t, f.order(key, cart), 201, &sale)
	check(t, f.store.SetOrderStatus(ctx, sale.ID, "processing"))
	var wg sync.WaitGroup
	start := make(chan struct{})
	for range 8 {
		wg.Go(func() {
			<-start
			if err := f.store.SetOrderStatus(ctx, sale.ID, "cancelled"); err != nil {
				t.Error(err)
			}
		})
	}
	close(start)
	wg.Wait()
	f.stock(t, "REED-CLEAR", 4)
	f.stock(t, "LINE-2P-35", 8)
}

func TestProcessingOrderKeepsRoomForReturns(t *testing.T) {
	f := setup(t)
	var sale shop.Receipt
	wantResponse(t, f.order(key, lastPair), 201, &sale)
	check(t, f.store.SetOrderStatus(t.Context(), sale.ID, "processing"))
	_, err := f.db.Exec(t.Context(), "UPDATE variants SET stock=2147483646 WHERE sku='TIDE-GRAPHITE'")
	check(t, err)
	_, _, err = f.store.AdjustStock(t.Context(), key, shop.Adjustment{SKU: "TIDE-GRAPHITE", Delta: 1, Reason: "Проверка резерва"})
	if err != shop.ErrStockConflict {
		t.Fatal("missing room for a pending return", err)
	}
	check(t, f.store.SetOrderStatus(t.Context(), sale.ID, "cancelled"))
	f.stock(t, "TIDE-GRAPHITE", 2147483647)
}
