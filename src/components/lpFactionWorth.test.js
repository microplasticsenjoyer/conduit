import { describe, it, expect } from "vitest";
import {
  tradeActivity, liquidity, median, worthCandidates, factionWorth, lpVerdict, maxLpPrice,
  MIN_DAYS_TRADED, MIN_DAILY_UNITS, MIN_DAILY_TURNOVER, TOP_LIQUID,
} from "./lpFactionWorth.js";

const END = "2026-11-20";

// `n` consecutive trading days ending on END, `vol` units a day at `price`.
function hist(n, vol, price, { gap = 1 } = {}) {
  const dates = [];
  const end = Date.parse(`${END}T00:00:00Z`);
  for (let i = 0; i < n; i++) dates.unshift(new Date(end - i * gap * 864e5).toISOString().slice(0, 10));
  return { dates, volume: dates.map(() => vol), avg: dates.map(() => price), updatedAt: "2026-11-21T06:00:00Z" };
}

// An offer whose gross ISK/LP (no fees) is (sell*qty - iskCost) / lpCost.
function offer(typeID, { sell = 1_000_000, qty = 1, lp = 1000, isk = 0, buy = null } = {}) {
  return {
    offerId: typeID, typeID, name: `Item ${typeID}`, quantity: qty, lpCost: lp, iskCost: isk,
    inputCost: isk, buildCost: 0, productSell: sell, productBuy: buy ?? sell * 0.9,
  };
}

describe("tradeActivity", () => {
  it("counts calendar days traded, not rows", () => {
    const a = tradeActivity(hist(10, 5, 100, { gap: 3 }), { endDate: END });
    expect(a.daysTraded).toBe(10);
    expect(a.dailyVolume).toBeCloseTo(50 / 30);
    expect(a.avgPrice).toBe(100);
  });

  it("is null without history, and with no trades has a null price, not 0", () => {
    expect(tradeActivity(null, { endDate: END })).toBeNull();
    const a = tradeActivity({ dates: [], volume: [], avg: [] }, { endDate: END });
    expect(a).toEqual({ daysTraded: 0, dailyVolume: 0, avgPrice: null });
  });

  it("weights the average price by volume", () => {
    const h = { dates: ["2026-11-19", "2026-11-20"], volume: [1, 3], avg: [100, 200] };
    expect(tradeActivity(h, { endDate: END }).avgPrice).toBe(175);
  });

  it("never counts days after a stale copy was fetched", () => {
    const h = { ...hist(30, 10, 100), updatedAt: "2026-11-11T00:00:00Z" };
    // Covered through 11-10; the 30-day window ends there, so 20 traded days fall in it.
    expect(tradeActivity(h, { endDate: END }).daysTraded).toBe(20);
  });
});

describe("liquidity", () => {
  const busy = { daysTraded: 30, dailyVolume: 100, avgPrice: 1_000_000 };
  it("passes a steady, busy, fairly priced item", () => {
    expect(liquidity({ productSell: 1_100_000 }, busy)).toBe("liquid");
  });
  it("names the bar an item fails", () => {
    expect(liquidity({}, null)).toBe("unchecked");
    expect(liquidity({}, { ...busy, daysTraded: MIN_DAYS_TRADED - 1 })).toBe("rarely");
    expect(liquidity({}, { ...busy, dailyVolume: (MIN_DAILY_TURNOVER - 1) / 1_000_000 })).toBe("small");
    expect(liquidity({ productSell: 1_600_000 }, busy)).toBe("spiked");
  });
  it("calls a pricey item that sells once a day slow, though it clears the ISK bar", () => {
    // Low-grade Hydra Delta: ~1 a day at 160M is 160M ISK a day, but no market.
    const hydra = { daysTraded: 30, dailyVolume: 1, avgPrice: 160_000_000 };
    expect(liquidity({ productSell: 159_740_000 }, hydra)).toBe("slow");
    expect(liquidity({}, { ...hydra, dailyVolume: MIN_DAILY_UNITS })).toBe("liquid");
  });
});

describe("median", () => {
  it("handles odd, even and empty", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("worthCandidates", () => {
  it("prices with LP free and drops unpriced, losing and unlisted offers", () => {
    const offers = [
      offer(1, { sell: 2_000_000 }),
      { ...offer(2), inputCost: null }, // an input we can't price
      offer(3, { sell: 100, isk: 1_000_000 }), // loses money
      { ...offer(4), productSell: 0 }, // nothing listed
    ];
    const c = worthCandidates(offers, { lpPrice: 5000 });
    expect(c.map((o) => o.typeID)).toEqual([1]);
    expect(c[0].iskPerLpSell).toBe(2000); // the LP price was ignored
  });
});

describe("factionWorth", () => {
  it("takes the median of the best liquid offers and skips a thin outlier", () => {
    const offers = [offer(99, { sell: 50_000_000 })]; // 50,000 ISK/LP, but barely trades
    const history = { 99: hist(3, 1, 50_000_000) };
    for (let i = 1; i <= 12; i++) {
      offers.push(offer(i, { sell: i * 100_000 }));
      history[i] = hist(30, 1000, i * 100_000);
    }
    const w = factionWorth(offers, history, { fees: {}, endDate: END });
    expect(w.liquidCount).toBe(12);
    expect(w.best.typeID).toBe(12);
    expect(w.used).toHaveLength(TOP_LIQUID);
    // Top ten: 12..3 → ISK/LP 1200..300, median 750.
    expect(w.sell).toBe(750);
    expect(w.buy).toBe(675);
    expect(w.pending).toBe(0);
    // Each of the ten absorbs 1000 units a day × 1000 LP.
    expect(w.lpPerDay).toBeCloseTo(10 * 1000 * 1000 * (30 / 30));
  });

  it("is null, not 0, when too few offers are liquid — and counts what is unchecked", () => {
    const offers = [offer(1), offer(2), offer(3)];
    const history = { 1: hist(30, 1000, 1_000_000) };
    const w = factionWorth(offers, history, { fees: {}, endDate: END });
    expect(w.sell).toBeNull();
    expect(w.buy).toBeNull();
    expect(w.lpPerDay).toBeNull();
    expect(w.pending).toBe(2);
    expect(w.liquidCount).toBe(1);
  });
});

describe("lpVerdict / maxLpPrice", () => {
  it("grades the return on a buy price", () => {
    expect(lpVerdict(1100, 1000)).toEqual({ margin: 100, ratio: 0.1, tone: "good" });
    expect(lpVerdict(1050, 1000).tone).toBe("thin");
    expect(lpVerdict(900, 1000).tone).toBe("loss");
  });
  it("is null without a worth or a buy price", () => {
    expect(lpVerdict(null, 1000)).toBeNull();
    expect(lpVerdict(1000, 0)).toBeNull();
  });
  it("gives the most you can pay for a return", () => {
    expect(maxLpPrice(1100)).toBeCloseTo(1000);
    expect(maxLpPrice(null)).toBeNull();
  });
});

describe("factionWorth — partial and failed history", () => {
  function store(n) {
    const offers = [], history = {};
    for (let i = 1; i <= n; i++) {
      offers.push(offer(i, { sell: i * 100_000 }));
      history[i] = hist(30, 1000, i * 100_000);
    }
    return { offers, history };
  }

  it("holds the figure back while a better-ranked candidate is unchecked", () => {
    const { offers, history } = store(20);
    delete history[20]; // the best offer hasn't been checked yet
    const w = factionWorth(offers, history, { fees: {}, endDate: END });
    expect(w.waiting).toBe(true);
    expect(w.sell).toBeNull();
    expect(w.best).toBeNull();
  });

  it("doesn't wait on a candidate ranked below the ten used", () => {
    const { offers, history } = store(20);
    delete history[1];
    const w = factionWorth(offers, history, { fees: {}, endDate: END });
    expect(w.waiting).toBe(false);
    expect(w.sell).toBe(1550); // 20..11 → median 1550
    expect(w.pending).toBe(1);
  });

  it("leaves a failed read out, counted as failed, not pending", () => {
    const { offers, history } = store(20);
    delete history[20];
    const w = factionWorth(offers, history, { fees: {}, endDate: END, failed: new Set([20]) });
    expect(w.waiting).toBe(false);
    expect(w.failed).toBe(1);
    expect(w.pending).toBe(0);
    expect(w.sell).toBe(1450); // 19..10
  });
});
