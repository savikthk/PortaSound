// Package cny reads official Bank of Russia rates effective on the Moscow date.
package cny

import (
	"context"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/encoding/charmap"
)

// Date is the effective date in the source document, which may precede
// the purchase date on weekends and holidays. Micros is RUB per CNY × 1e6.
type Rate struct {
	Date   string `json:"date"`
	Micros int64  `json:"micros"`
}

var moscow = time.FixedZone("MSK", 3*60*60)
var errInvalid = errors.New("invalid CNY quote from Bank of Russia")

type Client struct {
	http   *http.Client
	now    func() time.Time
	lock   chan struct{}
	cached Rate
	day    string
	until  time.Time
}

func New() *Client {
	return &Client{
		http: &http.Client{Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		now:  time.Now, lock: make(chan struct{}, 1),
	}
}

// Current serializes refreshes. The cache expires at Moscow midnight at the
// latest, and a failed refresh cannot turn an expired rate into a new one.
func (c *Client) Current(ctx context.Context) (Rate, error) {
	select {
	case c.lock <- struct{}{}:
		defer func() { <-c.lock }()
	case <-ctx.Done():
		return Rate{}, ctx.Err()
	}
	now := c.now().In(moscow)
	day := now.Format("02/01/2006")
	if c.day == day && now.Before(c.until) {
		return c.cached, nil
	}
	// Without date_req the CBR may already return tomorrow's rate.
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://www.cbr.ru/scripts/XML_daily.asp?date_req="+day, nil)
	if err != nil {
		return Rate{}, err
	}
	res, err := c.http.Do(req)
	if err != nil {
		return Rate{}, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return Rate{}, errors.New("Bank of Russia unavailable")
	}
	r, err := decode(res.Body, now)
	if err != nil {
		return Rate{}, err
	}
	if c.now().In(moscow).Format("02/01/2006") != day {
		return Rate{}, errors.New("Moscow date changed during CNY request")
	}
	c.day, c.cached, c.until = day, r, now.Add(time.Hour)
	return r, nil
}

func decode(body io.Reader, now time.Time) (Rate, error) {
	var doc struct {
		XMLName xml.Name                                    `xml:"ValCurs"`
		Date    string                                      `xml:"Date,attr"`
		Values  []struct{ CharCode, Nominal, Value string } `xml:"Valute"`
	}
	dec := xml.NewDecoder(io.LimitReader(body, 256<<10))
	dec.CharsetReader = func(name string, in io.Reader) (io.Reader, error) {
		if strings.EqualFold(name, "windows-1251") {
			return charmap.Windows1251.NewDecoder().Reader(in), nil
		}
		return nil, errInvalid
	}
	if dec.Decode(&doc) != nil {
		return Rate{}, errInvalid
	}
	date, err := time.ParseInLocation("02.01.2006", doc.Date, moscow)
	// Allow long public holidays but reject implausibly old data.
	if err != nil || date.After(now) || now.Sub(date) > 14*24*time.Hour {
		return Rate{}, errInvalid
	}
	var result Rate
	for _, v := range doc.Values {
		if v.CharCode != "CNY" {
			continue
		}
		if result.Micros != 0 {
			return Rate{}, errInvalid
		}
		nominal, err := strconv.ParseInt(v.Nominal, 10, 32)
		if err != nil || nominal <= 0 {
			return Rate{}, errInvalid
		}
		whole, fraction, comma := strings.Cut(v.Value, ",")
		if whole == "" || (comma && fraction == "") || len(fraction) > 6 || strings.Trim(whole+fraction, "0123456789") != "" {
			return Rate{}, errInvalid
		}
		// Parse the decimal without a float and round once after applying nominal.
		total, err := strconv.ParseInt(whole+fraction+strings.Repeat("0", 6-len(fraction)), 10, 62)
		if err != nil {
			return Rate{}, errInvalid
		}
		result = Rate{Date: date.Format(time.DateOnly), Micros: (total + nominal/2) / nominal}
	}
	if result.Micros <= 0 {
		return Rate{}, errInvalid
	}
	return result, nil
}
