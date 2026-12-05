// Pure geometry for the dual-line Activity chart (ActivityChart.jsx). Projects a
// numeric series into SVG coordinates against a *shared* y-domain so the kills
// and losses lines sit on the same scale and are directly comparable. React-free
// so it's unit-testable without a DOM (mirrors the inline math in Sparkline.jsx).

// Project `values` into points {x, y} inside a `width`×`height` box. `min`/`max`
// define the shared y-domain; `pad` insets the line vertically so markers/stroke
// aren't clipped at the edges. y is flipped (SVG origin is top-left, so a higher
// value maps to a smaller y).
export function projectSeries(values, { width, height, min, max, pad = 2 } = {}) {
  if (!Array.isArray(values) || values.length === 0) return [];
  const range = max - min || 1;
  const innerH = Math.max(0, height - pad * 2);
  const stepX = values.length > 1 ? width / (values.length - 1) : 0;
  const yOf = (v) => height - pad - ((v - min) / range) * innerH;
  return values.map((v, i) => ({
    x: values.length > 1 ? i * stepX : width / 2,
    y: yOf(v),
  }));
}

// Format projected points as an SVG polyline `points` attribute ("x,y x,y …").
export function pointsAttr(points) {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

// --- Time axis --------------------------------------------------------------
// The activity series is now contiguous and zero-filled server-side, so a
// point's x-position means *time* and the axis can be labeled honestly. These
// helpers are React-free so the tick maths is unit-testable.

// Pick at most `max` evenly-spaced tick indices across `n` points, always
// including the first and last so the axis states its own range.
export function tickIndices(n, max = 6) {
  if (!Number.isFinite(n) || n <= 0) return [];
  if (n === 1) return [0];
  const count = Math.max(2, Math.min(max, n));
  const step = (n - 1) / (count - 1);
  const out = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.round(i * step);
    if (out[out.length - 1] !== idx) out.push(idx);
  }
  return out;
}

// Label an ISO bucket start for the x-axis. Buckets under a day are clock
// times, a day or more are calendar dates — matching what the window means.
export function bucketLabel(iso, bucketMs) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, "0");
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
  if (bucketMs && bucketMs < 24 * 60 * 60 * 1000) return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  // Calendar-month buckets (28–31 days apart) are named by month and year.
  if (bucketMs && bucketMs >= MONTH_MIN_MS) return `${mon} ${String(d.getUTCFullYear()).slice(2)}`;
  return `${d.getUTCDate()} ${mon}`;
}

// Infer the bucket width (ms) from the series itself, so the chart doesn't need
// the window passed down alongside the data it already has.
export function inferBucketMs(data) {
  if (!Array.isArray(data) || data.length < 2) return 0;
  const a = Date.parse(data[0]?.t);
  const b = Date.parse(data[1]?.t);
  return Number.isFinite(a) && Number.isFinite(b) ? b - a : 0;
}

const MONTH_MIN_MS = 28 * 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// What one bucket spans, for the chart's caption and tooltips.
export function bucketNoun(bucketMs) {
  if (!bucketMs) return "bucket";
  if (bucketMs >= MONTH_MIN_MS) return "month";
  if (bucketMs === WEEK_MS) return "week";
  if (bucketMs >= 24 * 60 * 60 * 1000) return "day";
  if (bucketMs >= 60 * 60 * 1000) return "hour";
  return `${Math.round(bucketMs / 60000)} min`;
}

// --- Bars ---------------------------------------------------------------------
// The activity chart draws one band per bucket. Counts are mostly zero with the
// odd spike, which a line connects into slopes that never happened; bars say
// "this many, in this bucket" and leave quiet buckets visibly empty.

// Center x and bar width for `n` equal bands across `width`. The bar leaves a
// 2px gap to its neighbor and is capped so a three-bucket chart isn't three slabs.
export function bandLayout(n, width, { gap = 2, maxBar = 28 } = {}) {
  if (!Number.isFinite(n) || n <= 0 || !width) return { step: 0, bar: 0, centers: [] };
  const step = width / n;
  const bar = Math.max(1, Math.min(maxBar, step - gap));
  return { step, bar, centers: Array.from({ length: n }, (_, i) => (i + 0.5) * step) };
}

// Per-bucket ISK efficiency (%), null for a bucket with no ISK either way — a
// quiet week has no efficiency, and drawing it at 0% would read as a rout.
export function efficiencySeries(data) {
  return (data || []).map((a) => {
    const d = Number(a?.iskDestroyed) || 0;
    const l = Number(a?.iskLost) || 0;
    return d + l > 0 ? (d / (d + l)) * 100 : null;
  });
}

// SVG path through `points` ({x, y} or null), lifting the pen across nulls so a
// gap in the data is a gap in the line rather than an interpolated guess.
export function gapPath(points) {
  let d = "";
  let pen = false;
  for (const p of points || []) {
    if (!p) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    pen = true;
  }
  return d;
}
