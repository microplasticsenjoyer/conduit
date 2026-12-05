// Jita daily price + volume history for the Build Calculator's product
// (0.154.0). Pure and React-free so it is tested in Node.
//
// The rows are ESI's `/markets/10000002/history/?type_id=` answer, read by the
// browser (as the adjusted-price and cost-index tables are): about 13 months of
// `{ date, average, highest, lowest, volume, order_count }`, one row per day
// that TRADED. ESI omits no-trade days, so every window here is calendar days
// anchored on the newest row, never "the last N rows" (CONTRIBUTING.md's data rules).

export const RANGES = [
  { days: 30, label: "30d" },
  { days: 90, label: "90d" },
  { days: 180, label: "6m" },
  { days: 365, label: "1y" },
];
export const DEFAULT_RANGE = 90;
export const MA_DAYS = 30;

const DAY_MS = 86_400_000;

/** "2026-11-17" → epoch ms at UTC midnight, or null. */
export function dayMs(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ""));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(t) ? t : null;
}

const posNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * ESI rows → `[{ date, t, avg, high, low, volume, orders }]`, oldest first,
 * one per date. A row without a real average price is dropped (it says nothing
 * about the price); a missing volume is 0 only because ESI lists a day only
 * when something traded — it is never invented for a day ESI left out.
 */
export function normalizeHistory(rows) {
  const byDate = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const t = dayMs(r?.date);
    const avg = posNum(r?.average);
    if (t === null || avg === null) continue;
    byDate.set(t, {
      date: r.date,
      t,
      avg,
      high: posNum(r.highest),
      low: posNum(r.lowest),
      volume: Math.max(0, Number(r.volume) || 0),
      orders: Math.max(0, Number(r.order_count) || 0),
    });
  }
  return [...byDate.values()].sort((a, b) => a.t - b.t);
}

/**
 * The trailing `n`-calendar-day mean of the daily average, for each day:
 * `{ [t]: number | null }`. Volume-weighted (ISK traded / units traded), so a
 * day of 3 units doesn't count as much as a day of 3,000. Null until the
 * history reaches back a whole window — a 30-day average over the first 4 days
 * of data would be a different number wearing the same label.
 */
export function movingAverage(days, n = MA_DAYS) {
  const out = {};
  if (!days?.length) return out;
  const first = days[0].t;
  let lo = 0;
  let isk = 0;
  let units = 0;
  let plain = 0;
  let count = 0;
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    isk += d.avg * d.volume;
    units += d.volume;
    plain += d.avg;
    count += 1;
    while (days[lo].t <= d.t - n * DAY_MS) {
      isk -= days[lo].avg * days[lo].volume;
      units -= days[lo].volume;
      plain -= days[lo].avg;
      count -= 1;
      lo += 1;
    }
    if (d.t - (n - 1) * DAY_MS < first) { out[d.t] = null; continue; }
    out[d.t] = units > 0 ? isk / units : count > 0 ? plain / count : null;
  }
  return out;
}

/**
 * The day a window ends on: yesterday (UTC) — ESI's newest possible row, as
 * today is still trading — or the newest row if that is later. Never the
 * newest row alone: an item that stopped trading in March would otherwise
 * show March's figures under "30d".
 */
export function windowEnd(days, now = Date.now()) {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const last = days?.length ? days[days.length - 1].t : -Infinity;
  return Math.max(today - DAY_MS, last);
}

/** The days within the `rangeDays` calendar days ending on `windowEnd`. */
export function windowDays(days, rangeDays, now = Date.now()) {
  if (!days?.length) return [];
  const start = windowEnd(days, now) - (rangeDays - 1) * DAY_MS;
  return days.filter((d) => d.t >= start);
}

/**
 * Headline figures for a window. Null where there's nothing to say:
 * `changePct` needs two traded days; `percentile` (where the latest average
 * sits among the window's daily averages, 0–100) needs three.
 * `avgDailyVolume` divides by CALENDAR days — a day with no trades is a real
 * zero in a count, and the window is shorter than `rangeDays` only when the
 * history itself is.
 */
export function historyStats(days, rangeDays, now = Date.now()) {
  const w = windowDays(days, rangeDays, now);
  if (!w.length) return null;
  const first = w[0];
  const last = w[w.length - 1];
  const spanDays = Math.min(rangeDays, Math.round((windowEnd(days, now) - days[0].t) / DAY_MS) + 1);
  const totalVolume = w.reduce((s, d) => s + d.volume, 0);
  const avgs = w.map((d) => d.avg);
  const below = avgs.filter((v) => v < last.avg).length;
  const equal = avgs.filter((v) => v === last.avg).length;
  return {
    latest: last,
    changePct: w.length >= 2 ? ((last.avg - first.avg) / first.avg) * 100 : null,
    high: Math.max(...avgs),
    low: Math.min(...avgs),
    percentile: w.length >= 3 ? ((below + 0.5 * (equal - 1)) / (w.length - 1)) * 100 : null,
    totalVolume,
    avgDailyVolume: totalVolume / spanDays,
    tradedDays: w.length,
    spanDays,
  };
}

/** Round up to 1, 2, 2.5 or 5 × 10ⁿ for a readable top gridline. */
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/**
 * Geometry for the two stacked charts (price line over volume bars — two
 * charts on one time axis, never one chart with two y-scales). x is calendar
 * time, so a gap in trading shows as a gap. Null with fewer than two days.
 */
export function historyChart(days, ma, rangeDays, { now = Date.now(), width = 600, priceHeight = 170, volumeHeight = 70, padX = 6, padY = 10 } = {}) {
  const w = windowDays(days, rangeDays, now);
  if (w.length < 2) return null;
  const end = windowEnd(days, now);
  const start = Math.min(w[0].t, end - (rangeDays - 1) * DAY_MS);
  const span = end - start || DAY_MS;
  const innerW = width - padX * 2;
  const xOf = (t) => padX + ((t - start) / span) * innerW;

  const maVals = w.map((d) => ma?.[d.t] ?? null);
  const vals = [...w.map((d) => d.avg), ...maVals.filter((v) => v !== null)];
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi === lo) { hi *= 1.05; lo *= 0.95; }
  const pad = (hi - lo) * 0.08;
  hi += pad;
  lo = Math.max(0, lo - pad);
  const yOf = (v) => padY + ((hi - v) / (hi - lo)) * (priceHeight - padY * 2);

  const points = w.map((d, i) => ({
    ...d,
    ma: maVals[i],
    x: xOf(d.t),
    y: yOf(d.avg),
    maY: maVals[i] === null ? null : yOf(maVals[i]),
  }));
  const path = (pts, key) => {
    let s = "";
    let pen = false;
    for (const p of pts) {
      if (p[key] === null) { pen = false; continue; }
      s += `${pen ? "L" : "M"}${p.x.toFixed(1)},${p[key].toFixed(1)} `;
      pen = true;
    }
    return s.trim();
  };

  const maxVol = Math.max(...w.map((d) => d.volume));
  const volTop = niceStep(maxVol);
  const barW = Math.max(1, (innerW / rangeDays) * 0.7);
  const bars = points.map((p) => {
    const h = volTop > 0 ? (p.volume / volTop) * (volumeHeight - 4) : 0;
    return { t: p.t, x: p.x - barW / 2, w: barW, y: volumeHeight - h, h };
  });

  const mid = (hi + lo) / 2;
  return {
    width,
    priceHeight,
    volumeHeight,
    points,
    line: path(points, "y"),
    maLine: path(points, "maY"),
    gridlines: [hi, mid, lo].map((v) => ({ value: v, y: yOf(v) })),
    bars,
    volTop,
    start,
    end,
  };
}

/** Index of the point nearest to x (in chart units). */
export function pointIndexAt(chart, x) {
  const pts = chart?.points ?? [];
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].x - x) < Math.abs(pts[best].x - x)) best = i;
  return best;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov 17, 2026" (UTC, EVE time). */
export function dayLabel(t) {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? "" : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** Compact unit count: 1,234 · 12.3k · 4.56M. */
export function fmtUnits(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  if (v > 0 && v < 1) return "<1"; // thin trading, not none
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  return Math.round(v).toLocaleString("en-US");
}
