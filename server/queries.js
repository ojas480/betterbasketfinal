/*
 * SQL builders for the Analytics page.
 *
 * Data source: customer.metrics_daily — a pre-aggregated checkpoint table with
 * one row per (store, item, day). It is populated from customer.sales by
 * populate_metrics.js (the raw 211M-row sales table is far too slow to query
 * live — scans there exceed the statement timeout). metrics_daily already
 * carries units, revenue, profit, unit_cost and the active price, so the
 * dashboard queries are small GROUP BYs that return in milliseconds.
 *
 *   Currently populated: store 999999 (the demo store).
 *   Re-run `node populate_metrics.js <store_id>` to add more stores.
 *
 * category / brand live on customer.items (joined by item_id); vendor lives on
 * customer.costs. delivery_type is not carried into metrics_daily, so the
 * Delivery Type filter is currently a no-op.
 */

const db = require('./db');

const RANGE_MONTHS = {
  past_month: 1,
  past_2_months: 2,
  past_3_months: 3,
  past_6_months: 6,
  past_year: 12,
};

// Range presets anchor on the latest checkpoint day (capped at "now" so stray
// future-dated rows in the source data don't push the window off the data).
// Resolved once and cached.
let _maxDatePromise = null;
function getMaxSaleDate() {
  if (!_maxDatePromise) {
    _maxDatePromise = db
      .query(`SELECT max(timestamp_day) AS m
              FROM customer.metrics_daily
              WHERE timestamp_day <= now()`)
      .then((r) => (r.rows[0] && r.rows[0].m ? new Date(r.rows[0].m) : new Date()))
      .catch(() => new Date());
  }
  return _maxDatePromise;
}

// Resolve a preset to {from, to} Date objects, anchored on `anchor`.
function resolveRange(preset, anchor = new Date()) {
  const to = new Date(anchor);
  const from = new Date(anchor);
  from.setMonth(from.getMonth() - (RANGE_MONTHS[preset] || 2));
  return { from, to };
}

function shiftYears(date, years) {
  const d = new Date(date);
  d.setFullYear(d.getFullYear() - years);
  return d;
}

/*
 * Build the aggregate time-series query against customer.metrics_daily.
 *  filters: { stores[], categories[], brands[], vendors[], deliveryTypes[],
 *             priceMode: 'selling'|'active', granularity: 'weekly'|'monthly' }
 *  range:   { from, to }
 * Returns { text, values } ready for pg.query(). Rows: { period, revenue, margin, units }.
 */
function buildAggregateQuery(filters, range) {
  const values = [];
  const P = (v) => {
    values.push(v);
    return `$${values.length}`;
  };

  const trunc = filters.granularity === 'monthly' ? 'month' : 'week';

  const where = [
    `m.timestamp_day >= ${P(range.from)}`,
    `m.timestamp_day <  ${P(range.to)}`,
  ];
  if (filters.stores && filters.stores.length)
    where.push(`m.store_id = ANY(${P(filters.stores)})`);

  // category / brand live on items — only join when a filter needs it.
  const itemConds = [];
  if (filters.categories && filters.categories.length)
    itemConds.push(`i.category = ANY(${P(filters.categories)})`);
  if (filters.brands && filters.brands.length)
    itemConds.push(`i.brand_raw = ANY(${P(filters.brands)})`);
  const itemsJoin = itemConds.length
    ? `JOIN customer.items i ON i.item_id = m.item_id AND ${itemConds.join(' AND ')}`
    : '';

  // vendor lives on costs — kept as a cheap EXISTS check.
  if (filters.vendors && filters.vendors.length)
    where.push(`EXISTS (
      SELECT 1 FROM customer.costs c
      WHERE c.item_id = m.item_id AND c.store_id = m.store_id
        AND c.cost_type = 'regular' AND c.vendor_code = ANY(${P(filters.vendors)}))`);

  // Selling price = what each unit actually sold for (baked into revenue_selling
  // / profit_selling). Active price = current regular price; fall back to the
  // selling figure when no active price is on file.
  const revenueExpr =
    filters.priceMode === 'active'
      ? `CASE WHEN m.active_price IS NOT NULL
              THEN m.units_sold * m.active_price ELSE m.revenue_selling END`
      : `m.revenue_selling`;
  const marginExpr =
    filters.priceMode === 'active'
      ? `CASE WHEN m.active_price IS NOT NULL
              THEN m.units_sold * (m.active_price - COALESCE(m.unit_cost, 0))
              ELSE m.profit_selling END`
      : `m.profit_selling`;

  const text = `
    SELECT
      date_trunc('${trunc}', m.timestamp_day)  AS period,
      SUM(${revenueExpr})                      AS revenue,
      SUM(${marginExpr})                       AS margin,
      SUM(m.units_sold)                        AS units
    FROM customer.metrics_daily m
    ${itemsJoin}
    WHERE ${where.join(' AND ')}
    GROUP BY 1
    ORDER BY 1;
  `;

  return { text, values };
}

// Distinct-value queries that populate the filter dropdowns. Scoped to the
// items present in metrics_daily so the dropdowns only show relevant values.
const ITEMS_IN_SCOPE = '(SELECT DISTINCT item_id FROM customer.metrics_daily)';
const FILTER_QUERIES = {
  stores: `SELECT DISTINCT store_id::text AS v
           FROM customer.metrics_daily ORDER BY 1 LIMIT 500`,
  categories: `SELECT DISTINCT i.category AS v
               FROM customer.items i
               WHERE i.item_id IN ${ITEMS_IN_SCOPE}
                 AND i.category IS NOT NULL AND i.category <> ''
               ORDER BY 1 LIMIT 500`,
  brands: `SELECT DISTINCT i.brand_raw AS v
           FROM customer.items i
           WHERE i.item_id IN ${ITEMS_IN_SCOPE}
             AND i.brand_raw IS NOT NULL AND btrim(i.brand_raw) <> ''
           ORDER BY 1 LIMIT 500`,
  vendors: `SELECT DISTINCT c.vendor_code::text AS v
            FROM customer.costs c
            WHERE c.item_id IN ${ITEMS_IN_SCOPE}
              AND c.vendor_code IS NOT NULL
            ORDER BY 1 LIMIT 500`,
  // delivery_type is not carried into metrics_daily; sourced from sales for the
  // demo store only (bounded, fast).
  deliveryTypes: `SELECT DISTINCT delivery_type AS v
                  FROM customer.sales
                  WHERE store_id = 999999
                    AND delivery_type IS NOT NULL AND delivery_type <> ''
                  LIMIT 50`,
};

module.exports = {
  getMaxSaleDate,
  resolveRange,
  shiftYears,
  buildAggregateQuery,
  FILTER_QUERIES,
};
