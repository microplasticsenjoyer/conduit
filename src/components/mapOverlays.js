// Overlay definitions and the pure value/colour mapping for the Universe Map.
// React-free so it can be unit-tested in Node (see mapOverlays.test.js), same
// split as markdownTokens.js / warzoneFactions.js.

// The overlay picker's options. `value` reads the metric off either a region
// row (/api/map/regions) or a system row (/api/map/region/:id) — both carry the
// same field names, so one accessor serves both map levels.
export const OVERLAYS = [
  {
    key: "kills",
    label: "Kills",
    hint: "Ships destroyed in the selected window",
    windowed: true,
    value: (r) => r.shipKills || 0,
    format: (v) => `${v}`,
  },
  {
    key: "traffic",
    label: "Traffic",
    hint: "Ship jumps through the system in the selected window",
    windowed: true,
    value: (r) => r.jumps || 0,
    format: (v) => `${v}`,
  },
  {
    key: "sov",
    label: "Sov",
    hint: "Sovereignty holder (null-sec only)",
    value: (r) => (r.sov ? 1 : r.sovSystems || 0),
    format: (v) => `${v}`,
  },
  {
    key: "fw",
    label: "FW",
    hint: "Faction warfare occupier and contested state",
    value: (r) => (r.fw ? 1 : r.fwSystems || 0),
    format: (v) => `${v}`,
  },
  {
    key: "none",
    label: "Plain",
    hint: "No overlay — color by security status",
    value: () => 0,
    format: () => "",
  },
];

export function overlayValue(row, overlayKey) {
  const o = OVERLAYS.find((x) => x.key === overlayKey);
  if (!o || !row) return 0;
  return o.value(row) || 0;
}

// Number of steps in the sequential ramp (0 = nothing, RAMP_STEPS = the max).
export const RAMP_STEPS = 5;

// Bucket a value against the view's own maximum. Scaling per view rather than
// against an absolute means a quiet hour still shows contrast, and the square
// root keeps the long tail readable — a handful of hub systems otherwise
// flatten every other system to step 0.
export function rampStep(value, max) {
  if (!value || value <= 0 || !max || max <= 0) return 0;
  const frac = Math.min(1, Math.sqrt(value) / Math.sqrt(max));
  return Math.max(1, Math.min(RAMP_STEPS, Math.ceil(frac * RAMP_STEPS)));
}

// Sovereignty is categorical with far more holders than distinguishable
// colours, so holders are hashed into a small qualitative palette. Collisions
// are expected and harmless — the label carries the real identity; the colour
// just groups contiguous space so blocs read at a glance.
export const SOV_COLORS = 8;

export function sovColorIndex(holderId) {
  if (!holderId) return 0;
  // A cheap integer hash: holder IDs are sequential-ish, so using them raw
  // would give neighbouring alliances near-identical buckets.
  const n = Math.abs(Math.imul(Number(holderId) | 0, 2654435761));
  return n % SOV_COLORS;
}

// Overlays split into two kinds, and the side panel has to summarise them
// differently: `kills`/`traffic` are magnitudes worth ranking per system, while
// `sov`/`fw` are categorical — ranking systems by "1" tells you nothing, but
// ranking *holders* by how much space they hold does.
export function isCategorical(overlayKey) {
  return overlayKey === "sov" || overlayKey === "fw";
}

// Group rows by their categorical key for the side panel: sovereignty holder
// or FW occupier, biggest first. Only meaningful for a region's systems —
// region rows carry counts, not a single holder.
//
// Returns [{ key, label, count }], ties broken by label so the order is stable.
export function categoryBreakdown(systems, overlayKey) {
  if (!Array.isArray(systems) || !isCategorical(overlayKey)) return [];
  const groups = new Map();
  for (const s of systems) {
    let key = null;
    let label = null;
    if (overlayKey === "sov" && s?.sov) {
      key = s.sov.allianceId || s.sov.corporationId;
      label = s.sov.name || `Holder ${key}`;
    } else if (overlayKey === "fw" && s?.fw) {
      key = s.fw.occupierFactionId;
      label = null; // the caller names factions; it owns that table
    }
    if (key == null) continue;
    const cur = groups.get(key) || { key, label, count: 0 };
    cur.count++;
    if (!cur.label && label) cur.label = label;
    groups.set(key, cur);
  }
  return [...groups.values()].sort(
    (a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label))
  );
}

// --- windows -------------------------------------------------------------
//
// The 1h window is ESI's own rolling snapshot; 24h is summed from the hourly
// snapshots the app stores itself (system_activity_history), since ESI serves
// nothing older than an hour. Only the magnitude overlays have a window — sov
// and FW are current state.

export const MAP_WINDOWS = [
  { key: "1h", sec: 3600, label: "1h" },
  { key: "24h", sec: 86400, label: "24h" },
];

export function windowSec(key) {
  return (MAP_WINDOWS.find((w) => w.key === key) || MAP_WINDOWS[0]).sec;
}

export function windowKey(sec) {
  return (MAP_WINDOWS.find((w) => w.sec === Number(sec)) || MAP_WINDOWS[0]).key;
}

// Whether an overlay is affected by the window at all.
export function isWindowed(overlayKey) {
  return !!OVERLAYS.find((o) => o.key === overlayKey)?.windowed;
}

// --- ranked-list visuals -------------------------------------------------
//
// The side panel's top-regions / top-systems list used to be a name and a
// number, which makes a 12-row block of numbers you have to read one at a time
// to see that the top entry is four times the next. These turn each row into
// something scannable: a bar for magnitude, an hourly sparkline for shape, and
// a half-over-half delta for direction.

// Bar width as a percentage of the row, linear against the list's own maximum
// (the map's node ramp uses a square root to keep a long tail visible; a bar
// has the whole row to work with, and stretching it would misstate the
// numbers next to it). Anything non-zero keeps a visible sliver.
export function barPct(value, max) {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.max(2, Math.min(100, (value / max) * 100));
}

// The hourly series a node has for an overlay, from the payload's `history`
// block. Null whenever there's nothing to draw — a quiet node, an overlay with
// no time dimension (sov/FW are current state), or a deployment whose history
// table hasn't filled up yet.
export function nodeSeries(history, id, overlayKey) {
  if (!history?.series || !isWindowed(overlayKey)) return null;
  const s = history.series[String(id)];
  const values = s?.[overlayKey];
  return Array.isArray(values) && values.length ? values : null;
}

// Direction of travel across a series: the most recent half against the half
// before it. Halves rather than last-bucket-vs-average because a single hour of
// EVE PvP is noise — one fleet fight makes a quiet system look like a war zone.
//
// Returns { recent, prior, hours, pct, dir } — `hours` is how many buckets each
// half covers, so the caller can label the comparison honestly instead of
// claiming a fixed span. `pct` is null when there's nothing to divide by
// (dir "new"); `dir` is flat inside ±5%, which is inside the noise of hourly
// counts this small.
export function seriesDelta(values) {
  if (!Array.isArray(values) || values.length < 4) return null;
  const half = Math.floor(values.length / 2);
  const sum = (arr) => arr.reduce((a, b) => a + (Number(b) || 0), 0);
  const recent = sum(values.slice(-half));
  const prior = sum(values.slice(-half * 2, -half));

  if (prior === 0) {
    return { recent, prior, hours: half, pct: null, dir: recent > 0 ? "new" : "flat" };
  }
  const pct = (recent - prior) / prior;
  const dir = pct > 0.05 ? "up" : pct < -0.05 ? "down" : "flat";
  return { recent, prior, hours: half, pct, dir };
}

// Short label for a delta chip: "+41%", "−12%", "flat", "new". Runaway ratios
// (a system that went from 1 kill to 200) are clamped rather than shown as
// "+19900%", which says nothing a "+999%" doesn't.
export function fmtDelta(delta) {
  if (!delta) return "";
  if (delta.dir === "new") return "new";
  if (delta.pct == null) return "";
  const pct = Math.round(delta.pct * 100);
  if (pct === 0 || delta.dir === "flat") return "flat";
  const clamped = Math.max(-999, Math.min(999, pct));
  return `${clamped > 0 ? "+" : "−"}${Math.abs(clamped)}%`;
}

// --- freshness -----------------------------------------------------------
//
// "ESI hourly" told a viewer the cadence but not whether what they're looking
// at is two minutes or fifty-nine minutes old. These turn the payload's
// per-source timestamps into that answer.

// Age of a timestamp in whole minutes, or null when it's missing/unparseable.
export function ageMinutes(iso, nowMs = Date.now()) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((nowMs - t) / 60000));
}

// Short age label: "just now" under a minute, "12m" then "1h 4m".
export function fmtAge(mins) {
  if (mins == null) return "—";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// Freshness of what's on screen, from the payload's `refreshedAt` map.
//
// The headline is the OLDEST source in play, because that's the honest answer
// to "how old is this map" — a fresh kills snapshot doesn't make hour-old
// traffic current. `sources` keeps the per-source breakdown for the tooltip,
// and `nextInMins` counts down to the next expected publish (ESI recomputes
// these hourly), clamped at zero when it's overdue.
export function freshness(refreshedAt, { nowMs = Date.now(), overlay = null, periodMins = 60 } = {}) {
  const labels = { kills: "Kills", traffic: "Traffic", sov: "Sovereignty" };
  const sources = [];
  for (const [key, label] of Object.entries(labels)) {
    const mins = ageMinutes(refreshedAt?.[key], nowMs);
    if (mins == null) continue;
    sources.push({ key, label, mins, active: !overlay || overlay === key });
  }
  if (!sources.length) return { oldestMins: null, sources: [], nextInMins: null };

  // When an overlay is selected, its own source is what the numbers on screen
  // came from — don't age the map by an overlay nobody is looking at.
  const relevant = sources.filter((s) => s.active);
  const pool = relevant.length ? relevant : sources;
  const oldestMins = Math.max(...pool.map((s) => s.mins));
  const newestMins = Math.min(...pool.map((s) => s.mins));
  return {
    oldestMins,
    sources,
    nextInMins: Math.max(0, periodMins - newestMins),
  };
}

// --- label placement -----------------------------------------------------
//
// Generation-time separation (scripts/gen-map-data.mjs) spreads the nodes so
// most names have room, but it can only be tuned for one zoom level and one
// screen width — a phone at full zoom-out has a quarter of the room a desktop
// does, and Metropolis packs 100+ systems into one box no matter how far they
// are pushed apart. So the renderer does the final pass: walk the nodes in
// priority order, try a few positions for each name, and draw it only if its
// box is still clear.
//
// The result is that nothing overlaps at any zoom or screen size; crowded areas
// simply show fewer names until you zoom in, which is also how Dotlan keeps its
// dense regions readable. Everything here is in map units — the caller has
// already converted the label's pixel size through the viewBox scale.

// Mono advance width as a fraction of the font size. IBM Plex Mono (the map's
// face) is 0.6em; the margin covers the fallback face on a cold load, whose
// metrics differ slightly.
const CHAR_ADVANCE = 0.66;
// Labels are drawn with a background-coloured halo (paint-order: stroke) that
// is stroke-width/2 wider than the glyphs on every side. Reserving the glyph
// box alone leaves that halo free to sit on top of a neighbouring name, which
// measures — and looks — like an overlap.
const HALO = 0.17;
// Clear air between a dot and its own name, as a fraction of the label size.
// The offsets below are derived from it rather than hard-coded, so the padded
// box can never end up touching the dot it belongs to — which reads as a
// collision to the placement pass and would bounce every label to one side.
const DOT_GAP = 0.15;

// Where a name may go relative to its dot, best first. Above is the default —
// that's where a label reads as belonging to the node under it — then below,
// then out to either side.
const LABEL_POSITIONS = ["above", "below", "right", "left"];

// The box a name would occupy, plus where to draw the text inside it.
// `y` is the SVG text baseline; the box sits mostly above that.
function labelRect(pos, node, labelSize) {
  const w = Math.max(1, node.text.length) * CHAR_ADVANCE * labelSize;
  const pad = labelSize * HALO;
  const gap = labelSize * DOT_GAP;
  const r = node.r || 0;
  // The glyph box, grown by the halo on every side. `x`/`baseline` are where
  // the text is actually drawn; the rect is what placement reserves.
  const box = (x, baseline, textX, anchor) => ({
    x: x - pad,
    y: baseline - labelSize * 0.8 - pad,
    w: w + pad * 2,
    h: labelSize + pad * 2,
    textX,
    baseline,
    anchor,
  });
  if (pos === "above" || pos === "below") {
    // Solve for the baseline that puts the padded box exactly `gap` clear of
    // the dot: the box runs from baseline-0.8em-pad to baseline+0.2em+pad.
    const baseline = pos === "above"
      ? node.y - r - gap - labelSize * 0.2 - pad
      : node.y + r + gap + labelSize * 0.8 + pad;
    return box(node.x - w / 2, baseline, node.x, "middle");
  }
  const baseline = node.y + labelSize * 0.32;
  const x = pos === "right"
    ? node.x + r + gap + pad
    : node.x - r - gap - pad - w;
  return box(x, baseline, pos === "right" ? x : x + w, pos === "right" ? "start" : "end");
}

// Uniform grid, so a dense region doesn't turn placement into an n² scan.
function makeIndex(cell) {
  const buckets = new Map();
  const keysFor = (r) => {
    const out = [];
    for (let cx = Math.floor(r.x / cell); cx <= Math.floor((r.x + r.w) / cell); cx++) {
      for (let cy = Math.floor(r.y / cell); cy <= Math.floor((r.y + r.h) / cell); cy++) {
        out.push(`${cx}:${cy}`);
      }
    }
    return out;
  };
  return {
    hits(r) {
      for (const k of keysFor(r)) {
        for (const o of buckets.get(k) || []) {
          if (r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h) return true;
        }
      }
      return false;
    },
    add(r) {
      for (const k of keysFor(r)) {
        const list = buckets.get(k);
        if (list) list.push(r); else buckets.set(k, [r]);
      }
    },
  };
}

// `nodes` are { id, x, y, r, text, priority, must? } in map units. Returns
// Map<id, { x, y, anchor }> for the names that fit, `y` being the text
// baseline. Highest priority is placed first, so when something has to give
// it's the quietest system that loses its name, never the busiest.
//
// `must` (the selected system) is placed before anything else and always gets
// a label: in a tight cluster all four of its positions can be blocked by
// neighbouring *dots*, and "you clicked it but we won't name it" is worse than
// a name sitting close to a dot. Everything else is then placed around it.
export function placeLabels(nodes, labelSize, bounds = null) {
  const placed = new Map();
  if (!Array.isArray(nodes) || !nodes.length || !(labelSize > 0)) return placed;

  const index = makeIndex(Math.max(labelSize * 4, 1));
  // A name that runs off the edge of the map's own box is clipped at the
  // default zoom, so an edge system reads as "amnnnn". Treating that as a
  // collision sends the label to the node's other side instead.
  const inside = (r) => !bounds
    || (r.x >= bounds.x && r.y >= bounds.y
        && r.x + r.w <= bounds.x + bounds.w && r.y + r.h <= bounds.y + bounds.h);

  const order = [...nodes].sort(
    (a, b) => (b.must ? 1 : 0) - (a.must ? 1 : 0)
      || (b.priority || 0) - (a.priority || 0)
      || (a.id > b.id ? 1 : -1)
  );

  // Pinned names go down before the dots are reserved, so nothing can box them
  // out; every later label still has to avoid them.
  for (const n of order) {
    if (!n.must || !n.text) continue;
    const rect = labelRect(LABEL_POSITIONS[0], n, labelSize);
    index.add(rect);
    placed.set(n.id, { x: rect.textX, y: rect.baseline, anchor: rect.anchor });
  }

  // Reserve the dots: a name may cover empty space, never another node.
  for (const n of nodes) {
    const r = n.r || 0;
    if (r > 0) index.add({ x: n.x - r, y: n.y - r, w: r * 2, h: r * 2 });
  }

  for (const n of order) {
    if (!n.text || placed.has(n.id)) continue;
    for (const pos of LABEL_POSITIONS) {
      const rect = labelRect(pos, n, labelSize);
      if (!inside(rect) || index.hits(rect)) continue;
      index.add(rect);
      placed.set(n.id, { x: rect.textX, y: rect.baseline, anchor: rect.anchor });
      break;
    }
  }
  return placed;
}
