import { describe, it, expect } from "vitest";
import {
  computeBuild, compareSystems, materialUnit, myPriceOf, myPricedTally, parsePriceList, parsePastedPrice, isOldPrice,
} from "./buildCalcLogic.js";

// My prices (0.183.0): a member's own material prices.
const DATA = {
  blueprint: { typeId: 1000, name: "Widget Blueprint" },
  product: { typeId: 2000, name: "Widget", quantityPerRun: 1, sell: 2_000_000, buy: 1_800_000, adjusted: 1_500_000 },
  materials: [
    { typeId: 34, name: "Tritanium", quantity: 100_000, sell: 5, buy: 4, adjusted: 4.5 },
    { typeId: 35, name: "Pyerite", quantity: 20_000, sell: 10, buy: 9, adjusted: 9.5 },
    { typeId: 99, name: "Doohickey", quantity: 1, sell: 0, buy: 0, adjusted: 95_000 },
  ],
  adjustedAvailable: true,
  system: { id: 30000142, name: "Jita", security: 0.946, region: "The Forge", costIndex: 0.05 },
};
const ZERO_FEES = { salesTaxPct: 0, brokerFeePct: 0, facilityTaxPct: 0, sccPct: 0 };

describe("materialUnit / myPriceOf", () => {
  it("uses the member's price over Jita, and keeps the Jita price beside it", () => {
    expect(materialUnit({ typeId: 34, sell: 5 }, "sell", new Map([[34, 3.5]]))).toEqual({ unit: 3.5, priced: true, mine: true, jitaUnit: 5 });
  });
  it("treats the member's 0 as free, but Jita's 0 as no orders", () => {
    expect(materialUnit({ typeId: 34, sell: 5 }, "sell", { 34: 0 })).toMatchObject({ unit: 0, priced: true, mine: true });
    expect(materialUnit({ typeId: 34, sell: 0 }, "sell", null)).toMatchObject({ unit: null, priced: false, mine: false });
  });
  it("ignores negative or non-numeric stored prices", () => {
    expect(myPriceOf({ 34: -1 }, 34)).toBeNull();
    expect(myPriceOf({ 34: "x" }, 34)).toBeNull();
    expect(myPriceOf(new Map([[34, 2]]), "34")).toBe(2);
  });
});

describe("computeBuild with My prices", () => {
  it("prices a material Jita has no orders for, so cost is stated", () => {
    const without = computeBuild(DATA, ZERO_FEES);
    expect(without.materialCost).toBeNull();
    const r = computeBuild(DATA, ZERO_FEES, [], { myPrices: new Map([[99, 90_000]]) });
    expect(r.materialCost).toBe(500_000 + 200_000 + 90_000);
    expect(r.lines[2]).toMatchObject({ mine: true, unitPrice: 90_000, jitaUnit: null });
    expect(r.myPriced).toEqual({ count: 1, of: 3, free: 0 });
  });
  it("counts a 0 price as free and says so", () => {
    const r = computeBuild(DATA, ZERO_FEES, [], { myPrices: { 34: 0, 99: 1 } });
    expect(r.materialCost).toBe(200_000 + 1);
    expect(r.myPriced).toEqual({ count: 2, of: 3, free: 1 });
  });
  it("charges the buy-order broker fee on the market part only", () => {
    const r = computeBuild(DATA, { ...ZERO_FEES, buyFrom: "buy", brokerFeePct: 10 }, [], { myPrices: { 34: 3, 99: 50_000 } });
    // Pyerite bought at 9 with buy orders: 180,000 → 18,000 broker.
    expect(r.materialCost).toBe(300_000 + 180_000 + 50_000);
    expect(r.materialBroker).toBeCloseTo(18_000);
  });
  it("leaves the job cost on CCP's adjusted prices", () => {
    const a = computeBuild(DATA, ZERO_FEES, [], { myPrices: { 99: 1 } });
    const b = computeBuild(DATA, ZERO_FEES, [], { myPrices: { 99: 1, 34: 0, 35: 0 } });
    expect(a.job.total).toBe(b.job.total);
  });
  it("prices a built component's inputs at the member's prices too", () => {
    const data = {
      ...DATA,
      materials: [{ typeId: 99, name: "Doohickey", quantity: 1, sell: 100_000, buy: 90_000, adjusted: 95_000 }],
      components: { 99: { quantityPerRun: 1, materials: [{ typeId: 34, name: "Tritanium", quantity: 1000, sell: 5, buy: 4, adjusted: 4.5 }] } },
    };
    const r = computeBuild(data, ZERO_FEES, [99], { myPrices: { 34: 2 } });
    expect(r.lines[0].build.lines[0]).toMatchObject({ mine: true, unitPrice: 2, jitaUnit: 5 });
    expect(r.materialCost).toBe(2000);
    expect(r.myPriced).toEqual({ count: 1, of: 1, free: 0 });
  });
  it("is the same build everywhere in the system comparison", () => {
    const rows = compareSystems(DATA, ZERO_FEES, [], {
      myPrices: { 99: 90_000 },
      systems: [{ id: 30000142, name: "Jita", security: 0.946 }],
      indices: { 30000142: 0.05 },
    });
    expect(rows[0].profit).not.toBeNull();
  });
});

describe("myPricedTally", () => {
  it("counts distinct materials", () => {
    expect(myPricedTally([{ typeId: 1, mine: true, unitPrice: 0 }, { typeId: 2, mine: false }])).toEqual({ count: 1, of: 2, free: 1 });
  });
});

describe("parsePriceList", () => {
  it("reads spaces, tabs, thousands and decimal commas, and flags what it can't read", () => {
    expect(parsePriceList("Tritanium 3.6\nPyerite\t7,10\n\nMexallon  1,250.50\nIsogen 95\nMorphite 9,8k?\nZydrine")).toEqual([
      { line: 1, name: "Tritanium", price: 3.6 },
      { line: 2, name: "Pyerite", price: 7.1 },
      { line: 4, name: "Mexallon", price: 1250.5 },
      { line: 5, name: "Isogen", price: 95 },
      { line: 6, text: "Morphite 9,8k?", error: 'can\'t read "9,8k?"' },
      { line: 7, text: "Zydrine", error: "no price" },
    ]);
  });
  it("keeps multi-word names and takes the last tab column", () => {
    expect(parsePriceList("Core Temperature Regulator 3.8m")[0]).toEqual({ line: 1, name: "Core Temperature Regulator", price: 3_800_000 });
    expect(parsePriceList("Nocxium\t760 ISK")[0]).toEqual({ line: 1, name: "Nocxium", price: 760 });
    expect(parsePriceList("Isogen 95 isk")[0]).toEqual({ line: 1, name: "Isogen", price: 95 });
  });
  it("refuses an inventory copy, whose last column is the stack's total, not a unit price", () => {
    expect(parsePriceList("Tritanium\t1,000\tMineral\t\t\t10 m3\t4,100 ISK")[0])
      .toMatchObject({ line: 1, error: "more than a name and a unit price" });
  });
});

describe("parsePastedPrice", () => {
  it("accepts 0 as free and the usual ISK shorthand", () => {
    expect(parsePastedPrice("0")).toBe(0);
    expect(parsePastedPrice("0,00")).toBe(0);
    expect(parsePastedPrice("1.2k")).toBe(1200);
    expect(parsePastedPrice("1,180")).toBe(1180);
    expect(parsePastedPrice("52,5")).toBe(52.5);
    expect(parsePastedPrice("-3")).toBeNull();
    expect(parsePastedPrice("20t")).toBeNull();
    expect(parsePastedPrice("0.001")).toBeNull();
    expect(parsePastedPrice("")).toBeNull();
  });
});

describe("isOldPrice", () => {
  const now = Date.parse("2026-11-30T00:00:00Z");
  it("is old past 30 days", () => {
    expect(isOldPrice("2026-10-29T00:00:00Z", now)).toBe(true);
    expect(isOldPrice("2026-11-15T00:00:00Z", now)).toBe(false);
    expect(isOldPrice(null, now)).toBe(false);
  });
});
