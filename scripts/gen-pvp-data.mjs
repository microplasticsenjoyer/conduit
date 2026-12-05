// One-off generator for the PvP Content Discovery static data modules.
//
// Reads the EVE Static Data Export (SDE), CSV-converted, and emits two bundled
// data modules consumed by `functions/api/pvp/nearby.js`:
//
//   functions/api/pvp/_systems.js       — ADJACENCY (stargate graph), SYSTEMS
//                                         (name/security/region), NAME_TO_ID,
//                                         and a bfs(homeId, radius) helper.
//   functions/api/pvp/_shipClasses.js   — SHIP_CLASS (typeID -> class label)
//                                         + CLASSES (ordered class list).
//
// These are committed to the repo so the Worker resolves system names, computes
// "jumps away", and classifies victim ships entirely in-memory — no per-request
// ESI/SDE calls. EVE's map + ship taxonomy change rarely (only on expansions),
// so regenerating is a manual step run when the SDE updates:
//
//   1. Download the CSV SDE dump (from https://www.fuzzwork.co.uk/dump/latest/csv/):
//        mapRegions.csv  mapSolarSystems.csv  mapSolarSystemJumps.csv
//        invGroups.csv   invTypes.csv
//      into a directory (default ./sde, or set SDE_DIR).
//   2. node scripts/gen-pvp-data.mjs
//   3. Commit the regenerated functions/api/pvp/_systems.js + _shipClasses.js.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SDE_DIR = process.env.SDE_DIR || "./sde";
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "functions", "api", "pvp");

// --- minimal CSV reader (RFC-4180-ish: quotes, escaped quotes, embedded
// commas/newlines). Used for the small map files. invTypes is parsed by a
// cheaper leading-column split (see below) because it's huge. -------------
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
  // The dumps carry a UTF-8 BOM. Left in place it glues onto the FIRST header
  // name, so that one column reads as undefined for every row — which for
  // mapSolarSystems.csv is `regionID`, silently giving every system the same
  // wrong region name. Strip it before parsing.
  const text = readFileSync(join(SDE_DIR, name), "utf8").replace(/^﻿/, "");
  const rows = parseCsv(text);
  const header = rows[0];
  return rows.slice(1).filter((r) => r.length >= header.length).map((r) => {
    const o = {};
    header.forEach((h, i) => (o[h] = r[i]));
    return o;
  });
}

// --- ship class taxonomy: groupID -> class bucket -----------------------
// Buckets chosen to match the UI's class toggles. Anything in the Ship
// category (6) not listed falls through to "Other".
const GROUP_CLASS = {
  // Frigate-sized
  25: "Frigate", 324: "Frigate", 830: "Frigate", 831: "Frigate",
  834: "Frigate", 893: "Frigate", 1283: "Frigate", 1527: "Frigate",
  237: "Frigate", 1022: "Frigate",
  // Destroyer-sized
  420: "Destroyer", 541: "Destroyer", 1305: "Destroyer", 1534: "Destroyer",
  // Cruiser-sized
  26: "Cruiser", 358: "Cruiser", 832: "Cruiser", 833: "Cruiser",
  894: "Cruiser", 906: "Cruiser", 963: "Cruiser", 1972: "Cruiser",
  // Battlecruiser-sized
  419: "Battlecruiser", 540: "Battlecruiser", 1201: "Battlecruiser",
  // Battleship-sized
  27: "Battleship", 381: "Battleship", 898: "Battleship", 900: "Battleship",
  // Capitals
  485: "Capital", 547: "Capital", 1538: "Capital", 4594: "Capital",
  // Supercapitals
  659: "Supercapital", 30: "Supercapital",
  // Industrial / haulers / mining
  28: "Industrial", 380: "Industrial", 463: "Industrial", 513: "Industrial",
  543: "Industrial", 883: "Industrial", 902: "Industrial", 941: "Industrial",
  1202: "Industrial",
  // Pods & shuttles
  29: "Capsule",
  31: "Shuttle", 2001: "Shuttle",
};

// Display order for the UI (must include every value used above + "Other").
const CLASSES = [
  "Frigate", "Destroyer", "Cruiser", "Battlecruiser", "Battleship",
  "Capital", "Supercapital", "Industrial", "Capsule", "Shuttle", "Other",
];

// --- build region + system metadata -------------------------------------
console.log("Reading regions...");
const regionName = {};
for (const r of readCsv("mapRegions.csv")) regionName[r.regionID] = r.regionName;

console.log("Reading systems...");
const SYSTEMS = {};
for (const s of readCsv("mapSolarSystems.csv")) {
  const id = Number(s.solarSystemID);
  const sec = Math.round(Number(s.security) * 10) / 10; // EVE-style 1-decimal
  SYSTEMS[id] = [s.solarSystemName, sec, regionName[s.regionID] || "Unknown"];
}
console.log(`  ${Object.keys(SYSTEMS).length} systems`);

console.log("Reading stargate jumps...");
const adj = {};
for (const j of readCsv("mapSolarSystemJumps.csv")) {
  const a = Number(j.fromSolarSystemID);
  const b = Number(j.toSolarSystemID);
  if (!a || !b) continue;
  (adj[a] ||= new Set()).add(b);
  (adj[b] ||= new Set()).add(a);
}
const ADJACENCY = {};
for (const [k, set] of Object.entries(adj)) ADJACENCY[k] = [...set].sort((x, y) => x - y);
console.log(`  ${Object.keys(ADJACENCY).length} systems with stargates`);

// --- build ship class map (parse invTypes cheaply) ----------------------
console.log("Reading ship types...");
const SHIP_CLASS = {};
{
  const text = readFileSync(join(SDE_DIR, "invTypes.csv"), "utf8");
  let count = 0;
  // typeID,groupID are the first two columns and always integers, but the dump
  // quotes them ("582" rather than 582), so strip quotes before Number() —
  // otherwise every row parses as NaN and the table silently comes out empty.
  const num = (s) => Number(s.replace(/^"|"$/g, ""));
  for (const line of text.split("\n")) {
    // Lines that don't start with a number are wrapped description text — skip.
    const i1 = line.indexOf(",");
    if (i1 <= 0) continue;
    const typeID = num(line.slice(0, i1));
    if (!Number.isInteger(typeID) || typeID <= 0) continue;
    const i2 = line.indexOf(",", i1 + 1);
    if (i2 < 0) continue;
    const groupID = num(line.slice(i1 + 1, i2));
    const cls = GROUP_CLASS[groupID];
    if (cls) { SHIP_CLASS[typeID] = cls; count++; }
  }
  if (!count) throw new Error("invTypes.csv produced no ship classes — column format changed?");
  console.log(`  ${count} classified ship types`);
}

// --- emit modules -------------------------------------------------------
mkdirSync(OUT_DIR, { recursive: true });

const banner = (extra) =>
  `// AUTO-GENERATED by scripts/gen-pvp-data.mjs from the EVE SDE. Do not edit by hand.\n` +
  `// Regenerate when the SDE updates (new ships / map changes). ${extra}\n`;

// _systems.js
{
  const adjLines = Object.entries(ADJACENCY)
    .map(([id, ns]) => `  ${id}: [${ns.join(",")}],`)
    .join("\n");
  const sysLines = Object.entries(SYSTEMS)
    .map(([id, [name, sec, region]]) => `  ${id}: [${JSON.stringify(name)},${sec},${JSON.stringify(region)}],`)
    .join("\n");

  const out = `${banner("See _systems.js section of the script.")}
// When this module was generated — reported by Admin → Intel's SDE check.
export const GENERATED_AT = ${JSON.stringify(new Date().toISOString())};

// ADJACENCY: solarSystemID -> array of neighbour solarSystemIDs (undirected,
// stargate connections only; wormhole space has no entries).
export const ADJACENCY = {
${adjLines}
};

// SYSTEMS: solarSystemID -> [name, security (1-decimal), regionName].
export const SYSTEMS = {
${sysLines}
};

// Lowercased system name -> ID, for resolving user input.
export const NAME_TO_ID = (() => {
  const m = Object.create(null);
  for (const id in SYSTEMS) m[SYSTEMS[id][0].toLowerCase()] = Number(id);
  return m;
})();

// Resolve a system name (case-insensitive) to its ID, or null.
export function resolveSystem(name) {
  if (!name) return null;
  return NAME_TO_ID[String(name).trim().toLowerCase()] ?? null;
}

// Breadth-first search over ADJACENCY from \`homeId\` out to \`radius\` jumps.
// Returns Map<systemId, jumps>. Stops early once \`maxNodes\` is reached to
// bound the response payload in dense null-sec regions.
export function bfs(homeId, radius, maxNodes = 400) {
  const dist = new Map([[homeId, 0]]);
  let frontier = [homeId];
  for (let d = 1; d <= radius && dist.size < maxNodes; d++) {
    const next = [];
    for (const sys of frontier) {
      for (const n of ADJACENCY[sys] || []) {
        if (!dist.has(n)) {
          dist.set(n, d);
          next.push(n);
          if (dist.size >= maxNodes) break;
        }
      }
      if (dist.size >= maxNodes) break;
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return dist;
}
`;
  writeFileSync(join(OUT_DIR, "_systems.js"), out);
  console.log(`Wrote ${join(OUT_DIR, "_systems.js")}`);
}

// _shipClasses.js
{
  const lines = Object.entries(SHIP_CLASS)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([id, cls]) => `  ${id}: ${JSON.stringify(cls)},`)
    .join("\n");

  const out = `${banner("See _shipClasses.js section of the script.")}
// Ordered ship-class buckets used by the UI's class toggles.
export const CLASSES = ${JSON.stringify(CLASSES)};

// SHIP_CLASS: ship typeID -> class bucket (one of CLASSES, excluding "Other").
// Unlisted ship typeIDs are treated as "Other" by the consumer.
export const SHIP_CLASS = {
${lines}
};

// Classify a victim ship typeID into a CLASSES bucket.
export function classifyShip(typeId) {
  return SHIP_CLASS[typeId] || "Other";
}

// Inverse of SHIP_CLASS, built lazily: class bucket → array of ship typeIDs.
// Used by the killboard feed to filter kills/losses to one ship class.
let _byClass = null;
function invert() {
  if (_byClass) return _byClass;
  _byClass = {};
  for (const [id, cls] of Object.entries(SHIP_CLASS)) {
    (_byClass[cls] ||= []).push(Number(id));
  }
  return _byClass;
}

// Ship typeIDs belonging to a class bucket. "Other" (unmapped hulls) returns
// null — the caller expresses it as "not in the union of all mapped IDs".
export function typeIdsForClass(cls) {
  if (cls === "Other") return null;
  return invert()[cls] || [];
}

// Every mapped ship typeID (for the "Other" = not-in filter).
export function allShipTypeIds() {
  return Object.keys(SHIP_CLASS).map(Number);
}
`;
  writeFileSync(join(OUT_DIR, "_shipClasses.js"), out);
  console.log(`Wrote ${join(OUT_DIR, "_shipClasses.js")}`);
}

console.log("Done.");
