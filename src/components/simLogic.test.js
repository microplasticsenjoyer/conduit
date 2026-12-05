import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as DATA from "../lib/mutaData.js";
import {
  gradeOf, families, mutasFor, basesFor, defaultBase, displayValue, biggerIsBetter,
  multQuality, rollModule, shareAtOrBelow, percentile, verdict, valueBallpark,
  findCombo, TIERS, tierOf, statChange, summarizeRun, lootTable, streaks, netSeries, appendRolls, rollTimeline, rollStage, ROLL_STAGES, scrambleStat,
} from "./simLogic.js";

const FIX = {
  ATTRS: { 6: ["Activation Cost", "capacitor units", "GJ", 0], 20: ["Maximum Velocity Bonus", "Modifier Relative Percent", "%", 1], 54: ["Optimal Range", "Length", "m", 1], 73: ["Duration", "Milliseconds", "s", 0] },
  TYPES: { 1: ["Stasis Webifier II", "Tech II", { 6: 5, 20: -60, 54: 10000, 73: 5000 }], 2: ["Stasis Webifier I", "Tech I", { 6: 5, 20: -50, 54: 10000, 73: 5000 }], 100: ["Abyssal Stasis Webifier"] },
  BASES: { 100: [2, 1] },
  MUTAS: [
    [11, "Unstable Stasis Webifier Mutaplasmid", 100, [[6, 0.9, 2.5], [20, 0.9, 1.1], [54, 0.8, 1.2]]],
    [10, "Decayed Stasis Webifier Mutaplasmid", 100, [[54, 0.95, 1.05]]],
    [12, "Glorified Decayed Stasis Webifier Mutaplasmid", 100, [[54, 0.9, 1.1]]],
  ],
};

describe("pickers", () => {
  it("reads a grade, glorified or not", () => {
    expect(gradeOf("Unstable Warp Scrambler Mutaplasmid")).toEqual({ grade: "Unstable", glorified: false });
    expect(gradeOf("Glorified Gravid Warp Scrambler Mutaplasmid")).toEqual({ grade: "Gravid", glorified: true });
  });
  it("lists types, mutaplasmids weakest first and bases by name", () => {
    expect(families(FIX)).toEqual([{ id: 100, name: "Abyssal Stasis Webifier" }]);
    expect(mutasFor(FIX, 100).map((m) => m.id)).toEqual([10, 12, 11]);
    expect(basesFor(FIX, 100).map((b) => b.name)).toEqual(["Stasis Webifier I", "Stasis Webifier II"]);
    expect(defaultBase(basesFor(FIX, 100)).id).toBe(1);
    expect(defaultBase([{ id: 5, metaGroup: "Faction" }]).id).toBe(5);
    expect(defaultBase([])).toBeNull();
  });
});

describe("stat direction and display", () => {
  it("flips a negative stat: a stronger web is more negative", () => {
    expect(biggerIsBetter(1, -60)).toBe(true);
    expect(biggerIsBetter(0, -28)).toBe(true); // cap battery neut resistance
    expect(biggerIsBetter(1, 10000)).toBe(true);
    expect(biggerIsBetter(0, 5)).toBe(false);
    expect(biggerIsBetter(1, 0)).toBeNull();
  });
  it("measures a multiplier from worst to best", () => {
    expect(multQuality(1.2, 0.8, 1.2, true)).toBe(1);
    expect(multQuality(1.2, 0.8, 1.2, false)).toBe(0);
    expect(multQuality(1, 0.8, 1.2, true)).toBeCloseTo(0.5);
    expect(multQuality(1, 1, 1, true)).toBeNull();
    expect(multQuality(1, 0.8, 1.2, null)).toBeNull();
  });
  it("converts raw units the way the client shows them", () => {
    expect(displayValue(5000, "Milliseconds")).toBe(5);
    expect(displayValue(0.7, "Inverse Absolute Percent")).toBeCloseTo(30);
    expect(displayValue(0.9, "Inversed Modifier Percent")).toBeCloseTo(10);
    expect(displayValue(10000, "Length")).toBe(10000);
    expect(displayValue(null, "Length")).toBeNull();
  });
});

describe("rollModule", () => {
  const muta = mutasFor(FIX, 100).find((m) => m.id === 11);
  it("a best-case draw is best on every stat, whatever its direction", () => {
    // Cap cost: lower is better, so the best draw is the min multiplier.
    const draws = [0, 1, 0.999999];
    let i = 0;
    const r = rollModule(FIX, muta, 1, () => draws[i++]);
    expect(r.stats.map((s) => Math.round(s.quality * 100))).toEqual([100, 100, 100]);
    expect(r.stats[0].value).toBeCloseTo(4.5);
    expect(r.stats[1].value).toBeCloseTo(-66);
    expect(r.quality).toBeCloseTo(1);
    expect(r.known).toBe(3);
  });
  it("a middle draw is a middle roll", () => {
    const r = rollModule(FIX, muta, 1, () => 0.5);
    expect(r.quality).toBeCloseTo(0.5);
    expect(percentile(r)).toBeCloseTo(0.5);
  });
  it("a stat the base lacks stays unknown and out of the average", () => {
    const fix = { ...FIX, TYPES: { ...FIX.TYPES, 3: ["Odd Web", null, { 6: 5, 20: -60 }] } };
    const r = rollModule(fix, muta, 3, () => 1);
    expect(r.stats[2].quality).toBeNull();
    expect(r.stats[2].value).toBeNull();
    expect(r.known).toBe(2);
  });
});

describe("shareAtOrBelow (Irwin–Hall)", () => {
  it("is the uniform CDF for one stat", () => {
    expect(shareAtOrBelow(0.3, 1)).toBeCloseTo(0.3);
  });
  it("matches the triangle for two stats", () => {
    expect(shareAtOrBelow(0.25, 2)).toBeCloseTo(0.125);
    expect(shareAtOrBelow(0.75, 2)).toBeCloseTo(0.875);
  });
  it("is symmetric and bounded for many stats", () => {
    expect(shareAtOrBelow(0.5, 5)).toBeCloseTo(0.5);
    expect(shareAtOrBelow(0.3, 5) + shareAtOrBelow(0.7, 5)).toBeCloseTo(1);
    expect(shareAtOrBelow(0, 4)).toBe(0);
    expect(shareAtOrBelow(1, 4)).toBe(1);
    expect(shareAtOrBelow(null, 4)).toBeNull();
  });
  it("agrees with a simulation", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let below = 0;
    const N = 20000;
    for (let k = 0; k < N; k++) if ((rnd() + rnd() + rnd() + rnd()) / 4 <= 0.65) below++;
    expect(Math.abs(below / N - shareAtOrBelow(0.65, 4))).toBeLessThan(0.01);
  });
});

describe("verdicts and value", () => {
  it("bands on the share of rolls beaten; unknown stays unknown", () => {
    expect(verdict(0.97).text).toBe("God roll");
    expect(verdict(0.8).text).toBe("Great roll");
    expect(verdict(0.5).text).toBe("Decent");
    expect(verdict(0.2).text).toBe("Meh");
    expect(verdict(0.05).text).toBe("Brick");
    expect(verdict(null)).toEqual({ text: "—", tone: "unknown" });
  });
  it("reads a ballpark at the same rank, null (never 0) under 5 samples", () => {
    const combo = { values: [10, 20, 30, 40, 50] };
    expect(valueBallpark(combo, 0.5)).toBe(30);
    expect(valueBallpark(combo, 1)).toBe(50);
    expect(valueBallpark({ values: [1, 2, 3, 4] }, 0.5)).toBeNull();
    expect(valueBallpark(null, 0.5)).toBeNull();
    expect(valueBallpark(combo, null)).toBeNull();
  });
  it("finds the combo by base and mutaplasmid id", () => {
    const combos = [{ sourceId: 1, mutaplasmidId: 11, cost: 5 }];
    expect(findCombo(combos, "1", 11).cost).toBe(5);
    expect(findCombo(combos, 2, 11)).toBeNull();
    expect(findCombo(null, 1, 11)).toBeNull();
  });
});

describe("tiers", () => {
  it("has odds that add to 100% and match the bands", () => {
    expect(TIERS.map((t) => t.odds)).toEqual([0.15, 0.25, 0.35, 0.2, 0.05]);
    expect(TIERS.reduce((a, t) => a + t.odds, 0)).toBeCloseTo(1);
    expect(tierOf(0.95).key).toBe("god");
    expect(tierOf(0.9499).key).toBe("great");
    expect(tierOf(0).key).toBe("brick");
    expect(tierOf(null)).toBeNull();
    expect(verdict(0.97)).toEqual({ text: "God roll", tone: "god" });
  });
  it("says whether a stat's change helps, whichever way is good", () => {
    expect(statChange({ value: 110, base: 100, quality: 0.7, better: "up", mult: 1.1 })).toEqual({ pct: expect.closeTo(0.1), dir: "better" });
    expect(statChange({ value: 6.6, base: 6, quality: 0.2, better: "down", mult: 1.1 }).dir).toBe("worse");
    expect(statChange({ value: -66, base: -60, quality: 1, better: "up", mult: 1.1 })).toEqual({ pct: expect.closeTo(-0.1), dir: "better" });
    expect(statChange({ value: null, base: 6, quality: null })).toBeNull();
  });
});

describe("run summary", () => {
  const log = [
    { n: 1, pct: 0.5, cost: 100, value: 80 },
    { n: 2, pct: 0.97, cost: 100, value: 400 },
    { n: 3, pct: 0.1, cost: 100, value: 20 },
    { n: 4, pct: 0.05, cost: 100, value: 10 },
  ];
  it("sums spend, value and net, and counts tiers", () => {
    const s = summarizeRun(log);
    expect(s).toMatchObject({ rolls: 4, spent: 400, value: 510, valued: 4, net: 110, best: 0.97 });
    expect(s.luck).toBeCloseTo(0.405);
    expect(s.counts).toEqual({ decent: 1, god: 1, brick: 2 });
  });
  it("leaves spend and net unknown once a roll had no cost, never 0", () => {
    const s = summarizeRun([...log, { n: 5, pct: 0.6, cost: null, value: null }]);
    expect(s.spent).toBeNull();
    expect(s.net).toBeNull();
    expect(s.valued).toBe(4);
    expect(summarizeRun([])).toMatchObject({ rolls: 0, net: null, luck: null, best: null, value: null });
  });
  it("builds the loot table, rarest first, against exact expectations", () => {
    const t = lootTable(log);
    expect(t.map((x) => x.key)).toEqual(["god", "great", "decent", "meh", "brick"]);
    expect(t[0]).toMatchObject({ count: 1, share: 0.25, expected: 0.2 });
    expect(t[4]).toMatchObject({ count: 2, expected: 0.6 });
  });
  it("tracks the streak and the dry spell since a Great or better", () => {
    expect(streaks(log)).toMatchObject({ run: 2, sinceGreat: 2 });
    expect(streaks(log).tier.key).toBe("brick");
    expect(streaks([])).toMatchObject({ tier: null, run: 0, sinceGreat: 0 });
    // An unknown roll isn't a dry roll.
    expect(streaks([{ pct: 0.9 }, { pct: null }, { pct: 0.2 }]).sinceGreat).toBe(1);
  });
  it("keeps every roll in the totals past the cap, slimming only old ones", () => {
    let l = [];
    for (let n = 1; n <= 60; n++) l = appendRolls(l, Array.from({ length: 10 }, (_, k) => ({ n: (n - 1) * 10 + k + 1, pct: 0.5, cost: k === 0 && n === 1 ? null : 100, value: 50, stats: [] })), 500);
    expect(l).toHaveLength(600);
    expect(l[0].stats).toBeNull();
    expect(l[99].stats).toBeNull();
    expect(l[100].stats).toEqual([]);
    const s = summarizeRun(l);
    expect(s.rolls).toBe(600);
    expect(s.spent).toBeNull(); // the early uncosted roll still counts
    expect(s.net).toBeNull();
  });
  it("runs net ISK only when every roll is costed and valued", () => {
    expect(netSeries(log).map((x) => x.net)).toEqual([-20, 280, 200, 110]);
    expect(netSeries([...log, { n: 5, pct: 0.5, cost: 100, value: null }])).toBeNull();
    expect(netSeries([])).toBeNull();
  });
});

// The generated data, against the sde.dat it was generated from.
describe("mutaData.js", () => {
  it("was generated from the pinned @eveshipfit/sde", () => {
    const u8 = new Uint8Array(readFileSync(new URL("../../node_modules/@eveshipfit/sde/dist/sde.dat", import.meta.url)));
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const root = dv.getUint32(0, true);
    const vt = root - dv.getInt32(root, true);
    const off = dv.getUint16(vt + 4, true); // field 0: build_number
    expect(DATA.SDE_BUILD).toBe(dv.getInt32(root + off, true));
  });
  it("is consistent: every mutaplasmid's type has bases, every base has its stats", () => {
    expect(DATA.MUTAS.length).toBeGreaterThan(60);
    for (const [, name, to, attrs] of DATA.MUTAS) {
      expect(DATA.BASES[to]?.length, name).toBeGreaterThan(0);
      for (const [a, min, max] of attrs) {
        expect(DATA.ATTRS[a], `${name} ${a}`).toBeTruthy();
        expect(max, name).toBeGreaterThan(min);
      }
      for (const b of DATA.BASES[to]) {
        for (const [a] of attrs) expect(typeof DATA.TYPES[b][2][a], `${DATA.TYPES[b][0]} ${a}`).toBe("number");
      }
    }
  });
  it("rolls a real Unstable scram on a Warp Scrambler II within its limits", () => {
    const fam = families(DATA).find((f) => f.name === "Abyssal Warp Scrambler");
    const muta = mutasFor(DATA, fam.id).find((m) => m.name === "Unstable Warp Scrambler Mutaplasmid");
    const base = basesFor(DATA, fam.id).find((b) => b.name === "Warp Scrambler II");
    const best = rollModule(DATA, muta, base.id, () => 0.999999);
    const range = best.stats.find((s) => s.name === "Optimal Range");
    expect(range.quality).toBeCloseTo(1);
    expect(range.value / range.base).toBeCloseTo(1.2);
    const cap = best.stats.find((s) => s.name === "Activation Cost");
    expect(cap.quality).toBeCloseTo(0); // the top multiplier is the worst cap cost
  });
  it("draws a stronger web as more negative velocity", () => {
    const fam = families(DATA).find((f) => f.name === "Abyssal Stasis Webifier");
    const muta = mutasFor(DATA, fam.id).find((m) => /^Unstable/.test(m.name));
    const base = basesFor(DATA, fam.id).find((b) => b.name === "Stasis Webifier II");
    const r = rollModule(DATA, muta, base.id, () => 0.999999);
    const vel = r.stats.find((s) => s.name === "Maximum Velocity Bonus");
    expect(vel.value).toBeLessThan(vel.base);
    expect(vel.quality).toBeCloseTo(1);
  });
});

describe("rolling animation", () => {
  it("locks stats in order, then reveals, inside a few seconds", () => {
    const t = rollTimeline(3);
    expect(t.locks).toEqual([...t.locks].sort((a, b) => a - b));
    expect(t.reveal).toBeGreaterThan(t.locks[2]);
    expect(rollTimeline(10).reveal).toBeLessThan(2600);
    expect(rollTimeline(10, { batch: true }).reveal).toBeGreaterThan(rollTimeline(10).reveal);
    expect(rollTimeline(1).locks).toHaveLength(1);
  });
  it("walks the stage lines and ends on the last", () => {
    expect(rollStage(0, 2000)).toBe(ROLL_STAGES[0]);
    expect(rollStage(1999, 2000)).toBe(ROLL_STAGES[ROLL_STAGES.length - 1]);
    expect(rollStage(5000, 2000)).toBe(ROLL_STAGES[ROLL_STAGES.length - 1]);
  });
  it("scrambles a stat within its limits and leaves an unknown one alone", () => {
    const muta = mutasFor(FIX, 100).find((m) => m.id === 11);
    const r = rollModule(FIX, muta, 1, () => 0.5);
    const cap = scrambleStat(r.stats[0], 0); // cap cost: lower is better
    expect(cap.value).toBeCloseTo(4.5);
    expect(cap.quality).toBe(1);
    const unknown = { ...r.stats[0], quality: null };
    expect(scrambleStat(unknown, 0.3)).toBe(unknown);
  });
});
