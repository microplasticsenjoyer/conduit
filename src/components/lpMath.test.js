import { describe, it, expect } from "vitest";
import {
  usable, adjustOffer, isBetterOffer, byIskPerLpDesc, bestOfferByType,
  profitTone, latestHistoryDate, dailyVolume, iskPerLpShare, bestIskPerLp, priceWindow,
} from "./lpMath.js";

// A plain (non-built) offer: 1,000 LP + 1M ISK + 2M of store-required items
// for 1 unit that sells for 10M and buys for 8M.
const plain = {
  typeID: 1, quantity: 1, lpCost: 1000, iskCost: 1_000_000,
  inputCost: 3_000_000, buildCost: 0, productSell: 10_000_000, productBuy: 8_000_000,
};

describe("adjustOffer — fees", () => {
  it("matches the plain maths with no fees", () => {
    const a = adjustOffer(plain);
    expect(a.profitSell).toBe(7_000_000);
    expect(a.profitBuy).toBe(5_000_000);
    expect(a.iskPerLpSell).toBe(7000);
    expect(a.iskPerLpBuy).toBe(5000);
  });

  it("charges sales tax on the BUY side too — selling into a buy order is still a sale", () => {
    const a = adjustOffer(plain, { salesTax: 5 });
    expect(a.revenueBuy).toBe(7_600_000);  // 8M × 0.95
    expect(a.profitBuy).toBe(4_600_000);
  });

  it("charges the broker fee on the SELL side only", () => {
    const a = adjustOffer(plain, { salesTax: 5, brokerFee: 3 });
    expect(a.revenueSell).toBeCloseTo(9_200_000);   // 10M × (1 − 0.05 − 0.03)
    expect(a.revenueBuy).toBeCloseTo(7_600_000);    // no broker fee: nothing is listed
  });

  it("never applies the manufacturing fee to what the LP store asks for", () => {
    // The old maths put MFG tax on every offer's required items — here, tags.
    const a = adjustOffer(plain, { mfgTax: 10 });
    expect(a.adjMaterialCost).toBe(2_000_000);
    expect(a.profitSell).toBe(7_000_000);
  });

  it("applies the manufacturing fee to a built offer's build materials alone", () => {
    const built = { ...plain, inputCost: 5_000_000, buildCost: 3_000_000, built: true };
    // materials = 4M (1M of store items + 3M to build with); fee = 10% × 3M
    const a = adjustOffer(built, { mfgTax: 10 });
    expect(a.adjMaterialCost).toBe(4_300_000);
    expect(a.profitSell).toBe(10_000_000 - 1_000_000 - 4_300_000);
  });

  it("counts the LP at the member's LP price", () => {
    const a = adjustOffer(plain, { lpPrice: 500 });
    expect(a.profitSell).toBe(7_000_000 - 500_000);
  });
});

describe("adjustOffer — unknown prices stay unknown", () => {
  it("nulls every figure when an input couldn't be costed", () => {
    const a = adjustOffer({ ...plain, inputCost: null });
    expect(a.adjMaterialCost).toBeNull();
    expect(a.profitSell).toBeNull();
    expect(a.profitBuy).toBeNull();
    expect(a.iskPerLpSell).toBeNull();
  });

  it("treats a 0 product price as unknown, not as worthless", () => {
    const a = adjustOffer({ ...plain, productSell: 0 });
    expect(a.iskPerLpSell).toBeNull();
    expect(a.iskPerLpBuy).toBe(5000);  // the buy side is still known
  });

  it("gives an offer with no LP cost no ISK/LP rather than dividing by zero", () => {
    expect(adjustOffer({ ...plain, lpCost: 0 }).iskPerLpSell).toBeNull();
  });
});

describe("ranking", () => {
  const a = { typeID: 1, iskPerLpSell: 1500 };
  const b = { typeID: 1, iskPerLpSell: 900 };
  const u = { typeID: 1, iskPerLpSell: null };

  it("never lets an unknown beat a known offer — the old top-of-table bug", () => {
    expect(isBetterOffer(u, b)).toBe(false);
    expect(isBetterOffer(b, u)).toBe(true);
    expect(isBetterOffer(a, b)).toBe(true);
  });

  it("sorts best first and unknowns last, without NaN", () => {
    const sorted = [u, b, a, u].sort(byIskPerLpDesc);
    expect(sorted.map((o) => o.iskPerLpSell)).toEqual([1500, 900, null, null]);
  });

  it("keeps the best known offer per product and counts them all", () => {
    const out = bestOfferByType([u, b, a, { typeID: 2, iskPerLpSell: 10 }]);
    expect(out.find((o) => o.typeID === 1)).toMatchObject({ iskPerLpSell: 1500, offerCount: 3 });
    expect(out.find((o) => o.typeID === 2).offerCount).toBe(1);
  });

  it("gives an unknown figure its own tone rather than green", () => {
    expect(profitTone(null)).toBeNull();
    expect(profitTone(0)).toBe("pos");
    expect(profitTone(-1)).toBe("neg");
  });
});

describe("dailyVolume", () => {
  const history = {
    thin: { dates: ["2026-08-01", "2026-08-20", "2026-09-20"], volume: [70, 70, 70] },
    busy: {
      dates: ["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-26"],
      volume: [10, 10, 10, 10, 10, 10, 10],
    },
  };
  const endDate = latestHistoryDate(history);

  it("anchors on the newest day ESI has published for anything", () => {
    expect(endDate).toBe("2026-09-26");
  });

  it("counts the days with no trades as zero — the old version skipped them", () => {
    // One 70-unit day in the last week is 10/day, not 70/day.
    expect(dailyVolume(history.thin, { days: 7, endDate })).toBe(10);
    expect(dailyVolume(history.busy, { days: 7, endDate })).toBe(10);
  });

  it("gives 0 for an item that loaded and didn't trade, null for one that didn't load", () => {
    expect(dailyVolume({ dates: [], volume: [] }, { days: 7, endDate })).toBe(0);
    expect(dailyVolume(undefined, { days: 7, endDate })).toBeNull();
    expect(dailyVolume({ volume: [5] }, { days: 7, endDate })).toBeNull(); // no dates to place it by
  });

  it("never counts days after the type's own fetch as zero trades — the 0.110.1 bug", () => {
    // Traded 100 every day through Sep 21, fetched Sep 22; the store's newest
    // history is Oct 1. The ten days in between are unknown, not dead.
    const dates = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 7, 23 + i)).toISOString().slice(0, 10));
    const stale = { dates, volume: dates.map(() => 100), updatedAt: "2026-09-22T09:00:00Z" };
    expect(dates.at(-1)).toBe("2026-09-21");
    expect(dailyVolume(stale, { days: 7, endDate: "2026-10-01" })).toBe(100);
    expect(dailyVolume(stale, { days: 30, endDate: "2026-10-01" })).toBe(100);
  });

  it("leaves a freshly fetched type's window on the shared end date", () => {
    const fresh = { dates: ["2026-09-30"], volume: [70], updatedAt: "2026-10-02T12:00:00Z" };
    expect(dailyVolume(fresh, { days: 7, endDate: "2026-10-01" })).toBe(10);
  });
});

describe("usable", () => {
  it("reads 0, negatives, NaN and missing as unknown", () => {
    expect(usable(0)).toBeNull();
    expect(usable(-5)).toBeNull();
    expect(usable("abc")).toBeNull();
    expect(usable(null)).toBeNull();
    expect(usable("12.5")).toBe(12.5);
  });
});

describe("iskPerLpShare / bestIskPerLp", () => {
  it("finds the best profitable offer, ignoring unpriced and losing ones", () => {
    expect(bestIskPerLp([{ iskPerLpSell: 900 }, { iskPerLpSell: null }, { iskPerLpSell: -50 }, { iskPerLpSell: 1200 }])).toBe(1200);
    expect(bestIskPerLp([{ iskPerLpSell: null }, { iskPerLpSell: -5 }])).toBeNull();
    expect(bestIskPerLp(null)).toBeNull();
  });

  it("draws a share of the best, and no bar for unknown or negative", () => {
    expect(iskPerLpShare(600, 1200)).toBe(0.5);
    expect(iskPerLpShare(1500, 1200)).toBe(1);
    expect(iskPerLpShare(null, 1200)).toBeNull();
    expect(iskPerLpShare(-10, 1200)).toBeNull();
    expect(iskPerLpShare(0, 1200)).toBeNull();
    expect(iskPerLpShare(600, null)).toBeNull();
  });
});

describe("priceWindow", () => {
  const h = { dates: ["2026-08-01", "2026-10-20", "2026-11-01", "2026-11-10"], avg: [50, 100, 0, 120] };

  it("keeps only the calendar window, not the last N rows", () => {
    // Four rows, but only two fall in the 30 days ending 2026-11-10 with a price.
    expect(priceWindow(h, { days: 30, endDate: "2026-11-10" })).toEqual([100, 120]);
  });

  it("drops a non-positive average rather than drawing a dip to zero", () => {
    expect(priceWindow(h, { days: 30, endDate: "2026-11-10" })).not.toContain(0);
  });

  it("returns the points oldest first whatever the input order", () => {
    expect(priceWindow({ dates: ["2026-11-10", "2026-11-05"], avg: [9, 7] }, { days: 30, endDate: "2026-11-10" })).toEqual([7, 9]);
  });

  it("is null with nothing to window by, and empty when nothing traded", () => {
    expect(priceWindow(null, { endDate: "2026-11-10" })).toBeNull();
    expect(priceWindow({ avg: [1, 2] }, { endDate: "2026-11-10" })).toBeNull();
    expect(priceWindow(h, { days: 30 })).toBeNull();
    expect(priceWindow(h, { days: 30, endDate: "2027-06-01" })).toEqual([]);
  });
});
