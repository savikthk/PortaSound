package shop

import "context"

type SalesStats struct {
	New            int64 `json:"new"`
	Processing     int64 `json:"processing"`
	Shipped        int64 `json:"shipped"`
	Completed      int64 `json:"completed"`
	Cancelled      int64 `json:"cancelled"`
	UnitsSold      int64 `json:"units_sold"`
	RevenueKopecks int64 `json:"revenue_kopecks"`
}

// Count orders separately from line items in one snapshot. Price changes in the
// catalog must not change revenue from completed orders.
func (s *Store) Stats(ctx context.Context) (SalesStats, error) {
	var stats SalesStats
	err := s.db.QueryRow(ctx, `
		SELECT * FROM (
			SELECT count(*) FILTER (WHERE status='new'),
				count(*) FILTER (WHERE status='processing'),
				count(*) FILTER (WHERE status='shipped'),
				count(*) FILTER (WHERE status='completed'),
				count(*) FILTER (WHERE status='cancelled')
			FROM orders
		) counts CROSS JOIN (
			SELECT coalesce(sum(i.quantity), 0),
				coalesce(sum(i.unit_price_kopecks * i.quantity), 0)::bigint
			FROM order_items i JOIN orders o ON o.id=i.order_id
			WHERE o.status='completed'
		) sales`).Scan(&stats.New, &stats.Processing, &stats.Shipped, &stats.Completed,
		&stats.Cancelled, &stats.UnitsSold, &stats.RevenueKopecks)
	return stats, err
}
