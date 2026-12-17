package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeCarrier func(*http.Request) (*http.Response, error)

func (f fakeCarrier) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestDeliveryEstimates(t *testing.T) {
	d := &deliveryAPI{dadata: "demo", account: "id", secret: "key", yandex: "ya", originZIP: "123456", origin: []float64{37, 55}, box: parcel{520, 20, 10, 5}}
	tokens := 0
	d.client = &http.Client{Transport: fakeCarrier(func(r *http.Request) (*http.Response, error) {
		b, _ := io.ReadAll(r.Body)
		data := string(b)
		auth := r.Header.Get("Authorization")
		result := ""
		switch r.URL.Host + r.URL.Path {
		case "suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address":
			if auth != "Token demo" {
				t.Error("DaData auth")
			}
			result = `{"suggestions":[{"value":"Москва, Дом 1","data":{"city_with_type":"г Москва","house":"1","postal_code":"123457","geo_lon":"37.2","geo_lat":"55.4","qc_geo":"0"}}]}`
		case "api.cdek.ru/v2/oauth/token":
			tokens++
			if !strings.Contains(data, "client_secret=key") {
				t.Error("oauth")
			}
			result = `{"access_token":"test","expires_in":3600}`
		case "api.cdek.ru/v2/calculator/tariff":
			if auth != "Bearer test" || !strings.Contains(data, `"weight":520`) || !strings.Contains(data, "123457") {
				t.Error("cdek payload")
			}
			result = `{"total_sum":400.25,"currency":"RUB","period_min":2,"period_max":4}`
		case "b2b.taxi.yandex.net/b2b/cargo/integration/v2/check-price":
			if auth != "Bearer ya" || !strings.Contains(data, `"weight":0.52`) || !strings.Contains(data, "[37.2,55.4]") {
				t.Error("express payload")
			}
			result = `{"price":"512.30","currency_rules":{"code":"RUB"}}`
		default:
			t.Error("unexpected provider")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(result))}, nil
	})}
	mux := http.NewServeMux()
	d.register(mux)
	call := func(action string) string {
		r := httptest.NewRequest("POST", "/api/v1/delivery/"+action, strings.NewReader(`{"query":"Москва, Дом 1"}`))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatal(w.Code)
		}
		return w.Body.String()
	}
	if s := call("suggest"); !strings.Contains(s, "г Москва") || strings.Contains(s, "geo_lon") {
		t.Fatal(s)
	}
	var rates []estimate
	if json.Unmarshal([]byte(call("estimate")), &rates) != nil || len(rates) != 2 || rates[0].Price+rates[1].Price != 91255 {
		t.Fatal(rates)
	}
	d.yandex = ""
	if s := call("estimate"); !strings.Contains(s, "40025") || strings.Contains(s, "51230") || tokens != 1 {
		t.Fatal(s)
	}
	d.box.Weight = 0
	if s := strings.TrimSpace(call("estimate")); s != "[]" {
		t.Fatal(s)
	}
}
