// Fast, sampled date-range probe — TABLESAMPLE reads ~0.3% of pages, so this
// returns in seconds even though customer.sales has 211M rows.
const { Client } = require('pg');

(async () => {
  const c = new Client({
    host: 'betterbasketdb.postgres.database.azure.com',
    port: 5432, database: 'bb1', user: 'candidate_to',
    password: 'Ltrl3lZ20oZ9', ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000, statement_timeout: 60000,
  });
  await c.connect();

  const r1 = await c.query(`
    SELECT
      min(timestamp_local) AS min_ts_local,
      max(timestamp_local) AS max_ts_local,
      min(created_at_utc)  AS min_created,
      max(created_at_utc)  AS max_created
    FROM customer.sales TABLESAMPLE SYSTEM (0.3)
  `);
  console.log('Sampled date ranges:');
  console.table(r1.rows);

  const r2 = await c.query(`
    SELECT
      date_trunc('week', timestamp_local) AS wk,
      count(*) AS rows
    FROM customer.sales TABLESAMPLE SYSTEM (0.3)
    GROUP BY 1 ORDER BY 1 DESC LIMIT 12
  `);
  console.log('\nRecent weeks by timestamp_local (sampled):');
  console.table(r2.rows);

  await c.end();
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
