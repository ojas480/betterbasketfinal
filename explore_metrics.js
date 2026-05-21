const { Client } = require('pg');
const c = new Client({
  host: 'betterbasketdb.postgres.database.azure.com',
  port: 5432, database: 'bb1', user: 'candidate_to',
  password: 'Ltrl3lZ20oZ9', ssl: { rejectUnauthorized: false },
  statement_timeout: 120000,
});

const q = async (label, sql) => {
  const t = Date.now();
  try {
    const r = await c.query(sql);
    console.log(`\n=== ${label} (${((Date.now() - t) / 1000).toFixed(1)}s) ===`);
    console.table(r.rows.slice(0, 40));
  } catch (e) { console.log(`\n=== ${label} ERROR after ${((Date.now()-t)/1000).toFixed(1)}s: ${e.message}`); }
};

(async () => {
  await c.connect();

  await q('sales for store 999999 — count + date range', `
    SELECT count(*) AS rows,
           count(DISTINCT item_id) AS items,
           min(timestamp_local) AS min_ts,
           max(timestamp_local) AS max_ts
    FROM customer.sales WHERE store_id = 999999`);

  await q('sales for store 999999 — rows per month', `
    SELECT date_trunc('month', timestamp_local) AS month, count(*) AS rows
    FROM customer.sales
    WHERE store_id = 999999 AND timestamp_local >= '2024-01-01'
      AND timestamp_local < '2027-01-01'
    GROUP BY 1 ORDER BY 1`);

  await c.end();
})().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
