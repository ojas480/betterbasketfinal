/*
 * Express app for the Analytics page.
 *   GET /api/filters    -> distinct values for the six filter dropdowns
 *   GET /api/analytics  -> KPI cards + weekly/monthly series (current + last year)
 * Static frontend is served from /public.
 *
 * The frontend is fully driven by these two payloads.
 */
require('dotenv').config();
const path = require('path');
const express = require('express');
const db = require('./server/db');
const {
  getMaxSaleDate,
  resolveRange,
  shiftYears,
  buildAggregateQuery,
  FILTER_QUERIES,
} = require('./server/queries');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// MOCK_MODE: serves static reference data instead of querying the DB. The live
// queries now work, so this is OFF by default. Flip on with MOCK_MODE=true to
// demo the frontend without a database connection.
// ---------------------------------------------------------------------------
const MOCK_MODE = process.env.MOCK_MODE === 'true';

const MOCK_ANALYTICS = {
  period: 'Past 2 Months',
  statsLabel: 'PAST 2 MONTHS STATS',
  stats: [
    { key: 'revenue', label: 'Revenue ($)', value: 1317749, format: 'currency', delta: 27.3, deltaUnit: '%' },
    { key: 'margin', label: 'Margin ($)', value: 311436, format: 'currency', delta: -14.9, deltaUnit: '%' },
    { key: 'marginPct', label: 'Margin (%)', value: 25.5, format: 'percent', delta: -12.1, deltaUnit: 'pp' },
    { key: 'units', label: 'Units Sold', value: 223900, format: 'compact', delta: 38.2, deltaUnit: '%' },
  ],
  series: [
    { label: 'Week 14', revenue: 278000, margin: 63000, units: 41200 },
    { label: 'Week 15', revenue: 197000, margin: 55000, units: 35800 },
    { label: 'Week 16', revenue: 172000, margin: 48000, units: 33100 },
    { label: 'Week 17', revenue: 208000, margin: 47000, units: 38400 },
    { label: 'Week 18', revenue: 242000, margin: 52000, units: 39900 },
    { label: 'Week 19', revenue: 216000, margin: 50000, units: 35500 },
    { label: 'Week 20', revenue: 224000, margin: 51000, units: 36000 },
  ],
  lastYearSeries: [
    { label: 'Week 14', revenue: 228000, margin: 70000, units: 30100 },
    { label: 'Week 15', revenue: 181000, margin: 61000, units: 27900 },
    { label: 'Week 16', revenue: 165000, margin: 53000, units: 25400 },
    { label: 'Week 17', revenue: 174000, margin: 52000, units: 27000 },
    { label: 'Week 18', revenue: 196000, margin: 58000, units: 29800 },
    { label: 'Week 19', revenue: 188000, margin: 55000, units: 28100 },
    { label: 'Week 20', revenue: 190000, margin: 56000, units: 28600 },
  ],
  meta: { priceMode: 'selling', granularity: 'weekly' },
};

const MOCK_FILTERS = {
  stores: ['377041', '8341', '8346', '13784', '377757'],
  categories: ['BEVERAGES', 'Soda DSD', 'Produce', 'HBC'],
  brands: ['Pepsi', 'Celsius', 'Canada Dry', 'A&W'],
  vendors: ['2061', '2067', '2142', '278'],
  deliveryTypes: ['Pickup', 'Delivery', 'Shipping'],
};

// --- helpers ---------------------------------------------------------------

// Query params arrive as "a,b,c"; normalise to a trimmed array (empty => undefined).
function asList(value) {
  if (!value) return undefined;
  const arr = String(value).split(',').map((s) => s.trim()).filter(Boolean);
  return arr.length ? arr : undefined;
}

// store_id / vendor_code are integers in the DB — coerce so ANY($n) binds right.
function asIntList(value) {
  const arr = asList(value);
  return arr ? arr.map(Number).filter((n) => !Number.isNaN(n)) : undefined;
}

// ISO week number, for "Week 14"-style x-axis labels.
function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

function periodLabel(value, granularity) {
  const d = new Date(value);
  if (granularity === 'monthly') {
    return d.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  return `Week ${isoWeek(d)}`;
}

const RANGE_LABELS = {
  past_month: 'Past Month',
  past_2_months: 'Past 2 Months',
  past_3_months: 'Past 3 Months',
  past_6_months: 'Past 6 Months',
  past_year: 'Past Year',
};

// Roll the per-period rows up into the four KPI totals.
function totals(rows) {
  const t = rows.reduce(
    (a, r) => {
      a.revenue += Number(r.revenue) || 0;
      a.margin += Number(r.margin) || 0;
      a.units += Number(r.units) || 0;
      return a;
    },
    { revenue: 0, margin: 0, units: 0 },
  );
  t.marginPct = t.revenue ? (t.margin / t.revenue) * 100 : 0;
  return t;
}

const pctChange = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : null);

function mapSeries(rows, granularity) {
  return rows.map((r) => ({
    label: periodLabel(r.period, granularity),
    revenue: Math.round(Number(r.revenue) || 0),
    margin: Math.round(Number(r.margin) || 0),
    units: Math.round(Number(r.units) || 0),
  }));
}

// Round to 1 decimal; the frontend prints delta verbatim. null => 0.
const round1 = (n) => (n == null ? 0 : Math.round(n * 10) / 10);

// --- routes ----------------------------------------------------------------

// Dropdown values. Each query is best-effort: a slow/failed one yields [] so the
// page still loads (delivery_type scans the 211M-row sales table).
app.get('/api/filters', async (_req, res) => {
  if (MOCK_MODE) return res.json(MOCK_FILTERS);
  const out = {};
  await Promise.all(
    Object.entries(FILTER_QUERIES).map(async ([key, sql]) => {
      try {
        const { rows } = await db.query(sql);
        out[key] = rows.map((r) => r.v);
      } catch (err) {
        console.warn(`filter "${key}" failed: ${err.message}`);
        out[key] = [];
      }
    }),
  );
  res.json(out);
});

// Aggregate KPIs + time series.
app.get('/api/analytics', async (req, res) => {
  if (MOCK_MODE) return res.json(MOCK_ANALYTICS);
  try {
    const filters = {
      stores: asIntList(req.query.stores),
      categories: asList(req.query.categories),
      brands: asList(req.query.brands),
      vendors: asIntList(req.query.vendors),
      deliveryTypes: asList(req.query.deliveryTypes),
      priceMode: req.query.priceMode === 'active' ? 'active' : 'selling',
      granularity: req.query.granularity === 'monthly' ? 'monthly' : 'weekly',
    };

    const dateRange = req.query.dateRange || 'past_2_months';
    // Anchor presets on the latest sale date in the data, not the wall clock —
    // the sales table ends in late 2025.
    const anchor = await getMaxSaleDate();
    const range = resolveRange(dateRange, anchor);
    const lastYear = { from: shiftYears(range.from, 1), to: shiftYears(range.to, 1) };

    // Current window + same window one year earlier, in parallel.
    const curQ = buildAggregateQuery(filters, range);
    const lyQ = buildAggregateQuery(filters, lastYear);
    const [cur, ly] = await Promise.all([
      db.query(curQ.text, curQ.values),
      db.query(lyQ.text, lyQ.values),
    ]);

    const c = totals(cur.rows);
    const l = totals(ly.rows);
    const rangeLabel = RANGE_LABELS[dateRange] || 'Past 2 Months';

    res.json({
      period: rangeLabel,
      statsLabel: `${rangeLabel.toUpperCase()} STATS`,
      stats: [
        { key: 'revenue', label: 'Revenue ($)', value: c.revenue, format: 'currency',
          delta: round1(pctChange(c.revenue, l.revenue)), deltaUnit: '%' },
        { key: 'margin', label: 'Margin ($)', value: c.margin, format: 'currency',
          delta: round1(pctChange(c.margin, l.margin)), deltaUnit: '%' },
        // Margin % is compared in percentage points, not relative %.
        { key: 'marginPct', label: 'Margin (%)', value: c.marginPct, format: 'percent',
          delta: round1(c.marginPct - l.marginPct), deltaUnit: 'pp' },
        { key: 'units', label: 'Units Sold', value: c.units, format: 'compact',
          delta: round1(pctChange(c.units, l.units)), deltaUnit: '%' },
      ],
      series: mapSeries(cur.rows, filters.granularity),
      lastYearSeries: mapSeries(ly.rows, filters.granularity),
      meta: { priceMode: filters.priceMode, granularity: filters.granularity },
    });
  } catch (err) {
    console.error('analytics error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n  Analytics dashboard running:  http://localhost:${PORT}\n`);
  // Warm-up on boot: run the filter queries once so the SSL connections AND the
  // Postgres buffer cache for items/costs are hot. Without this the first page
  // load pays ~10s+ of cold handshakes + cold disk reads.
  if (!MOCK_MODE) {
    Promise.all(Object.values(FILTER_QUERIES).map((sql) => db.query(sql).catch(() => {})))
      .then(() => console.log('  connection pool + query caches warmed\n'))
      .catch(() => {});
  }
});
