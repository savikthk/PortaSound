package httpapi_test

import (
	"errors"
	"testing"

	"audio-store/internal/shop"
)

func TestAnalyticsDates(t *testing.T) {
	f := setup(t)
	for _, period := range [][2]string{
		{"", ""},
		{"2026-02-29", "2026-03-01"},
		{"2026-10-10", "2026-09-10"},
		{"2024-01-01", "2025-01-01"},
		{"0000-01-01", "0000-01-01"},
	} {
		if _, err := f.store.Analytics(t.Context(), period[0], period[1]); !errors.Is(err, shop.ErrInvalidPeriod) {
			t.Fatalf("period %v: %v", period, err)
		}
	}
	a, err := f.store.Analytics(t.Context(), "2024-01-01", "2024-12-31")
	check(t, err)
	if len(a.Daily) != 366 || a.Daily[59].Date != "2024-02-29" || a.Top == nil || len(a.Top) != 0 ||
		a.Completed != 0 || a.AverageOrderKopecks != 0 || a.GrossProfitKopecks == nil || *a.GrossProfitKopecks != 0 {
		t.Fatalf("empty report: %+v", a)
	}
}

func TestAnalyticsMoscowSales(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	// Orders were placed before the selected period. Only completion in Moscow
	// counts, including the first instant and excluding the next midnight.
	_, err := f.db.Exec(ctx, `
		INSERT INTO orders (idempotency_key, request_hash, customer_name, phone, status, created_at, closed_at)
		SELECT gen_random_uuid(), 'hash', label, '+70000000000', status, '2026-01-01', closed_at::timestamptz
		FROM (VALUES
			('before','completed','2026-01-01 20:59:59Z'),
			('first','completed','2026-01-01 21:00:00Z'),
			('last','completed','2026-01-04 20:59:59.999Z'),
			('after','completed','2026-01-04 21:00:00Z'),
			('cancelled','cancelled','2026-01-03 15:00:00Z'),
			('open','shipped',NULL)
		) o(label,status,closed_at);
		INSERT INTO order_items (order_id,sku,product_name,variant_label,unit_price_kopecks,quantity,costed_quantity,cost_kopecks)
		SELECT id, 'REED-CLEAR', 'Reed', 'Clear', 15000, 2, 2, 10000 FROM orders;
		INSERT INTO order_items (order_id,sku,product_name,variant_label,unit_price_kopecks,quantity,costed_quantity,cost_kopecks)
		SELECT id, 'REED-BLUE', 'Reed', 'Blue', 11001, 1, 1, 12000 FROM orders WHERE customer_name='last';
		UPDATE variants SET stock=0;
		UPDATE variants SET stock=5, costed_stock=3, cost_kopecks=15000 WHERE sku='REED-CLEAR';
	`)
	check(t, err)
	a, err := f.store.Analytics(ctx, "2026-01-02", "2026-01-04")
	check(t, err)
	if a.Completed != 2 || a.UnitsSold != 5 || a.RevenueKopecks != 71001 || a.AverageOrderKopecks != 35501 ||
		a.CostKopecks == nil || *a.CostKopecks != 32000 || a.GrossProfitKopecks == nil || *a.GrossProfitKopecks != 39001 ||
		a.UnknownCostUnits != 0 || a.StockUnits != 5 || a.UnknownStockUnits != 2 || a.KnownStockCostKopecks != 15000 {
		t.Fatalf("totals: %+v", a)
	}
	if len(a.Top) != 2 || a.Top[0].SKU != "REED-CLEAR" || a.Top[0].Stock != 5 || a.Top[0].UnitsSold != 4 ||
		a.Top[0].RevenueKopecks != 60000 || a.Top[1].RevenueKopecks != 11001 {
		t.Fatalf("top: %+v", a.Top)
	}
	if len(a.Daily) != 3 || a.Daily[0].RevenueKopecks != 30000 || a.Daily[1].Completed != 0 ||
		a.Daily[2].Completed != 1 || a.Daily[2].RevenueKopecks != 41001 {
		t.Fatalf("daily: %+v", a.Daily)
	}
	_, err = f.db.Exec(ctx, `
		UPDATE order_items SET costed_quantity=1, cost_kopecks=5000
		WHERE sku='REED-CLEAR' AND order_id=(SELECT id FROM orders WHERE customer_name='last')`)
	check(t, err)
	a, err = f.store.Analytics(ctx, "2026-01-04", "2026-01-04")
	check(t, err)
	if a.RevenueKopecks != 41001 || a.UnknownCostUnits != 1 || a.CostKopecks != nil || a.GrossProfitKopecks != nil {
		t.Fatalf("partial costs: %+v", a)
	}
}

func TestAnalyticsPurchaseSeparateFromCostOfGoods(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	_, _, err := f.store.RecordPurchase(ctx, "9ee6ec28-92fa-40f7-82ae-552e1ab13d11", shop.PurchaseInput{
		SKU: "REED-BLUE", Quantity: 3, Currency: "CNY", UnitMinor: 10000,
		RateMicros: 12500000, RateSource: "manual", ExtraKopecks: 3000,
	})
	check(t, err)
	_, err = f.db.Exec(ctx, "UPDATE purchases SET created_at='2026-03-01 21:00:00Z'")
	check(t, err)
	a, err := f.store.Analytics(ctx, "2026-03-02", "2026-03-02")
	check(t, err)
	if a.PurchasesKopecks != 378000 || a.KnownStockCostKopecks != 378000 ||
		a.CostKopecks == nil || *a.CostKopecks != 0 || a.GrossProfitKopecks == nil || *a.GrossProfitKopecks != 0 {
		t.Fatalf("unsold purchase: %+v", a)
	}
	a, err = f.store.Analytics(ctx, "2026-03-01", "2026-03-01")
	check(t, err)
	if a.PurchasesKopecks != 0 || a.KnownStockCostKopecks != 378000 {
		t.Fatalf("prior period with live inventory: %+v", a)
	}
}
