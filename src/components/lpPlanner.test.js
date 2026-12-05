import { describe, it, expect } from "vitest";
import { planLpSpend, planMultibuy, MARKET_SHARE } from "./lpPlanner.js";

function offer(typeID, { perLp, lpCost = 1000, qty = 1, perDay = 100, liquidity = "liquid", iskCost = 0, inputs = [] }) {
  const revenueSell = perLp * lpCost + iskCost;
  return {
    typeID, name: `Item ${typeID}`, lpCost, quantity: qty, iskCost, adjMaterialCost: 0,
    revenueSell, iskPerLpGross: perLp, liquidity, inputs,
    activity: { dailyVolume: perDay, daysTraded: 30, avgPrice: revenueSell / qty },
  };
}

describe("planLpSpend", () => {
  it("fills the best liquid item first, capped by what its market takes", () => {
    const offers = [offer(1, { perLp: 1000, perDay: 4 }), offer(2, { perLp: 800, perDay: 100 })];
    const p = planLpSpend(offers, { lp: 50_000, days: 10 });
    // Item 1: 4/day × 25% × 10 days = 10 units → 10 redemptions, 10k LP.
    expect(p.lines[0].offer.typeID).toBe(1);
    expect(p.lines[0].redemptions).toBe(10);
    expect(p.lines[1].lp).toBe(40_000);
    expect(p.lpUsed).toBe(50_000);
    expect(p.lpLeft).toBe(0);
    expect(p.iskOut).toBe(10 * 1_000_000 + 40 * 800_000);
    expect(p.iskPerLp).toBe((10 * 1_000_000 + 40 * 800_000) / 50_000);
  });

  it("never plans an illiquid, unpriced or losing offer", () => {
    const offers = [
      offer(1, { perLp: 5000, liquidity: "rarely" }),
      { ...offer(2, { perLp: 900 }), revenueSell: null },
      offer(3, { perLp: -10 }),
    ];
    const p = planLpSpend(offers, { lp: 10_000 });
    expect(p.lines).toHaveLength(0);
    expect(p.lpLeft).toBe(10_000);
    expect(p.iskPerLp).toBeNull();
  });

  it("leaves LP over when the markets can't take it in time", () => {
    const p = planLpSpend([offer(1, { perLp: 1000, perDay: 4 })], { lp: 1_000_000, days: 1 });
    expect(p.lines[0].redemptions).toBe(Math.floor(4 * MARKET_SHARE));
    expect(p.lpLeft).toBe(1_000_000 - p.lpUsed);
  });

  it("plans one offer per product and counts units per redemption", () => {
    const offers = [offer(1, { perLp: 900, qty: 5000, perDay: 200_000 }), offer(1, { perLp: 850, qty: 5000, perDay: 200_000 })];
    const p = planLpSpend(offers, { lp: 10_000, days: 1 });
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0].units).toBe(10 * 5000);
  });
});

describe("planMultibuy", () => {
  it("sums each input across the plan", () => {
    const tag = { name: "Federation Navy Tag", quantity: 2 };
    const lines = [
      { redemptions: 3, offer: { inputs: [tag] } },
      { redemptions: 1, offer: { inputs: [tag, { name: "Tritanium", quantity: 100 }] } },
    ];
    expect(planMultibuy(lines)).toBe("8 Federation Navy Tag\n100 Tritanium");
  });
});

describe("planLpSpend — leftovers", () => {
  it("takes a cheaper offer for a product when the best one costs too much", () => {
    const p = planLpSpend([
      offer(1, { perLp: 1000, lpCost: 100_000, perDay: 1000 }),
      offer(1, { perLp: 950, lpCost: 10_000, perDay: 1000 }),
    ], { lp: 50_000 });
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0].redemptions).toBe(5);
  });

  it("says LP is too small, not that the market is full", () => {
    const p = planLpSpend([offer(1, { perLp: 1000, lpCost: 30_000, perDay: 1000 })], { lp: 50_000, days: 7 });
    expect(p.lpLeft).toBe(20_000);
    expect(p.leftReason).toBe("small");
    const none = planLpSpend([offer(1, { perLp: 1000, lpCost: 100_000, perDay: 1000 })], { lp: 50_000 });
    expect(none.lines).toHaveLength(0);
    expect(none.leftReason).toBe("small");
    expect(none.cheapestLp).toBe(100_000);
  });

  it("blames the market when an affordable offer ran out of room", () => {
    const p = planLpSpend([offer(1, { perLp: 1000, lpCost: 1000, perDay: 4 })], { lp: 1_000_000, days: 1 });
    expect(p.leftReason).toBe("market");
  });
});

describe("planLpSpend — Jita stock", () => {
  it("never plans more units than are listed at Jita now", () => {
    // Sells 60 a day: 25% × 60 × 30 = 450 by sales, but only 39 are listed.
    const o = { ...offer(1, { perLp: 1231, lpCost: 5000, perDay: 60 }), sellVolume: 39 };
    const p = planLpSpend([o], { lp: 40_000_000, days: 30 });
    expect(p.lines[0].redemptions).toBe(39);
    expect(p.lines[0].cappedBy).toBe("stock");
  });

  it("uses the sales cap alone when the stock is unknown", () => {
    const o = { ...offer(1, { perLp: 1000, lpCost: 1000, perDay: 4 }), sellVolume: null };
    const p = planLpSpend([o], { lp: 1_000_000, days: 10 });
    expect(p.lines[0].redemptions).toBe(10);
    expect(p.lines[0].cappedBy).toBe("sales");
  });
});
