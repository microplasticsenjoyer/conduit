import { describe, it, expect } from "vitest";
import {
  quoteHaul, normalizeRates, parseIsk, parseVolume, contractText, fmtIsk, DEFAULT_RATES, MAX_VOLUME_M3, canHaul,
} from "./jumpQuote.js";
import { hullFromRow } from "./jumpLogic.js";
import * as U from "../lib/jumpUniverse.js";

const OUT = { jumps: 4, gates: 4, ly: 35.2, fuel: 126_000, isk: 81_900_000 };
const BACK = { jumps: 6, gates: 0, ly: 53.7, fuel: 194_000, isk: 126_100_000 };
const RATES = { perJump: 5_000_000, perM3: 300, collateralPct: 1, minimum: 25_000_000, roundTo: 1_000_000, fuel: true, back: true };

describe("canHaul", () => {
  it("quotes for a jump freighter and nothing else", () => {
    const hulls = U.HULLS.map(hullFromRow);
    const jfs = hulls.filter((h) => h.group === "Jump Freighter");
    expect(jfs.length).toBeGreaterThan(3);
    for (const h of jfs) expect(canHaul(h), h.name).toBe(true);
    for (const name of ["Naglfar", "Archon", "Rorqual"]) expect(canHaul(hulls.find((h) => h.name === name)), name).toBe(false);
    expect(canHaul(hulls.find((h) => h.group === "Black Ops"))).toBe(false);
    expect(canHaul(null)).toBe(false);
  });
});

describe("parseIsk", () => {
  it("reads ISK the way people type it", () => {
    expect(parseIsk("2b")).toBe(2e9);
    expect(parseIsk("2.5 bil")).toBe(2.5e9);
    expect(parseIsk("800m")).toBe(8e8);
    expect(parseIsk("750k")).toBe(750_000);
    expect(parseIsk("1,250,000")).toBe(1_250_000);
    expect(parseIsk("1 250 000 ISK")).toBe(1_250_000);
    expect(parseIsk("3T")).toBe(3e12);
    expect(parseIsk(".5b")).toBe(5e8);
  });
  it("is null for anything else — an empty box is not zero", () => {
    for (const bad of ["", "   ", null, undefined, "abc", "-5m", "2bb", "1e9", "5 x"]) expect(parseIsk(bad), String(bad)).toBeNull();
  });
});

describe("parseVolume", () => {
  it("reads m³ with commas, spaces or a k", () => {
    expect(parseVolume("62,500")).toBe(62_500);
    expect(parseVolume("62 500 m3")).toBe(62_500);
    expect(parseVolume("62.5k")).toBe(62_500);
    expect(parseVolume("")).toBeNull();
    expect(parseVolume("lots")).toBeNull();
    expect(parseVolume("99999999")).toBe(MAX_VOLUME_M3);
  });
});

describe("normalizeRates", () => {
  it("fills what's missing from the defaults and clamps the rest", () => {
    expect(normalizeRates(null)).toEqual({ ...DEFAULT_RATES });
    expect(normalizeRates({ perM3: "450", collateralPct: 300, perJump: -5, fuel: false })).toMatchObject({
      perM3: 450, collateralPct: 100, perJump: 0, fuel: false, back: true,
    });
    expect(normalizeRates({ minimum: "x" }).minimum).toBe(DEFAULT_RATES.minimum);
  });
});

describe("quoteHaul", () => {
  it("adds fuel, jumps, volume and collateral, then rounds up", () => {
    const q = quoteHaul({ volume: 62_500, collateral: 2.5e9, rates: RATES, out: OUT, back: BACK });
    const by = Object.fromEntries(q.lines.map((l) => [l.key, l.amount]));
    expect(by.fuel).toBe(81_900_000 + 126_100_000);
    expect(by.jumps).toBe(10 * 5_000_000);
    expect(by.volume).toBe(62_500 * 300);
    expect(by.collateral).toBe(25_000_000);
    const sum = 208_000_000 + 50_000_000 + 18_750_000 + 25_000_000;
    expect(q.subtotal).toBe(sum);
    expect(q.reward).toBe(302_000_000);
    expect(q.reward % RATES.roundTo).toBe(0);
    expect(q.perM3).toBeCloseTo(302_000_000 / 62_500, 6);
    expect(q.incomplete).toBe(false);
    expect(q.lines.find((l) => l.key === "fuel").label).toMatch(/there and back/);
  });
  it("charges one way when the trip back is switched off — or can't be planned", () => {
    const one = quoteHaul({ volume: 1000, collateral: 0, rates: { ...RATES, back: false }, out: OUT, back: BACK });
    expect(one.lines.find((l) => l.key === "fuel").amount).toBe(OUT.isk);
    expect(one.chargedJumps).toBe(4);
    const missing = quoteHaul({ volume: 1000, collateral: 0, rates: RATES, out: OUT, back: null });
    expect(missing.backMissing).toBe(true);
    expect(missing.chargedJumps).toBe(4);
  });
  it("never folds unpriced fuel in as zero", () => {
    const q = quoteHaul({ volume: 1000, collateral: 0, rates: RATES, out: OUT, back: { ...BACK, isk: null } });
    expect(q.lines.find((l) => l.key === "fuel").amount).toBeNull();
    expect(q.incomplete).toBe(true);
    expect(contractText({ fromName: "A", toName: "B", hull: { name: "Rhea" }, out: OUT, quote: q, volume: 1000, collateral: null })).toMatch(
      /fuel not priced — not included/,
    );
  });
  it("leaves fuel off when the hauler doesn't charge it", () => {
    const q = quoteHaul({ volume: 1000, collateral: 0, rates: { ...RATES, fuel: false }, out: { ...OUT, isk: null }, back: BACK });
    expect(q.lines.some((l) => l.key === "fuel")).toBe(false);
    expect(q.incomplete).toBe(false);
  });
  it("applies the minimum, and says so", () => {
    const q = quoteHaul({ volume: 10, collateral: 0, rates: { ...RATES, fuel: false, perJump: 0 }, out: OUT, back: BACK });
    expect(q.minimumApplied).toBe(true);
    expect(q.reward).toBe(25_000_000);
  });
  it("says what the hauler keeps after the fuel they burn, charged or not", () => {
    const q = quoteHaul({ volume: 62_500, collateral: 2.5e9, rates: RATES, out: OUT, back: BACK });
    expect(q.fuelCost).toBe(OUT.isk + BACK.isk);
    expect(q.take).toBe(q.reward - (OUT.isk + BACK.isk));
    expect(q.takePerJump).toBeCloseTo(q.take / 10, 6);
    // Fuel off the bill is still fuel the hauler pays for.
    const free = quoteHaul({ volume: 62_500, collateral: 2.5e9, rates: { ...RATES, fuel: false }, out: OUT, back: BACK });
    expect(free.take).toBe(free.reward - (OUT.isk + BACK.isk));
    // One way charged, one way counted.
    const one = quoteHaul({ volume: 62_500, collateral: 0, rates: { ...RATES, back: false }, out: OUT, back: BACK });
    expect(one.fuelCost).toBe(OUT.isk);
  });
  it("has no take when the fuel can't be priced — never the whole reward", () => {
    const q = quoteHaul({ volume: 1000, collateral: 0, rates: RATES, out: OUT, back: { ...BACK, isk: null } });
    expect(q.fuelCost).toBeNull();
    expect(q.take).toBeNull();
    expect(q.takePerJump).toBeNull();
  });
  it("quotes nothing over an empty or unreadable box — never as if it said 0", () => {
    const both = quoteHaul({ volume: null, collateral: null, rates: RATES, out: OUT, back: BACK });
    expect(both.ready).toBe(false);
    expect(both.missing).toEqual(["cargo", "collateral"]);
    expect(both.reward).toBeNull();
    expect(both.perM3).toBeNull();
    expect(both.take).toBeNull();
    expect(both.lines.find((l) => l.key === "volume")).toMatchObject({ amount: null, detail: expect.stringMatching(/enter the cargo/) });
    expect(both.lines.find((l) => l.key === "collateral")).toMatchObject({ amount: null, detail: expect.stringMatching(/enter the collateral/) });
    // Unpriced fuel is a different thing: the quote still stands, marked.
    expect(both.incomplete).toBe(false);
    expect(quoteHaul({ volume: 60_000, collateral: null, rates: RATES, out: OUT, back: BACK }).missing).toEqual(["collateral"]);
    expect(quoteHaul({ volume: null, collateral: 0, rates: RATES, out: OUT, back: BACK }).missing).toEqual(["cargo"]);
  });
  it("takes a typed 0 at its word, and asks only for what a rate needs", () => {
    const zero = quoteHaul({ volume: 0, collateral: 0, rates: RATES, out: OUT, back: BACK });
    expect(zero.ready).toBe(true);
    expect(zero.reward).not.toBeNull();
    expect(zero.perM3).toBeNull(); // no cargo, no per-m³ figure
    const noRates = quoteHaul({ volume: null, collateral: null, rates: { ...RATES, perM3: 0, collateralPct: 0 }, out: OUT, back: BACK });
    expect(noRates.ready).toBe(true);
    expect(noRates.missing).toEqual([]);
  });
  it("says so in the contract text rather than copying a number", () => {
    const q = quoteHaul({ volume: null, collateral: null, rates: RATES, out: OUT, back: BACK });
    expect(contractText({ fromName: "A", toName: "B", hull: { name: "Rhea" }, out: OUT, quote: q, volume: null, collateral: null })).toMatch(/^Reward: —$/m);
  });
  it("rounds to the ISK when roundTo is 0", () => {
    const q = quoteHaul({ volume: 3, collateral: 0, rates: { perM3: 0.4, perJump: 0, collateralPct: 0, minimum: 0, roundTo: 0, fuel: false, back: false }, out: OUT, back: null });
    expect(q.reward).toBe(2);
  });
});

describe("contractText", () => {
  it("gives EVE's courier fields, with the reward in full digits", () => {
    const q = quoteHaul({ volume: 62_500, collateral: 2.5e9, rates: RATES, out: OUT, back: BACK });
    const t = contractText({ fromName: "1DQ1-A", toName: "Jita", hull: { name: "Rhea" }, out: OUT, quote: q, volume: 62_500, collateral: 2.5e9 });
    expect(t).toBe(
      [
        "Courier: 1DQ1-A → Jita",
        "Reward: 302,000,000 ISK",
        "Collateral: 2,500,000,000 ISK",
        "Volume: 62,500 m³",
        "Route: Rhea · 4 jumps, then 4 gates, 35.20 LY",
      ].join("\n"),
    );
  });
});

describe("fmtIsk", () => {
  it("is compact but never rounds a reward away", () => {
    expect(fmtIsk(302_000_000)).toBe("302M");
    expect(fmtIsk(1_250_000_000)).toBe("1.25B");
    expect(fmtIsk(12_500)).toBe("12.5k");
    expect(fmtIsk(null)).toBe("—");
  });
});
