// One-off generator for the Universe Map tab's static data module.
//
// Reads the EVE Static Data Export (SDE), CSV-converted, and emits:
//
//   functions/api/map/_universe.js — REGIONS (name + overview coords),
//     REGION_JUMPS (the region graph), CONSTELLATIONS, and SYSTEM_POS
//     (per-system region-local coords + region/constellation membership).
//
// Deliberately NOT emitted here: system names, security, and the stargate
// graph. Those already live in functions/api/pvp/_systems.js (SYSTEMS +
// ADJACENCY), which the map endpoints import — duplicating ~14k edges and
// 5.5k names would double the Worker bundle for nothing.
//
//   1. Download the CSV SDE dump (https://www.fuzzwork.co.uk/dump/latest/csv/):
//        mapRegions.csv  mapConstellations.csv  mapSolarSystems.csv
//        mapRegionJumps.csv
//      into a directory (default ./sde, or set SDE_DIR).
//   2. node scripts/gen-map-data.mjs
//   3. Commit the regenerated functions/api/map/_universe.js.
//
// Projection: EVE's galactic plane is X/Z (Y is height above the plane), so
// every 2D coordinate here is (x, -z) — z negated so galactic north points up,
// matching how the in-game map and Dotlan are drawn. Coordinates are then
// normalized into a fixed square box: once globally for the region overview,
// and once per region for its system map. That keeps every payload in the same
// units regardless of how physically large a region is.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SDE_DIR = process.env.SDE_DIR || "./sde";
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "functions", "api", "map");

// Everything below this region ID is k-space (New Eden proper + Pochven).
// Above it is wormhole space, abyssal deadspace and the void — none of which
// have a meaningful 2D placement or stargates to draw.
const KSPACE_MAX_REGION = 11000000;

// Both maps are emitted into a BOX x BOX square with PAD units of margin, so
// the client can size a viewBox without knowing anything about EVE's scale.
const BOX = 1000;
const PAD = 40;

// Raw SDE coordinates put some systems almost on top of each other — the
// reason Dotlan hand-tunes its region layouts. Rounds of pairwise repulsion at
// generation time (free at runtime) spread the worst clusters apart.
//
// The separation is measured between LABEL BOXES, not dots. A name is ten
// times wider than it is tall, so circular separation — which is what this
// used to do — happily leaves "Verge Vendor" and "Sinq Laison" 20 units apart
// and reading as one word. Boxes are sized in map units at the default
// zoom-out (a 1000-unit box rendered ~1000 CSS px wide, labels ~10px in a mono
// face whose advance is ~0.6em), which is where crowding is worst; zooming in
// only ever adds room, since the labels are screen-constant.
const MIN_SEP = 17;          // floor: dots never closer than this, unlabelled or not
const LABEL_CHAR_W = 7;      // map units per character
const LABEL_H = 14;          // map units per label line
const LABEL_GAP = 3;         // breathing room between two label boxes
// Separation converges well before this; the extra rounds are free (the whole
// generation is ~4s) and mean a future SDE with a denser region still settles.
const RELAX_ROUNDS = 600;

// --- CSV reading (same minimal reader as gen-pvp-data.mjs) ---------------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field); field = "";
    } else if (c === "\n") {
      row.push(field); field = "";
      rows.push(row); row = [];
    } else if (c === "\r") {
      // ignore
    } else field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

function readCsv(name) {
  // The dumps carry a UTF-8 BOM, which would otherwise end up glued to the
  // first header name and make that column unreadable.
  const text = readFileSync(join(SDE_DIR, name), "utf8").replace(/^﻿/, "");
  const rows = parseCsv(text);
  const header = rows[0];
  return rows.slice(1).filter((r) => r.length >= header.length).map((r) => {
    const o = {};
    header.forEach((h, i) => (o[h] = r[i]));
    return o;
  });
}

// --- projection helpers -------------------------------------------------

// Fit a set of {id, px, py} points into the BOX square, preserving aspect
// ratio so nothing is stretched. Returns integer coordinates.
function normalize(points) {
  if (!points.length) return new Map();
  const xs = points.map((p) => p.px);
  const ys = points.map((p) => p.py);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  const scale = (BOX - 2 * PAD) / span;
  // Centre the shorter axis so a long, thin region sits in the middle of the
  // box rather than hugging one edge.
  const offX = PAD + ((BOX - 2 * PAD) - (maxX - minX) * scale) / 2;
  const offY = PAD + ((BOX - 2 * PAD) - (maxY - minY) * scale) / 2;
  const out = new Map();
  for (const p of points) {
    out.set(p.id, [
      Math.round((p.px - minX) * scale + offX),
      Math.round((p.py - minY) * scale + offY),
    ]);
  }
  return out;
}

// Half-extent of a node's label box, in output units. The dot itself is the
// floor, so an unnamed point still gets MIN_SEP of room.
function labelBox(name) {
  const w = name ? name.length * LABEL_CHAR_W + LABEL_GAP : MIN_SEP;
  return [Math.max(MIN_SEP, w) / 2, Math.max(MIN_SEP, LABEL_H + LABEL_GAP) / 2];
}

// Push apart any pair whose label boxes overlap. Runs on the already-normalized
// integer coordinates, so every threshold is in output units.
//
// Two boxes are separated along whichever axis needs the LEAST movement (the
// minimum translation vector), which is what keeps the result looking like the
// original map: two names side by side get nudged apart horizontally, two
// stacked ones vertically, instead of every collision shoving nodes diagonally.
function relax(coords, nameOf = () => null) {
  const ids = [...coords.keys()];
  if (ids.length < 2) return coords;
  const pos = ids.map((id) => [...coords.get(id)]);
  const box = ids.map((id) => labelBox(nameOf(id)));

  for (let round = 0; round < RELAX_ROUNDS; round++) {
    let moved = 0;
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        const minX = box[i][0] + box[j][0];
        const minY = box[i][1] + box[j][1];
        let dx = pos[j][0] - pos[i][0];
        let dy = pos[j][1] - pos[i][1];
        const overlapX = minX - Math.abs(dx);
        const overlapY = minY - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        // Exactly-coincident points have no direction to separate along;
        // nudge them onto a deterministic diagonal so the loop can act.
        if (dx === 0 && dy === 0) { dx = 1; dy = 1; }
        // Separate along the cheaper axis. Scaling the x-overlap by the box
        // aspect keeps a wide-but-shallow collision from always resolving
        // sideways, which would stripe a dense region into columns.
        if (overlapX * (minY / minX) <= overlapY) {
          const push = (overlapX / 2) * (dx < 0 ? -1 : 1);
          pos[i][0] -= push; pos[j][0] += push;
        } else {
          const push = (overlapY / 2) * (dy < 0 ? -1 : 1);
          pos[i][1] -= push; pos[j][1] += push;
        }
        moved++;
      }
    }
    if (!moved) break;
  }

  // Re-fit: relaxation can push points past the box edges.
  return normalize(ids.map((id, i) => ({ id, px: pos[i][0], py: pos[i][1] })));
}

// How many label boxes still overlap after relaxation, for the script's report
// — the honest measure of whether the layout got better, since a pair can be
// far apart in distance and still have colliding names.
function labelCollisions(coords, nameOf = () => null) {
  const entries = [...coords.entries()];
  let hits = 0;
  for (let i = 0; i < entries.length; i++) {
    const [idA, a] = entries[i];
    const ba = labelBox(nameOf(idA));
    for (let j = i + 1; j < entries.length; j++) {
      const [idB, b] = entries[j];
      const bb = labelBox(nameOf(idB));
      if (Math.abs(b[0] - a[0]) < ba[0] + bb[0] && Math.abs(b[1] - a[1]) < ba[1] + bb[1]) hits++;
    }
  }
  return hits;
}

// How far relaxation moved things, so a regeneration can be sanity-checked
// against "does this still look like New Eden": mean and worst displacement
// from the SDE's own placement, in output units (the box is 1000 wide).
function displacement(before, after) {
  let total = 0;
  let worst = 0;
  let n = 0;
  for (const [id, a] of before) {
    const b = after.get(id);
    if (!b) continue;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    total += d;
    if (d > worst) worst = d;
    n++;
  }
  return n ? { mean: total / n, worst } : { mean: 0, worst: 0 };
}

// Smallest gap between any two points, for the report the script prints.
function closestPair(coords) {
  const pts = [...coords.values()];
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j][0] - pts[i][0];
      const dy = pts[j][1] - pts[i][1];
      best = Math.min(best, Math.hypot(dx, dy));
    }
  }
  return pts.length < 2 ? null : best;
}

// --- read the SDE -------------------------------------------------------
console.log("Reading regions...");
const regionRows = readCsv("mapRegions.csv").filter(
  (r) => Number(r.regionID) < KSPACE_MAX_REGION
);
console.log(`  ${regionRows.length} k-space regions`);

console.log("Reading constellations...");
const conRows = readCsv("mapConstellations.csv").filter(
  (r) => Number(r.regionID) < KSPACE_MAX_REGION
);

console.log("Reading systems...");
const sysRows = readCsv("mapSolarSystems.csv").filter(
  (r) => Number(r.regionID) < KSPACE_MAX_REGION
);
console.log(`  ${sysRows.length} k-space systems`);

console.log("Reading region jumps...");
const regionJumpRows = readCsv("mapRegionJumps.csv");

// --- region overview coordinates ----------------------------------------
const regionPts = regionRows.map((r) => ({
  id: Number(r.regionID),
  px: Number(r.x),
  py: -Number(r.z),
}));
const regionNames = new Map(regionRows.map((r) => [Number(r.regionID), r.regionName]));
const regionNormalized = normalize(regionPts);
const regionXY = relax(regionNormalized, (id) => regionNames.get(id));
{
  const d = displacement(regionNormalized, regionXY);
  console.log(
    `  label collisions ${labelCollisions(regionNormalized, (id) => regionNames.get(id))} → ` +
    `${labelCollisions(regionXY, (id) => regionNames.get(id))}; ` +
    `moved ${d.mean.toFixed(1)} units on average, ${d.worst.toFixed(0)} worst`
  );
}

const REGIONS = {};
for (const r of regionRows) {
  const id = Number(r.regionID);
  const [x, y] = regionXY.get(id);
  REGIONS[id] = [r.regionName, x, y];
}

const regionIds = new Set(Object.keys(REGIONS).map(Number));
const seenPair = new Set();
const REGION_JUMPS = [];
for (const j of regionJumpRows) {
  const a = Number(j.fromRegionID);
  const b = Number(j.toRegionID);
  if (a === b || !regionIds.has(a) || !regionIds.has(b)) continue;
  const key = a < b ? `${a}:${b}` : `${b}:${a}`;
  if (seenPair.has(key)) continue;
  seenPair.add(key);
  REGION_JUMPS.push(a < b ? [a, b] : [b, a]);
}
REGION_JUMPS.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
console.log(`  ${REGION_JUMPS.length} undirected region connections`);

// --- per-region system coordinates --------------------------------------
const byRegion = new Map();
for (const s of sysRows) {
  const rid = Number(s.regionID);
  if (!byRegion.has(rid)) byRegion.set(rid, []);
  byRegion.get(rid).push({
    id: Number(s.solarSystemID),
    px: Number(s.x),
    py: -Number(s.z),
    con: Number(s.constellationID),
  });
}

// System names live in the PvP module, not here (see the header), but the
// layout needs them to size label boxes — read them straight from the SDE rows.
const systemNames = new Map(sysRows.map((s) => [Number(s.solarSystemID), s.solarSystemName]));
const nameOfSystem = (id) => systemNames.get(id);

const SYSTEM_POS = {};
let tightest = { region: null, gap: Infinity };
let before = 0;
let after = 0;
let worst = { region: null, hits: 0 };
const drift = { total: 0, regions: 0, worst: 0 };
for (const [rid, pts] of byRegion) {
  const normalized = normalize(pts);
  const xy = relax(normalized, nameOfSystem);
  const gap = closestPair(xy);
  if (gap != null && gap < tightest.gap) tightest = { region: REGIONS[rid][0], gap };
  const moved = displacement(normalized, xy);
  drift.total += moved.mean;
  drift.regions++;
  if (moved.worst > drift.worst) drift.worst = moved.worst;
  before += labelCollisions(normalized, nameOfSystem);
  const hits = labelCollisions(xy, nameOfSystem);
  after += hits;
  if (hits > worst.hits) worst = { region: REGIONS[rid][0], hits };
  for (const p of pts) {
    const [x, y] = xy.get(p.id);
    SYSTEM_POS[p.id] = [x, y, rid, p.con];
  }
}
console.log(
  `  placed ${Object.keys(SYSTEM_POS).length} systems; tightest pair ` +
  `${tightest.gap === Infinity ? "n/a" : tightest.gap.toFixed(1)} units (${tightest.region})`
);
console.log(
  `  label collisions ${before} → ${after}` +
  (worst.hits ? ` (worst region: ${worst.region}, ${worst.hits})` : "")
);
console.log(
  `  moved ${(drift.total / (drift.regions || 1)).toFixed(1)} units on average, ` +
  `${drift.worst.toFixed(0)} worst (box is ${BOX})`
);

const CONSTELLATIONS = {};
for (const c of conRows) {
  CONSTELLATIONS[Number(c.constellationID)] = [c.constellationName, Number(c.regionID)];
}

// --- emit ----------------------------------------------------------------
mkdirSync(OUT_DIR, { recursive: true });

const regionLines = Object.entries(REGIONS)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([id, [name, x, y]]) => `  ${id}: [${JSON.stringify(name)},${x},${y}],`)
  .join("\n");

const conLines = Object.entries(CONSTELLATIONS)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([id, [name, rid]]) => `  ${id}: [${JSON.stringify(name)},${rid}],`)
  .join("\n");

const posLines = Object.entries(SYSTEM_POS)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([id, [x, y, rid, con]]) => `  ${id}: [${x},${y},${rid},${con}],`)
  .join("\n");

const out = `// AUTO-GENERATED by scripts/gen-map-data.mjs from the EVE SDE. Do not edit by hand.
// Regenerate when the SDE updates (an expansion changes the map). See the
// script's header for the inputs and the projection it applies.
//
// Coordinates are 2D projections of EVE's galactic X/Z plane (z negated so
// north is up), normalized into a ${BOX}x${BOX} box: REGIONS share one global box
// for the overview map, and each region's systems share their own box. Names,
// security and the stargate graph are NOT here — they come from
// ../pvp/_systems.js (SYSTEMS + ADJACENCY), which every map endpoint imports.

// When this module was generated. Admin → Intel's SDE check reports it so
// leadership can see how old the bundled universe is.
export const GENERATED_AT = ${JSON.stringify(new Date().toISOString())};

// Box side every coordinate below is normalized into.
export const MAP_BOX = ${BOX};

// REGIONS: regionID -> [name, x, y] (overview-map coords). K-space only.
export const REGIONS = {
${regionLines}
};

// REGION_JUMPS: undirected [regionA, regionB] pairs, regionA < regionB.
export const REGION_JUMPS = ${JSON.stringify(REGION_JUMPS)};

// CONSTELLATIONS: constellationID -> [name, regionID].
export const CONSTELLATIONS = {
${conLines}
};

// SYSTEM_POS: solarSystemID -> [x, y, regionID, constellationID], where x/y are
// coordinates inside that region's own box.
export const SYSTEM_POS = {
${posLines}
};

// Lowercased region name -> ID, for resolving user input.
export const REGION_NAME_TO_ID = (() => {
  const m = Object.create(null);
  for (const id in REGIONS) m[REGIONS[id][0].toLowerCase()] = Number(id);
  return m;
})();

// regionID -> its solarSystemIDs, derived so the emitted table stays flat.
export const REGION_SYSTEMS = (() => {
  const m = Object.create(null);
  for (const id in SYSTEM_POS) {
    const rid = SYSTEM_POS[id][2];
    (m[rid] ||= []).push(Number(id));
  }
  return m;
})();

// Resolve a region by name (case-insensitive) or by numeric ID. Returns the
// region ID, or null when it isn't a k-space region we have a layout for.
export function resolveRegion(input) {
  if (input == null) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  if (/^\\d+$/.test(raw)) {
    const id = Number(raw);
    return REGIONS[id] ? id : null;
  }
  return REGION_NAME_TO_ID[raw.toLowerCase()] ?? null;
}

// The region a system sits in, or null for w-space/abyssal (not mapped).
export function regionOfSystem(systemId) {
  return SYSTEM_POS[systemId]?.[2] ?? null;
}
`;

writeFileSync(join(OUT_DIR, "_universe.js"), out);
console.log(`Wrote ${join(OUT_DIR, "_universe.js")}`);
console.log("Done.");
