// Pure geometry helpers for the Killboard gauges + heatmap. React-free so they're
// unit-testable without a DOM.

// stroke-dasharray for a ring (SVG circle of radius `r`) filled `fraction` (0..1)
// of the way around. Returns the dash string + the full circumference.
export function ringDash(fraction, r) {
  const c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return { dash: `${(f * c).toFixed(2)} ${((1 - f) * c).toFixed(2)}`, circumference: c };
}

// Normalised 0..1 intensity for a heatmap cell against the grid's max count.
export function heatIntensity(count, max) {
  if (!max || max <= 0 || !count || count <= 0) return 0;
  return Math.min(1, count / max);
}

// Average gang size is a comparison of two magnitudes — bodies we bring to a
// kill vs. bodies they bring to a loss — not a share of one whole, so it is
// drawn as two bars scaled against the bigger side rather than as a ring. This
// returns the two bar widths (%) and the plain-English takeaway.
//
// The ratio is what people actually want out of it ("outnumbered 2.6 to 1"),
// and it is stated in words because the numbers alone never said which side
// was which.
export function gangCompare(ours, theirs) {
  const o = Number.isFinite(ours) && ours > 0 ? ours : null;
  const t = Number.isFinite(theirs) && theirs > 0 ? theirs : null;
  const max = Math.max(o || 0, t || 0);
  const pct = (v) => (max > 0 && v ? (v / max) * 100 : 0);

  let note;
  if (o == null && t == null) note = "no engagements";
  else if (t == null) note = "no losses in this window";
  else if (o == null) note = "no kills in this window";
  else {
    const ratio = o >= t ? o / t : t / o;
    // Anything inside 5% is a rounding artifact, not a numbers advantage.
    if (ratio < 1.05) note = "even numbers";
    else if (t > o) note = `outnumbered ${ratio.toFixed(1)}:1`;
    else note = `we outnumber them ${ratio.toFixed(1)}:1`;
  }
  return { oursPct: pct(o), theirsPct: pct(t), note };
}

// --- Heatmap helpers ---------------------------------------------------------

// Re-express a 7×24 weekday×hour grid (index 0 = Sunday, UTC) in another
// timezone by shifting every cell `offsetHours` later, carrying across
// midnight into the neighboring weekday. Whole hours only — a half-hour zone
// is rounded, since a cell is an hour wide. Totals are preserved.
export function shiftHeatmap(data, offsetHours) {
  const off = Math.round(Number(offsetHours) || 0);
  const out = Array.from({ length: 7 }, () => new Array(24).fill(0));
  if (!Array.isArray(data) || data.length !== 7) return out;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const v = data[d]?.[h] || 0;
      if (!v) continue;
      const nh = h + off;
      const nd = d + Math.floor(nh / 24);
      out[((nd % 7) + 7) % 7][((nh % 24) + 24) % 24] += v;
    }
  }
  return out;
}

// The busiest cell of a 7×24 grid: { day (0=Sun), hour, count }, or null when
// the grid is empty. Ties go to the earliest cell from Monday 00:00.
export function heatPeak(data) {
  if (!Array.isArray(data) || data.length !== 7) return null;
  let best = null;
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    for (let h = 0; h < 24; h++) {
      const v = data[d]?.[h] || 0;
      if (v > 0 && (!best || v > best.count)) best = { day: d, hour: h, count: v };
    }
  }
  return best;
}

// --- Butterfly (paired bars) -------------------------------------------------

// Merge two [{ className, count }] lists into rows for a butterfly chart — one
// row per class with a left and a right count, bars scaled against the single
// largest value on EITHER side so the two halves are directly comparable.
// Sorted by combined size; a class missing from one side is a real zero there.
export function butterflyRows(left, right) {
  const map = new Map();
  for (const r of left || []) map.set(r.className, { className: r.className, left: r.count || 0, right: 0 });
  for (const r of right || []) {
    const e = map.get(r.className) || { className: r.className, left: 0, right: 0 };
    e.right = r.count || 0;
    map.set(r.className, e);
  }
  const rows = [...map.values()].filter((r) => r.left > 0 || r.right > 0);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.left, r.right)));
  return rows
    .map((r) => ({ ...r, leftPct: (r.left / max) * 100, rightPct: (r.right / max) * 100 }))
    .sort((a, b) => (b.left + b.right) - (a.left + a.right) || a.className.localeCompare(b.className));
}

// --- Region map --------------------------------------------------------------

// Bubble radius for a region with `n` engagements against the busiest region's
// `max`. Area, not radius, carries the magnitude (sqrt), between rMin and rMax.
export function bubbleRadius(n, max, rMin = 7, rMax = 26) {
  if (!n || n <= 0 || !max || max <= 0) return 0;
  return rMin + Math.sqrt(Math.min(1, n / max)) * (rMax - rMin);
}

// viewBox framing the regions we actually fought in, padded, never tighter
// than `minSize` on a side (one region shouldn't fill the panel edge to edge)
// and widened to `aspect` (w/h) so the map fills its panel. Returns
// { x, y, w, h }; with no positioned nodes it frames the whole `box`.
export function regionViewBox(nodes, { pad = 90, minSize = 360, aspect = 1.6, box = 1000 } = {}) {
  const pts = (nodes || []).filter((n) => Number.isFinite(n?.x) && Number.isFinite(n?.y));
  if (pts.length === 0) return { x: 0, y: 0, w: box, h: box / aspect };
  let x0 = Math.min(...pts.map((p) => p.x)) - pad;
  let x1 = Math.max(...pts.map((p) => p.x)) + pad;
  let y0 = Math.min(...pts.map((p) => p.y)) - pad;
  let y1 = Math.max(...pts.map((p) => p.y)) + pad;
  let w = Math.max(minSize, x1 - x0);
  let h = Math.max(minSize / aspect, y1 - y0);
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

// Where a region sits between "all losses" (0) and "all kills" (1), or null
// with no engagements.
export function killShare(kills, losses) {
  const k = Number(kills) || 0;
  const l = Number(losses) || 0;
  return k + l > 0 ? k / (k + l) : null;
}
