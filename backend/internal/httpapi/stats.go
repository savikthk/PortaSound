package httpapi

import "net/http"

func (a api) stats(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		fail(w, http.StatusBadRequest, "invalid_filter")
		return
	}
	stats, err := a.store.Stats(r.Context())
	if err != nil {
		serverError(w, err)
		return
	}
	respond(w, http.StatusOK, stats)
}
