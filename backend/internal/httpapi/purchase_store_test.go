package httpapi_test

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"

	"audio-store/internal/shop"
)

func TestPurchaseAtomicRetry(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	p := shop.PurchaseInput{SKU: "REED-BLUE", Currency: "CNY", UnitMinor: 1, Quantity: 3,
		RateMicros: 10_500_000, RateSource: "cbr", RateDate: "2026-01-02", ExtraKopecks: 3}
	if _, found, err := f.store.ReplayPurchase(ctx, key, p); found || err != nil {
		t.Fatal(found, err)
	}
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			got, _, err := f.store.RecordPurchase(ctx, key, p)
			// Rounding each unit instead would give 36.
			if err != nil || got.TotalKopecks != 35 || got.Stock != 3 || got.PurchaseInput != p {
				t.Errorf("purchase %+v: %v", got, err)
			}
		})
	}
	wg.Wait()
	f.stock(t, p.SKU, 3)
	log, err := f.store.Purchases(ctx, 10, 0)
	check(t, err)
	if len(log) != 1 || log[0].PurchaseInput != p {
		t.Fatal(log)
	}
	moves, err := f.store.StockChanges(ctx, 10, 0)
	check(t, err)
	if len(moves) != 1 || moves[0].Delta != 3 || moves[0].Reason != "Закупка" {
		t.Fatal(moves)
	}
	if got, found, err := f.store.ReplayPurchase(ctx, key, p); err != nil || !found || got != log[0] {
		t.Fatal(got, found, err)
	}
	p.RateMicros++
	if _, _, err := f.store.ReplayPurchase(ctx, key, p); !errors.Is(err, shop.ErrKeyReused) {
		t.Fatal(err)
	}
	if _, _, err := f.store.RecordPurchase(ctx, key, p); !errors.Is(err, shop.ErrKeyReused) {
		t.Fatal(err)
	}
	f.stock(t, p.SKU, 3)
}

func TestInventoryCostSnapshot(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	p := shop.PurchaseInput{SKU: "TIDE-GRAPHITE", Currency: "RUB", Quantity: 3, UnitMinor: 11000, RateMicros: 1000000, RateSource: "rub", ExtraKopecks: 2}
	assertStock := func(stock, known, cost int) {
		t.Helper()
		var s, k, c int
		check(t, f.db.QueryRow(ctx, `SELECT stock,costed_stock,cost_kopecks FROM variants WHERE sku=$1`, p.SKU).Scan(&s, &k, &c))
		if s != stock || k != known || c != cost {
			t.Fatalf("stock %d/%d/%d, expected %d/%d/%d", s, k, c, stock, known, cost)
		}
	}
	_, _, err := f.store.RecordPurchase(ctx, key, p)
	check(t, err)
	assertStock(4, 3, 33002)
	var sale shop.Checkout
	check(t, json.Unmarshal([]byte(lastPair), &sale))
	sale.Items[0].Quantity = 2
	r, _, err := f.store.Place(ctx, key, sale)
	check(t, err)
	assertStock(2, 2, 22001)
	var known, cost int
	check(t, f.db.QueryRow(ctx, "SELECT costed_quantity,cost_kopecks FROM order_items WHERE order_id=$1", r.ID).Scan(&known, &cost))
	if known != 1 || cost != 11001 {
		t.Fatal(known, cost)
	}
	body, err := json.Marshal(r)
	check(t, err)
	if strings.Contains(string(body), "cost") {
		t.Fatalf("public receipt exposes cost %s", body)
	}
	p.UnitMinor = 22000
	p.Quantity = 1
	p.ExtraKopecks = 0
	_, _, err = f.store.RecordPurchase(ctx, "20000000-0000-4000-8000-000000000022", p)
	check(t, err)
	assertStock(3, 3, 44001)
	check(t, f.store.CloseOrder(ctx, r.ID, "cancelled"))
	check(t, f.store.CloseOrder(ctx, r.ID, "cancelled"))
	assertStock(5, 4, 55002)
	_, _, err = f.store.AdjustStock(ctx, key, shop.Adjustment{SKU: p.SKU, Delta: -2, Reason: "Утрата"})
	check(t, err)
	assertStock(3, 3, 41251)
	sale.Items[0].Quantity = 3
	r, _, err = f.store.Place(ctx, "20000000-0000-4000-8000-000000000023", sale)
	check(t, err)
	check(t, f.store.CloseOrder(ctx, r.ID, "completed"))
	assertStock(0, 0, 0)
	check(t, f.db.QueryRow(ctx, "SELECT costed_quantity,cost_kopecks FROM order_items WHERE order_id=$1", r.ID).Scan(&known, &cost))
	if known != 3 || cost != 41251 {
		t.Fatal(known, cost)
	}
}

func TestRejectedPurchase(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	p := shop.PurchaseInput{SKU: "MISSING", Quantity: 1, Currency: "RUB", UnitMinor: 100, RateMicros: 1000000, RateSource: "rub"}
	if _, _, err := f.store.RecordPurchase(ctx, key, p); !errors.Is(err, shop.ErrUnknownSKU) {
		t.Fatal(err)
	}
	p.SKU = "REED-CLEAR"
	p.RateSource = "cbr"
	if _, _, err := f.store.RecordPurchase(ctx, key, p); !errors.Is(err, shop.ErrInvalidPurchase) {
		t.Fatal(err)
	}
	p.RateSource = "rub"
	_, err := f.db.Exec(ctx, "UPDATE variants SET stock=2147483647 WHERE sku=$1", p.SKU)
	check(t, err)
	if _, _, err := f.store.RecordPurchase(ctx, key, p); !errors.Is(err, shop.ErrStockConflict) {
		t.Fatal(err)
	}
	rows, err := f.store.Purchases(ctx, 10, 0)
	check(t, err)
	if len(rows) != 0 {
		t.Fatal(rows)
	}
}
