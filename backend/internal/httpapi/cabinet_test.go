package httpapi_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/binary"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"audio-store/internal/httpapi"
	"audio-store/internal/staff"
	"golang.org/x/crypto/ssh"
)

func staffFixture(t *testing.T, dir staff.Directory, role string) staff.Account {
	t.Helper()
	pk, _, err := ed25519.GenerateKey(rand.Reader)
	check(t, err)
	k, err := ssh.NewPublicKey(pk)
	check(t, err)
	check(t, dir.Manage([]string{"staff-add", role, role}, bytes.NewReader(ssh.MarshalAuthorizedKey(k)), new(bytes.Buffer)))
	a, err := dir.Lookup(role)
	check(t, err)
	return a
}
func staffCode(a staff.Account) string {
	h := hmac.New(sha1.New, a.Secret)
	h.Write(binary.BigEndian.AppendUint64(nil, uint64(time.Now().Unix()/30)))
	mac := h.Sum(nil)
	return fmt.Sprintf(`{"code":"%06d"}`, (binary.BigEndian.Uint32(mac[mac[19]&15:])&0x7fffffff)%1000000)
}

const cabinet = "http://127.0.0.1:3100"

func staffCall(h http.Handler, path, body, bearer, origin string) *httptest.ResponseRecorder {
	method := "GET"
	if body != "" {
		method = "POST"
	}
	r := httptest.NewRequest(method, cabinet+prefix+path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", origin)
	if bearer != "" {
		r.Header.Set("Authorization", "Bearer "+bearer)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}
func TestCabinet(t *testing.T) {
	f := setup(t)
	dir := staff.Directory(t.TempDir())
	connect := httpapi.Cabinet(f.store, dir)
	for _, role := range []string{"owner", "manager", "viewer"} {
		a := staffFixture(t, dir, role)
		h := connect(a)
		code := staffCode(a)
		wantResponse(t, staffCall(h, "/session", code, "", "https://example.org"), 403, nil)
		wantResponse(t, staffCall(h, "/session", code, "", ""), 403, nil)
		wantResponse(t, staffCall(h, "/stock", "", "", cabinet), 401, nil)
		var signed struct{ Token string }
		wantResponse(t, staffCall(h, "/session", code, "", cabinet), 200, &signed)
		if signed.Token == "" {
			t.Fatal("missing temporary token")
		}
		other := connect(a)
		wantResponse(t, staffCall(other, "/session", code, "", cabinet), 401, nil)
		wantResponse(t, staffCall(other, "/stock", "", signed.Token, cabinet), 401, nil)
		call := func(path, body string, want int) {
			t.Helper()
			wantResponse(t, staffCall(h, path, body, signed.Token, cabinet), want, nil)
		}
		call("/stats", "", 200)
		call("/products", "", 200)
		if role == "viewer" {
			call("/orders", "", 403)
			call("/products", sampleCable, 403)
			call("/stock", adjustment, 403)
		} else {
			call("/orders", "", 200)
		}
		if role == "owner" {
			call("/audit", "", 200)
			call("/purchases", "", 200)
			call("/analytics?from=2026-01-01&to=2026-01-31", "", 200)
			call("/analytics?from=2026-01-01&to=2026-01-31&to=2026-02-01", "", 400)
		} else {
			call("/audit", "", 403)
			call("/purchases", "", 403)
			call("/purchases", "{}", 403)
			call("/cny", "", 403)
			call("/analytics", "", 403)
		}
		call("/logout", "{}", 200)
		call("/products", "", 401)
		for range 3 {
			wantResponse(t, staffCall(h, "/session", `{"code":"invalid"}`, "", cabinet), 401, nil)
		}
		wantResponse(t, staffCall(connect(a), "/session", code, "", cabinet), 429, nil)
		check(t, dir.Manage([]string{"staff-revoke", a.Name}, nil, nil))
		call("/session", "", 403)
	}
}

func TestPublicCheckoutLimit(t *testing.T) {
	h := httpapi.Public(nil)
	for i := 0; i <= 60; i++ {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/orders", nil))
		if i == 60 {
			wantResponse(t, w, 429, nil)
		} else {
			wantResponse(t, w, 400, nil)
		}
	}
}
