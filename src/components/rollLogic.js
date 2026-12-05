import { MIN_ROLLS_FOR_ODDS } from "./abyssalLogic.js";
// React-free logic for Should I roll? (RollCalculator.jsx): filters, sorting,
// the shared log scale of the range column, and the detail histogram.
// Unit-tested in rollLogic.test.js.

/** "Unstable Warp Scrambler Mutaplasmid" → "Unstable". The grade is the first word. */
export function mutaGrade(name) {
  const w = String(name ?? "").trim().split(/\s+/)[0];
  return w || "Other";
}

/** A base module's family for the filter: its meta group, or "Other". */
export function metaFamily(metaGroup) {
  return metaGroup || "Other";
}

/** The distinct values of `fn` over combos, most common first (ties by name). */
export function facetValues(combos, fn) {
  const counts = new Map();
  for (const c of combos) counts.set(fn(c), (counts.get(fn(c)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
}

/** Typical result minus cost. Null when either is unknown — never a 0 profit. */
export function typicalProfit(c) {
  return c?.cost == null || c?.median == null ? null : c.median - c.cost;
}

/**
 * Average result minus cost: what each roll returns over many rolls. Null when
 * either is unknown. Rare jackpots pull it above typicalProfit.
 */
export function averageProfit(c) {
  return c?.cost == null || c?.mean == null ? null : c.mean - c.cost;
}

/**
 * Keep combos whose grade and family aren't hidden and, with `hideFew`, that
 * have at least `minRolls` rolls.
 */
export function filterCombos(combos, { hiddenGrades = new Set(), hiddenFamilies = new Set(), hideFew = false, minRolls = 5 } = {}) {
  return combos.filter((c) =>
    !hiddenGrades.has(mutaGrade(c.mutaplasmidName))
    && !hiddenFamilies.has(metaFamily(c.metaGroup))
    && (!hideFew || c.sampled >= minRolls));
}

const enough = (c) => (c.sampled ?? 0) >= MIN_ROLLS_FOR_ODDS;

export const SORT_KEYS = {
  base: (c) => c.sourceName,
  muta: (c) => c.mutaplasmidName,
  cost: (c) => c.cost,
  rolls: (c) => c.sampled,
  typical: (c) => c.median,
  // Below MIN_ROLLS_FOR_ODDS the table says "few rolls", so a sort never
  // ranks one lucky roll above a well-sampled combo: those sort as unknown.
  odds: (c) => (enough(c) ? c.shareAboveCost : null),
  profit: (c) => (enough(c) ? typicalProfit(c) : null),
  avg: (c) => (enough(c) ? averageProfit(c) : null),
};

/** A column's first direction: names A→Z, figures biggest first. */
export function defaultDir(key) {
  return key === "base" || key === "muta" ? "asc" : "desc";
}

/** Sort by a SORT_KEYS key; unknown (null) values always last, whichever way. */
export function sortCombos(combos, key, dir = "desc") {
  const get = Object.hasOwn(SORT_KEYS, key) ? SORT_KEYS[key] : SORT_KEYS.rolls;
  const sign = dir === "asc" ? 1 : -1;
  return [...combos].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === "string") return sign * va.localeCompare(vb);
    return sign * (va - vb);
  });
}

/**
 * One log scale for every row's range bar, so rows compare by eye.
 * → { lo, hi } in ISK spanning p10..best and every cost; null with no data.
 */
export function rangeDomain(combos) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of combos) {
    for (const v of [c.p10 ?? c.low, c.best, c.cost]) {
      if (v != null && v > 0) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (lo === hi) return { lo: lo / 2, hi: hi * 2 };
  return { lo, hi };
}

/** ISK → 0..1 along a log domain (clamped). Null for an unknown or non-positive value. */
export function logPos(v, domain) {
  if (v == null || !(v > 0) || !domain) return null;
  const t = (Math.log(v) - Math.log(domain.lo)) / (Math.log(domain.hi) - Math.log(domain.lo));
  return Math.min(1, Math.max(0, t));
}

/**
 * The detail chart's bins: `bins` log-spaced buckets between the smallest and
 * largest result, with the roll's cost added as an edge so no bar straddles
 * it — each bar is wholly above or below what the roll cost.
 * → [{ lo, hi, count, above }]  (`above` null when the cost is unknown)
 */
export function histogram(values, cost, bins = 14) {
  const vs = (values ?? []).filter((v) => v > 0);
  if (!vs.length) return [];
  const min = Math.min(...vs);
  const max = Math.max(...vs);
  let edges;
  if (min === max) edges = [min * 0.9, max * 1.1];
  else {
    const a = Math.log(min);
    const b = Math.log(max);
    edges = Array.from({ length: bins + 1 }, (_, i) => Math.exp(a + ((b - a) * i) / bins));
    edges[0] = min;
    edges[bins] = max;
  }
  if (cost != null && cost > edges[0] && cost < edges[edges.length - 1]) {
    // Never drop the outer edges: they bound every roll.
    const n = edges.length;
    edges = [...edges.filter((e, i) => i === 0 || i === n - 1 || Math.abs(e - cost) / cost > 0.02), cost].sort((x, y) => x - y);
  }
  const out = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i];
    const hi = edges[i + 1];
    const last = i === edges.length - 2;
    const count = vs.filter((v) => v >= lo && (last ? v <= hi : v < hi)).length;
    out.push({ lo, hi, count, above: cost == null ? null : lo >= cost });
  }
  return out;
}

/** Share of results strictly above `threshold`; null with no results or no threshold. */
export function shareAbove(values, threshold) {
  if (threshold == null || !values?.length) return null;
  return values.filter((v) => v > threshold).length / values.length;
}

// ── The module picker ───────────────────────────────────────────────────────

// Families for the picker's groups, first match wins, in this order. Tackle
// leads: scrams, disruptors and webs are what the corp rolls most.
const FAMILIES = [
  ["Tackle", /scrambler|disruptor|webifier|grappler/i],
  ["Propulsion", /afterburner|microwarpdrive/i],
  ["Shield", /shield/i],
  ["Armor", /armor|plate/i],
  ["Capacitor", /capacitor|cap battery|neutralizer|nosferatu|energy/i],
  ["Damage", /damage|heat sink|gyrostabilizer|magnetic|ballistic|entropic|tracking/i],
];
export const FAMILY_ORDER = [...FAMILIES.map(([f]) => f), "Other"];

/** "Abyssal Warp Scrambler" → "Tackle". Anything unmatched is "Other". */
export function moduleFamily(name) {
  const s = String(name ?? "");
  for (const [family, re] of FAMILIES) if (re.test(s)) return family;
  return "Other";
}

/** "Abyssal Warp Scrambler" → "Warp Scrambler": the word every option shares adds nothing. */
export function shortTypeName(name) {
  return String(name ?? "").replace(/^Abyssal\s+/i, "") || String(name ?? "");
}

/**
 * The picker's option groups: types whose name has every word of `query`
 * (any order, any case), grouped by family in FAMILY_ORDER, by name within.
 * The `keep` type stays in even when the search hides it, so the select can
 * still show what is picked. → [{ family, types: [{ id, name }] }]
 */
export function groupTypes(types, query = "", keep = null) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const t of types ?? []) {
    const name = String(t.name ?? "").toLowerCase();
    const hit = words.every((w) => name.includes(w));
    if (!hit && String(t.id) !== String(keep ?? "")) continue;
    const f = moduleFamily(t.name);
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(t);
  }
  return FAMILY_ORDER.filter((f) => groups.has(f)).map((f) => ({
    family: f,
    types: groups.get(f).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

// One-tap picks for the modules members roll most, matched by name so a
// renamed or missing type simply drops its button.
const QUICK_PICKS = [
  ["Scram", /^Abyssal Warp Scrambler$/i],
  ["Disruptor", /^Abyssal Warp Disruptor$/i],
  ["Web", /^Abyssal Stasis Webifier$/i],
];

/** → [{ label, id }] for the quick picks that exist in `types`. */
export function quickPicks(types) {
  const out = [];
  for (const [label, re] of QUICK_PICKS) {
    const t = (types ?? []).find((x) => re.test(String(x.name ?? "")));
    if (t) out.push({ label, id: t.id });
  }
  return out;
}
