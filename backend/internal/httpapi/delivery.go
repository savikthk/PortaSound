package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

type parcel struct {
	Weight int `json:"weight"`
	Length int `json:"length"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

type deliveryAPI struct {
	client                                     *http.Client
	dadata, account, secret, yandex, originZIP string
	origin                                     []float64
	box                                        parcel
	mu                                         sync.Mutex
	token                                      string
	expiry                                     time.Time
}

func coordinates(lon, lat string) []float64 {
	x, e := strconv.ParseFloat(lon, 64)
	y, f := strconv.ParseFloat(lat, 64)
	if e == nil && f == nil && math.Abs(x) <= 180 && math.Abs(y) <= 90 && (x != 0 || y != 0) {
		return []float64{x, y}
	}
	return nil
}

func deliveryConfig() *deliveryAPI {
	env := os.Getenv
	number := func(key string) int {
		n, err := strconv.Atoi(env(key))
		if err != nil || n < 1 || n > 100000 {
			return 0
		}
		return n
	}
	return &deliveryAPI{
		client: &http.Client{Timeout: 2500 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		dadata: env("DADATA_TOKEN"), account: env("CDEK_ACCOUNT"), secret: env("CDEK_SECRET"), yandex: env("YANDEX_DELIVERY_TOKEN"),
		originZIP: env("SHIP_POSTCODE"), origin: coordinates(env("SHIP_LON"), env("SHIP_LAT")),
		box: parcel{number("SHIP_WEIGHT_G"), number("SHIP_LENGTH_CM"), number("SHIP_WIDTH_CM"), number("SHIP_HEIGHT_CM")},
	}
}

func (d *deliveryAPI) post(ctx context.Context, endpoint, auth string, in, out any) bool {
	kind := "application/json"
	var body string
	if form, ok := in.(url.Values); ok {
		kind = "application/x-www-form-urlencoded"
		body = form.Encode()
	} else {
		b, err := json.Marshal(in)
		if err != nil {
			return false
		}
		body = string(b)
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, strings.NewReader(body))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", kind)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Accept-Language", "ru")
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 512<<10)).Decode(out) == nil
}

type house struct {
	Value string `json:"value"`
	Data  struct {
		House      string `json:"house"`
		City       string `json:"city_with_type"`
		Settlement string `json:"settlement_with_type"`
		Postal     string `json:"postal_code"`
		Lon        string `json:"geo_lon"`
		Lat        string `json:"geo_lat"`
		Quality    string `json:"qc_geo"`
	} `json:"data"`
}

func (d *deliveryAPI) lookup(ctx context.Context, q string, count int) ([]house, bool) {
	var result struct{ Suggestions []house }
	ok := d.post(ctx, "https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address", "Token "+d.dadata,
		map[string]any{"query": q, "count": count, "locations": []any{map[string]string{"country": "Россия"}}, "to_bound": map[string]string{"value": "house"}}, &result)
	return result.Suggestions, ok
}

type estimate struct {
	Name  string `json:"name"`
	Price int64  `json:"kopecks"`
	Min   int    `json:"min,omitempty"`
	Max   int    `json:"max,omitempty"`
}

func price(s string) int64 {
	n, err := strconv.ParseFloat(s, 64)
	if err != nil || !(n > 0 && n <= 1000000) {
		return 0
	}
	return int64(math.Round(n * 100))
}

const cdekURL = "https://api.cdek.ru/v2/"

func (d *deliveryAPI) bearer(ctx context.Context) string {
	d.mu.Lock()
	defer d.mu.Unlock()
	if time.Now().Before(d.expiry) {
		return d.token
	}
	var result struct {
		Token string `json:"access_token"`
		TTL   int    `json:"expires_in"`
	}
	if !d.post(ctx, cdekURL+"oauth/token", "", url.Values{"grant_type": {"client_credentials"}, "client_id": {d.account}, "client_secret": {d.secret}}, &result) || result.Token == "" {
		return ""
	}
	d.token = "Bearer " + result.Token
	d.expiry = time.Now().Add(time.Duration(result.TTL-60) * time.Second)
	return d.token
}

func zip(s string) bool { return len(s) == 6 && strings.Trim(s, "0123456789") == "" }
func (d *deliveryAPI) cdek(ctx context.Context, h house) estimate {
	if d.account == "" || d.secret == "" || !zip(d.originZIP) || !zip(h.Data.Postal) {
		return estimate{}
	}
	token := d.bearer(ctx)
	if token == "" {
		return estimate{}
	}
	var result struct {
		Sum      json.Number `json:"total_sum"`
		Currency string      `json:"currency"`
		Min      int         `json:"period_min"`
		Max      int         `json:"period_max"`
		Errors   []any       `json:"errors"`
	}
	payload := map[string]any{"tariff_code": 137, "type": 1, "currency": 1, "packages": []parcel{d.box},
		"from_location": map[string]string{"postal_code": d.originZIP}, "to_location": map[string]string{"postal_code": h.Data.Postal}}
	if !d.post(ctx, cdekURL+"calculator/tariff", token, payload, &result) || len(result.Errors) > 0 || (result.Currency != "" && result.Currency != "RUB") {
		return estimate{}
	}
	return estimate{"СДЭК", price(result.Sum.String()), result.Min, result.Max}
}

func (d *deliveryAPI) express(ctx context.Context, h house) estimate {
	dest := coordinates(h.Data.Lon, h.Data.Lat)
	if d.yandex == "" || d.origin == nil || dest == nil || (h.Data.Quality != "0" && h.Data.Quality != "1") {
		return estimate{}
	}
	var result struct {
		Price    string
		Currency struct{ Code string } `json:"currency_rules"`
	}
	b := d.box
	payload := map[string]any{
		"items": []any{map[string]any{"quantity": 1, "pickup_point": 1, "dropoff_point": 2, "weight": float64(b.Weight) / 1000,
			"size": map[string]float64{"length": float64(b.Length) / 100, "width": float64(b.Width) / 100, "height": float64(b.Height) / 100}}},
		"route_points": []any{map[string]any{"id": 1, "coordinates": d.origin}, map[string]any{"id": 2, "coordinates": dest}},
		"requirements": map[string]string{"taxi_class": "express"}}
	if !d.post(ctx, "https://b2b.taxi.yandex.net/b2b/cargo/integration/v2/check-price", "Bearer "+d.yandex, payload, &result) || result.Currency.Code != "RUB" {
		return estimate{}
	}
	return estimate{Name: "Яндекс Доставка", Price: price(result.Price)}
}

func (d *deliveryAPI) register(mux *http.ServeMux) {
	var suggestions, quotes budget
	mux.HandleFunc("GET /api/v1/delivery", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, map[string]bool{"enabled": d.dadata != ""})
	})
	for _, action := range []string{"suggest", "estimate"} {
		mux.HandleFunc("POST /api/v1/delivery/"+action, func(w http.ResponseWriter, r *http.Request) {
			if d.dadata == "" {
				fail(w, 503, "unavailable")
				return
			}
			var input struct {
				Query string `json:"query"`
			}
			if !readJSON(w, r, &input) {
				return
			}
			q := strings.TrimSpace(input.Query)
			if len([]rune(q)) < 4 || len([]rune(q)) > 300 || strings.IndexFunc(q, unicode.IsControl) >= 0 {
				fail(w, 400, "invalid_address")
				return
			}
			count := 5
			if action == "estimate" {
				if !quotes.allow(w, 20) {
					return
				}
				count = 1
			} else if !suggestions.allow(w, 120) {
				return
			}
			houses, ok := d.lookup(r.Context(), q, count)
			if !ok {
				fail(w, 503, "unavailable")
				return
			}
			if action == "suggest" {
				list := []map[string]string{}
				for _, h := range houses {
					city := h.Data.City
					if h.Data.Settlement != "" {
						city = h.Data.Settlement
					}
					if h.Data.House != "" && city != "" && h.Value != "" {
						list = append(list, map[string]string{"city": city, "value": h.Value})
					}
				}
				respond(w, 200, list)
				return
			}
			rates := []estimate{}
			b := d.box
			if len(houses) > 0 && houses[0].Value == q && houses[0].Data.House != "" && b.Weight > 0 && b.Length > 0 && b.Width > 0 && b.Height > 0 {
				ch := make(chan estimate, 2)
				ctx, cancel := context.WithTimeout(r.Context(), 3500*time.Millisecond)
				defer cancel()
				for _, fn := range []func(context.Context, house) estimate{d.cdek, d.express} {
					go func() { ch <- fn(ctx, houses[0]) }()
				}
				for range 2 {
					select {
					case rate := <-ch:
						if rate.Price > 0 {
							rates = append(rates, rate)
						}
					case <-ctx.Done():
						respond(w, 200, rates)
						return
					}
				}
			}
			respond(w, 200, rates)
		})
	}
}
