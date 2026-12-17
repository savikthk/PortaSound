package httpapi_test

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"audio-store/internal/httpapi"
	"audio-store/internal/shop"

	"github.com/jackc/pgx/v5/pgxpool"
)

type fixture struct {
	db      *pgxpool.Pool
	store   *shop.Store
	handler http.Handler
}

func setup(t *testing.T) fixture {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("run make test for PostgreSQL integration tests")
	}
	ctx := t.Context()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil || cfg.ConnConfig.Database != "audio_test" {
		t.Fatal("TEST_DATABASE_URL must point to audio_test")
	}
	// Each case owns a schema in the temporary test database.
	schema := fmt.Sprintf("test_%x", rand.Text())
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	check(t, err)
	t.Cleanup(db.Close)
	_, err = db.Exec(ctx, "CREATE SCHEMA "+schema)
	check(t, err)
	t.Cleanup(func() {
		_, err := db.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		if err != nil {
			t.Error(err)
		}
	})
	store := shop.New(db)
	check(t, store.Migrate(ctx))
	check(t, store.Migrate(ctx))
	seed, err := os.Open("../../testdata/demo.json")
	check(t, err)
	defer seed.Close()
	check(t, store.ImportCatalog(ctx, seed))
	return fixture{db, store, httpapi.Public(store)}
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func (f fixture) get(t *testing.T, path string, status int, out any) {
	t.Helper()
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	if rec.Code != status {
		t.Fatalf("%s: got %d: %s", path, rec.Code, rec.Body)
	}
	if out != nil {
		check(t, json.Unmarshal(rec.Body.Bytes(), out))
	}
}

func (f fixture) order(key, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", "/api/v1/orders", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, r)
	return rec
}

func (f fixture) stock(t *testing.T, sku string, want int) {
	t.Helper()
	var got int
	check(t, f.db.QueryRow(t.Context(), "SELECT stock FROM variants WHERE sku=$1", sku).Scan(&got))
	if got != want {
		t.Errorf("%s: stock %d, want %d", sku, got, want)
	}
}

func TestCatalog(t *testing.T) {
	f := setup(t)
	f.get(t, "/health", 200, nil)
	f.get(t, "/api/v1/products/unknown", 404, nil)
	f.get(t, "/api/v1/products?limit=-1", 400, nil)
	var p shop.Product
	f.get(t, "/api/v1/products/nami-reed", 200, &p)
	if len(p.Variants) != 2 || !p.Variants[0].InStock || p.Variants[1].InStock {
		t.Fatalf("variants: %+v", p)
	}
	for _, tc := range []struct {
		query    string
		models   int
		firstSKU string
		more     bool
	}{
		{"?connector=mmcx&plug=4.4mm&category=cable", 0, "", false},
		{"?compatible_with=nami-reed&plug=4.4mm", 1, "LINE-2P-44", false},
		{"?category=cable&connector=2pin-0.78&plug=4.4mm", 2, "LINE-2P-44", false},
		{"?q=reed&in_stock=true", 1, "REED-CLEAR", false},
		{"?category=iem&limit=1&offset=0", 1, "REED-CLEAR", true},
		{"?category=iem&limit=1&offset=1", 1, "TIDE-GRAPHITE", false},
		{"?brand=ito&min_price_kopecks=200000&max_price_kopecks=210000", 1, "LINE-MMCX-35", false},
	} {
		var page shop.Page
		f.get(t, "/api/v1/products"+tc.query, 200, &page)
		if page.Items == nil || len(page.Items) != tc.models || page.HasMore != tc.more ||
			(tc.models > 0 && page.Items[0].Variants[0].SKU != tc.firstSKU) {
			t.Errorf("%s: %+v", tc.query, page)
		}
		if tc.models > 0 && !tc.more && len(page.Items[0].Variants) != 1 {
			t.Errorf("%s: unrelated variants: %+v", tc.query, page)
		}
	}
	_, err := f.db.Exec(t.Context(), "UPDATE products SET active=false WHERE slug='nami-reed'")
	check(t, err)
	f.get(t, "/api/v1/products/nami-reed", 404, nil)
	var page shop.Page
	f.get(t, "/api/v1/products?compatible_with=nami-reed", 200, &page)
	if len(page.Items) > 0 {
		t.Fatal("matched hidden headphones")
	}
}

const (
	key  = "30000000-0000-4000-8000-000000000001"
	cart = `{"name":"Тест","phone":"+70000000000","items":[
		{"sku":"REED-CLEAR","quantity":1,"expected_unit_price_kopecks":799000},
		{"sku":"LINE-2P-35","quantity":2,"expected_unit_price_kopecks":199000}]}`
	lastPair = `{"name":"Тест","phone":"+70000000000","items":[
		{"sku":"TIDE-GRAPHITE","quantity":1,"expected_unit_price_kopecks":1599000}]}`
)

func TestCheckoutAndCancellation(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	for _, tc := range []struct {
		key, body string
		code      int
		msg       string
	}{
		{"", cart, 400, "idempotency_key_required"},
		{key, cart + "{}", 400, "invalid_json"},
		{key, strings.Replace(cart, "name", "total", 1), 400, "invalid_json"},
		{key, strings.Replace(cart, "799000", "1", 1), 409, "price_changed"},
		{key, strings.Replace(cart, "REED-CLEAR", "REED-BLUE", 1), 409, "item_unavailable"},
		{key, strings.Replace(cart, "REED-CLEAR", "UNKNOWN", 1), 409, "item_unavailable"},
	} {
		rec := f.order(tc.key, tc.body)
		if rec.Code != tc.code || !strings.Contains(rec.Body.String(), tc.msg) {
			t.Fatalf("want %s, got %d %s", tc.msg, rec.Code, rec.Body)
		}
	}
	f.stock(t, "REED-CLEAR", 4)
	f.stock(t, "LINE-2P-35", 8)
	list, err := f.store.OpenOrders(ctx)
	check(t, err)
	if len(list) != 0 {
		t.Fatal("failed order left a record")
	}

	rec := f.order(key, cart)
	if rec.Code != 201 || strings.Contains(rec.Body.String(), "70000000000") || strings.Contains(rec.Body.String(), "Тест") {
		t.Fatalf("unexpected receipt: %d %s", rec.Code, rec.Body)
	}
	var receipt shop.Receipt
	check(t, json.Unmarshal(rec.Body.Bytes(), &receipt))
	if receipt.TotalKopecks != 1197000 || len(receipt.Items) != 2 || receipt.Status != "new" {
		t.Fatalf("wrong receipt: %+v", receipt)
	}
	const update = `[{"slug":"nami-reed","category":"iem","brand":"Nami","model":"Reed",
		"variants":[{"sku":"REED-CLEAR","connector":"2pin-0.78","plug":"3.5mm","label":"changed",
		"price_kopecks":42,"initial_stock":100}]}]`
	check(t, f.store.ImportCatalog(ctx, strings.NewReader(update)))
	var edited shop.Product
	f.get(t, "/api/v1/products/nami-reed", 200, &edited)
	if len(edited.Variants) != 2 || edited.Variants[0].PriceKopecks != 42 {
		t.Fatal("catalog update did not preserve the other SKU and set the new price")
	}
	replay := f.order(key, cart)
	if replay.Code != 200 || replay.Body.String() != rec.Body.String() {
		t.Fatalf("replay changed: %s", replay.Body)
	}
	if f.order(key, lastPair).Code != 409 {
		t.Fatal("key reuse accepted")
	}
	list, err = f.store.OpenOrders(ctx)
	check(t, err)
	if len(list) != 1 || list[0].ID != receipt.ID || list[0].Phone != "+70000000000" ||
		list[0].TotalKopecks != receipt.TotalKopecks || len(list[0].Items) != 2 {
		t.Fatalf("wrong open orders: %+v", list)
	}
	f.stock(t, "REED-CLEAR", 3)
	f.stock(t, "LINE-2P-35", 6)
	check(t, f.store.CloseOrder(ctx, receipt.ID, "cancelled"))
	check(t, f.store.CloseOrder(ctx, receipt.ID, "cancelled"))
	if !errors.Is(f.store.CloseOrder(ctx, receipt.ID, "completed"), shop.ErrClosed) {
		t.Fatal("cancelled order completed")
	}
	f.stock(t, "REED-CLEAR", 4)
	f.stock(t, "LINE-2P-35", 8)
	if got := f.order(key, cart); got.Code != 200 || !strings.Contains(got.Body.String(), "cancelled") {
		t.Fatal("repeat checkout reopened a cancelled order")
	}
	list, err = f.store.OpenOrders(ctx)
	check(t, err)
	if len(list) != 0 {
		t.Fatal("cancelled order still open")
	}
}

func TestImportRollback(t *testing.T) {
	f := setup(t)
	const bad = `[{"slug":"ito-line","category":"cable","brand":"Changed","model":"Line",
		"variants":[{"sku":"LINE-2P-35","connector":"2pin-0.78","plug":"3.5mm",
		"label":"test","price_kopecks":123,"verified_for":["missing-headphone"]}]}]`
	if err := f.store.ImportCatalog(t.Context(), strings.NewReader(bad)); err == nil {
		t.Fatal("accepted a verification for a nonexistent model")
	}
	var page shop.Page
	f.get(t, "/api/v1/products?compatible_with=nami-reed&plug=3.5mm", 200, &page)
	if len(page.Items) != 1 || page.Items[0].Brand != "Ito" || page.Items[0].Variants[0].PriceKopecks != 199000 {
		t.Fatalf("partial import: %+v", page)
	}
}

func TestLastPair(t *testing.T) {
	for _, sameKey := range []bool{false, true} {
		t.Run(fmt.Sprintf("same_key_%t", sameKey), func(t *testing.T) {
			f := setup(t)
			const n = 8
			var wg sync.WaitGroup
			start := make(chan struct{})
			results := make(chan *httptest.ResponseRecorder, n)
			for i := range n {
				wg.Go(func() {
					k := key
					if !sameKey {
						k = fmt.Sprintf("10000000-0000-4000-8000-%012d", i)
					}
					<-start
					results <- f.order(k, lastPair)
				})
			}
			close(start)
			wg.Wait()
			close(results)
			counts := map[int]int{}
			var receipt shop.Receipt
			for r := range results {
				counts[r.Code]++
				if r.Code == 201 {
					check(t, json.Unmarshal(r.Body.Bytes(), &receipt))
				}
			}
			if counts[201] != 1 || (sameKey && counts[200] != n-1) || (!sameKey && counts[409] != n-1) {
				t.Fatalf("unexpected results: %v", counts)
			}
			f.stock(t, "TIDE-GRAPHITE", 0)
			check(t, f.store.CloseOrder(t.Context(), receipt.ID, "completed"))
			if !errors.Is(f.store.CloseOrder(t.Context(), receipt.ID, "cancelled"), shop.ErrClosed) {
				t.Fatal("completed order cancelled")
			}
			f.stock(t, "TIDE-GRAPHITE", 0)
		})
	}
}

func TestDelivery(t *testing.T) {
	f := setup(t)
	order := func(fields string) string { return "{" + fields + "," + cart[1:] }
	for _, invalid := range []string{`"delivery":"courier","city":"Тест"`, `"delivery":"pickup","address":"Дом"`, `"delivery":"unknown"`, `"delivery":"courier","city":" ","address":"Дом"`} {
		wantResponse(t, f.order(key, order(invalid)), 400, nil)
	}
	body := order(`"delivery":"courier","city":" Москва ","address":"Тестовая 7"`)
	w := f.order(key, body)
	wantResponse(t, w, 201, nil)
	if strings.Contains(w.Body.String(), "Тестовая") || strings.Contains(w.Body.String(), "Москва") {
		t.Fatal("delivery information leaked")
	}
	wantResponse(t, f.order(key, body), 200, nil)
	wantResponse(t, f.order(key, order(`"delivery":"pickup"`)), 409, nil)
	list, err := f.store.OpenOrders(t.Context())
	check(t, err)
	if len(list) != 1 || list[0].City != "Москва" || list[0].Address != "Тестовая 7" || list[0].Delivery != "courier" {
		t.Fatal("seller delivery fields missing")
	}
}
