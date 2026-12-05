// Generator for the Build Calculator's capital components (0.177.0).
//
// Emits:
//   functions/api/build/_capitalData.js — every published item in EVE's
//   "Standard Capital Ship Components" market group (its blueprint, product
//   per run, manufacturing materials, and how many capital hulls use it, so
//   the board can say which parts are the common ones), and every capital
//   hull under "Capital Ships" with a manufacturing recipe, for quotes.
//
// The recipes are bundled rather than read from Fuzzwork per visit: the board
// prices ~20 blueprints at once, and a cold Fuzzwork read for each would cost
// 20 subrequests. They change only with an expansion; rerun this then.
// The Build Calculator (functions/api/build, 0.180.1) also reads CAPITAL_COMPONENTS
// so a capital's parts are buildable without a Fuzzwork read each.
//
// Reads CCP's JSON Lines SDE (developers.eveonline.com → static data, "JSON
// Lines" download), unzipped into ./sde or SDE_DIR. Only these fields are
// used, so a trimmed copy works too:
//   types:        _key, name.en, marketGroupID, published
//   marketGroups: _key, name.en, parentGroupID
//   blueprints:   _key, activities.manufacturing.{materials,products}
//
// Usage:
//   SDE_DIR=./sde SDE_SOURCE="…" node scripts/gen-capital-data.mjs
// then commit functions/api/build/_capitalData.js. It hard-fails on a dump it
// doesn't recognize (no component group, fewer than 15 components, a
// component with no recipe, Capital Armor Plates missing).

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SDE_DIR = process.env.SDE_DIR ?? join(ROOT, "sde");
const OUT_FILE = join(ROOT, "functions", "api", "build", "_capitalData.js");
const SOURCE_NOTE = process.env.SDE_SOURCE ?? "CCP SDE (JSON Lines)";
const ARMOR_PLATES = 21017;

function readJsonl(name) {
  const path = join(SDE_DIR, name);
  const out = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    out.set(Number(row._key), row);
  }
  if (out.size === 0) throw new Error(`${path} is empty`);
  return out;
}

const enName = (n) => (typeof n === "string" ? n : n?.en ?? null);
const types = readJsonl("types.jsonl");
const groups = readJsonl("marketGroups.jsonl");
const blueprints = readJsonl("blueprints.jsonl");

function groupIdsNamed(name, parentName) {
  return [...groups].filter(([, g]) => enName(g.name) === name
    && (!parentName || enName(groups.get(Number(g.parentGroupID))?.name) === parentName)).map(([id]) => id);
}
function descendants(rootIds) {
  const out = new Set(rootIds);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, g] of groups) if (!out.has(id) && out.has(Number(g.parentGroupID))) { out.add(id); grew = true; }
  }
  return out;
}
const fail = (msg) => { throw new Error(`gen-capital-data: ${msg}`); };

// Components are the items (not the blueprints) of "Standard Capital Ship
// Components"; the blueprints sit in a group of the same name elsewhere.
const compGroups = new Set(groupIdsNamed("Standard Capital Ship Components"));
if (!compGroups.size) fail("no 'Standard Capital Ship Components' market group");

// product typeId → [blueprintTypeId, manufacturing]
const madeBy = new Map();
for (const [bpId, bp] of blueprints) {
  const mfg = bp.activities?.manufacturing;
  const product = mfg?.products?.[0];
  if (product?.typeID && mfg.materials?.length) madeBy.set(Number(product.typeID), [bpId, mfg]);
}

const components = [...types]
  .filter(([, t]) => t.published !== false && compGroups.has(Number(t.marketGroupID)) && !/blueprint$/i.test(enName(t.name) ?? ""))
  .map(([id, t]) => ({ id, name: enName(t.name) }))
  .sort((a, b) => a.name.localeCompare(b.name));
if (components.length < 15) fail(`only ${components.length} components`);
if (!components.some((c) => c.id === ARMOR_PLATES)) fail("Capital Armor Plates missing");

// Capital hulls: everything published under "Capital Ships" with a
// manufacturing recipe, its class (the first group under Capital Ships:
// Dreadnoughts, Carriers, …), and which components their blueprints take.
const capitalRoots = groupIdsNamed("Capital Ships", "Ships");
if (!capitalRoots.length) fail("no 'Capital Ships' market group");
const capitalGroups = descendants(capitalRoots);
function classOf(groupId) {
  let cur = Number(groupId);
  const seen = new Set();
  while (cur && groups.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    const parent = Number(groups.get(cur).parentGroupID);
    if (capitalRoots.includes(parent)) return enName(groups.get(cur).name);
    cur = parent;
  }
  return "Capital";
}
const usedBy = new Map(components.map((c) => [c.id, 0]));
const ships = [];
for (const [id, t] of types) {
  if (t.published === false || !capitalGroups.has(Number(t.marketGroupID))) continue;
  const recipe = madeBy.get(id);
  if (!recipe) continue;
  const [bpId, mfg] = recipe;
  for (const m of mfg.materials) if (usedBy.has(Number(m.typeID))) usedBy.set(Number(m.typeID), usedBy.get(Number(m.typeID)) + 1);
  ships.push([id, bpId, Number(mfg.products[0].quantity) || 1, classOf(t.marketGroupID),
    mfg.materials.map((m) => [Number(m.typeID), Number(m.quantity)]).sort((a, b) => b[1] - a[1])]);
}
const hulls = ships.length;
if (hulls < 10) fail(`only ${hulls} capital hull recipes`);
if (!ships.some(([, , , cls]) => /dreadnought/i.test(cls))) fail("no dreadnoughts");
ships.sort((a, b) => a[3].localeCompare(b[3]) || enName(types.get(a[0]).name).localeCompare(enName(types.get(b[0]).name)));

const rows = components.map((c) => {
  const recipe = madeBy.get(c.id);
  if (!recipe) fail(`no manufacturing recipe for ${c.name}`);
  const [bpId, mfg] = recipe;
  const materials = mfg.materials.map((m) => [Number(m.typeID), Number(m.quantity)]).sort((a, b) => b[1] - a[1]);
  return [c.id, bpId, Number(mfg.products[0].quantity) || 1, usedBy.get(c.id), materials];
});

const names = {};
for (const [id, , , , mats] of [...rows, ...ships]) {
  names[id] = enName(types.get(id)?.name);
  for (const [m] of mats) names[m] = enName(types.get(m)?.name) ?? `Type ${m}`;
}

const body = `// GENERATED by scripts/gen-capital-data.mjs — do not edit by hand.
// Source: ${SOURCE_NOTE}
//
// The Build Calculator's capital components: EVE's "Standard Capital
// Ship Components", each as
//   [productTypeId, blueprintTypeId, productPerRun, capitalHullsUsingIt, [[materialTypeId, qty], …]]
// and every capital hull with a recipe, each as
//   [productTypeId, blueprintTypeId, productPerRun, class, [[materialTypeId, qty], …]]
// Material quantities are the blueprint's base (ME 0) per run.

export const CAPITAL_SOURCE = ${JSON.stringify(SOURCE_NOTE)};
export const CAPITAL_HULLS = ${hulls};
export const CAPITAL_COMPONENTS = ${JSON.stringify(rows)};
export const CAPITAL_SHIPS = ${JSON.stringify(ships)};
export const CAPITAL_NAMES = ${JSON.stringify(names)};
`;
writeFileSync(OUT_FILE, body);
console.log(`wrote ${rows.length} components (${hulls} capital hulls) to ${OUT_FILE}`);
