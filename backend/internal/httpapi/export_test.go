package httpapi

import (
	"net/http"
	"time"

	"audio-store/internal/shop"
)

// SellerFixture starts the domain fixtures after successful authentication.
// Full sign-in and role enforcement are exercised separately in cabinet_test.
func SellerFixture(store *shop.Store, token string) http.Handler {
	s := session{token: token, last: time.Now()}
	admin := api{store: store}.adminRoutes()
	return protect(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.accept(r, false) {
			w.Header().Set("WWW-Authenticate", `Bearer realm="seller"`)
			fail(w, 401, "unauthorized")
			return
		}
		admin.ServeHTTP(w, r)
	}))
}

func FinanceFixture(store *shop.Store, rate currentRate) http.Handler {
	mux := http.NewServeMux()
	api{store: store}.registerFinance(mux, rate)
	return protect(mux)
}
