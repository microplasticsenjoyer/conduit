// React-free helpers for AbyssalAppraise.jsx (unit-tested in Node).

/** A rolled stat for display: up to 2 decimals, no trailing zeros, plus unit. */
export function fmtAttr(value, unit = "") {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  const s = n.toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) >= 100 ? 1 : 2 });
  if (!unit) return s;
  // "%" and the like sit against the number; words get a space.
  return /^[%x×]$/.test(unit) ? `${s}${unit}` : `${s} ${unit}`;
}

/** Change from the base module, signed, in the stat's own unit. Null if unknown. */
export function attrDelta(value, baseValue) {
  if (value == null || baseValue == null) return null;
  const d = Number(value) - Number(baseValue);
  return Number.isFinite(d) ? d : null;
}

/** The "vs base" cell: "+3.14 GJ", "-1.2 m", or "0" when it rounds away (never "-0"). */
export function fmtDelta(d, unit = "") {
  if (d == null) return "—";
  const shown = fmtAttr(d, unit);
  // Only a change that rounds to zero reads "0": "-0.4 GJ" is a real change.
  if (Number(fmtAttr(d).replace(/,/g, "")) === 0) return fmtAttr(0, unit);
  return d > 0 ? `+${shown}` : shown;
}

/** A contract MutaMarket saw that has since expired is not a listing. */
export function contractIsLive(contract, now = Date.now()) {
  if (!contract || contract.price == null) return false;
  if (!contract.expires) return true;
  const t = Date.parse(contract.expires);
  return !Number.isFinite(t) || t > now;
}

/** Roll quality (0..1) → a word and a tone. Null quality stays unknown, never "bad". */
export function qualityLabel(q) {
  if (q == null || !Number.isFinite(q)) return { text: "—", tone: "unknown" };
  const pct = Math.round(q * 100);
  // Banded on the shown number, so two stats reading "80%" never differ in color.
  if (pct >= 80) return { text: `${pct}%`, tone: "good" };
  if (pct >= 40) return { text: `${pct}%`, tone: "mid" };
  return { text: `${pct}%`, tone: "poor" };
}

/**
 * The average roll over the rolled (non-derived) stats that have a range.
 * → { quality|null, known, total } so a partial figure can say it is one.
 */
export function overallQuality(attributes = []) {
  const rolled = attributes.filter((a) => a && !a.derived);
  const qs = rolled.map((a) => a.quality).filter((q) => q != null && Number.isFinite(q));
  return {
    quality: qs.length ? qs.reduce((s, q) => s + q, 0) / qs.length : null,
    known: qs.length,
    total: rolled.length,
  };
}

// Below this many sampled rolls a share is noise, so it is shown as "few rolls".
export const MIN_ROLLS_FOR_ODDS = 5;

/** The "Beat the cost" cell: a share with a tone, or why there isn't one. */
export function rollVerdict(c) {
  if (!c || c.shareAboveCost == null) return { text: "—", tone: "unknown" };
  if (c.sampled < MIN_ROLLS_FOR_ODDS) return { text: `few rolls (${c.sampled})`, tone: "unknown" };
  const pct = Math.round(c.shareAboveCost * 100);
  return { text: `${pct}%`, tone: pct >= 50 ? "good" : pct >= 25 ? "mid" : "poor" };
}

// Mirrors the server's item-link rule (_mutamarket.js): only 13+ digit IDs are
// rolled items; shorter ones are pilots, corps, systems and stations.
const ABYSSAL_LINK_RE = /showinfo:\d{1,10}\/\/\d{13,20}(?!\d)/;

/** Does a paste hold at least one chat link to a unique (rolled) item? */
export function hasAbyssalLinks(text) {
  return ABYSSAL_LINK_RE.test(String(text ?? ""));
}

/**
 * Sum of the known estimates; how many priced modules had none (`unknown`) and
 * how many couldn't be priced at all (`failed`). Null total when none are known.
 */
export function sumEstimates(modules = []) {
  let total = null;
  let unknown = 0;
  let failed = 0;
  for (const m of modules) {
    if (!m) continue;
    if (m.error) failed += 1;
    else if (m.estimatedValue == null) unknown += 1;
    else total = (total ?? 0) + m.estimatedValue;
  }
  return { total, unknown, failed };
}

/** The in-paste panel's total line, saying what it leaves out. Null with nothing priced. */
export function fmtPasteTotal({ total, unknown, failed }, truncated, fmt) {
  if (total == null) return null;
  const parts = [`${fmt(total)} ISK`];
  if (unknown) parts.push(`${unknown} without an estimate`);
  if (failed) parts.push(`${failed} not priced`);
  if (truncated) parts.push("first 5 modules only");
  return parts.join(" · ");
}

/**
 * The tone of a "vs base" change: good when it moved the way the stat is
 * better (`better` is "up" or "down", from the type's roll range), poor when
 * it moved the other way. "neutral" with no direction or a change that rounds
 * to nothing.
 */
export function deltaTone(d, better, unit = "") {
  if (d == null || (better !== "up" && better !== "down")) return "neutral";
  if (fmtDelta(d, unit) === fmtAttr(0, unit)) return "neutral";
  return (d > 0) === (better === "up") ? "good" : "poor";
}

/**
 * How a priced module's roll paid off, against the recent rolls of the same
 * base module × mutaplasmid (`combos` is GET /api/abyssal/roll's answer for
 * its type). → null when the combo isn't in the sample, else
 * { cost, profit, beats, sampled, few, mutaplasmidName } (`sampled` counts the
 * other rolls, this module left out):
 *   profit  estimate − cost, null if either is unknown (never a 0 profit)
 *   beats   share of sampled rolls worth less than this one; null without an
 *           estimate, or under MIN_ROLLS_FOR_ODDS rolls (`few`)
 */
export function rollPayoff(m, combos) {
  if (!m || m.sourceTypeId == null || m.mutaplasmidId == null || !Array.isArray(combos)) return null;
  const c = combos.find((x) => x.sourceId === m.sourceTypeId && x.mutaplasmidId === m.mutaplasmidId);
  if (!c) return null;
  const est = m.estimatedValue;
  let values = Array.isArray(c.values) ? c.values : [];
  // The sample is MutaMarket's newest modules, so a module just priced (or
  // imported) is usually in it. The sample holds no item IDs, so drop one
  // entry equal to this estimate (in the sample's whole ISK): the module never
  // ranks against, or "beats", itself.
  if (est != null) {
    const own = values.indexOf(Math.round(est));
    if (own >= 0) values = [...values.slice(0, own), ...values.slice(own + 1)];
  }
  const few = values.length < MIN_ROLLS_FOR_ODDS;
  return {
    cost: c.cost ?? null,
    profit: est == null || c.cost == null ? null : est - c.cost,
    beats: est == null || few ? null : values.filter((v) => v < est).length / values.length,
    sampled: values.length,
    few,
    mutaplasmidName: c.mutaplasmidName ?? null,
  };
}
