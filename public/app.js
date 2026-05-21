// ════════════════════════ Analytics page — frontend ════════════════════════
// Talks to:  GET /api/filters   (dropdown values)
//            GET /api/analytics (KPI cards + weekly/monthly series)
// If the API is unavailable or returns no rows, a demo payload is used so the
// dashboard always renders identically to the reference design.

const ORANGE = "#f1782e";
const NAVY = "#16203b";

// metric name -> series field + plot colour
const METRICS = {
  "Revenue ($)": { key: "revenue", color: ORANGE, fmt: "currency" },
  "Margin ($)": { key: "margin", color: NAVY, fmt: "currency" },
  "Margin (%)": { key: "marginPct", color: "#2f9d6a", fmt: "percent" },
  "Units Sold": { key: "units", color: "#7a6cd6", fmt: "compact" },
};

// preset label -> dateRange key understood by the backend
const PERIODS = {
  "Past Month": "past_month",
  "Past 2 Months": "past_2_months",
  "Past 3 Months": "past_3_months",
  "Past 6 Months": "past_6_months",
  "Past Year": "past_year",
};

// static fallbacks if /api/filters is slow or empty
const STATIC_FILTERS = {
  store: ["377041", "8341", "8346", "13784", "377757"],
  categories: ["BEVERAGES", "Soda DSD", "Produce", "HBC"],
  brands: ["Pepsi", "Celsius", "Canada Dry", "A&W"],
  vendors: ["2061", "2067", "2142", "278"],
  delivery: ["Pickup", "Delivery", "Shipping"],
};

// ───────────────────────── Demo payload ─────────────────────────
const DEMO = {
  period: "Past 2 Months",
  statsLabel: "PAST 2 MONTHS STATS",
  stats: [
    { key: "revenue", label: "Revenue ($)", value: 1317749, format: "currency", delta: 27.3, deltaUnit: "%" },
    { key: "margin", label: "Margin ($)", value: 311436, format: "currency", delta: -14.9, deltaUnit: "%" },
    { key: "marginPct", label: "Margin (%)", value: 25.5, format: "percent", delta: -12.1, deltaUnit: "pp" },
    { key: "units", label: "Units Sold", value: 223900, format: "compact", delta: 38.2, deltaUnit: "%" },
  ],
  series: [
    { label: "Week 14", revenue: 278000, margin: 63000, units: 41200 },
    { label: "Week 15", revenue: 197000, margin: 55000, units: 35800 },
    { label: "Week 16", revenue: 172000, margin: 48000, units: 33100 },
    { label: "Week 17", revenue: 208000, margin: 47000, units: 38400 },
    { label: "Week 18", revenue: 242000, margin: 52000, units: 39900 },
    { label: "Week 19", revenue: 216000, margin: 50000, units: 35500 },
    { label: "Week 20", revenue: 224000, margin: 51000, units: 36000 },
  ],
  lastYearSeries: [
    { label: "Week 14", revenue: 228000, margin: 70000, units: 30100 },
    { label: "Week 15", revenue: 181000, margin: 61000, units: 27900 },
    { label: "Week 16", revenue: 165000, margin: 53000, units: 25400 },
    { label: "Week 17", revenue: 174000, margin: 52000, units: 27000 },
    { label: "Week 18", revenue: 196000, margin: 58000, units: 29800 },
    { label: "Week 19", revenue: 188000, margin: 55000, units: 28100 },
    { label: "Week 20", revenue: 190000, margin: 56000, units: 28600 },
  ],
};

// ───────────────────────── App state ─────────────────────────
const state = {
  tab: "aggregate",
  view: "actual",
  primary: "Revenue ($)",
  secondary: "Margin ($)",
  granularity: "Weekly",
  priceMode: "selling",
  filters: { store: null, categories: null, brands: null, vendors: null, delivery: null },
  period: "Past 2 Months",
};

let chart = null;
let data = null; // last analytics payload
let filterOptions = { ...STATIC_FILTERS };

// ───────────────────────── Formatting ─────────────────────────
function fmtValue(v, fmt) {
  if (v == null || Number.isNaN(v)) return "—";
  if (fmt === "currency") return "$" + Math.round(v).toLocaleString("en-US");
  if (fmt === "percent") return Number(v).toFixed(1) + "%";
  if (fmt === "compact") {
    return v >= 1000 ? (v / 1000).toFixed(1) + "K" : String(Math.round(v));
  }
  return String(v);
}
function fmtAxis(v) {
  return v >= 1000 ? "$" + (v / 1000).toFixed(1) + "K" : "$" + v;
}

// ───────────────────────── Stat cards ─────────────────────────
function renderStats(stats) {
  const wrap = document.getElementById("statCards");
  wrap.innerHTML = "";
  stats.forEach((s) => {
    const hasDelta = s.delta != null && !Number.isNaN(s.delta);
    const up = hasDelta && s.delta >= 0;
    const deltaTxt = hasDelta
      ? `${up ? "+" : ""}${Number(s.delta).toFixed(1)}${s.deltaUnit}`
      : "—";
    const card = document.createElement("div");
    card.className = "stat-card";
    card.innerHTML = `
      <div class="stat-row">
        <div class="stat-value">${fmtValue(s.value, s.format)}</div>
        <div class="stat-delta ${hasDelta ? (up ? "delta-up" : "delta-down") : ""}">
          ${deltaTxt}<span class="vs">vs last year</span>
        </div>
      </div>
      <div class="stat-label">${s.label}</div>`;
    wrap.appendChild(card);
  });
}

// ───────────────────────── Chart ─────────────────────────
function metricSeries(series, metricName) {
  const m = METRICS[metricName];
  return series.map((w) => {
    if (m.key === "marginPct") {
      return w.revenue ? +((w.margin / w.revenue) * 100).toFixed(2) : 0;
    }
    return w[m.key];
  });
}

function dataset(label, points, color, dashed) {
  return {
    label,
    data: points,
    borderColor: color,
    backgroundColor: color,
    borderWidth: 2.5,
    borderDash: dashed ? [6, 5] : [],
    tension: 0,
    pointRadius: 7,
    pointHoverRadius: 9,
    pointBackgroundColor: dashed ? "#fff" : color,
    pointBorderColor: color,
    pointBorderWidth: dashed ? 2 : 0,
  };
}

function renderChart() {
  if (!data) return;
  const series = data.series && data.series.length ? data.series : DEMO.series;
  const labels = series.map((w) => w.label);
  const pMeta = METRICS[state.primary];
  const sMeta = METRICS[state.secondary];

  const datasets = [
    dataset(state.secondary, metricSeries(series, state.secondary), sMeta.color, false),
    dataset(state.primary, metricSeries(series, state.primary), pMeta.color, false),
  ];

  // "vs Last Year" overlays the comparison window as dashed lines
  if (state.view === "lastYear") {
    const ly = data.lastYearSeries && data.lastYearSeries.length
      ? data.lastYearSeries : DEMO.lastYearSeries;
    datasets.push(
      dataset(state.primary + " — Last Year", metricSeries(ly, state.primary), pMeta.color, true),
      dataset(state.secondary + " — Last Year", metricSeries(ly, state.secondary), sMeta.color, true)
    );
  }

  const viewName = {
    actual: "Actual Performance", store: "Another Store",
    lastYear: "vs Last Year", split: "Value Split",
  }[state.view];
  document.getElementById("chartTitle").textContent =
    `${viewName}: ${state.granularity} ${state.primary} vs. ${state.secondary}`;

  if (chart) chart.destroy();
  chart = new Chart(document.getElementById("perfChart"), {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 10, left: 8, right: 4 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            usePointStyle: true, pointStyle: "line",
            boxWidth: 26, padding: 18,
            font: { family: "Inter", size: 12 }, color: "#4a5163",
          },
        },
        tooltip: {
          backgroundColor: "#16203b", padding: 11,
          titleFont: { family: "Inter", size: 12 },
          bodyFont: { family: "Inter", size: 12 },
          callbacks: {
            label: (ctx) => ` ${ctx.dataset.label}: ${ctx.parsed.y.toLocaleString()}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { family: "Inter", size: 12 }, color: "#8a93a5" },
          border: { color: "#d7dae1" },
        },
        y: {
          beginAtZero: true,
          grid: { color: "#eef0f3" },
          border: { display: false },
          ticks: {
            font: { family: "Inter", size: 12 }, color: "#8a93a5",
            maxTicksLimit: 8,
            callback: (v) => fmtAxis(v),
          },
        },
      },
    },
  });
}

// ───────────────────────── Data loading ─────────────────────────
function buildQuery() {
  const p = new URLSearchParams();
  p.set("dateRange", PERIODS[state.period] || "past_2_months");
  p.set("granularity", state.granularity.toLowerCase());
  p.set("priceMode", state.priceMode);
  const f = state.filters;
  if (f.store) p.set("stores", f.store);
  if (f.categories) p.set("categories", f.categories);
  if (f.brands) p.set("brands", f.brands);
  if (f.vendors) p.set("vendors", f.vendors);
  if (f.delivery) p.set("deliveryTypes", f.delivery);
  return p.toString();
}

async function loadData() {
  setLoading(true);
  let payload = null;
  try {
    const res = await fetch("/api/analytics?" + buildQuery());
    if (res.ok) {
      const json = await res.json();
      if (json && Array.isArray(json.stats) && json.stats.length) payload = json;
    }
  } catch (_) { /* fall through to demo */ }

  if (!payload) {
    payload = DEMO;
    showBanner("Showing demo data — live query unavailable.");
  } else if (!payload.series || !payload.series.length) {
    payload = { ...payload, series: DEMO.series, lastYearSeries: DEMO.lastYearSeries };
    showBanner("No rows for these filters — chart shows demo data.");
  } else {
    showBanner(null);
  }

  data = payload;
  document.getElementById("statsLabel").textContent =
    payload.statsLabel || (state.period.toUpperCase() + " STATS");
  renderStats(payload.stats);
  renderChart();
  setLoading(false);
}

async function loadFilters() {
  try {
    const res = await fetch("/api/filters");
    if (!res.ok) return;
    const json = await res.json();
    const merge = (k, apiKey) => {
      if (Array.isArray(json[apiKey]) && json[apiKey].length)
        filterOptions[k] = json[apiKey].map(String);
    };
    merge("store", "stores");
    merge("categories", "categories");
    merge("brands", "brands");
    merge("vendors", "vendors");
    merge("delivery", "deliveryTypes");
  } catch (_) { /* keep static fallback */ }
}

// ───────────────────────── UI helpers ─────────────────────────
function setLoading(on) {
  document.querySelector(".chart-wrap").style.opacity = on ? 0.45 : 1;
}
function showBanner(msg) {
  let el = document.getElementById("banner");
  if (!msg) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement("div");
    el.id = "banner";
    el.className = "banner";
    document.getElementById("statCards").before(el);
  }
  el.textContent = msg;
}

// ───────────────────────── Dropdown menu ─────────────────────────
const menu = document.getElementById("menu");
let menuCtx = null;

function openMenu(anchor, options, current, onPick) {
  menuCtx = { anchor };
  menu.innerHTML = "";
  options.forEach((opt) => {
    const item = document.createElement("div");
    item.className = "menu-item" + (current === opt ? " selected" : "");
    item.innerHTML =
      `<span class="check"><svg viewBox="0 0 24 24"><polyline points="4 12 10 18 20 6"/></svg></span>` +
      `<span>${opt}</span>`;
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      onPick(opt);
      closeMenu();
    });
    menu.appendChild(item);
  });
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.min(r.left, window.innerWidth - 230) + "px";
  menu.style.top = r.bottom + 6 + "px";
  menu.hidden = false;
  anchor.classList.add("open");
}
function closeMenu() {
  menu.hidden = true;
  document.querySelectorAll(".filter.open, .select.open")
    .forEach((e) => e.classList.remove("open"));
  menuCtx = null;
}
document.addEventListener("click", (e) => {
  if (menuCtx && !menu.contains(e.target) && !menuCtx.anchor.contains(e.target))
    closeMenu();
});
window.addEventListener("resize", closeMenu);

// ───────────────────────── Wiring ─────────────────────────
function initFilters() {
  document.querySelectorAll(".filter").forEach((f) => {
    const key = f.dataset.filter;
    const label = f.querySelector(".flabel");
    const defaultText = label.textContent;

    f.addEventListener("click", () => {
      if (f.classList.contains("open")) return closeMenu();
      closeMenu();

      if (key === "period") {
        openMenu(f, Object.keys(PERIODS), state.period, (opt) => {
          state.period = opt;
          label.textContent = opt;
          loadData();
        });
        return;
      }

      const opts = ["All " + defaultText, ...(filterOptions[key] || [])];
      const cur = state.filters[key] || opts[0];
      openMenu(f, opts, cur, (opt) => {
        const isAll = opt.startsWith("All ");
        state.filters[key] = isAll ? null : opt;
        label.textContent = isAll ? defaultText : opt;
        loadData();
      });
    });
  });
}

function initSelect(id, options, stateKey, after) {
  const el = document.getElementById(id);
  el.addEventListener("click", () => {
    if (el.classList.contains("open")) return closeMenu();
    closeMenu();
    openMenu(el, options, state[stateKey], (opt) => {
      state[stateKey] = opt;
      el.querySelector("span").textContent = opt;
      after();
    });
  });
}

function initTabs() {
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      state.tab = t.dataset.tab;
      document.querySelectorAll(".view").forEach((v) => (v.hidden = true));
      document.getElementById("view-" + state.tab).hidden = false;
    });
  });
}

function initSubtabs() {
  document.querySelectorAll(".subtab").forEach((s) => {
    s.addEventListener("click", () => {
      document.querySelectorAll(".subtab").forEach((x) => x.classList.remove("active"));
      s.classList.add("active");
      state.view = s.dataset.view;
      renderChart();
    });
  });
}

function initPriceToggle() {
  document.querySelectorAll(".pt-opt").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".pt-opt").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state.priceMode = b.dataset.price;
      loadData();
    });
  });
}

// ───────────────────────── Boot ─────────────────────────
(async function boot() {
  initTabs();
  initSubtabs();
  initPriceToggle();
  const metricNames = Object.keys(METRICS);
  initSelect("primarySel", metricNames, "primary", renderChart);
  initSelect("secondarySel", metricNames, "secondary", renderChart);
  initSelect("granularitySel", ["Weekly", "Monthly"], "granularity", loadData);

  await loadData();          // render fast with whatever the API gives
  await loadFilters();       // populate dropdowns in the background
  initFilters();
})();
