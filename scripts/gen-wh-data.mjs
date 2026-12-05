// One-off generator for the Wormhole Mapper's static data module.
//
// Emits:
//   functions/api/wh/_wormholes.js  — WH_SYSTEMS (J-space class / effect /
//                                     statics), WH_TYPES (the 90 hole codes
//                                     with mass + lifetime), WH_CLASSES,
//                                     WH_EFFECTS, and lookup helpers.
//
// Why this doesn't read the SDE like its two sibling generators:
// wormhole *statics* exist in no SDE table at all. CCP never published which
// hole a given J-system always spawns — the mapping is community-assembled
// from years of scanning. The class and effect ARE derivable from the SDE
// (mapLocationWormholeClasses + the secondary-sun typeID), but the statics are
// the whole point, so pulling all three from one already-collated community
// source beats stitching two halves together.
//
// Source: https://anoik.is/static/static.json — the dataset behind anoik.is,
// carrying a monotonically-increasing `version` we stamp into the output so
// Admin → Intel can report drift. It also ships a per-system `cels` celestial
// blob that is ~75% of the 2MB payload and useless to us; it is stripped.
//
// Usage:
//   node scripts/gen-wh-data.mjs                     # fetch the live dataset
//   node scripts/gen-wh-data.mjs --file ./static.json  # use a local copy
// then commit the regenerated functions/api/wh/_wormholes.js.
//
// Regenerate when CCP adds wormhole systems or changes hole attributes (rare —
// an expansion at most), or when Admin → Intel reports a version mismatch.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL = "https://anoik.is/static/static.json";
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "functions", "api", "wh");
const OUT_FILE = join(OUT_DIR, "_wormholes.js");

// --- load ---------------------------------------------------------------
const fileArg = (() => {
  const i = process.argv.indexOf("--file");
  return i !== -1 ? process.argv[i + 1] : null;
})();

async function loadSource() {
  if (fileArg) {
    console.log(`Reading ${fileArg}...`);
    return JSON.parse(readFileSync(fileArg, "utf8"));
  }
  console.log(`Fetching ${SOURCE_URL}...`);
  const res = await fetch(SOURCE_URL, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${SOURCE_URL} -> HTTP ${res.status}`);
  return res.json();
}

const src = await loadSource();

for (const key of ["systems", "wormholes", "wormholeclasses", "version"]) {
  if (src[key] == null) throw new Error(`source is missing "${key}" — dataset shape changed?`);
}
const sourceVersion = Number(src.version);
console.log(`  dataset version ${sourceVersion}`);

// --- effects ------------------------------------------------------------
// Interned into an array so the 2604 system rows store a small index instead
// of repeating "Cataclysmic Variable" a thousand times.
const EFFECTS = [...new Set(
  Object.values(src.systems).map((s) => s.effectName).filter(Boolean),
)].sort();
console.log(`  ${EFFECTS.length} effects: ${EFFECTS.join(", ")}`);
const effectIndex = new Map(EFFECTS.map((name, i) => [name, i]));

// --- systems ------------------------------------------------------------
// "Shattered" is not a field upstream, but it is recoverable: a shattered
// system is exactly one containing a Planet (Shattered). The `cels` rows are
// [groupID, typeID, x, y, z, …], so typeID lives at index 1. This catches the
// 25 Class 13 frigate holes *and* the ~77 shattered C1–C6 systems that carry no
// other marker — the difference between "C5" and "shattered C5" matters a lot
// to anyone deciding whether to bring a capital.
const SHATTERED_PLANET_TYPE_ID = 30889;

const WH_SYSTEMS = {};
let noClass = 0;
let shatteredCount = 0;
for (const sys of Object.values(src.systems)) {
  const id = Number(sys.solarSystemID);
  if (!Number.isFinite(id)) continue;
  const classKey = sys.wormholeClass || null;
  if (!classKey) noClass++;
  const statics = Array.isArray(sys.statics) ? sys.statics.slice().sort() : [];
  const shattered = Array.isArray(sys.cels)
    && sys.cels.some((c) => Array.isArray(c) && c[1] === SHATTERED_PLANET_TYPE_ID);
  if (shattered) shatteredCount++;
  WH_SYSTEMS[id] = [
    classKey,
    sys.effectName ? effectIndex.get(sys.effectName) : -1,
    statics,
    shattered ? 1 : 0,
  ];
}
const sysCount = Object.keys(WH_SYSTEMS).length;
console.log(`  ${sysCount} wormhole systems (${noClass} without a class, ${shatteredCount} shattered)`);
if (sysCount < 2500) throw new Error(`only ${sysCount} systems — source looks truncated`);
if (!shatteredCount) throw new Error("no shattered systems detected — `cels` shape changed?");

// Integrity gate against the SDE we already bundle. anoik.is is community-run
// with no API contract, so a silent failure — an error page, a truncated
// download, a schema change — must be a hard error here rather than a data
// module that looks fine and is quietly wrong. Every system it names has to
// exist in pvp/_systems.js, which comes straight from CCP's own export.
const { SYSTEMS } = await import("../functions/api/pvp/_systems.js");
const unknownSystems = Object.keys(WH_SYSTEMS).filter((id) => !SYSTEMS[id]);
if (unknownSystems.length) {
  throw new Error(
    `${unknownSystems.length} system(s) absent from pvp/_systems.js ` +
    `(e.g. ${unknownSystems.slice(0, 5).join(", ")}) — regenerate the SDE modules first, ` +
    `or the source is wrong`,
  );
}

// Sanity: every static referenced must exist in the hole table, or the mapper
// would render a connection type it can't describe.
const unknownStatics = [...new Set(
  Object.values(WH_SYSTEMS).flatMap((row) => row[2]),
)].filter((code) => !src.wormholes[code]);
if (unknownStatics.length) {
  throw new Error(`statics with no hole definition: ${unknownStatics.join(", ")}`);
}

// --- hole types ---------------------------------------------------------
// K162 is the generic "far side of someone else's hole" and carries nulls for
// every attribute — it is kept so the code resolves, but every consumer has to
// treat null fields as "unknown".
const WH_TYPES = {};
for (const [code, w] of Object.entries(src.wormholes)) {
  WH_TYPES[code] = [
    w.dest ?? null,
    Array.isArray(w.src) ? w.src : [],
    w.total_mass ?? null,
    w.max_mass_per_jump ?? null,
    w.lifetime ?? null,
    w.static === true ? 1 : w.static === false ? 0 : -1,
    w.mass_regen || 0,
  ];
}
console.log(`  ${Object.keys(WH_TYPES).length} wormhole types`);

// --- classes ------------------------------------------------------------
const WH_CLASSES = {};
for (const [key, c] of Object.entries(src.wormholeclasses)) {
  WH_CLASSES[key] = [Number(c.wormholeClassID), c.title || key];
}

// --- emit ---------------------------------------------------------------
mkdirSync(OUT_DIR, { recursive: true });

const sysLines = Object.entries(WH_SYSTEMS)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([id, [cls, eff, statics, shattered]]) =>
    `  ${id}: [${JSON.stringify(cls)},${eff},[${statics.map((s) => JSON.stringify(s)).join(",")}],${shattered}],`)
  .join("\n");

const typeLines = Object.entries(WH_TYPES)
  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
  .map(([code, [dest, srcs, total, jump, life, isStatic, regen]]) =>
    `  ${JSON.stringify(code)}: [${JSON.stringify(dest)},[${srcs.map((s) => JSON.stringify(s)).join(",")}],` +
    `${total},${jump},${life},${isStatic},${regen}],`)
  .join("\n");

const classLines = Object.entries(WH_CLASSES)
  .sort((a, b) => a[1][0] - b[1][0])
  .map(([key, [id, title]]) => `  ${JSON.stringify(key)}: [${id},${JSON.stringify(title)}],`)
  .join("\n");

const out = `// AUTO-GENERATED by scripts/gen-wh-data.mjs. Do not edit by hand.
// Source: https://anoik.is/static/static.json (community-assembled — wormhole
// statics exist in no CCP data export). Regenerate when Admin → Intel reports a
// version mismatch, then commit the result.

// When this module was generated — reported by Admin → Intel's SDE check.
export const GENERATED_AT = ${JSON.stringify(new Date().toISOString())};

// Upstream dataset version, compared against the live value to detect drift.
export const SOURCE_VERSION = ${sourceVersion};

// The six wormhole system effects. Indexed by WH_SYSTEMS' second field.
export const WH_EFFECTS = ${JSON.stringify(EFFECTS)};

// WH_CLASSES: class key -> [wormholeClassID, title].
export const WH_CLASSES = {
${classLines}
};

// WH_SYSTEMS: solarSystemID -> [classKey, effectIndex (-1 = none), statics[],
// shattered (1/0)]. Covers every J-space system plus Thera and the five Drifter
// systems. \`shattered\` is derived from the presence of a Planet (Shattered),
// so it flags the shattered C1–C6 systems as well as the Class 13 frigate holes.
export const WH_SYSTEMS = {
${sysLines}
};

// WH_TYPES: hole code -> [destClass, srcClasses[], totalMass, maxJumpMass,
// lifetimeHours, isStatic (1 yes / 0 no / -1 unknown), massRegen].
// K162 — the far side of a hole someone else opened — has null everywhere:
// its attributes are whatever the originating hole's are, which we can't know.
export const WH_TYPES = {
${typeLines}
};

// Jump-mass thresholds → the ship size a hole will pass. These are the only
// four distinct max-jump-mass values in the game, so the mapping is exact
// rather than a bucketing heuristic.
const SHIP_SIZE_STEPS = [
  [5_000_000, "frigate"],
  [62_000_000, "medium"],
  [375_000_000, "large"],
];

// Look up a wormhole system's class / effect / statics. Returns null for
// k-space (and for anything not in the dataset).
export function whInfo(systemId) {
  const row = WH_SYSTEMS[systemId];
  if (!row) return null;
  const [classKey, effectIdx, statics, shattered] = row;
  return {
    classKey,
    className: classKey && WH_CLASSES[classKey] ? WH_CLASSES[classKey][1] : null,
    classId: classKey && WH_CLASSES[classKey] ? WH_CLASSES[classKey][0] : null,
    effect: effectIdx >= 0 ? WH_EFFECTS[effectIdx] ?? null : null,
    statics,
    shattered: shattered === 1,
  };
}

// True if the system ID is a wormhole system we have data for.
export function isWormholeSystem(systemId) {
  return WH_SYSTEMS[systemId] != null;
}

// Look up a hole code (case-insensitive). Null fields mean "unknown", which is
// every field for K162.
export function whTypeInfo(code) {
  if (!code) return null;
  const key = String(code).trim().toUpperCase();
  const row = WH_TYPES[key];
  if (!row) return null;
  const [dest, src, totalMass, maxJumpMass, lifetimeHours, isStatic, massRegen] = row;
  return {
    code: key,
    dest,
    src,
    totalMass,
    maxJumpMass,
    lifetimeHours,
    isStatic: isStatic === -1 ? null : isStatic === 1,
    massRegen,
  };
}

// The largest hull a hole will pass, or null when the code is unknown (K162,
// or a hole nobody has identified yet).
export function shipSizeFor(code) {
  const info = whTypeInfo(code);
  if (!info || info.maxJumpMass == null) return null;
  for (const [limit, size] of SHIP_SIZE_STEPS) {
    if (info.maxJumpMass <= limit) return size;
  }
  return "xl";
}
`;

writeFileSync(OUT_FILE, out);
console.log(`Wrote ${OUT_FILE} (${(out.length / 1024).toFixed(0)} KB)`);
