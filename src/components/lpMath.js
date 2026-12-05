// The LP Store tab's profit maths, React-free (0.110.0 — same split as
// markdownTokens.js out of MarkdownText.jsx, so it unit-tests in Node).
//
// Before this the maths lived twice in LpStore.jsx — once for the table, once
// for the cross-corp compare popup — and both copies had the same three fee
// mistakes. `adjustOffer` is now the one copy:
//
//   • Selling into a BUY order pays sales tax. The ISK/LP (BUY) column used to
//     apply none, overstating it by the whole tax.
//   • LISTING a sell order pays sales tax AND the broker fee. The SELL column
//     used to apply the tax only.
//   • The manufacturing-job fee applies to what you BUILD with — the materials
//     of a blueprint offer (`buildCost`) — and never to the tags or items the
//     LP store itself asks for. It used to be charged on all of them, for every
//     offer, built or not.
//
// And one rule that runs through all of it: a figure that depends on a price
// we don't have is null, not 0. The server (functions/api/lp/_offers.js) nulls
// what it can't cost; everything here passes that through, sorts it last, and
// never lets it win a "best offer" contest.

const DAY_MS = 24 * 60 * 60 * 1000;

/** A price we can use, or null — the client mirror of _offers.js's usablePrice. */
export function usable(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const pct = (v) => Math.max(0, Number(v) || 0) / 100;

/**
 * One offer's profit under the member's fees. `lpPrice` is ISK per LP (what
 * the LP cost them); the three rates are percentages. Returns the offer with
 * adjMaterialCost / revenueSell / revenueBuy / profitSell / profitBuy /
 * iskPerLpSell / iskPerLpBuy replaced — each null when a price it needs is
 * unknown.
 */
export function adjustOffer(o, { lpPrice = 0, salesTax = 0, brokerFee = 0, mfgTax = 0 } = {}) {
  const st = pct(salesTax);
  const bf = pct(brokerFee);
  const mt = pct(mfgTax);
  const lp = Math.max(0, Number(lpPrice) || 0);
  const quantity = Number(o.quantity) || 0;
  const lpCost = Number(o.lpCost) || 0;
  const iskCost = Number(o.iskCost) || 0;

  const inputCost = o.inputCost == null ? null : Number(o.inputCost);
  const materialCost = inputCost == null ? null : inputCost - iskCost;
  const adjMaterialCost = materialCost == null ? null : materialCost + (Number(o.buildCost) || 0) * mt;
  const totalCost = adjMaterialCost == null ? null : iskCost + adjMaterialCost + lpCost * lp;

  const sell = usable(o.productSell);
  const buy = usable(o.productBuy);
  const revenueSell = sell == null ? null : sell * quantity * (1 - st - bf);
  const revenueBuy = buy == null ? null : buy * quantity * (1 - st);
  const profitSell = revenueSell == null || totalCost == null ? null : revenueSell - totalCost;
  const profitBuy = revenueBuy == null || totalCost == null ? null : revenueBuy - totalCost;
  const perLp = (p) => (p == null || !(lpCost > 0) ? null : p / lpCost);

  return {
    ...o,
    adjMaterialCost,
    revenueSell,
    revenueBuy,
    profitSell,
    profitBuy,
    iskPerLpSell: perLp(profitSell),
    iskPerLpBuy: perLp(profitBuy),
  };
}

/** Is `a` a better offer than `b` by ISK/LP (sell)? An unknown never wins. */
export function isBetterOffer(a, b) {
  const av = a?.iskPerLpSell;
  const bv = b?.iskPerLpSell;
  if (av == null) return false;
  if (bv == null) return true;
  return av > bv;
}

/** Comparator: best ISK/LP (sell) first, unknowns last. */
export function byIskPerLpDesc(a, b) {
  const av = a?.iskPerLpSell;
  const bv = b?.iskPerLpSell;
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  return bv - av;
}

/**
 * The best offer per product, each tagged with how many offers it beat
 * (`offerCount`). Used by "group by item" and by Top Movers.
 */
export function bestOfferByType(offers) {
  const best = new Map();
  const count = new Map();
  for (const o of offers ?? []) {
    count.set(o.typeID, (count.get(o.typeID) ?? 0) + 1);
    const cur = best.get(o.typeID);
    if (!cur || isBetterOffer(o, cur)) best.set(o.typeID, o);
  }
  return [...best.values()].map((o) => ({ ...o, offerCount: count.get(o.typeID) ?? 1 }));
}

/** "pos" / "neg" / null — which colour a profit figure takes. Null is its own tone. */
export function profitTone(v) {
  if (v == null || !Number.isFinite(v)) return null;
  return v >= 0 ? "pos" : "neg";
}

/**
 * The average prices from the `days` CALENDAR days ending on `endDate`, oldest
 * first — what the 30D sparkline draws. The server keeps an item's last 30
 * history ROWS, and ESI leaves out days nothing traded, so for a thin item
 * those rows reach back months; drawn as-is under "30 days" they would not be
 * the last 30 days at all. A non-positive average is "no reading", never a
 * price, and is dropped. null without dates (nothing to window by).
 */
export function priceWindow(h, { days = 30, endDate } = {}) {
  if (!h || !Array.isArray(h.avg) || !Array.isArray(h.dates)) return null;
  const end = dayMs(endDate);
  if (end == null || !(days > 0)) return null;
  const start = end - (days - 1) * DAY_MS;
  const out = [];
  for (let i = 0; i < h.dates.length; i++) {
    const t = dayMs(h.dates[i]);
    const v = Number(h.avg[i]);
    if (t == null || t < start || t > end || !(v > 0)) continue;
    out.push({ t, v });
  }
  out.sort((a, b) => a.t - b.t);
  return out.map((p) => p.v);
}

/**
 * How long the bar behind an ISK/LP figure is: this offer's ISK/LP as a share
 * of the best one on screen, 0..1. null — no bar — when the offer couldn't be
 * priced, when it loses money, or when nothing on screen is profitable: a bar
 * is a length, and "unknown" and "negative" are not short lengths.
 */
export function iskPerLpShare(value, best) {
  const v = Number(value);
  const b = Number(best);
  if (value == null || !Number.isFinite(v) || v <= 0) return null;
  if (best == null || !Number.isFinite(b) || b <= 0) return null;
  return Math.min(1, v / b);
}

/** The best positive ISK/LP (sell) among `offers`, or null if none is. */
export function bestIskPerLp(offers) {
  let best = null;
  for (const o of offers ?? []) {
    const v = Number(o?.iskPerLpSell);
    if (o?.iskPerLpSell != null && Number.isFinite(v) && v > 0 && (best == null || v > best)) best = v;
  }
  return best;
}

/** The most recent day any loaded history reaches ('YYYY-MM-DD'), or null. */
export function latestHistoryDate(history) {
  let max = null;
  for (const h of Object.values(history ?? {})) {
    for (const d of h?.dates ?? []) {
      if (typeof d === "string" && (!max || d > max)) max = d;
    }
  }
  return max;
}

function dayMs(d) {
  const t = typeof d === "string" ? Date.parse(`${d}T00:00:00Z`) : NaN;
  return Number.isFinite(t) ? t : null;
}

/**
 * Average units traded per CALENDAR day over the `days` ending on `endDate`.
 *
 * ESI's history leaves out days with no trades, so the old "last 7 entries"
 * was the last 7 days that HAD trades — for a thin item, weeks — and the zero
 * days were then filtered out of what remained. An item that traded 7 times
 * in two months read as selling every day. Here a day with no entry counts as
 * zero, and the window is anchored on the newest day ESI has published for
 * anything (`latestHistoryDate`), not on the item's own last trade.
 *
 * null = no history loaded for it (or a pre-0.110.0 payload without dates);
 * 0 = history loaded and nothing traded in the window. They mean different
 * things and must not read alike.
 *
 * The window never runs past what THIS type's fetch could have seen
 * (0.110.1). A history fetched at `updatedAt` covers at most the day before
 * it; anchoring a 10-day-old copy on today's `endDate` counted the ten days
 * we never asked about as zero trades, so a type that sold every day read as
 * dead and dropped out of Top Movers. Days after the fetch are unknown, not
 * zero, so the window ends where the knowledge does.
 */
export function dailyVolume(h, { days, endDate } = {}) {
  if (!h || !Array.isArray(h.volume) || !Array.isArray(h.dates)) return null;
  let end = dayMs(endDate);
  if (end == null || !(days > 0)) return null;
  const fetchedAt = typeof h.updatedAt === "string" ? Date.parse(h.updatedAt) : NaN;
  if (Number.isFinite(fetchedAt)) {
    const coveredThrough = Math.floor(fetchedAt / DAY_MS) * DAY_MS - DAY_MS;
    if (coveredThrough < end) end = coveredThrough;
  }
  const start = end - (days - 1) * DAY_MS;
  let sum = 0;
  for (let i = 0; i < h.volume.length; i++) {
    const t = dayMs(h.dates[i]);
    if (t != null && t >= start && t <= end) sum += Number(h.volume[i]) || 0;
  }
  return sum / days;
}
