// React-free logic for the Abyssal roll simulator (RollSimulator.jsx).
// Unit-tested in simLogic.test.js, against fixtures and the real generated
// src/lib/mutaData.js.
//
// A mutaplasmid multiplies each stat it rolls by its own multiplier, drawn
// uniformly between the mutaplasmid's min and max (CCP's dynamic item
// attributes). That is all a roll is, so the simulator is exact about the
// stats. What a roll is *worth* is not modeled: the value shown is a ballpark
// read off MutaMarket's sampled real rolls (see valueBallpark).

import { MIN_ROLLS_FOR_ODDS } from "./abyssalLogic.js";

// Grades in the order a player meets them; anything new sorts after, by name.
const GRADE_ORDER = ["Decayed", "Gravid", "Unstable", "Radical", "Exigent"];

/** "Glorified Unstable Warp Scrambler Mutaplasmid" → { grade: "Unstable", glorified: true }. */
export function gradeOf(name) {
  const words = String(name ?? "").trim().split(/\s+/);
  const glorified = words[0] === "Glorified";
  return { grade: (glorified ? words[1] : words[0]) || "Other", glorified };
}

function gradeRank(name) {
  const { grade, glorified } = gradeOf(name);
  const i = GRADE_ORDER.indexOf(grade);
  return (i === -1 ? GRADE_ORDER.length : i) * 2 + (glorified ? 1 : 0);
}

/** The abyssal types the simulator can roll → [{ id, name }], by name. */
export function families(data) {
  return Object.keys(data.BASES)
    .map((id) => ({ id: Number(id), name: data.TYPES[id]?.[0] ?? `Type ${id}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The mutaplasmids that make one abyssal type → [{ id, name, attrs }], weakest grade first. */
export function mutasFor(data, typeId) {
  return data.MUTAS
    .filter((m) => m[2] === Number(typeId))
    .map(([id, name, , attrs]) => ({ id, name, attrs }))
    .sort((a, b) => gradeRank(a.name) - gradeRank(b.name) || a.name.localeCompare(b.name));
}

/** The base modules one abyssal type is rolled from → [{ id, name, metaGroup }], by name. */
export function basesFor(data, typeId) {
  return (data.BASES[typeId] ?? [])
    .map((id) => ({ id, name: data.TYPES[id]?.[0] ?? `Type ${id}`, metaGroup: data.TYPES[id]?.[1] ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The base a player most often rolls: a Tech II one when there is one, else the first. */
export function defaultBase(bases) {
  return bases.find((b) => b.metaGroup === "Tech II") ?? bases[0] ?? null;
}

// EVE stores some stats raw and its client converts them; the unit name says
// how. Without this a 10 s cycle reads "10,000" and a 30% resist "0.7".
const UNIT_DISPLAY = {
  milliseconds: (v) => v / 1000,
  "inverse absolute percent": (v) => (1 - v) * 100,
  "inversed modifier percent": (v) => (1 - v) * 100,
  "absolute percent": (v) => v * 100,
  "modifier percent": (v) => (v - 1) * 100,
};

/** A raw attribute value in the form the EVE client shows it. */
export function displayValue(v, unitName) {
  if (v == null || !Number.isFinite(v)) return null;
  const f = UNIT_DISPLAY[String(unitName ?? "").toLowerCase()];
  return f ? f(v) : v;
}

/**
 * Does a bigger multiplier make this stat better? For a positive value the
 * SDE's highIsGood says. Every negative one a mutaplasmid rolls is a strength
 * — a web's -60% velocity, a cap battery's -28% neut resistance, a siege
 * module's -50% repair duration — that grows as it grows more negative, so a
 * bigger multiplier is better whatever the flag says (the flag is set for the
 * positive uses of the same attribute). A zero base can't move.
 */
export function biggerIsBetter(highIsGood, base) {
  if (!Number.isFinite(base) || base === 0) return null;
  return base > 0 ? !!highIsGood : true;
}

/** Where a multiplier sits between its worst (0) and best (1) roll; null when it can't matter. */
export function multQuality(mult, min, max, bigger) {
  if (bigger == null || !(max > min)) return null;
  const q = (mult - min) / (max - min);
  const c = Math.min(1, Math.max(0, q));
  return bigger ? c : 1 - c;
}

/**
 * One roll of `muta` on base module `baseId` → { stats, quality, known }.
 * Each stat: { id, name, unit, mult, min, max, quality, base, value (both as
 * shown), baseRaw, valueRaw }. `rng` returns [0, 1) — injected for tests.
 */
export function rollModule(data, muta, baseId, rng = Math.random) {
  const vals = data.TYPES[baseId]?.[2] ?? {};
  const stats = muta.attrs.map(([id, min, max]) => {
    const [name, unitName, unit, highIsGood] = data.ATTRS[id] ?? [`Attribute ${id}`, "", "", 1];
    const baseRaw = Number.isFinite(vals[id]) ? vals[id] : null;
    const mult = min + (max - min) * rng();
    const valueRaw = baseRaw == null ? null : baseRaw * mult;
    const bigger = baseRaw == null ? null : biggerIsBetter(highIsGood, baseRaw);
    return {
      id, name, unit, mult, min, max,
      quality: multQuality(mult, min, max, bigger),
      better: bigger == null ? null : bigger ? "up" : "down",
      baseRaw, valueRaw, unitName,
      base: displayValue(baseRaw, unitName),
      value: displayValue(valueRaw, unitName),
    };
  });
  const qs = stats.map((s) => s.quality).filter((q) => q != null);
  return {
    stats,
    known: qs.length,
    quality: qs.length ? qs.reduce((a, q) => a + q, 0) / qs.length : null,
  };
}

/**
 * P(mean of n independent uniform(0,1) ≤ x): the Irwin–Hall CDF at n·x. Each
 * stat's quality is uniform, so this is exactly the share of rolls of this
 * mutaplasmid whose overall roll is no better than `x`.
 */
export function shareAtOrBelow(x, n) {
  if (!(n >= 1) || x == null || !Number.isFinite(x)) return null;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const s = n * x;
  let sum = 0;
  let binom = 1; // C(n, k)
  for (let k = 0; k <= Math.floor(s); k++) {
    sum += (k % 2 ? -1 : 1) * binom * Math.pow(s - k, n);
    binom = (binom * (n - k)) / (k + 1);
  }
  let fact = 1;
  for (let k = 2; k <= n; k++) fact *= k;
  return Math.min(1, Math.max(0, sum / fact));
}

/** The share of rolls this one beats (0..1), or null with nothing to judge. */
export function percentile(roll) {
  return roll?.quality == null ? null : shareAtOrBelow(roll.quality, roll.known);
}

/**
 * Roll tiers, weakest first, like loot rarity. `min` is the share of rolls a
 * roll must beat. A roll's percentile is uniform by construction, so each
 * tier's odds are exact: the gap to the next tier's `min`. A single stat's
 * quality is uniform too, so the same tiers grade a stat.
 */
export const TIERS = [
  { key: "brick", label: "Brick", min: 0 },
  { key: "meh", label: "Meh", min: 0.15 },
  { key: "decent", label: "Decent", min: 0.4 },
  { key: "great", label: "Great roll", min: 0.75 },
  { key: "god", label: "God roll", min: 0.95 },
].map((t, i, a) => ({ ...t, odds: Math.round(((a[i + 1]?.min ?? 1) - t.min) * 100) / 100 }));

/** The tier a share (0..1) falls in, or null when unknown. */
export function tierOf(pct) {
  if (pct == null || !Number.isFinite(pct)) return null;
  let t = TIERS[0];
  for (const x of TIERS) if (pct >= x.min) t = x;
  return t;
}

/** A word for a roll, banded on how many rolls it beats. Unknown stays unknown. */
export function verdict(pct) {
  const t = tierOf(pct);
  return t ? { text: t.label, tone: t.key } : { text: "—", tone: "unknown" };
}

/** How a stat moved from the unrolled module: its % change and whether that helps. */
export function statChange(s) {
  if (s?.value == null || s?.base == null || s.quality == null) return null;
  const pct = s.base === 0 ? null : (s.value - s.base) / Math.abs(s.base);
  const helps = s.better === "up" ? s.mult > 1 : s.mult < 1;
  const same = Math.abs(s.mult - 1) < 1e-9;
  return { pct, dir: same ? "same" : helps ? "better" : "worse" };
}

/**
 * A rough value for a simulated roll: MutaMarket's sampled real rolls of the
 * same base × mutaplasmid, read at the same rank. Null (never 0) with no
 * combo or under MIN_ROLLS_FOR_ODDS samples. Optimistic twice over: the
 * sample skews to rolls worth listing, and the rank weighs every stat equally
 * where buyers don't.
 */
export function valueBallpark(combo, pct) {
  const values = combo?.values;
  if (!Array.isArray(values) || values.length < MIN_ROLLS_FOR_ODDS || pct == null) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * Math.min(1, Math.max(0, pct));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** The roll API's combo for this base × mutaplasmid, or null. */
export function findCombo(combos, baseId, mutaId) {
  return (combos ?? []).find((c) => c.sourceId === Number(baseId) && c.mutaplasmidId === Number(mutaId)) ?? null;
}

/**
 * Rolls a run keeps in full (stats included, so they can be reopened, and
 * drawn on the roll strip). Older rolls keep only { n, pct, cost, value }, so
 * every total still covers the whole run.
 */
export const RUN_CAP = 500;

/** Append rolls to a run's log, slimming any that fall out of the last RUN_CAP. */
export function appendRolls(log, made, cap = RUN_CAP) {
  const next = [...log, ...made];
  const cut = next.length - cap;
  for (let i = Math.max(0, cut - made.length); i < cut; i++) {
    const r = next[i];
    if (r.stats) next[i] = { n: r.n, pct: r.pct, cost: r.cost, value: r.value, stats: null };
  }
  return next;
}

/**
 * A run, summed from its log of rolls ({ n, pct, cost, value }). Spend is a
 * number only when every roll had a known cost (a mix would understate it);
 * value sums the rolls with a ballpark and says how many had one; net needs
 * both for every roll. Counts are by tier key.
 */
export function summarizeRun(log = []) {
  const rolls = log.length;
  const costed = log.every((r) => r.cost != null);
  const valued = log.filter((r) => r.value != null);
  const pcts = log.map((r) => r.pct).filter((p) => p != null);
  const spent = costed ? log.reduce((a, r) => a + r.cost, 0) : null;
  const value = valued.length ? valued.reduce((a, r) => a + r.value, 0) : null;
  const counts = {};
  for (const r of log) { const t = tierOf(r.pct); if (t) counts[t.key] = (counts[t.key] ?? 0) + 1; }
  return {
    rolls, spent, value, valued: valued.length, counts,
    net: rolls && spent != null && valued.length === rolls ? value - spent : null,
    best: pcts.length ? Math.max(...pcts) : null,
    // The average share of rolls beaten. Fair dice average 50%.
    luck: pcts.length ? pcts.reduce((a, p) => a + p, 0) / pcts.length : null,
  };
}

/** Each tier with its exact odds, how many the run got and how many it "should" have. */
export function lootTable(log = []) {
  const known = log.filter((r) => r.pct != null).length;
  const { counts } = summarizeRun(log);
  return [...TIERS].reverse().map((t) => ({
    ...t,
    count: counts[t.key] ?? 0,
    share: known ? (counts[t.key] ?? 0) / known : 0,
    expected: t.odds * known,
  }));
}

/** The latest streak: the tier of the last roll and how many in a row; plus rolls since a Great or better. */
export function streaks(log = []) {
  const last = tierOf(log[log.length - 1]?.pct);
  let run = 0;
  for (let i = log.length - 1; i >= 0 && last && tierOf(log[i].pct)?.key === last.key; i--) run++;
  // Rolls since a Great or better; an unknown roll is neither, so it isn't counted.
  let dry = 0;
  for (let i = log.length - 1; i >= 0; i--) {
    const t = tierOf(log[i].pct);
    if (!t) continue;
    if (t.min >= 0.75) break;
    dry++;
  }
  return { tier: last, run, sinceGreat: dry };
}

/** Running net ISK after each roll, or null when any roll lacks a cost or a ballpark. */
export function netSeries(log = []) {
  if (!log.length || log.some((r) => r.cost == null || r.value == null)) return null;
  let net = 0;
  return log.map((r) => { net += r.value - r.cost; return { n: r.n, net }; });
}

// ── The "rolling" animation ────────────────────────────────────────────────
// Purely for show: the roll is decided before the animation starts. The stats
// spin, then lock one by one, then the verdict lands.

/** When each stat locks and when the verdict lands, in ms from the start. */
export function rollTimeline(nStats, { batch = false } = {}) {
  const start = batch ? 900 : 650; // a batch "rolls" a little longer
  const step = nStats > 1 ? Math.min(320, 1300 / (nStats - 1)) : 0;
  const locks = Array.from({ length: nStats }, (_, i) => Math.round(start + i * step));
  const reveal = (locks[locks.length - 1] ?? start) + 450;
  return { locks, reveal };
}

/** The flavor line shown while it rolls, by elapsed ms. */
export const ROLL_STAGES = ["Injecting mutaplasmid…", "Destabilizing the module…", "Reading new attributes…", "Appraising…"];
export function rollStage(elapsed, reveal) {
  const i = Math.floor((Math.max(0, elapsed) / Math.max(1, reveal)) * ROLL_STAGES.length);
  return ROLL_STAGES[Math.min(ROLL_STAGES.length - 1, i)];
}

/** A stat showing a random, not-yet-locked value (display only). */
export function scrambleStat(s, r) {
  if (s.quality == null || s.baseRaw == null) return s;
  const mult = s.min + (s.max - s.min) * r;
  const bigger = s.better === "up";
  const valueRaw = s.baseRaw * mult;
  return { ...s, mult, quality: bigger ? r : 1 - r, valueRaw, value: displayValue(valueRaw, s.unitName) };
}
