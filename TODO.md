# Analytics Dashboard — Status

Updated 2026-05-21. Goal (from `candidate_instructions.md`): a functional Analytics page
matching `analytics_screenshot.png`. Stack: JS frontend + Express/Node + PostgreSQL.

## 🟢 Demo is working

Server runs at **http://localhost:3100** (`:3000` is taken by another app on this machine).
All endpoints return live data from the database, sub-second.

```
npm install      # once
PORT=3100 node server.js
```

On boot the server warms the connection pool + query caches (~10s, logged), so the first
real page load is fast instead of paying ~10s of cold Azure SSL handshakes + disk reads.

## ✅ Done

- [x] **Frontend** — `public/{index.html,styles.css,app.js}`: tabs, 6 filters, price toggle,
      4 KPI cards with vs-last-year deltas, weekly/monthly Revenue-vs-Margin chart.
- [x] **Express server** — `server.js`: static serving + `GET /api/filters` + `GET /api/analytics`.
- [x] **`metrics_daily` checkpoint table** — see below. Populated for the demo store.
- [x] **SQL layer** — `server/queries.js` reads `metrics_daily` (fast); `server/db.js` pool.
- [x] **Verified live** — analytics ~0.3s, filters ~0.1s; KPIs + chart + last-year series populate.

## The performance approach (metrics_daily checkpoint table)

The raw `customer.sales` table is ~211M rows, monthly-partitioned. Aggregating it live
exceeded the 25s statement timeout (the current-window query ran >150s).

The database provides `customer.metrics_daily` — an empty, purpose-built table (one row per
store/item/day, with revenue/profit/units/cost/active-price pre-computed) that our DB user
has **write access** to, while the four source tables are read-only. It is the intended
destination for pre-aggregated data.

- `populate_metrics.js` aggregates `customer.sales` → `customer.metrics_daily`.
- Currently populated: **store 999999** (the demo store) — 233,369 daily rows, populated
  in 8.5s. Re-run `node populate_metrics.js <store_id>` to add more stores.
- `server/queries.js` now queries `metrics_daily` instead of `sales` → every dashboard
  request is a small, indexed `GROUP BY` returning in milliseconds.

## Known limitations (acceptable for the demo)

- [ ] Only **store 999999** is in `metrics_daily`. Other stores need a `populate_metrics.js`
      run each (full backfill of all stores would be ~20–60 min).
- [ ] **Vendor** and **Delivery Type** filters show empty dropdowns — store 999999's source
      data has `vendor_code` and `delivery_type` all NULL, so there's nothing to filter by.
      (`delivery_type` is also not carried into `metrics_daily`.)
- [ ] Only the **Aggregate** tab is built; Item Level / Item Level Promo / Strategies &
      Batches are stub tabs.

## Scratch / exploration files (not part of the app)

`explore_db.py`, `explore_metrics.js`, `time_queries.js`, `dump_*.py`, `sample_*.csv` —
used to investigate the schema and performance. Safe to delete.

## API contract

`GET /api/filters` → `{ stores[], categories[], brands[], vendors[], deliveryTypes[] }`

`GET /api/analytics?dateRange&granularity&priceMode&stores&categories&brands&vendors&deliveryTypes`
→ `{ period, statsLabel, stats[], series[], lastYearSeries[], meta }`
  - `stats[]`: `{ key, label, value, format, delta, deltaUnit }`
  - `series[]` / `lastYearSeries[]`: `{ label, revenue, margin, units }`
