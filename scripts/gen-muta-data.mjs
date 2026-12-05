// Generator for the Abyssal roll simulator's data (0.170.0).
//
// Emits:
//   src/lib/mutaData.js — every published mutaplasmid with the stat ranges it
//   rolls (CCP's dynamic item attributes: each stat is multiplied by a value
//   drawn between min and max), which base modules it applies to and the
//   abyssal type each becomes, plus those base modules' unrolled values for
//   the stats a mutaplasmid touches, and each stat's name, unit and direction.
//
// Reads the same sde.dat Fleet Comp's fit engine ships (@eveshipfit/sde, a
// FlatBuffer; schema in its specs/eve.fbs), so no SDE download is needed and
// the simulator moves when that pinned package moves. Usage:
//   node scripts/gen-muta-data.mjs
// then commit src/lib/mutaData.js. It hard-fails on a shape it doesn't expect
// (too few mutaplasmids, no Warp Scrambler II among the scram mutaplasmids'
// bases, a stat with no name), so a reshaped file stops the run instead of
// producing a module that looks fine and is quietly wrong.

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SDE_FILE = process.env.SDE_FILE ?? join(ROOT, "node_modules", "@eveshipfit", "sde", "dist", "sde.dat");
const OUT_FILE = join(ROOT, "src", "lib", "mutaData.js");
const SDE_VERSION = JSON.parse(readFileSync(join(ROOT, "node_modules", "@eveshipfit", "sde", "package.json"), "utf8")).version;

// ── FlatBuffer primitives (see src/lib/sdeSkills.js for the same three) ─────
const u8 = new Uint8Array(readFileSync(SDE_FILE));
const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
if (String.fromCharCode(u8[4], u8[5], u8[6], u8[7]) !== "ESF1") throw new Error("Not an EVEShip.fit SDE file");
const u32 = (p) => dv.getUint32(p, true);
const field = (t, i) => {
  const vt = t - dv.getInt32(t, true);
  const slot = 4 + 2 * i;
  if (slot >= dv.getUint16(vt, true)) return 0;
  const off = dv.getUint16(vt + slot, true);
  return off ? t + off : 0;
};
const i32 = (t, i, d = 0) => { const p = field(t, i); return p ? dv.getInt32(p, true) : d; };
const f32 = (t, i, d = null) => { const p = field(t, i); return p ? dv.getFloat32(p, true) : d; };
const bool = (t, i) => { const p = field(t, i); return p ? u8[p] === 1 : false; };
const str = (t, i) => {
  const p = field(t, i);
  if (!p) return null;
  const s = p + u32(p);
  return new TextDecoder().decode(u8.subarray(s + 4, s + 4 + u32(s)));
};
// A vector field → [start of element 0, count].
const vec = (t, i) => {
  const p = field(t, i);
  if (!p) return [0, 0];
  const v = p + u32(p);
  return [v + 4, u32(v)];
};
const tables = (t, i) => {
  const [s, n] = vec(t, i);
  const out = [];
  for (let k = 0; k < n; k++) { const slot = s + 4 * k; out.push(slot + u32(slot)); }
  return out;
};

const root = u32(0);
// Field indexes from eve.fbs, in declaration order.
const SDE = { build: 0, types: 1, dogmaAttributes: 4, mutaplasmids: 6, metaGroups: 9, units: 10 };

const types = new Map();
for (const t of tables(root, SDE.types)) {
  const attrs = new Map();
  const [s, n] = vec(t, 13);
  for (let k = 0; k < n; k++) attrs.set(dv.getInt32(s + 8 * k, true), dv.getFloat32(s + 8 * k + 4, true));
  types.set(i32(t, 0), { name: str(t, 1), published: bool(t, 4), metaGroup: i32(t, 7), attrs });
}
const units = new Map();
for (const t of tables(root, SDE.units)) units.set(i32(t, 0), { name: str(t, 1), display: str(t, 2) ?? "" });
const metaGroups = new Map();
for (const t of tables(root, SDE.metaGroups)) metaGroups.set(i32(t, 0), str(t, 1));
const dogmaAttrs = new Map();
for (const t of tables(root, SDE.dogmaAttributes)) {
  dogmaAttrs.set(i32(t, 0), {
    name: str(t, 1),
    display: str(t, 2),
    def: f32(t, 3, 0),
    highIsGood: bool(t, 4),
    unit: i32(t, 7),
  });
}

// float32 → the shortest decimal that reads back as the same float32, so
// 1.2000000476837158 is written 1.2.
const tidy = (x) => {
  for (let d = 1; d <= 9; d++) {
    const s = Number(x.toPrecision(d));
    if (Math.fround(s) === Math.fround(x)) return s;
  }
  return x;
};

const mutas = [];
const usedAttrs = new Set();
const baseAttrs = new Map(); // base type id → Set of attr ids it needs
const resulting = new Set();
for (const t of tables(root, SDE.mutaplasmids)) {
  const id = i32(t, 0);
  const type = types.get(id);
  if (!type?.published) continue;
  const attrs = [];
  const [s, n] = vec(t, 1);
  for (let k = 0; k < n; k++) {
    const p = s + 12 * k;
    const a = dv.getInt32(p, true);
    // One mutaplasmid (Siege Module, repair duration) lists its limits the
    // other way round; a uniform draw doesn't care, so store them low → high.
    const x = tidy(dv.getFloat32(p + 4, true));
    const y = tidy(dv.getFloat32(p + 8, true));
    const min = Math.min(x, y);
    const max = Math.max(x, y);
    if (min === max) continue; // a fixed stat isn't a roll
    attrs.push([a, min, max]);
    usedAttrs.add(a);
  }
  const maps = [];
  for (const m of tables(t, 2)) {
    const to = i32(m, 1);
    const [ms, mn] = vec(m, 0);
    const from = [];
    for (let k = 0; k < mn; k++) {
      const b = dv.getInt32(ms + 4 * k, true);
      if (types.get(b)?.published) from.push(b);
    }
    if (!from.length || !types.get(to)) continue;
    from.sort((a, b) => a - b);
    maps.push({ to, from });
    resulting.add(to);
    for (const b of from) {
      if (!baseAttrs.has(b)) baseAttrs.set(b, new Set());
      for (const [a] of attrs) baseAttrs.get(b).add(a);
    }
  }
  if (!attrs.length || !maps.length) continue;
  mutas.push({ id, name: type.name, attrs, maps });
}
mutas.sort((a, b) => a.name.localeCompare(b.name));

// ── Sanity checks ───────────────────────────────────────────────────────────
if (mutas.length < 60) throw new Error(`Only ${mutas.length} mutaplasmids — truncated or reshaped sde.dat?`);
const scramII = [...types].find(([, t]) => t.name === "Warp Scrambler II")?.[0];
if (!mutas.some((m) => /^Unstable Warp Scrambler/.test(m.name) && m.maps.some((x) => x.from.includes(scramII)))) throw new Error("No scram mutaplasmid applies to Warp Scrambler II");
for (const a of usedAttrs) {
  const d = dogmaAttrs.get(a);
  if (!d || !(d.display || d.name)) throw new Error(`Attribute ${a} has no name`);
}

// ── Emit ────────────────────────────────────────────────────────────────────
const ATTRS = {};
for (const a of [...usedAttrs].sort((x, y) => x - y)) {
  const d = dogmaAttrs.get(a);
  const u = units.get(d.unit) ?? { name: "", display: "" };
  ATTRS[a] = [d.display || d.name, u.name, u.display, d.highIsGood ? 1 : 0];
}
const TYPES = {};
for (const id of [...new Set([...baseAttrs.keys(), ...resulting])].sort((a, b) => a - b)) {
  const t = types.get(id);
  const vals = {};
  for (const a of [...(baseAttrs.get(id) ?? [])].sort((x, y) => x - y)) {
    vals[a] = tidy(t.attrs.has(a) ? t.attrs.get(a) : dogmaAttrs.get(a).def);
  }
  TYPES[id] = baseAttrs.has(id) ? [t.name, metaGroups.get(t.metaGroup) ?? null, vals] : [t.name];
}
// Every mutaplasmid so far makes one abyssal type, and every mutaplasmid of a
// type takes the same base modules, so the base list is stored once per type.
// A future SDE that breaks either needs a format change, not a quiet merge.
const BASES = {};
for (const m of mutas) {
  if (m.maps.length !== 1) throw new Error(`${m.name} makes ${m.maps.length} abyssal types`);
  const { to, from } = m.maps[0];
  if (BASES[to] && BASES[to].join() !== from.join()) throw new Error(`${m.name} takes different bases than another ${TYPES[to][0]} mutaplasmid`);
  BASES[to] = from;
}
const MUTAS = mutas.map((m) => [m.id, m.name, m.maps[0].to, m.attrs]);

const out = `// GENERATED by scripts/gen-muta-data.mjs from @eveshipfit/sde ${SDE_VERSION} — do not edit.
// The Abyssal roll simulator's data: see docs/features/appraise.md.
//
// ATTRS:  { attrId: [name, unitName, unitDisplay, highIsGood (1|0)] }
// TYPES:  { typeId: [name, metaGroup, { attrId: unrolled value }] } for a base
//         module; [name] for an abyssal (resulting) type
// BASES:  { abyssal type id: [base module ids] }
// MUTAS:  [[id, name, abyssal type id, [[attrId, min, max]]]] — each rolled
//         stat is the base value times a multiplier drawn uniformly between
//         min and max.

export const GENERATED_AT = ${JSON.stringify(new Date().toISOString())};
export const SDE_BUILD = ${i32(root, SDE.build)};
export const ATTRS = ${JSON.stringify(ATTRS)};
export const TYPES = ${JSON.stringify(TYPES)};
export const BASES = ${JSON.stringify(BASES)};
export const MUTAS = ${JSON.stringify(MUTAS)};
`;
writeFileSync(OUT_FILE, out);
console.log(`${MUTAS.length} mutaplasmids, ${Object.keys(TYPES).length} types, ${usedAttrs.size} stats → ${OUT_FILE} (${(out.length / 1024).toFixed(1)} KB)`);
