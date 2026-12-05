// Layout for the kill mail's one-jump system map — the small Dotlan-ish
// neighbourhood drawn in the detail sidebar. React-free so it's unit-testable.
//
// The endpoint hands each gate neighbour `dx`/`dy`: its offset from the kill
// system in the *region's* own coordinate box, or null for a gate that leaves
// the region (two regions' boxes don't compose, so a cross-region offset would
// be a made-up direction). Neighbours we have real geometry for keep their true
// bearing; the rest fill whatever arc is still free.
//
// Angles are degrees with 0° at 12 o'clock increasing clockwise — the same
// convention as the fitting wheel, so both share `polar` from killboardFit.js.

// Minimum arc between two nodes before their labels collide. Capped per layout
// by 360/n, so a system with more gates than the separation allows spaces its
// neighbours evenly instead of failing to converge.
const MIN_SEP = 34;

const norm = (deg) => ((deg % 360) + 360) % 360;

// Midpoint of the widest gap in a sorted-ascending list of angles. Empty list
// means anywhere is as good as anywhere: pick north.
export function widestGapMidpoint(angles) {
  if (!angles.length) return 0;
  if (angles.length === 1) return norm(angles[0] + 180);
  let best = -1;
  let mid = 0;
  for (let i = 0; i < angles.length; i += 1) {
    const a = angles[i];
    const b = i === angles.length - 1 ? angles[0] + 360 : angles[i + 1];
    const gap = b - a;
    if (gap > best) { best = gap; mid = norm(a + gap / 2); }
  }
  return mid;
}

// Nudge nodes apart until no pair sits closer than the separation. Bounded
// passes: a layout that can't converge stops looking rather than spinning.
function relax(nodes) {
  if (nodes.length < 2) return nodes;
  const sep = Math.min(MIN_SEP, 360 / nodes.length);
  const out = nodes.map((n) => ({ ...n }));
  for (let pass = 0; pass < 40; pass += 1) {
    out.sort((a, b) => a.angle - b.angle);
    let moved = false;
    for (let i = 0; i < out.length; i += 1) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      const wrap = i === out.length - 1;
      const gap = (wrap ? b.angle + 360 : b.angle) - a.angle;
      if (gap >= sep) continue;
      const push = (sep - gap) / 2;
      a.angle = norm(a.angle - push);
      b.angle = norm(b.angle + push);
      moved = true;
    }
    if (!moved) break;
  }
  return out.sort((a, b) => a.angle - b.angle);
}

// Place every neighbour on a bearing around the kill system.
// Returns the same rows with an `angle` (degrees, 0 = north) and `known`
// (whether the bearing is the real one or a filled gap).
export function layoutNeighbours(neighbours) {
  const known = [];
  const unknown = [];
  for (const n of neighbours || []) {
    const dx = Number(n?.dx);
    const dy = Number(n?.dy);
    if (Number.isFinite(dx) && Number.isFinite(dy) && (dx !== 0 || dy !== 0)) {
      // Region-local y grows downward, so north is -dy — the same orientation
      // the SVG paints in, which is why the bearing needs no second flip.
      known.push({ ...n, angle: norm((Math.atan2(dx, -dy) * 180) / Math.PI), known: true });
    } else {
      unknown.push({ ...n, known: false });
    }
  }

  const placed = known.sort((a, b) => a.angle - b.angle);
  for (const n of unknown) {
    n.angle = widestGapMidpoint(placed.map((p) => p.angle).sort((a, b) => a - b));
    placed.push(n);
    placed.sort((a, b) => a.angle - b.angle);
  }

  return relax(placed);
}

// Fixed parts of the map's geometry. `charW` is the advance width of the mono
// label font at `fontSize` — an estimate, but the box is padded past it.
export const MAP_GEOM = {
  r: 74,          // ring the neighbour dots sit on
  labelGap: 12,   // dot → label
  charW: 6,       // ≈ mono advance at fontSize 10
  fontSize: 10,
  minWidth: 300,
  height: 230,
  pad: 6,
};

// Size the viewBox to the labels this particular map carries.
//
// A fixed square box clipped the wide ones: "Tash-Murkon Prime" on a due-west
// gate reaches ~100px past the ring, and a name half-drawn is worse than a map
// drawn slightly smaller. So the width is derived from the longest label at the
// bearing it actually sits on — most systems have short names and get the
// minimum box, and only the few that need the room pay for it.
export function mapBox(nodes, homeName = "") {
  const g = MAP_GEOM;
  let reach = g.minWidth / 2;
  for (const n of nodes || []) {
    const text = String(n?.name ?? n?.id ?? "");
    // How far this label extends horizontally from the centre: the node's own
    // horizontal offset (|sin| of its bearing) plus the label's own width,
    // which runs outward from the dot on whichever side it's anchored.
    const r = Math.abs(Math.sin((n.angle * Math.PI) / 180)) * (g.r + g.labelGap) + text.length * g.charW;
    if (r > reach) reach = r;
  }
  reach = Math.max(reach, (String(homeName).length * g.charW) / 2);
  const w = Math.ceil(reach * 2) + g.pad * 2;
  return { w, h: g.height, cx: w / 2, cy: g.height / 2, r: g.r, labelGap: g.labelGap };
}

// Security-status colour band. Matches the Universe Map's reading of the
// boundary (EVE rounds to one decimal, so 0.45 is a high-sec system).
export function secBand(sec) {
  if (sec == null || !Number.isFinite(Number(sec))) return "unknown";
  const n = Number(sec);
  if (n >= 0.45) return "high";
  if (n > 0.0) return "low";
  return "null";
}

// EVE prints security to one decimal, and rounds — a 0.4499 system is "0.4".
// null must not fall through Number() to 0.0, which would read as null-sec.
export function fmtSec(sec) {
  if (sec == null) return "—";
  const n = Number(sec);
  return Number.isFinite(n) ? n.toFixed(1) : "—";
}
