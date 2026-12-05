// What a faction's LP is worth on the open market (0.175.0) — the LP Store's
// "Faction LP worth" strip, React-free so it unit-tests in Node.
//
// The question it answers: "if I buy (or earn) this faction's LP, what does a
// point turn into at Jita?" Not the best ISK/LP in the store — that is almost
// always a thin item whose one sell order is priced at whatever its lister
// hoped — but what the store's LIQUID offers convert a point into, so the
// figure is something a member could actually realize.
//
// How, per store:
//   1. Price every offer under the member's own taxes with LP free
//      (lpPrice 0, lpMath.js adjustOffer) — the gross worth of a point.
//   2. Keep the best offer per product, and the CANDIDATE_COUNT best of those
//      by ISK/LP (sell) that have something listed. Only these need history,
//      which keeps the fetches to a few rounds per store.
//   3. A candidate counts only if it is LIQUID over the last 30 calendar days
//      (tradeActivity): it traded on at least MIN_DAYS_TRADED of them, it
//      sells at least MIN_DAILY_UNITS units a day (0.175.1 — a 160M implant
//      selling once a day clears the ISK bar but is no market to sell into),
//      it averages at least MIN_DAILY_TURNOVER ISK of trades a day, and today's
//      sell price is no more than MAX_PRICE_PREMIUM above what it actually
//      traded at (a listing nobody is filling is not a price).
//   4. The worth is the MEDIAN ISK/LP of the TOP_LIQUID best liquid offers —
//      the middle of what a point realistically turns into, which one lucky
//      or stale listing can't drag. Sell (listing an order) and buy (dumping
//      into buy orders) are ranked separately.
//
// Unknown is never zero: an offer with no history yet is "unchecked", not
// illiquid, and a store with too few liquid offers to call has a null worth.

import { adjustOffer, bestOfferByType, byIskPerLpDesc, usable } from "./lpMath.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many of a store's best offers get their trade history checked. */
export const CANDIDATE_COUNT = 40;
/** How many of the best liquid offers the worth is the median of. */
export const TOP_LIQUID = 10;
/** Fewer liquid offers than this and the store is too thin to call. */
export const MIN_LIQUID = 3;
/** The liquidity bar (see the header). */
export const WINDOW_DAYS = 30;
export const MIN_DAYS_TRADED = 20;
export const MIN_DAILY_UNITS = 7;
export const MIN_DAILY_TURNOVER = 50_000_000;
export const MAX_PRICE_PREMIUM = 0.5;

function dayMs(d) {
  const t = typeof d === "string" ? Date.parse(`${d}T00:00:00Z`) : NaN;
  return Number.isFinite(t) ? t : null;
}

/**
 * Trading over the `days` CALENDAR days ending on `endDate`:
 * `{ daysTraded, dailyVolume, avgPrice }`. `avgPrice` is volume-weighted (null
 * if nothing traded). The window never runs past what this type's fetch could
 * have seen (`updatedAt`) — the same rule as lpMath.js dailyVolume, since days
 * after a stale copy was fetched are unknown, not quiet. null without history.
 */
export function tradeActivity(h, { days = WINDOW_DAYS, endDate } = {}) {
  if (!h || !Array.isArray(h.volume) || !Array.isArray(h.dates)) return null;
  let end = dayMs(endDate);
  if (end == null || !(days > 0)) return null;
  const fetchedAt = typeof h.updatedAt === "string" ? Date.parse(h.updatedAt) : NaN;
  if (Number.isFinite(fetchedAt)) {
    const coveredThrough = Math.floor(fetchedAt / DAY_MS) * DAY_MS - DAY_MS;
    if (coveredThrough < end) end = coveredThrough;
  }
  const start = end - (days - 1) * DAY_MS;
  const traded = new Set();
  let units = 0;
  let value = 0;
  for (let i = 0; i < h.dates.length; i++) {
    const t = dayMs(h.dates[i]);
    if (t == null || t < start || t > end) continue;
    const vol = Number(h.volume[i]) || 0;
    if (vol <= 0) continue;
    traded.add(t);
    units += vol;
    const avg = Number(h.avg?.[i]);
    if (avg > 0) value += avg * vol;
  }
  return {
    daysTraded: traded.size,
    dailyVolume: units / days,
    avgPrice: units > 0 && value > 0 ? value / units : null,
  };
}

/**
 * Why an offer does or doesn't count: "liquid", or the first bar it fails —
 * "unchecked" (no history yet), "rarely" (too few days traded), "slow" (too
 * few units sold a day), "small" (too little ISK changes hands), "spiked"
 * (listed far above what it trades at).
 */
export function liquidity(o, activity) {
  if (!activity) return "unchecked";
  if (activity.daysTraded < MIN_DAYS_TRADED) return "rarely";
  if (!(activity.dailyVolume >= MIN_DAILY_UNITS)) return "slow";
  const price = activity.avgPrice;
  if (price == null || activity.dailyVolume * price < MIN_DAILY_TURNOVER) return "small";
  const sell = usable(o.productSell);
  if (sell != null && sell > price * (1 + MAX_PRICE_PREMIUM)) return "spiked";
  return "liquid";
}

/** The median of a list of numbers, or null for an empty one. */
export function median(values) {
  const v = (values ?? []).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * The offers worth checking: priced under the member's taxes with LP free,
 * the best offer per product, then the `count` best by ISK/LP (sell) that are
 * profitable and have something listed to compare against.
 */
export function worthCandidates(offers, fees = {}, count = CANDIDATE_COUNT) {
  const gross = { ...fees, lpPrice: 0 };
  return bestOfferByType((offers ?? []).map((o) => adjustOffer(o, gross)))
    .filter((o) => o.iskPerLpSell != null && o.iskPerLpSell > 0 && usable(o.productSell) != null)
    .sort(byIskPerLpDesc)
    .slice(0, count);
}

/**
 * One store's worth. Returns:
 *   sell / buy      — median ISK/LP of the best TOP_LIQUID liquid offers, by
 *                     listing (sell) or into buy orders (buy); null when fewer
 *                     than MIN_LIQUID are liquid, or while a candidate that
 *                     could still rank among them is waiting on its history
 *                     (a figure from the 21st–30th best is not "the 10 best")
 *   best            — the best liquid offer (by sell), or null
 *   liquidCount     — liquid offers among the candidates
 *   checked/pending — candidates with history / still waiting for it
 *   failed          — candidates whose history read failed (`failed` set):
 *                     left out, not counted as illiquid, and said so
 *   lpPerDay        — LP a day the market absorbs across the offers the sell
 *                     figure is drawn from (units a day ÷ units per offer × LP)
 *   used            — those offers, best first
 */
export function factionWorth(offers, history, { fees, endDate, failed } = {}) {
  const candidates = worthCandidates(offers, fees);
  let pending = 0;
  let failedCount = 0;
  let waiting = false; // a pending candidate ranks above the TOP_LIQUID'th liquid one
  const liquid = [];
  for (const o of candidates) {
    const activity = tradeActivity(history?.[o.typeID], { endDate });
    if (!activity) {
      if (failed?.has(o.typeID)) failedCount++;
      else {
        pending++;
        if (liquid.length < TOP_LIQUID) waiting = true;
      }
      continue;
    }
    if (liquidity(o, activity) === "liquid") liquid.push({ ...o, activity });
  }
  const used = liquid.slice(0, TOP_LIQUID);
  const enough = liquid.length >= MIN_LIQUID && !waiting;
  const buyRanked = liquid
    .filter((o) => o.iskPerLpBuy != null && o.iskPerLpBuy > 0)
    .sort((a, b) => b.iskPerLpBuy - a.iskPerLpBuy)
    .slice(0, TOP_LIQUID);
  let lpPerDay = 0;
  for (const o of used) {
    const q = Number(o.quantity) || 0;
    if (q > 0) lpPerDay += (o.activity.dailyVolume / q) * (Number(o.lpCost) || 0);
  }
  return {
    sell: enough ? median(used.map((o) => o.iskPerLpSell)) : null,
    buy: enough && buyRanked.length >= MIN_LIQUID ? median(buyRanked.map((o) => o.iskPerLpBuy)) : null,
    best: waiting ? null : liquid[0] ?? null,
    liquidCount: liquid.length,
    checked: candidates.length - pending - failedCount,
    pending,
    waiting,
    failed: failedCount,
    candidates: candidates.length,
    lpPerDay: enough ? lpPerDay : null,
    used,
  };
}

/**
 * What buying LP at `lpPrice` nets against a worth of `worth` ISK/LP:
 * `{ margin, ratio, tone }` — ISK per LP, the return on the LP bought, and
 * "good" (≥ GOOD_RETURN), "thin" (above break-even, below that) or "loss".
 * null when either figure is unknown or no buy price was given.
 */
export const GOOD_RETURN = 0.1;
export function lpVerdict(worth, lpPrice) {
  const w = Number(worth);
  const p = Number(lpPrice);
  if (worth == null || !Number.isFinite(w) || !(p > 0)) return null;
  const margin = w - p;
  const ratio = margin / p;
  return { margin, ratio, tone: ratio >= GOOD_RETURN ? "good" : margin >= 0 ? "thin" : "loss" };
}

/** The most LP you can pay and still make `ret` (0.1 = 10%) on a worth. */
export function maxLpPrice(worth, ret = GOOD_RETURN) {
  const w = Number(worth);
  if (worth == null || !Number.isFinite(w) || w <= 0) return null;
  return w / (1 + ret);
}
