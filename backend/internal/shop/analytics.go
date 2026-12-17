package shop

import (
	"context"
	"errors"
	"time"
)

var ErrInvalidPeriod = errors.New("invalid analytics period")

type DailySales struct {
	Date           string `json:"date"`
	Completed      int64  `json:"completed"`
	RevenueKopecks int64  `json:"revenue_kopecks"`
}

type TopSale struct {
	SKU            string `json:"sku"`
	Name           string `json:"name"`
	UnitsSold      int64  `json:"units_sold"`
	RevenueKopecks int64  `json:"revenue_kopecks"`
	Stock          int64  `json:"stock"`
}

type Analytics struct {
	From                  string       `json:"from"`
	To                    string       `json:"to"`
	Completed             int64        `json:"completed"`
	UnitsSold             int64        `json:"units_sold"`
	RevenueKopecks        int64        `json:"revenue_kopecks"`
	AverageOrderKopecks   int64        `json:"average_order_kopecks"`
	PurchasesKopecks      int64        `json:"purchases_kopecks"`
	CostKopecks           *int64       `json:"cost_kopecks"`
	GrossProfitKopecks    *int64       `json:"gross_profit_kopecks"`
	UnknownCostUnits      int64        `json:"unknown_cost_units"`
	StockUnits            int64        `json:"stock_units"`
	KnownStockCostKopecks int64        `json:"known_stock_cost_kopecks"`
	UnknownStockUnits     int64        `json:"unknown_stock_units"`
	Top                   []TopSale    `json:"top"`
	Daily                 []DailySales `json:"daily"`
}

// Analytics uses inclusive Moscow calendar dates. Sales and purchases are flows
// for the period, whereas available inventory is a snapshot at query time.
// One statement keeps all three consistent with concurrent stock changes.
func (s *Store) Analytics(ctx context.Context, from, to string) (Analytics, error) {
	start, err := time.Parse(time.DateOnly, from)
	end, endErr := time.Parse(time.DateOnly, to)
	if err != nil || endErr != nil || start.Year() < 1 || end.Before(start) || end.Sub(start) >= 366*24*time.Hour {
		return Analytics{}, ErrInvalidPeriod
	}

	a := Analytics{From: from, To: to}
	var cost int64
	err = s.db.QueryRow(ctx, `
		WITH bounds AS (
			SELECT $1::date::timestamp AT TIME ZONE 'Europe/Moscow' AS since,
				($2::date + 1)::timestamp AT TIME ZONE 'Europe/Moscow' AS until
		), sales AS (
			SELECT i.order_id, i.sku, i.quantity, i.quantity - i.costed_quantity AS unknown_units,
				i.quantity * i.unit_price_kopecks AS revenue, i.cost_kopecks,
				(o.closed_at AT TIME ZONE 'Europe/Moscow')::date AS sold_on
			FROM orders o JOIN order_items i ON i.order_id=o.id CROSS JOIN bounds
			WHERE o.status='completed' AND o.closed_at >= since AND o.closed_at < until
		), by_day AS (
			SELECT sold_on, count(DISTINCT order_id) AS completed, sum(revenue) AS revenue_kopecks
			FROM sales GROUP BY sold_on
		), daily AS (
			SELECT day::date AS date, coalesce(completed,0) AS completed,
				coalesce(revenue_kopecks,0) AS revenue_kopecks
			FROM generate_series($1::date::timestamp,$2::date::timestamp,interval '1 day') AS d(day)
			LEFT JOIN by_day ON sold_on=day::date
		), leaders AS (
			SELECT sku, sum(quantity) AS units_sold, sum(revenue) AS revenue_kopecks
			FROM sales GROUP BY sku ORDER BY revenue_kopecks DESC, sku LIMIT 10
		), products_sold AS (
			SELECT l.*, p.brand || ' ' || p.model || ' · ' || v.label AS name, v.stock
			FROM leaders l JOIN variants v ON v.sku=l.sku JOIN products p ON p.slug=v.product_slug
		), inventory AS (
			SELECT coalesce(sum(stock),0) AS units, coalesce(sum(cost_kopecks),0) AS known_cost,
				coalesce(sum(stock-costed_stock),0) AS unknown_units
			FROM variants
		)
		SELECT count(DISTINCT order_id), coalesce(sum(quantity),0), coalesce(sum(revenue),0),
			coalesce(round(sum(revenue)/nullif(count(DISTINCT order_id),0)),0),
			coalesce(sum(cost_kopecks),0), coalesce(sum(unknown_units),0),
			(SELECT coalesce(sum(total_kopecks),0) FROM purchases CROSS JOIN bounds
				WHERE created_at >= since AND created_at < until),
			(SELECT units FROM inventory), (SELECT known_cost FROM inventory), (SELECT unknown_units FROM inventory),
			(SELECT coalesce(jsonb_agg(products_sold ORDER BY revenue_kopecks DESC, sku),'[]') FROM products_sold),
			(SELECT jsonb_agg(daily ORDER BY date) FROM daily)
		FROM sales`, start, end).Scan(
		&a.Completed, &a.UnitsSold, &a.RevenueKopecks, &a.AverageOrderKopecks,
		&cost, &a.UnknownCostUnits, &a.PurchasesKopecks,
		&a.StockUnits, &a.KnownStockCostKopecks, &a.UnknownStockUnits, &a.Top, &a.Daily)
	if err != nil {
		return Analytics{}, err
	}
	// Imported stock can have no acquisition cost. Never report that as free stock.
	if a.UnknownCostUnits == 0 {
		profit := a.RevenueKopecks - cost
		a.CostKopecks = &cost
		a.GrossProfitKopecks = &profit
	}
	return a, nil
}
