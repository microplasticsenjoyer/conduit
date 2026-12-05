// "I have X LP" — the LP Store's spend planner (0.175.0), React-free.
//
// Given the LP a member holds and how many days they'll take to sell, split
// the LP across the store's LIQUID offers (lpFactionWorth.js liquidity), best
// ISK/LP first, without planning to sell more of any item than its market
// takes in that time. A member is never the whole market: the cap is
// MARKET_SHARE of the item's 30-day average units a day, times the days —
// and never more units than are listed at Jita right now (`sellVolume`):
// doubling an item's supply undercuts its price, whatever it sold last month.
//
// Offers come in already priced by lpMath.js adjustOffer (with the member's
// fees) and carrying `activity` (tradeActivity) and `liquidity`. An offer we
// can't price, or that isn't liquid, is never planned.

/** The share of an item's daily trade a member can expect to fill. */
export const MARKET_SHARE = 0.25;

/**
 * Returns `{ lines, lpUsed, lpLeft, iskIn, iskOut, profit, iskPerLp }`:
 *   lines  — `{ offer, redemptions, units, lp, iskIn, iskOut, days, cappedBy }`,
 *            best first; cappedBy = "lp" | "sales" | "stock"
 *   iskIn  — ISK the store and the inputs cost (not the LP)
 *   iskOut — what the products sell for on your own sell orders, after fees
 *   profit — iskOut − iskIn, and iskPerLp = profit ÷ lpUsed (null if none used)
 *   lpLeft — LP not planned; `leftReason` says why: "market" (the liquid
 *            markets can't take more in time) or "small" (less LP than any
 *            remaining liquid offer costs; `cheapestLp` is the cheapest)
 */
export function planLpSpend(offers, { lp, days = 7, share = MARKET_SHARE } = {}) {
  let left = Math.max(0, Math.floor(Number(lp) || 0));
  const span = Math.max(1, Number(days) || 1);
  const ranked = (offers ?? [])
    .filter((o) =>
      o.liquidity === "liquid" &&
      o.activity?.dailyVolume > 0 &&
      Number(o.lpCost) > 0 &&
      Number(o.quantity) > 0 &&
      o.revenueSell != null &&
      o.adjMaterialCost != null &&
      o.iskPerLpGross != null && o.iskPerLpGross > 0)
    .sort((a, b) => b.iskPerLpGross - a.iskPerLpGross);

  const lines = [];
  const seen = new Set();
  for (const o of ranked) {
    if (left <= 0) break;
    if (seen.has(o.typeID)) continue; // one offer per product: they share one market
    const lpCost = Number(o.lpCost);
    const qty = Number(o.quantity);
    const bySales = Math.floor(o.activity.dailyVolume * share * span);
    // Unknown stock (null) is not zero: only the sales cap applies then.
    const stock = o.sellVolume == null ? null : Math.max(0, Math.floor(Number(o.sellVolume) || 0));
    const sellable = stock == null ? bySales : Math.min(bySales, stock);
    const byMarket = Math.floor(sellable / qty);
    const byLp = Math.floor(left / lpCost);
    const redemptions = Math.min(byMarket, byLp);
    // Too dear for the LP left: a cheaper offer for the same product may fit,
    // so the product is only taken once it gets a line.
    if (redemptions <= 0) continue;
    seen.add(o.typeID);
    const iskIn = redemptions * ((Number(o.iskCost) || 0) + o.adjMaterialCost);
    const iskOut = redemptions * o.revenueSell;
    const units = redemptions * qty;
    lines.push({
      offer: o,
      // What stopped this line: your LP, the item's sales, or Jita's stock.
      cappedBy: byLp <= byMarket ? "lp" : stock != null && stock < bySales ? "stock" : "sales",
      redemptions,
      units,
      lp: redemptions * lpCost,
      iskIn,
      iskOut,
      days: units / (o.activity.dailyVolume * share),
    });
    left -= redemptions * lpCost;
  }

  // Why LP is left over: "small" — less than any unplanned liquid offer
  // costs; "market" — an offer it could afford had no more room to sell.
  let leftReason = null;
  let cheapestLp = null;
  if (left > 0) {
    const open = ranked.filter((o) => !seen.has(o.typeID));
    for (const o of ranked) {
      const c = Number(o.lpCost);
      if (cheapestLp == null || c < cheapestLp) cheapestLp = c;
    }
    leftReason = open.some((o) => Number(o.lpCost) <= left) || lines.some((l) => Number(l.offer.lpCost) <= left)
      ? "market"
      : "small";
  }

  const lpUsed = lines.reduce((s, l) => s + l.lp, 0);
  const iskIn = lines.reduce((s, l) => s + l.iskIn, 0);
  const iskOut = lines.reduce((s, l) => s + l.iskOut, 0);
  const profit = iskOut - iskIn;
  return {
    lines,
    lpUsed,
    lpLeft: left,
    leftReason,
    cheapestLp,
    liquidCount: ranked.length,
    iskIn,
    iskOut,
    profit,
    iskPerLp: lpUsed > 0 ? profit / lpUsed : null,
  };
}

/** Every input the plan needs, summed by name, as a multibuy paste. */
export function planMultibuy(lines) {
  const totals = new Map();
  for (const l of lines ?? []) {
    for (const i of l.offer.inputs ?? []) {
      totals.set(i.name, (totals.get(i.name) ?? 0) + i.quantity * l.redemptions);
    }
  }
  return [...totals.entries()].map(([name, q]) => `${q} ${name}`).join("\n");
}
