/*
 * Populates customer.metrics_daily from customer.sales for the demo store.
 *
 * Strategy: aggregate sales -> (store, item, day), then attach the latest
 * regular unit_cost and active price once per (store, item). One statement,
 * idempotent (deletes the store's rows first so it can be re-run).
 *
 *   node populate_metrics.js           -> store 999999 (demo store)
 *   node populate_metrics.js 8341      -> any other store_id
 */
const { Client } = require('pg');

const STORE_ID = Number(process.argv[2] || 999999);

const c = new Client({
  host: 'betterbasketdb.postgres.database.azure.com',
  port: 5432, database: 'bb1', user: 'candidate_to',
  password: 'Ltrl3lZ20oZ9', ssl: { rejectUnauthorized: false },
  statement_timeout: 0, // one-time backfill — don't cap it
  connectionTimeoutMillis: 15000,
});

// role_id is NOT NULL with no default; customer.roles has exactly one row (25).
const ROLE_ID = 25;

const INSERT_SQL = `
INSERT INTO customer.metrics_daily
  (role_id, store_id, item_id, timestamp_day, name, display_id,
   on_promotion, active_price, unit_cost,
   units_sold, revenue, revenue_selling, profit, profit_selling)
WITH daily AS (
  -- one row per (store, item, day): the actual sales rollup
  SELECT s.store_id,
         s.item_id,
         date_trunc('day', s.timestamp_local)              AS day,
         SUM(s.units_sold)                                 AS units,
         SUM(s.units_sold * s.selling_price)               AS revenue_selling,
         bool_or( btrim(s.promo_tags::text) NOT IN ('[]', '')
                  OR btrim(COALESCE(s.promotion_group::text, '')) <> '' ) AS on_promotion
  FROM customer.sales s
  WHERE s.store_id = $1
  GROUP BY 1, 2, 3
),
pairs AS ( SELECT DISTINCT store_id, item_id FROM daily ),
priced AS (
  -- latest regular cost + active price, looked up once per (store, item)
  SELECT p.store_id, p.item_id, c.unit_cost, pr.price AS active_price
  FROM pairs p
  LEFT JOIN LATERAL (
    SELECT unit_cost FROM customer.costs c
    WHERE c.store_id = p.store_id AND c.item_id = p.item_id AND c.cost_type = 'regular'
    ORDER BY c.effective_from_local DESC NULLS LAST
    LIMIT 1
  ) c ON TRUE
  LEFT JOIN LATERAL (
    SELECT price FROM customer.prices pr
    WHERE pr.store_id = p.store_id AND pr.item_id = p.item_id AND pr.price_type = 'regular'
    ORDER BY pr.effective_from_local DESC NULLS LAST
    LIMIT 1
  ) pr ON TRUE
)
SELECT ${ROLE_ID}                                          AS role_id,
       d.store_id,
       d.item_id,
       d.day                                               AS timestamp_day,
       COALESCE(i.name, 'Item ' || d.item_id)              AS name,
       i.display_id,
       d.on_promotion,
       x.active_price,
       x.unit_cost,
       d.units                                             AS units_sold,
       d.revenue_selling                                   AS revenue,
       d.revenue_selling                                   AS revenue_selling,
       d.revenue_selling - d.units * COALESCE(x.unit_cost, 0) AS profit,
       d.revenue_selling - d.units * COALESCE(x.unit_cost, 0) AS profit_selling
FROM daily d
LEFT JOIN customer.items i  ON i.item_id = d.item_id
LEFT JOIN priced x ON x.store_id = d.store_id AND x.item_id = d.item_id;
`;

(async () => {
  const t0 = Date.now();
  await c.connect();
  console.log(`Populating customer.metrics_daily for store_id = ${STORE_ID} ...`);

  const del = await c.query('DELETE FROM customer.metrics_daily WHERE store_id = $1', [STORE_ID]);
  console.log(`  cleared ${del.rowCount} existing rows`);

  const ins = await c.query(INSERT_SQL, [STORE_ID]);
  console.log(`  inserted ${ins.rowCount} daily rows`);

  const v = await c.query(
    `SELECT count(*) rows,
            count(DISTINCT item_id) items,
            min(timestamp_day) min_day,
            max(timestamp_day) max_day,
            round(sum(revenue)::numeric, 0)  total_revenue,
            round(sum(profit)::numeric, 0)   total_profit,
            sum(units_sold)                  total_units
     FROM customer.metrics_daily WHERE store_id = $1`,
    [STORE_ID],
  );
  console.log('\nVerification:');
  console.table(v.rows);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await c.end();
})().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
