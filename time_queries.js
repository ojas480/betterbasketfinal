// Times every query the /api/filters and /api/analytics routes run, so we can
// see which ones exceed the 25s statement timeout. Uses a generous 150s cap.
const { Client } = require('pg');
const { buildAggregateQuery, resolveRange, shiftYears, FILTER_QUERIES } = require('./server/queries');

const c = new Client({
  host: 'betterbasketdb.postgres.database.azure.com',
  port: 5432, database: 'bb1', user: 'candidate_to',
  password: 'Ltrl3lZ20oZ9', ssl: { rejectUnauthorized: false },
  statement_timeout: 150000, connectionTimeoutMillis: 15000,
});

async function time(label, text, values) {
  const t = Date.now();
  try {
    const r = await c.query(text, values);
    const s = ((Date.now() - t) / 1000).toFixed(1);
    const flag = s > 25 ? '  <-- OVER 25s' : '';
    console.log(`  ${s.padStart(7)}s   ${label}  (${r.rowCount} rows)${flag}`);
  } catch (e) {
    const s = ((Date.now() - t) / 1000).toFixed(1);
    console.log(`  ${s.padStart(7)}s   ${label}  ERROR: ${e.message}`);
  }
}

(async () => {
  await c.connect();

  console.log('\n== getMaxSaleDate() ==');
  await time('max sale date', `SELECT max(timestamp_local) m FROM customer.sales WHERE timestamp_local >= '2025-10-01'`);

  console.log('\n== /api/filters — 5 dropdown queries ==');
  for (const [k, sql] of Object.entries(FILTER_QUERIES)) await time(`filters.${k}`, sql);

  console.log('\n== /api/analytics — buildAggregateQuery (default: past_2_months, weekly) ==');
  const filters = { priceMode: 'selling', granularity: 'weekly' };
  const range = resolveRange('past_2_months', new Date('2025-11-01'));
  const ly = { from: shiftYears(range.from, 1), to: shiftYears(range.to, 1) };
  const curQ = buildAggregateQuery(filters, range);
  const lyQ = buildAggregateQuery(filters, ly);
  await time('aggregate — current window', curQ.text, curQ.values);
  await time('aggregate — last-year window', lyQ.text, lyQ.values);

  await c.end();
})().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
