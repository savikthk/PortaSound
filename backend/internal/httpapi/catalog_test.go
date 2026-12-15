package httpapi

import (
	"testing"

	"audio-store/internal/shop"
)

func TestParseFilter(t *testing.T) {
	f, err := parseFilter("in_stock=true&brand=Nami&plug=4.4mm&min_price_kopecks=100000&limit=1&offset=2")
	want := shop.Filter{InStock: true, Brand: "Nami", Plug: "4.4mm", MinPrice: 100000, Limit: 1, Offset: 2}
	if err != nil || f != want {
		t.Fatalf("got %+v (%v), want %+v", f, err, want)
	}
	for _, query := range []string{
		"in_stock=maybe", "limit=0", "limit=101", "offset=-3", "brand=A&brand=B", "category=phone",
		"min_price_kopecks=3&max_price_kopecks=1", "unknown=0", "q=%00", "q=%ff", "q=bad%xy",
	} {
		if _, err := parseFilter(query); err == nil {
			t.Errorf("accepted %q", query)
		}
	}
}
