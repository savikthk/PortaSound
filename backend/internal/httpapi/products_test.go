package httpapi_test

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"net/http/httptest"
	"strings"
	"testing"

	"audio-store/internal/httpapi"
	"audio-store/internal/shop"
)

const sampleCable = `{"slug":"demo-lead","category":"cable","brand":"Demo","model":"Lead",
	"active":true,"revision":0,"specs":{"Изоляция":"ПВХ"},
	"variants":[{"sku":"DEMO-1","label":"2 pin","active":true,
	"connector":"2pin-0.78","plug":"3.5mm","price_kopecks":50000,
	"initial_stock":7,"verified_for":["nami-reed"]}]}`

func TestManagedProducts(t *testing.T) {
	f := setup(t)
	h := httpapi.SellerFixture(f.store, token)
	put := func(body string) *httptest.ResponseRecorder {
		return sellerRequest(h, "POST", "/products", "", body, "Bearer "+token)
	}
	for _, method := range []string{"GET", "POST"} {
		wantResponse(t, sellerRequest(h, method, "/products", "", sampleCable), 401, nil)
	}
	wantResponse(t, put(strings.Replace(sampleCable, "50000", "0", 1)), 400, nil)
	wantResponse(t, put(strings.Replace(sampleCable, `"ПВХ"`, `["ПВХ"]`, 1)), 400, nil)
	wantResponse(t, put(strings.Replace(sampleCable, "nami-reed", "missing", 1)), 400, nil)
	wantResponse(t, put(strings.Replace(sampleCable, "DEMO-1", "REED-CLEAR", 1)), 409, nil)
	f.get(t, "/api/v1/products/demo-lead", 404, nil)
	var saved shop.ManagedProduct
	wantResponse(t, put(sampleCable), 201, &saved)
	if saved.Revision != 1 || !saved.Active || len(saved.Variants) != 1 ||
		len(saved.Variants[0].VerifiedFor) != 1 || saved.Variants[0].VerifiedFor[0] != "nami-reed" {
		t.Fatalf("unexpected saved product: %+v", saved)
	}
	wantResponse(t, put(sampleCable), 409, nil)
	f.stock(t, "DEMO-1", 7)
	checkVerified := func(want int) {
		t.Helper()
		var page shop.Page
		f.get(t, "/api/v1/products?compatible_with=nami-reed&brand=Demo", 200, &page)
		if len(page.Items) != want {
			t.Fatalf("got %d matches, want %d", len(page.Items), want)
		}
	}
	checkVerified(1)
	saved.Variants[0].PriceKopecks = 79900
	saved.Variants[0].InitialStock = 300
	saved.Variants[0].Stock = 400
	saved.Variants[0].VerifiedFor = []string{}
	body, err := json.Marshal(saved)
	check(t, err)
	wantResponse(t, put(strings.Replace(string(body), "DEMO-1", "MOVED", 1)), 400, nil)
	wantResponse(t, put(strings.Replace(string(body), "2pin-0.78", "mmcx", 1)), 409, nil)
	wantResponse(t, put(string(body)), 200, &saved)
	wantResponse(t, put(string(body)), 409, nil)
	f.stock(t, "DEMO-1", 7)
	checkVerified(0)
	var public shop.Product
	f.get(t, "/api/v1/products/demo-lead", 200, &public)
	if saved.Revision != 2 || public.Variants[0].PriceKopecks != 79900 {
		t.Fatal("price or revision did not change")
	}
	saved.Active = false
	body, err = json.Marshal(saved)
	check(t, err)
	wantResponse(t, put(string(body)), 200, nil)
	f.get(t, "/api/v1/products/demo-lead", 404, nil)
	var page struct {
		Items   []shop.ManagedProduct `json:"items"`
		HasMore bool                  `json:"has_more"`
	}
	wantResponse(t, sellerRequest(h, "GET", "/products?limit=1", "", "", "Bearer "+token), 200, &page)
	if len(page.Items) != 1 || page.Items[0].Slug != "demo-lead" || page.Items[0].Active || !page.HasMore {
		t.Fatal("hidden product not listed for seller")
	}
}

func TestProductPhoto(t *testing.T) {
	f := setup(t)
	h := httpapi.SellerFixture(f.store, token)
	const path = "/products/demo-lead/photo"
	wantResponse(t, sellerRequest(h, "POST", "/products", "", sampleCable, "Bearer "+token), 201, nil)
	wantResponse(t, sellerRequest(h, "GET", path, "", ""), 401, nil)
	wantResponse(t, sellerRequest(h, "POST", path, "", ""), 401, nil)
	upload := func(media, revision string, data []byte) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", prefix+path, bytes.NewReader(data))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Content-Type", media)
		r.Header.Set("If-Match", revision)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	var picture bytes.Buffer
	check(t, png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 4, 4))))
	picture.WriteString("SENSITIVE")
	wantResponse(t, upload("image/png", `"1"`, make([]byte, 5<<20+1)), 413, nil)
	wantResponse(t, upload("image/svg+xml", `"1"`, []byte("<svg/>")), 415, nil)
	wantResponse(t, upload("image/png", `"1"`, []byte("not png")), 400, nil)
	wantResponse(t, upload("image/jpeg", `"1"`, picture.Bytes()), 400, nil)
	wantResponse(t, upload("image/png", "", picture.Bytes()), 400, nil)
	f.get(t, "/api/v1"+path, 404, nil)
	var p shop.ManagedProduct
	wantResponse(t, upload("image/png", `"1"`, picture.Bytes()), 200, &p)
	if p.Revision != 2 || !strings.HasPrefix(p.Photo, "/api/v1"+path) {
		t.Fatal("missing photo URL or stale revision")
	}
	wantResponse(t, upload("image/png", `"1"`, picture.Bytes()), 409, nil)
	var public shop.Product
	f.get(t, "/api/v1/products/demo-lead", 200, &public)
	if public.Photo != p.Photo {
		t.Fatal("missing public photo")
	}
	out := httptest.NewRecorder()
	f.handler.ServeHTTP(out, httptest.NewRequest("GET", public.Photo, nil))
	if out.Code != 200 || out.Header().Get("Content-Type") != "image/png" || bytes.Contains(out.Body.Bytes(), []byte("SENSITIVE")) {
		t.Fatal("wrong image response or metadata leak")
	}
	_, err := png.Decode(out.Body)
	check(t, err)
	picture.Reset()
	check(t, jpeg.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 5, 5)), nil))
	wantResponse(t, upload("image/jpeg", `"2"`, picture.Bytes()), 200, &p)
	p.Variants[0].Active = false
	body, err := json.Marshal(p)
	check(t, err)
	wantResponse(t, sellerRequest(h, "POST", "/products", "", string(body), "Bearer "+token), 200, nil)
	f.get(t, p.Photo, 404, nil)
	out = sellerRequest(h, "GET", path, "", "", "Bearer "+token)
	wantResponse(t, out, 200, nil)
	_, err = jpeg.Decode(out.Body)
	check(t, err)
}
