// The Jump Planner's route map (0.118.0) — React-free geometry, unit-tested.
//
// New Eden seen from above: EVE's galactic X/Z plane with z negated so north
// is up — the projection scripts/gen-map-data.mjs uses for the Map tab — but in
// real light years, not a normalised box, so a jump-range circle drawn here is
// the true range. It is the range sphere's SHADOW, though: a system inside the
// circle can still be out of reach above or below (the y axis is flattened),
// which the map says in words; the alternatives list is the exact answer.

import { secColor } from "./hunterLogic.js";
import { activityOf } from "./jumpLogic.js";

const cache = new WeakMap();
const gateCache = new WeakMap();
const r3 = (v) => Math.round(v * 1000) / 1000;
const r2 = (v) => Math.round(v * 100) / 100;
const r5 = (v) => Math.round(v * 100000) / 100000;

/** Every system's map position (x, −z in LY) and the bounds of all of them. Cached per universe. */
export function projectUniverse(u) {
  const hit = cache.get(u);
  if (hit) return hit;
  const px = new Float64Array(u.n);
  const py = new Float64Array(u.n);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < u.n; i++) {
    px[i] = u.x[i];
    py[i] = -u.z[i];
    if (px[i] < minX) minX = px[i];
    if (px[i] > maxX) maxX = px[i];
    if (py[i] < minY) minY = py[i];
    if (py[i] > maxY) maxY = py[i];
  }
  const pad = 4;
  const proj = {
    px,
    py,
    bounds: { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad },
  };
  cache.set(u, proj);
  return proj;
}

/** One label per region, at the mean position of its systems. */
export function regionCentroids(u, proj) {
  const acc = new Map();
  for (let i = 0; i < u.n; i++) {
    const name = u.region[i];
    let a = acc.get(name);
    if (!a) acc.set(name, (a = { name, x: 0, y: 0, count: 0 }));
    a.x += proj.px[i];
    a.y += proj.py[i];
    a.count++;
  }
  return [...acc.values()]
    .map((a) => ({ name: a.name, x: a.x / a.count, y: a.y / a.count, count: a.count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The background: every system as a small filled dot, one path per security
 * colour, so ~5,400 dots cost a dozen elements. Each dot is a circle drawn as
 * two half-circle arcs, `r` map units across the radius — the caller passes a
 * radius that holds the dots' size constant on screen (dotRadius).
 *
 * Until 0.141.1 each dot was a zero-length stroke ("M x y h0") with round
 * caps. That trick leans on how a renderer caps a segment with no direction,
 * and some browsers' GPU renderers drew every one of them as a long streak
 * pointing across the map — red and green spokes over the whole route map.
 * A filled arc has no degenerate segment, so every renderer draws a dot.
 */
export function secBandPaths(u, proj, r) {
  const rr = r5(r);
  const d2 = r5(2 * r);
  const bands = new Map();
  for (let i = 0; i < u.n; i++) {
    const color = secColor(u.sec[i]);
    let b = bands.get(color);
    if (!b) bands.set(color, (b = { color, parts: [], count: 0 }));
    b.parts.push(`M${r3(proj.px[i] - r)} ${r3(proj.py[i])}a${rr} ${rr} 0 1 0 ${d2} 0a${rr} ${rr} 0 1 0 -${d2} 0z`);
    b.count++;
  }
  return [...bands.values()].map((b) => ({ color: b.color, d: b.parts.join(""), count: b.count }));
}

/**
 * The background dots' radius in map units for a zoom (`unit` = map units per
 * screen pixel): 1.1 px on screen, stepped in quarter-octaves so the dozen
 * band paths are rebuilt a few times across a zoom gesture rather than on
 * every wheel tick. A step is a fifth of the size at most — not visible.
 */
export function dotRadius(unit, px = 1.1) {
  if (!(unit > 0)) return 0;
  const step = 2 ** (Math.round(Math.log2(unit) * 4) / 4);
  return px * step;
}

/**
 * The stargates, Dotlan's background web: `inner` (both ends in one region)
 * and `cross` (a gate over a region border — Dotlan's purple; here a brighter
 * line in the site's grey), each one "M x y L x y" per gate, so ~7,000 gates
 * cost two elements. Two decimals of a light year — a hundredth is under a
 * pixel at any zoom the map opens at. Cached per universe.
 */
export function gatePaths(u, proj) {
  const hit = gateCache.get(u);
  if (hit) return hit;
  const inner = [];
  const cross = [];
  const n = u.gateA?.length ?? 0;
  for (let k = 0; k < n; k++) {
    const a = u.gateA[k];
    const b = u.gateB[k];
    const seg = `M${r2(proj.px[a])} ${r2(proj.py[a])}L${r2(proj.px[b])} ${r2(proj.py[b])}`;
    (u.region[a] === u.region[b] ? inner : cross).push(seg);
  }
  const out = { inner: inner.join(""), cross: cross.join(""), innerCount: inner.length, crossCount: cross.length };
  gateCache.set(u, out);
  return out;
}

// How far a jump's arc bows out, as a share of the jump's length: the control
// point sits ARC_BEND × length off the straight line, so the curve's apex is
// half that. Dotlan draws its jumps as arcs too — it keeps a jump from reading
// as one more stargate line.
export const ARC_BEND = 0.25;

/**
 * One jump as a quadratic arc that bows to the left of the direction of
 * travel. → { c: control point, apex: the curve's middle, nx, ny: the unit
 * normal it bows along (for a label beside it) }.
 */
export function arcFor(p, q, bend = ARC_BEND) {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const len = Math.hypot(dx, dy);
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  if (!(len > 0)) return { c: mid, apex: mid, nx: 0, ny: 0 };
  // Left of travel on a y-down screen: the direction turned a quarter
  // anticlockwise, (dx, dy) → (dy, −dx).
  const nx = dy / len;
  const ny = -dx / len;
  const off = bend * len;
  return {
    c: { x: mid.x + nx * off, y: mid.y + ny * off },
    apex: { x: mid.x + (nx * off) / 2, y: mid.y + (ny * off) / 2 },
    nx,
    ny,
  };
}

/** A whole route as one SVG path of arcs: "M p0 Q c p1 Q c p2 …". */
export function arcPath(points, bend = ARC_BEND) {
  if (!points?.length) return "";
  let d = `M${r3(points[0].x)} ${r3(points[0].y)}`;
  for (let k = 1; k < points.length; k++) {
    const { c } = arcFor(points[k - 1], points[k], bend);
    d += `Q${r3(c.x)} ${r3(c.y)} ${r3(points[k].x)} ${r3(points[k].y)}`;
  }
  return d;
}

/**
 * The padding a route's frame gets: 0.3 of a jump range, at least 2 LY —
 * Dotlan's tight framing, where the route fills the map. Every leg is at most
 * one range long, so an arc's apex (ARC_BEND / 2 = 0.125 of a leg off its
 * line) always stays inside it. The range circles run past the edge; they are
 * context, and ⤢ New Eden shows them whole.
 */
export const framePad = (range) => Math.max(2, 0.3 * (Number(range) || 0));

/**
 * Region names that fit without running into one another at this size: the
 * regions with the most systems first, and a name that would overlap one
 * already placed is left out rather than drawn over it ("VERGE VENDORESSENCE").
 * `fontSize` is in map units; a mono uppercase letter with the stylesheet's
 * 0.12em letter-spacing is ~0.72em wide.
 */
export function regionLabels(regions, fontSize, { charWidth = 0.72, gap = 0.5 } = {}) {
  const placed = [];
  const keep = [];
  const order = [...regions].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  for (const r of order) {
    const half = (r.name.length * charWidth * fontSize) / 2 + gap * fontSize;
    const box = { x0: r.x - half, x1: r.x + half, y0: r.y - fontSize * (0.85 + gap / 2), y1: r.y + fontSize * (0.25 + gap / 2) };
    if (placed.some((p) => box.x0 < p.x1 && p.x0 < box.x1 && box.y0 < p.y1 && p.y0 < box.y1)) continue;
    placed.push(box);
    keep.push(r);
  }
  return keep.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The view that fits a route: every point, padded by `pad` light years on each
 * side (`framePad`), and at least `minSize` across so a one-jump route isn't a
 * pinhole.
 */
export function routeFrame(proj, indices, pad, { minSize = 8 } = {}) {
  if (!indices?.length) return { ...proj.bounds };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const i of indices) {
    minX = Math.min(minX, proj.px[i]);
    maxX = Math.max(maxX, proj.px[i]);
    minY = Math.min(minY, proj.py[i]);
    maxY = Math.max(maxY, proj.py[i]);
  }
  let w = maxX - minX + 2 * pad;
  let h = maxY - minY + 2 * pad;
  let x = minX - pad;
  let y = minY - pad;
  if (w < minSize) {
    x -= (minSize - w) / 2;
    w = minSize;
  }
  if (h < minSize) {
    y -= (minSize - h) / 2;
    h = minSize;
  }
  return { x, y, w, h };
}

const inFrame = (f, x, y, margin) =>
  x >= f.x - margin && x <= f.x + f.w + margin && y >= f.y - margin && y <= f.y + f.h + margin;

/**
 * Systems in (or just around) `frame` that had ship kills in the last 24 h,
 * busiest first, at most `cap`. Low and null-sec only: the activity read
 * covers only systems a cyno can be lit in, and the legend says so. With no kill reading at all there is nothing
 * to draw and `known` says so — an empty overlay must never read as "quiet".
 * → { known, dots: [{ index, kills, hot }] }
 */
export function dangerDots(u, proj, activity, frame, { cap = 300, margin = 0, lastHourStale = false } = {}) {
  if (!activity || !((activity.window?.killHours ?? 0) > 0)) return { known: false, dots: [] };
  const dots = [];
  for (const id of Object.keys(activity.systems || {})) {
    const i = u.index.get(Number(id));
    if (i == null) continue;
    const a = activityOf(Number(id), activity, { lastHourStale });
    if (!(a.kills24 > 0)) continue;
    if (!inFrame(frame, proj.px[i], proj.py[i], margin)) continue;
    dots.push({ index: i, kills: a.kills24, hot: (a.killsLastHour ?? 0) > 0 });
  }
  dots.sort((a, b) => b.kills - a.kills || a.index - b.index);
  return { known: true, dots: dots.slice(0, cap) };
}

/** A kill dot's radius in screen pixels: square root of the kills, capped. */
export function dangerRadius(kills) {
  return 2 + Math.min(7, Math.sqrt(Math.max(0, kills)) * 1.4);
}

/**
 * How much the kill rings shrink once the map is zoomed out past the route's
 * own frame (0.141.1). They are sized in screen pixels, so zoomed out to all
 * of New Eden they would otherwise pile into one red blot over the stops:
 * at the route's frame or closer they keep full size, wider than that they
 * scale with the zoom, down to `floor` of it.
 */
export function killScale(frameW, viewW, floor = 0.35) {
  if (!(frameW > 0) || !(viewW > 0)) return 1;
  return Math.max(floor, Math.min(1, frameW / viewW));
}

/** Map points for a list of universe indices. */
export function pathPoints(proj, indices) {
  return indices.map((i) => ({ x: proj.px[i], y: proj.py[i] }));
}

/** "x1,y1 x2,y2 …" for an SVG polyline. */
export const polyline = (points) => points.map((p) => `${r3(p.x)},${r3(p.y)}`).join(" ");
