package httpapi

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"audio-store/internal/shop"
	"audio-store/internal/staff"
)

const cabinetHost = "127.0.0.1:3100"
const adminPrefix = "/api/v1/admin/"

type budget struct {
	mu    sync.Mutex
	reset time.Time
	used  int
}

func (b *budget) allow(w http.ResponseWriter, n int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if now := time.Now(); !now.Before(b.reset) {
		b.used = 0
		b.reset = now.Add(time.Minute)
	}
	if b.used >= n {
		w.Header().Set("Retry-After", "60")
		fail(w, 429, "rate_limit")
		return false
	}
	b.used++
	return true
}

type session struct {
	mu    sync.Mutex
	token string
	last  time.Time
}

func (s *session) issue() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.token = rand.Text()
	s.last = time.Now()
	return s.token
}

func (s *session) accept(r *http.Request, end bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.token == "" || time.Since(s.last) >= 30*time.Minute || len(r.Header.Values("Authorization")) != 1 ||
		subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.token)) != 1 {
		return false
	}
	s.last = time.Now()
	if end {
		s.token = ""
	}
	return true
}

func canAccess(role, pattern string) bool {
	switch pattern {
	case "GET /api/v1/admin/stock", "GET /api/v1/admin/stock/adjustments", "GET /api/v1/admin/stats",
		"GET /api/v1/admin/products", "GET /api/v1/admin/products/{slug}/photo":
		return role == "owner" || role == "manager" || role == "viewer"
	case "GET /api/v1/admin/orders", "POST /api/v1/admin/orders/{id}", "POST /api/v1/admin/stock",
		"POST /api/v1/admin/products", "POST /api/v1/admin/products/{slug}/photo":
		return role == "owner" || role == "manager"
	case "GET /api/v1/admin/audit", "GET /api/v1/admin/cny", "GET /api/v1/admin/purchases", "POST /api/v1/admin/purchases", "GET /api/v1/admin/analytics":
		return role == "owner"
	}
	return false
}

func (a api) audit(w http.ResponseWriter, r *http.Request) {
	p, err := parseList(r.URL.RawQuery, false)
	if err != nil {
		fail(w, 400, "invalid_filter")
		return
	}
	items, err := a.store.Audit(r.Context(), p.limit+1, p.offset)
	sendList(w, items, p.limit, err)
}

type recordedResponse struct {
	http.ResponseWriter
	code   int
	target string
}

// Set only after validating domain identifiers. Never copy free text here.
func auditObject(w http.ResponseWriter, id string) {
	if rec, ok := w.(*recordedResponse); ok {
		rec.target = id
	}
}

func (w *recordedResponse) WriteHeader(code int) {
	w.code = code
	w.ResponseWriter.WriteHeader(code)
}

// Record a pending event before a mutation. Never include request bodies,
// credentials, query strings, contact information or user-supplied filenames.
func (a api) recorded(w http.ResponseWriter, r *http.Request, actor, action, target string, next http.HandlerFunc) {
	id, err := a.store.Record(r.Context(), actor, action, target, 0)
	if err != nil {
		serverError(w, err)
		return
	}
	rec := &recordedResponse{w, 500, target}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := a.store.FinishRecord(ctx, id, rec.code, rec.target); err != nil {
			slog.Error("audit result unavailable", "event", id)
		}
	}()
	next(rec, r)
}

var asset = regexp.MustCompile(`^/(?:art|_next/static)/[A-Za-z0-9._/-]+$`)
var publicPhoto = regexp.MustCompile(`^/api/v1/products/[a-z0-9-]+/photo$`)
var auditTarget = regexp.MustCompile(`^[a-z0-9-]{1,120}$`)

// Cabinet builds an isolated handler for each verified SSH connection. Only
// non-sensitive assets and the page shell are fetched from the web service.
func Cabinet(store *shop.Store, directory staff.Directory) func(staff.Account) http.Handler {
	a := api{store}
	routes := a.adminRoutes()
	photos := http.NewServeMux()
	a.registerPhotos(photos)
	ui := httputil.NewSingleHostReverseProxy(&url.URL{Scheme: "http", Host: "web:3000"})
	var attempts sync.Map
	return func(account staff.Account) http.Handler {
		login, _ := attempts.LoadOrStore(account.Name, &budget{})
		var requests budget
		var s session
		return protect(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			path := r.URL.Path
			origin := r.Header.Get("Origin")
			if r.Host != cabinetHost || (origin != "" && origin != "http://"+cabinetHost) ||
				(r.Method != "GET" && r.Method != "HEAD" && (origin != "http://"+cabinetHost || len(r.Header.Values("Origin")) != 1)) ||
				(r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin" && r.Header.Get("Sec-Fetch-Site") != "none") ||
				!directory.Current(account) {
				fail(w, 403, "forbidden")
				return
			}
			if !strings.HasPrefix(path, adminPrefix) {
				if r.Method != "GET" && r.Method != "HEAD" {
					fail(w, 404, "not_found")
					return
				}
				if publicPhoto.MatchString(path) {
					photos.ServeHTTP(w, r)
					return
				}
				if path == "/" {
					http.Redirect(w, r, "/admin", 302)
					return
				}
				if path != "/admin" && path != "/icon.svg" && path != "/favicon.ico" && (!asset.MatchString(path) || strings.Contains(path, "..")) {
					fail(w, 404, "not_found")
					return
				}
				r.Header = make(http.Header)
				r.URL.RawPath = ""
				r.Host = "web:3000"
				ui.ServeHTTP(w, r)
				return
			}
			if !requests.allow(w, 180) {
				return
			}
			if path == adminPrefix+"session" {
				info := map[string]string{"name": account.Name, "role": account.Role}
				if r.Method == "GET" {
					respond(w, 200, info)
					return
				}
				if r.Method != "POST" {
					fail(w, 405, "method")
					return
				}
				if !login.(*budget).allow(w, 5) {
					return
				}
				a.recorded(w, r, account.Name, "Вход", "", func(w http.ResponseWriter, r *http.Request) {
					var input struct {
						Code string `json:"code"`
					}
					if !readJSON(w, r, &input) {
						return
					}
					step, matched := account.Match(input.Code, time.Now())
					if !matched {
						fail(w, 401, "unauthorized")
						return
					}
					accepted, err := store.ConsumeCode(r.Context(), account.Name, step)
					if err != nil {
						serverError(w, err)
						return
					}
					if !accepted {
						fail(w, 401, "unauthorized")
						return
					}
					info["token"] = s.issue()
					respond(w, 200, info)
				})
				return
			}
			logout := path == adminPrefix+"logout" && r.Method == "POST"
			if !s.accept(r, logout) {
				w.Header().Set("WWW-Authenticate", `Bearer realm="seller"`)
				fail(w, 401, "unauthorized")
				return
			}
			if logout {
				a.recorded(w, r, account.Name, "Выход", "", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, map[string]bool{"ok": true}) })
				return
			}
			_, pattern := routes.Handler(r)
			if !canAccess(account.Role, pattern) {
				fail(w, 403, "forbidden")
				return
			}
			if r.Method == "POST" || path == adminPrefix+"orders" {
				action := map[string]string{
					"GET /api/v1/admin/orders":                 "Просмотр заказов",
					"POST /api/v1/admin/orders/{id}":           "Статус заказа",
					"POST /api/v1/admin/products":              "Сохранение товара",
					"POST /api/v1/admin/products/{slug}/photo": "Фотография товара",
					"POST /api/v1/admin/stock":                 "Остаток",
					"POST /api/v1/admin/purchases":             "Закупка",
				}[pattern]
				parts := strings.Split(strings.TrimPrefix(path, adminPrefix), "/")
				target := ""
				if len(parts) > 1 && auditTarget.MatchString(parts[1]) {
					target = parts[1]
				}
				a.recorded(w, r, account.Name, action, target, routes.ServeHTTP)
				return
			}
			routes.ServeHTTP(w, r)
		}))
	}
}
