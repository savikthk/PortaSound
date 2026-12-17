package cny

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

const sample = `<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="17.12.2026"><Valute><CharCode>USD</CharCode><Value>89,1234</Value></Valute><Valute><CharCode>CNY</CharCode><Nominal>10</Nominal><Name>` + "\xde\xe0\xed\xfc" + `</Name><Value>124,2123</Value></Valute></ValCurs>`

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestDailyRate(t *testing.T) {
	c := New()
	now := time.Date(2026, 12, 17, 20, 58, 0, 0, time.UTC)
	c.now = func() time.Time { return now }
	calls, status := 0, 200
	c.http.Transport = transport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.Query().Get("date_req") != now.In(moscow).Format("02/01/2006") {
			t.Fatal(req.URL)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(sample))}, nil
	})
	check := func(expected int) {
		t.Helper()
		got, err := c.Current(t.Context())
		if err != nil || got != (Rate{"2026-12-17", 12421230}) || calls != expected {
			t.Fatalf("rate=%+v err=%v requests=%d", got, err, calls)
		}
	}
	check(1)
	check(1)
	now = now.Add(2 * time.Minute)
	check(2)
	now = now.Add(time.Hour)
	status = 503
	if got, err := c.Current(t.Context()); err == nil || got.Micros != 0 {
		t.Fatal("expired rate returned")
	}
	status = 200
	check(4)
}

func TestInvalidQuote(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, moscow)
	for _, pair := range [][2]string{{"17.12.2026", "18.12.2026"}, {"17.12.2026", "01.11.2026"}, {"CNY", "JPY"}, {"124,2123", "-1,01"}, {"124,2123", "12,3,4"}, {"124,2123", "0"}, {"10</Nominal>", "0</Nominal>"}, {"</ValCurs>", ""}} {
		if _, err := decode(strings.NewReader(strings.Replace(sample, pair[0], pair[1], 1)), now); err == nil {
			t.Errorf("accepted %v", pair)
		}
	}
}

func TestCancelledRefreshWait(t *testing.T) {
	c := New()
	c.lock <- struct{}{}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.Current(ctx); err != context.Canceled {
		t.Fatal(err)
	}
}
