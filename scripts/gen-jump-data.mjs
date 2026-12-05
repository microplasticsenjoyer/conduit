// Generator for the Jump Planner's static data (0.118.0).
//
// A jump drive's range is a straight line in light years between two solar
// systems. Nothing else in the repo carries real 3D positions: map/_universe.js
// holds 2D layout positions (projected, normalised, then pushed apart for the
// labels) and pvp/_systems.js holds names, one-decimal security and stargates.
// So this reads three things from ESI and writes them for the browser:
//
//   - every k-space system's position (metres → light years) and its NPC
//     stations (names for systems below 0.5 only, where a cyno can be lit);
//   - every published ship that carries a jump drive, found by walking EVE's
//     ship groups rather than from a list, so a new jump-capable class (the
//     Command Carrier was one) turns up on the next run without a code change;
//   - the isotopes those ships burn.
//
// It also writes the stargates, which it does NOT read from ESI: they are
// pvp/_systems.js's ADJACENCY, the graph the server routes on, copied so the
// route map's gate lines and its "N gate jumps" can never disagree with it.
//
// Security is NOT read from ESI. It is copied from pvp/_systems.js, the same
// one-decimal value the server's cyno rules use, so the browser and the server
// can never disagree about whether a system is high-sec. ESI's true security is
// only used to refuse a run where the two sources have drifted apart.
//
// ESI rather than the SDE CSVs under ./sde: the station and dogma tables would
// mean three more dumps to fetch by hand, and ESI serves exactly what we need.
// The cost is ~6,000 requests on a cold run, so every response is cached in
// sde/jump-esi-cache.json (git-ignored) and a re-run fetches nothing.
//
// Usage:
//   node scripts/gen-jump-data.mjs [--cache <file>] [--refresh]
// then commit src/lib/jumpUniverse.js and functions/api/jump/_jumpData.js.
// Admin → Intel → Map / SDE data reports the age of the latter.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SYSTEMS as PVP_SYSTEMS, ADJACENCY } from "../functions/api/pvp/_systems.js";
import { SYSTEM_POS, REGIONS as MAP_REGIONS } from "../functions/api/map/_universe.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLIENT_OUT = join(ROOT, "src", "lib", "jumpUniverse.js");
const SERVER_OUT = join(ROOT, "functions", "api", "jump", "_jumpData.js");

const ESI = "https://esi.evetech.net/latest";
const UA = "conduit-gen/1.0 (+https://your-site.example; REPLACE_ME@example.com)";
const CONCURRENCY = 12;

// One light year in metres, as EVE defines it — 9.46e15, not the IAU's
// 9.4607e15. With this constant our distances match Dotlan's to the fourth
// decimal on the routes checked (Huola → Auner → Tasti → Eruka: 8.5898 /
// 9.4544 / 8.2764 LY); with the IAU one every hop came out ~0.0007 LY short.
const LY_M = 9_460_000_000_000_000;
// Six decimals: at four, the rounding error (±0.00017 LY on a distance) puts
// a couple of hundred system pairs on the wrong side of a range limit.
const LY_DP = 6;

// Dogma attribute IDs (checked against ESI 2026-11-01).
const ATTR = {
  fuelType: 866,      // jumpDriveConsumptionType — the isotope typeID
  range: 867,         // jumpDriveRange — base light years, before Jump Drive Calibration
  fuelPerLy: 868,     // jumpDriveConsumptionAmount — isotopes per light year
  fatigue: 1971,      // jumpFatigueMultiplier — absent means 1
  fuelBay: 1549,      // specialFuelBayCapacity — m³
};

// Groups that must each yield at least one hull, or the walk went wrong.
const REQUIRED_GROUPS = ["Jump Freighter", "Carrier", "Dreadnought", "Force Auxiliary", "Black Ops"];
// The dropdown's order; any group not named here sorts after these by name.
const GROUP_ORDER = [
  "Jump Freighter", "Black Ops", "Capital Industrial Ship", "Carrier", "Command Carrier",
  "Dreadnought", "Lancer Dreadnought", "Force Auxiliary", "Supercarrier", "Titan",
];
// The one fuel-skill bonus the planner models: Jump Freighters' −10% per level
// of the Jump Freighters skill. Any other hull whose fuel use is modified by an
// effect stops the run, rather than being planned with the wrong number.
const FUEL_BONUS_GROUP = "Jump Freighter";

// ---------------------------------------------------------------- arguments

const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const CACHE_FILE = argValue("--cache") || join(ROOT, "sde", "jump-esi-cache.json");
const REFRESH = args.includes("--refresh");

// ------------------------------------------------------------------- cache

let cache = { get: {}, names: {} };
if (!REFRESH && existsSync(CACHE_FILE)) {
  cache = JSON.parse(readFileSync(CACHE_FILE, "utf8"));
  cache.get ||= {};
  cache.names ||= {};
}
let dirty = 0;
function saveCache(force = false) {
  if (!force && dirty < 200) return;
  mkdirSync(dirname(CACHE_FILE), { recursive: true });
  writeFileSync(CACHE_FILE, JSON.stringify(cache));
  dirty = 0;
}

// ---------------------------------------------------------------------- ESI

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pauseUntil = 0;

async function esiRaw(path, init = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < 7; attempt++) {
    const wait = pauseUntil - Date.now();
    if (wait > 0) await sleep(wait);
    let res;
    try {
      const sep = path.includes("?") ? "&" : "?";
      res = await fetch(`${ESI}${path}${sep}datasource=tranquility`, {
        ...init,
        headers: {
          "User-Agent": UA,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      lastErr = err;
      await sleep(500 * 2 ** attempt);
      continue;
    }
    // ESI's error budget: when it runs low, stop everyone until it resets.
    const remain = Number(res.headers.get("x-esi-error-limit-remain"));
    const reset = Number(res.headers.get("x-esi-error-limit-reset"));
    if (Number.isFinite(remain) && remain < 20 && Number.isFinite(reset)) {
      pauseUntil = Math.max(pauseUntil, Date.now() + (reset + 1) * 1000);
    }
    if (res.ok) return res.json();
    if (res.status === 420 || res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after"));
      lastErr = new Error(`${res.status} ${path}`);
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
      continue;
    }
    throw new Error(`ESI ${res.status} for ${path}`);
  }
  throw new Error(`ESI gave up on ${path}: ${lastErr?.message || "unknown error"}`);
}

/** GET, cached by path; `pick` trims the response to what we keep. */
async function cachedGet(path, pick = (x) => x) {
  if (cache.get[path] !== undefined) return cache.get[path];
  const value = pick(await esiRaw(path));
  cache.get[path] = value;
  dirty++;
  saveCache();
  return value;
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Bulk id → name, cached per id. */
async function resolveNames(ids) {
  const missing = [...new Set(ids)].filter((id) => cache.names[id] === undefined);
  for (let i = 0; i < missing.length; i += 1000) {
    const chunk = missing.slice(i, i + 1000);
    const rows = await esiRaw("/universe/names/", { method: "POST", body: JSON.stringify(chunk) });
    for (const r of rows) cache.names[r.id] = r.name;
    dirty += chunk.length;
  }
  saveCache(true);
  return Object.fromEntries(ids.map((id) => [id, cache.names[id]]));
}

// ------------------------------------------------------------------ helpers

const fail = (msg) => {
  throw new Error(msg);
};
const ly = (m) => Number((m / LY_M).toFixed(LY_DP));
const isKspace = (id) => id >= 30000000 && id < 31000000;
const attrMap = (list) => Object.fromEntries((list || []).map((a) => [a.attribute_id, a.value]));

function lyBetween(a, b) {
  const dx = a[3] - b[3];
  const dy = a[4] - b[4];
  const dz = a[5] - b[5];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ------------------------------------------------------------------ systems

async function buildSystems() {
  const all = await cachedGet("/universe/systems/");
  const ids = all.filter(isKspace).sort((a, b) => a - b);
  console.log(`k-space systems from ESI: ${ids.length}`);
  if (ids.length < 5000 || ids.length > 6000) fail(`k-space system count ${ids.length} is outside 5,000–6,000`);

  let done = 0;
  const details = await mapPool(ids, CONCURRENCY, async (id) => {
    const d = await cachedGet(`/universe/systems/${id}/`, (s) => ({
      name: s.name,
      security: s.security_status,
      position: s.position,
      stations: s.stations || [],
      constellation: s.constellation_id,
    }));
    if (++done % 500 === 0) console.log(`  systems ${done}/${ids.length}`);
    return [id, d];
  });

  const regionNames = {};
  const systems = {};
  let secDrift = 0;
  for (const [id, d] of details) {
    const pvp = PVP_SYSTEMS[id];
    if (!pvp) fail(`system ${id} (${d.name}) is missing from functions/api/pvp/_systems.js — regenerate it first`);
    if (pvp[0] !== d.name) fail(`system ${id} is "${d.name}" on ESI but "${pvp[0]}" in pvp/_systems.js`);
    const p = d.position;
    if (!p || ![p.x, p.y, p.z].every(Number.isFinite)) fail(`system ${id} (${d.name}) has no position`);
    // pvp/_systems.js rounds the SDE's security to one decimal; ESI's should
    // round to the same thing. A system where they differ means the two
    // sources have drifted and the cyno rules would be built on stale data.
    if (Math.round(d.security * 10) / 10 !== pvp[1]) secDrift++;

    let regionId = SYSTEM_POS[id]?.[2] ?? null;
    if (regionId == null) {
      const c = await cachedGet(`/universe/constellations/${d.constellation}/`, (x) => ({ region: x.region_id }));
      regionId = c.region;
    }
    if (!regionNames[regionId]) {
      regionNames[regionId] = MAP_REGIONS[regionId]?.[0]
        || (await cachedGet(`/universe/regions/${regionId}/`, (x) => ({ name: x.name }))).name;
    }
    systems[id] = {
      row: [d.name, pvp[1], Number(regionId), ly(p.x), ly(p.y), ly(p.z)],
      stations: d.stations,
    };
  }
  if (secDrift > 5) fail(`${secDrift} systems' security differs between ESI and pvp/_systems.js — regenerate pvp/_systems.js`);
  if (secDrift) console.log(`  note: ${secDrift} system(s) round to a different security on ESI (within tolerance)`);

  // NPC station names, only where a cyno can be lit (below 0.5): a high-sec
  // station is never a midpoint, and its name would be 100 KB of nothing.
  const stationIds = [];
  for (const [, s] of Object.entries(systems)) {
    if (s.row[1] < 0.5) stationIds.push(...s.stations);
  }
  const names = await resolveNames(stationIds);
  const stations = {};
  let stationCount = 0;
  for (const [id, s] of Object.entries(systems)) {
    if (s.row[1] >= 0.5 || !s.stations.length) continue;
    const sysName = s.row[0];
    stations[id] = [...s.stations].sort((a, b) => a - b).map((sid) => {
      const n = names[sid];
      if (!n) fail(`station ${sid} in ${sysName} has no name`);
      return n.startsWith(`${sysName} `) ? n.slice(sysName.length + 1) : n;
    });
    stationCount += stations[id].length;
  }
  console.log(`NPC stations below 0.5: ${stationCount} in ${Object.keys(stations).length} systems`);
  if (stationCount < 300 || stationCount > 6000) fail(`station count ${stationCount} is outside a sane range`);

  return { systems, regionNames, stations, stationCount };
}

// -------------------------------------------------------------------- hulls

async function buildHulls() {
  const cat = await cachedGet("/universe/categories/6/");
  const groups = await mapPool(cat.groups, CONCURRENCY, (g) =>
    cachedGet(`/universe/groups/${g}/`, (x) => ({ id: x.group_id, name: x.name, published: x.published, types: x.types })),
  );
  const published = groups.filter((g) => g.published);
  const typeIds = published.flatMap((g) => g.types.map((t) => [t, g]));
  console.log(`ship types to inspect: ${typeIds.length} in ${published.length} groups`);

  const types = await mapPool(typeIds, CONCURRENCY, async ([t, g]) => {
    const x = await cachedGet(`/universe/types/${t}/`, (r) => ({
      name: r.name,
      published: r.published,
      attrs: attrMap(r.dogma_attributes),
      effects: (r.dogma_effects || []).map((e) => e.effect_id),
    }));
    return { id: t, group: g.name, ...x };
  });

  const hulls = types.filter((t) => t.published && Number(t.attrs[ATTR.range]) > 0);
  const effectIds = [...new Set(hulls.flatMap((h) => h.effects))];
  const effects = Object.fromEntries(
    await mapPool(effectIds, CONCURRENCY, async (e) => [
      e,
      await cachedGet(`/dogma/effects/${e}/`, (r) => ({
        name: r.name,
        modifiers: (r.modifiers || []).map((m) => ({
          func: m.func,
          modified: m.modified_attribute_id,
          modifying: m.modifying_attribute_id,
        })),
      })),
    ]),
  );

  const out = [];
  const fuelTypes = new Set();
  for (const h of hulls) {
    const a = h.attrs;
    const fuelType = Number(a[ATTR.fuelType]);
    const fuelPerLy = Number(a[ATTR.fuelPerLy]);
    if (!fuelType || !(fuelPerLy > 0)) fail(`${h.name} has a jump drive but no fuel type/amount`);
    let fuelBonus = null;
    for (const e of h.effects) {
      for (const m of effects[e].modifiers) {
        if (m.modified === ATTR.range) fail(`${h.name}: effect ${effects[e].name} modifies jump range — not modelled`);
        if (m.modified !== ATTR.fuelPerLy) continue;
        if (h.group !== FUEL_BONUS_GROUP) fail(`${h.name} (${h.group}): effect ${effects[e].name} modifies jump fuel — not modelled`);
        const v = Number(a[m.modifying]);
        if (!Number.isFinite(v)) fail(`${h.name}: fuel bonus attribute ${m.modifying} has no value`);
        fuelBonus = v;
      }
    }
    if (h.group === FUEL_BONUS_GROUP && fuelBonus == null) fail(`${h.name} is a Jump Freighter without its fuel bonus`);
    fuelTypes.add(fuelType);
    out.push([
      h.id,
      h.name,
      h.group,
      Number(a[ATTR.range]),
      fuelType,
      fuelPerLy,
      a[ATTR.fatigue] != null ? Number(a[ATTR.fatigue]) : 1,
      a[ATTR.fuelBay] != null ? Number(a[ATTR.fuelBay]) : 0,
      fuelBonus,
    ]);
  }
  for (const g of REQUIRED_GROUPS) {
    if (!out.some((h) => h[2] === g)) fail(`no jump-capable hull found in group "${g}"`);
  }
  const rank = (g) => {
    const i = GROUP_ORDER.indexOf(g);
    return i < 0 ? GROUP_ORDER.length : i;
  };
  out.sort((x, y) => rank(x[2]) - rank(y[2]) || x[2].localeCompare(y[2]) || x[1].localeCompare(y[1]));
  console.log(`jump-capable hulls: ${out.length} — ${[...new Set(out.map((h) => h[2]))].join(", ")}`);

  const isotopes = {};
  for (const t of [...fuelTypes].sort((x, y) => x - y)) {
    const x = await cachedGet(`/universe/types/${t}/`, (r) => ({
      name: r.name,
      published: r.published,
      volume: r.volume,
      attrs: attrMap(r.dogma_attributes),
      effects: [],
    }));
    if (!x.name || !(x.volume > 0)) fail(`fuel type ${t} has no name or volume`);
    isotopes[t] = [x.name, x.volume];
  }
  return { hulls: out, isotopes };
}

// ------------------------------------------------------------------- output

// Every stargate between two systems on the map, once: [a, b] with a < b, as
// ids minus GATE_BASE (k-space ids are 30000001–30005xxx, Zarzakh 30100000),
// which keeps ~7,000 pairs to ~60 KB before gzip.
const GATE_BASE = 30000000;
function buildGates(systems) {
  const pairs = [];
  for (const [aKey, list] of Object.entries(ADJACENCY)) {
    const a = Number(aKey);
    if (!systems[a]) continue;
    for (const b of list) {
      if (!systems[b] || b <= a) continue;
      if (!(ADJACENCY[b] || []).includes(a)) fail(`gate ${a} → ${b} has no way back in pvp/_systems.js`);
      pairs.push([a, b]);
    }
  }
  pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (pairs.length < 6000 || pairs.length > 8000) fail(`stargate count ${pairs.length} is outside 6,000–8,000`);
  return pairs;
}

function writeClient({ systems, regionNames, stations, hulls, isotopes, gates, generatedAt }) {
  const regionLines = Object.keys(regionNames)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => `  ${id}: ${JSON.stringify(regionNames[id])},`);
  const systemLines = Object.keys(systems)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => `  ${id}: ${JSON.stringify(systems[id].row)},`);
  const stationLines = Object.keys(stations)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => `  ${id}: ${JSON.stringify(stations[id])},`);
  const isotopeLines = Object.keys(isotopes).map((id) => `  ${id}: ${JSON.stringify(isotopes[id])},`);
  const hullLines = hulls.map((h) => `  ${JSON.stringify(h)},`);
  const gateLines = [];
  for (let i = 0; i < gates.length; i += 16) {
    gateLines.push(`  ${gates.slice(i, i + 16).map(([a, b]) => `${a - GATE_BASE},${b - GATE_BASE}`).join(",")},`);
  }

  const text = `// AUTO-GENERATED by scripts/gen-jump-data.mjs from ESI. Do not edit by hand.
// The Jump Planner's static data. Loaded by the planner with a dynamic import,
// so it is its own chunk and never in the entry bundle.

export const GENERATED_AT = ${JSON.stringify(generatedAt)};

// One light year in metres. Positions below are already in light years.
export const LY_M = ${LY_M};

// REGIONS: regionID -> name.
export const REGIONS = {
${regionLines.join("\n")}
};

// SYSTEMS: solarSystemID -> [name, security, regionID, x, y, z]. Every k-space
// system. Security is pvp/_systems.js's one-decimal value — the server's cyno
// rules use the same number. x/y/z are light years from New Eden's origin,
// ${LY_DP} decimals.
export const SYSTEMS = {
${systemLines.join("\n")}
};

// STATIONS: solarSystemID -> NPC station names, the system name dropped from
// the front. Systems below 0.5 only (no cyno can be lit in high-sec).
export const STATIONS = {
${stationLines.join("\n")}
};

// ISOTOPES: typeID -> [name, m³ per unit].
export const ISOTOPES = {
${isotopeLines.join("\n")}
};

// HULLS: every published ship with a jump drive —
// [typeID, name, group, base range LY, fuel typeID, fuel per LY, fatigue
//  multiplier, fuel bay m³, fuel skill bonus % per level | null].
// The bonus is the Jump Freighters skill's (−10% per level); no other hull has
// one, and the generator refuses to run if that changes.
export const HULLS = [
${hullLines.join("\n")}
];

// GATES: every stargate between two systems above, once, as a flat list of
// pairs [a, b, a, b, …] with a < b, each id minus GATE_BASE. Copied from
// pvp/_systems.js's ADJACENCY (the server's graph), not read from ESI.
export const GATE_BASE = ${GATE_BASE};
export const GATES = [
${gateLines.join("\n")}
];
`;
  writeFileSync(CLIENT_OUT, text);
  return text.length;
}

function writeServer({ systems, stations, stationCount, hulls, gates, generatedAt }) {
  mkdirSync(dirname(SERVER_OUT), { recursive: true });
  const text = `// AUTO-GENERATED by scripts/gen-jump-data.mjs. Do not edit by hand.
// What the Jump Planner's client data (src/lib/jumpUniverse.js) was built
// from, for Admin → Intel → Map / SDE data. The data itself never ships in
// the Worker — the routing runs in the browser — except the hull names, which
// a shared route's link preview checks its \`ship\` against (0.174.0).

// When this module was generated — reported by Admin → Intel's SDE check.
export const GENERATED_AT = ${JSON.stringify(generatedAt)};

// HULL_TYPE_IDS: every HULLS name (jumpUniverse.js) → its typeID.
export const HULL_TYPE_IDS = {
${hulls.map(([typeId, name]) => `  ${JSON.stringify(name)}: ${typeId},`).join("\n")}
};

export const COUNTS = ${JSON.stringify({
    systems: Object.keys(systems).length,
    stationSystems: Object.keys(stations).length,
    stations: stationCount,
    hulls: hulls.length,
    gates: gates.length,
  })};
`;
  writeFileSync(SERVER_OUT, text);
}

// --------------------------------------------------------------------- main

async function main() {
  const { systems, regionNames, stations, stationCount } = await buildSystems();
  const { hulls, isotopes } = await buildHulls();
  saveCache(true);
  const gates = buildGates(systems);

  // Spot checks a person can compare with Dotlan.
  const byName = Object.fromEntries(Object.values(systems).map((s) => [s.row[0], s.row]));
  const route = ["Huola", "Auner", "Tasti", "Eruka"];
  for (let i = 1; i < route.length; i++) {
    const a = byName[route[i - 1]];
    const b = byName[route[i]];
    if (a && b) console.log(`  ${route[i - 1]} → ${route[i]}: ${lyBetween(a, b).toFixed(3)} LY`);
  }
  const rhea = hulls.find((h) => h[1] === "Rhea");
  if (rhea) console.log(`  Rhea: base ${rhea[3]} LY → ${(rhea[3] * 2).toFixed(1)} LY at JDC V, ${rhea[5]} isotopes/LY, bonus ${rhea[8]}%/level`);

  const generatedAt = new Date().toISOString();
  const size = writeClient({ systems, regionNames, stations, hulls, isotopes, gates, generatedAt });
  writeServer({ systems, stations, stationCount, hulls, gates, generatedAt });
  console.log(`  ${gates.length} stargates`);
  console.log(`wrote ${CLIENT_OUT} (${(size / 1024).toFixed(0)} KB) and ${SERVER_OUT}`);
}

main().catch((err) => {
  saveCache(true);
  console.error(`gen-jump-data: ${err.message}`);
  process.exit(1);
});
