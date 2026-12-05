import { describe, it, expect } from "vitest";
import {
  mutaGrade, metaFamily, facetValues, typicalProfit, filterCombos, sortCombos,
  rangeDomain, logPos, histogram, shareAbove, defaultDir,
  averageProfit, moduleFamily, shortTypeName, groupTypes, quickPicks,
} from "./rollLogic.js";

const c = (o) => ({ sourceName: "A", mutaplasmidName: "Unstable X Mutaplasmid", metaGroup: "Faction", sampled: 10, cost: 100, median: 150, shareAboveCost: 0.6, p10: 50, best: 400, ...o });

describe("grades and families", () => {
  it("reads the grade off the mutaplasmid name", () => {
    expect(mutaGrade("Gravid Stasis Webifier Mutaplasmid")).toBe("Gravid");
    expect(mutaGrade("")).toBe("Other");
    expect(metaFamily(null)).toBe("Other");
  });
  it("lists facet values, most common first", () => {
    const list = [c({}), c({}), c({ mutaplasmidName: "Decayed X" })];
    expect(facetValues(list, (x) => mutaGrade(x.mutaplasmidName))).toEqual(["Unstable", "Decayed"]);
  });
});

describe("typicalProfit", () => {
  it("is median minus cost, null when either is unknown", () => {
    expect(typicalProfit(c({}))).toBe(50);
    expect(typicalProfit(c({ cost: null }))).toBe(null);
  });
});

describe("filterCombos", () => {
  const list = [c({}), c({ mutaplasmidName: "Decayed X" }), c({ metaGroup: "Tech II" }), c({ sampled: 2 })];
  it("hides grades, families and thin samples", () => {
    expect(filterCombos(list, { hiddenGrades: new Set(["Decayed"]) })).toHaveLength(3);
    expect(filterCombos(list, { hiddenFamilies: new Set(["Tech II"]) })).toHaveLength(3);
    expect(filterCombos(list, { hideFew: true })).toHaveLength(3);
  });
});

describe("sortCombos", () => {
  const list = [c({ sourceName: "B", cost: null }), c({ sourceName: "A", cost: 5 }), c({ sourceName: "C", cost: 9 })];
  it("sorts either way and keeps unknowns last", () => {
    expect(sortCombos(list, "cost", "asc").map((x) => x.sourceName)).toEqual(["A", "C", "B"]);
    expect(sortCombos(list, "cost", "desc").map((x) => x.sourceName)).toEqual(["C", "A", "B"]);
    expect(sortCombos(list, "base", "asc").map((x) => x.sourceName)).toEqual(["A", "B", "C"]);
  });
  it("sorts by typical profit with null last", () => {
    expect(sortCombos(list, "profit", "desc").map((x) => x.sourceName)).toEqual(["A", "C", "B"]);
  });
});

describe("range scale", () => {
  it("spans p10..best and costs on a log scale", () => {
    const d = rangeDomain([c({ p10: 10, best: 1000, cost: 100 })]);
    expect(d).toEqual({ lo: 10, hi: 1000 });
    expect(logPos(100, d)).toBeCloseTo(0.5);
    expect(logPos(null, d)).toBe(null);
    expect(logPos(1e9, d)).toBe(1);
  });
  it("is null with no data", () => {
    expect(rangeDomain([c({ p10: null, low: null, best: null, cost: null })])).toBe(null);
  });
});

describe("histogram", () => {
  const values = [10, 20, 40, 80, 160, 320, 640];
  it("puts the cost on a bin edge so every bar is wholly above or below it", () => {
    const h = histogram(values, 100, 6);
    expect(h.reduce((n, b) => n + b.count, 0)).toBe(values.length);
    for (const b of h) expect(b.hi <= 100 || b.lo >= 100).toBe(true);
    expect(h.filter((b) => b.above).reduce((n, b) => n + b.count, 0)).toBe(3);
  });
  it("leaves 'above' unknown without a cost, and handles one value", () => {
    expect(histogram(values, null)[0].above).toBe(null);
    expect(histogram([5], 1)).toEqual([{ lo: 4.5, hi: 5.5, count: 1, above: true }]);
    expect(histogram([], 1)).toEqual([]);
  });
});

describe("shareAbove", () => {
  it("counts strictly above", () => {
    expect(shareAbove([1, 2, 3, 4], 2)).toBe(0.5);
    expect(shareAbove([], 2)).toBe(null);
  });
});

describe("sortCombos with a crafted key", () => {
  it("falls back to rolls for inherited keys like __proto__", () => {
    const cs = [{ sampled: 1, sourceName: "a" }, { sampled: 9, sourceName: "b" }];
    expect(sortCombos(cs, "__proto__", "desc").map((c) => c.sampled)).toEqual([9, 1]);
    expect(sortCombos(cs, "constructor", "desc").map((c) => c.sampled)).toEqual([9, 1]);
  });
});

describe("review fixes", () => {
  const total = (bins) => bins.reduce((s, b) => s + b.count, 0);
  it("counts every roll when the cost sits within 2% of the lowest or highest value", () => {
    expect(total(histogram([100e6, 150e6, 500e6, 1000e6], 101e6))).toBe(4);
    const hi = histogram([100e6, 500e6, 995e6, 1000e6], 990e6);
    expect(total(hi)).toBe(4);
    expect(hi.filter((b) => b.above).reduce((s, b) => s + b.count, 0)).toBe(2);
  });
  it("never ranks a combo with too few rolls on odds or profit", () => {
    const cs = [
      { sourceName: "A", sampled: 1, shareAboveCost: 1, median: 9e9, cost: 1 },
      { sourceName: "B", sampled: 200, shareAboveCost: 0.8, median: 2, cost: 1 },
    ];
    expect(sortCombos(cs, "odds", "desc").map((c) => c.sourceName)).toEqual(["B", "A"]);
    expect(sortCombos(cs, "profit", "desc").map((c) => c.sourceName)).toEqual(["B", "A"]);
  });
  it("gives names A→Z and figures biggest-first as their default direction", () => {
    expect(defaultDir("base")).toBe("asc");
    expect(defaultDir("odds")).toBe("desc");
  });
});

describe("averageProfit", () => {
  it("is the mean minus the cost", () => {
    expect(averageProfit({ mean: 100, cost: 70 })).toBe(30);
  });
  it("is unknown when either is, never 0", () => {
    expect(averageProfit({ mean: 100, cost: null })).toBe(null);
    expect(averageProfit({ mean: null, cost: 70 })).toBe(null);
  });
  it("sorts thin samples last", () => {
    const rows = [{ sampled: 2, mean: 1e9, cost: 1 }, { sampled: 9, mean: 50, cost: 10 }];
    expect(sortCombos(rows, "avg", "desc")[0].sampled).toBe(9);
  });
});

describe("module picker", () => {
  const types = [
    { id: 1, name: "Abyssal Stasis Webifier" },
    { id: 2, name: "Abyssal Warp Scrambler" },
    { id: 3, name: "Abyssal 10MN Afterburner" },
    { id: 4, name: "Abyssal Large Shield Extender" },
    { id: 5, name: "Abyssal Ballistic Control System" },
    { id: 6, name: "Abyssal Warp Disruptor" },
    { id: 7, name: "Abyssal Something New" },
  ];
  it("sorts modules into families, tackle first, Other last", () => {
    expect(moduleFamily("Abyssal Warp Scrambler")).toBe("Tackle");
    expect(moduleFamily("Abyssal 50MN Microwarpdrive")).toBe("Propulsion");
    expect(moduleFamily("Abyssal 1600mm Armor Plate")).toBe("Armor");
    expect(moduleFamily("Abyssal Something New")).toBe("Other");
    const g = groupTypes(types);
    expect(g[0].family).toBe("Tackle");
    expect(g[0].types.map((t) => t.id)).toEqual([1, 6, 2]);
    expect(g.at(-1).family).toBe("Other");
  });
  it("searches on every word, in any order and case", () => {
    const g = groupTypes(types, "WARP scr");
    expect(g.flatMap((x) => x.types).map((t) => t.id)).toEqual([2]);
  });
  it("keeps the picked module in while a search hides it", () => {
    const g = groupTypes(types, "shield", "3");
    expect(g.flatMap((x) => x.types).map((t) => t.id).sort()).toEqual([3, 4]);
  });
  it("drops the shared 'Abyssal' word from option names", () => {
    expect(shortTypeName("Abyssal Warp Scrambler")).toBe("Warp Scrambler");
    expect(shortTypeName("Odd")).toBe("Odd");
  });
  it("offers quick picks only for modules that exist", () => {
    expect(quickPicks(types).map((q) => q.label)).toEqual(["Scram", "Disruptor", "Web"]);
    expect(quickPicks([{ id: 1, name: "Abyssal Stasis Webifier" }])).toEqual([{ label: "Web", id: 1 }]);
  });
});
