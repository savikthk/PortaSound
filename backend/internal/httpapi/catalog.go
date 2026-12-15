package httpapi

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"audio-store/internal/shop"
)

func (a api) catalog(w http.ResponseWriter, r *http.Request) {
	f, err := parseFilter(r.URL.RawQuery)
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_filter")
		return
	}
	page, err := a.store.Catalog(r.Context(), f)
	if err != nil {
		serverError(w, err)
		return
	}
	respond(w, http.StatusOK, page)
}

func (a api) product(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	if !validText(slug) {
		fail(w, http.StatusBadRequest, "invalid_slug")
		return
	}
	page, err := a.store.Catalog(r.Context(), shop.Filter{Slug: slug, Limit: 1})
	if err != nil {
		serverError(w, err)
		return
	}
	if len(page.Items) == 0 {
		fail(w, http.StatusNotFound, "product_not_found")
		return
	}
	respond(w, http.StatusOK, page.Items[0])
}

func validText(s string) bool {
	return utf8.ValidString(s) && !strings.ContainsRune(s, 0) && utf8.RuneCountInString(s) <= 120
}

var errFilter = errors.New("invalid filter")

func parseFilter(query string) (shop.Filter, error) {
	f := shop.Filter{Limit: 24}
	params, err := url.ParseQuery(query)
	if err != nil {
		return f, errFilter
	}
	for key, values := range params {
		value := strings.TrimSpace(values[0])
		if len(values) != 1 || !validText(value) || value == "" {
			return f, errFilter
		}
		switch key {
		case "q":
			f.Query = value
		case "brand":
			f.Brand = value
		case "category":
			switch value {
			case "iem", "headphones", "cable", "dac", "accessory":
				f.Category = value
			default:
				return f, errFilter
			}
		case "connector":
			f.Connector = value
		case "plug":
			f.Plug = value
		case "compatible_with":
			f.CompatibleWith = value
		case "in_stock":
			if value != "true" && value != "false" {
				return f, errFilter
			}
			f.InStock = value == "true"
		case "min_price_kopecks", "max_price_kopecks":
			n, err := strconv.ParseInt(value, 10, 64)
			if err != nil || n < 1 {
				return f, errFilter
			}
			if key == "min_price_kopecks" {
				f.MinPrice = n
			} else {
				f.MaxPrice = n
			}
		case "limit":
			n, err := strconv.Atoi(value)
			if err != nil || n < 1 || n > 100 {
				return f, errFilter
			}
			f.Limit = n
		case "offset":
			n, err := strconv.Atoi(value)
			if err != nil || n < 0 || n > 1_000_000 {
				return f, errFilter
			}
			f.Offset = n
		default:
			return f, errFilter
		}
	}
	if f.MaxPrice != 0 && f.MinPrice > f.MaxPrice {
		return f, errFilter
	}
	return f, nil
}
