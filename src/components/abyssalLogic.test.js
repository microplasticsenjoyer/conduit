import { describe, it, expect } from "vitest";
import { fmtAttr, attrDelta, fmtDelta, qualityLabel, overallQuality, contractIsLive, deltaTone, rollPayoff } from "./abyssalLogic.js";

describe("fmtAttr", () => {
  it("formats with the unit", () => {
    expect(fmtAttr(9.14, "GJ")).toBe("9.14 GJ");
    expect(fmtAttr(12496.5, "m")).toBe("12,496.5 m");
    expect(fmtAttr(-55.123, "%")).toBe("-55.12%");
  });
  it("shows unknown as a dash", () => {
    expect(fmtAttr(null, "m")).toBe("—");
  });
});

describe("attrDelta", () => {
  it("is value minus base", () => {
    expect(attrDelta(12, 10)).toBe(2);
    expect(attrDelta(null, 10)).toBe(null);
  });
});

describe("qualityLabel", () => {
  it("bands the roll", () => {
    expect(qualityLabel(0.9)).toEqual({ text: "90%", tone: "good" });
    expect(qualityLabel(0.5).tone).toBe("mid");
    expect(qualityLabel(0.1).tone).toBe("poor");
  });
  it("keeps an unknown roll unknown, not poor", () => {
    expect(qualityLabel(null)).toEqual({ text: "—", tone: "unknown" });
  });
});

describe("overallQuality", () => {
  it("averages known rolled stats and says how many it covers", () => {
    expect(overallQuality([{ quality: 1 }, { quality: 0.5 }, { quality: null }])).toEqual({ quality: 0.75, known: 2, total: 3 });
    expect(overallQuality([{ quality: null }])).toEqual({ quality: null, known: 0, total: 1 });
  });
  it("leaves derived stats out, so one roll isn't counted twice", () => {
    expect(overallQuality([{ quality: 0.2 }, { quality: 1, derived: true }])).toEqual({ quality: 0.2, known: 1, total: 1 });
  });
});

describe("fmtDelta", () => {
  it("signs a gain and never shows -0", () => {
    expect(fmtDelta(3.14, "GJ")).toBe("+3.14 GJ");
    expect(fmtDelta(-1.2, "m")).toBe("-1.2 m");
    expect(fmtDelta(9.0001 - 9.003, "GJ")).toBe("0 GJ");
    expect(fmtDelta(null, "GJ")).toBe("—");
  });
});

describe("qualityLabel bands on the shown number", () => {
  it("colors 79.7% (shown as 80%) as good", () => {
    expect(qualityLabel(0.797)).toEqual({ text: "80%", tone: "good" });
  });
});

describe("contractIsLive", () => {
  const now = Date.parse("2026-11-23T00:00:00Z");
  it("drops an expired contract and one without a price", () => {
    expect(contractIsLive({ price: 1, expires: "2026-11-22T00:00:00Z" }, now)).toBe(false);
    expect(contractIsLive({ price: null, expires: null }, now)).toBe(false);
    expect(contractIsLive(null, now)).toBe(false);
  });
  it("keeps one still open, or with no expiry given", () => {
    expect(contractIsLive({ price: 1, expires: "2026-12-01T00:00:00Z" }, now)).toBe(true);
    expect(contractIsLive({ price: 1, expires: null }, now)).toBe(true);
  });
});

import { rollVerdict, MIN_ROLLS_FOR_ODDS } from "./abyssalLogic.js";

describe("rollVerdict", () => {
  it("shows the share with a tone", () => {
    expect(rollVerdict({ shareAboveCost: 0.6, sampled: 20 })).toEqual({ text: "60%", tone: "good" });
    expect(rollVerdict({ shareAboveCost: 0.1, sampled: 20 }).tone).toBe("poor");
  });
  it("won't call odds on a handful of rolls or with no cost", () => {
    expect(rollVerdict({ shareAboveCost: 1, sampled: MIN_ROLLS_FOR_ODDS - 1 }).tone).toBe("unknown");
    expect(rollVerdict({ shareAboveCost: null, sampled: 50 })).toEqual({ text: "—", tone: "unknown" });
  });
});

import { hasAbyssalLinks, sumEstimates, fmtPasteTotal } from "./abyssalLogic.js";

describe("hasAbyssalLinks", () => {
  it("finds a rolled item link but not a pilot or system link", () => {
    expect(hasAbyssalLinks("<url=showinfo:47732//1056635932712>Scram</url>")).toBe(true);
    expect(hasAbyssalLinks("<url=showinfo:5//30000142>Jita</url> Tritanium x5")).toBe(false);
  });
});

describe("sumEstimates", () => {
  it("adds known estimates and counts the rest, never as 0", () => {
    expect(sumEstimates([{ estimatedValue: 10 }, { estimatedValue: null }, { error: "x" }])).toEqual({ total: 10, unknown: 1, failed: 1 });
    expect(sumEstimates([{ estimatedValue: null }])).toEqual({ total: null, unknown: 1, failed: 0 });
  });
  it("says what the total leaves out", () => {
    const fmt = (v) => String(v);
    expect(fmtPasteTotal({ total: 10, unknown: 1, failed: 3 }, true, fmt)).toBe("10 ISK · 1 without an estimate · 3 not priced · first 5 modules only");
    expect(fmtPasteTotal({ total: null, unknown: 0, failed: 2 }, false, fmt)).toBe(null);
  });
});

// Mirror: the client decides whether to show the in-paste panel; the server
// decides what to price. They must agree on what counts as a rolled item link.
import { parseAbyssalInput } from "../../functions/api/abyssal/_mutamarket.js";
import { parseChatLinks } from "../../functions/api/_parser.js";

describe("hasAbyssalLinks mirrors the server's parser", () => {
  const samples = [
    "<url=showinfo:47732//1056635932712>Scram</url>",
    "<url=showinfo:5//30000142>Jita</url>",
    "<url=showinfo:1383//2117000001>Pilot</url> <url=showinfo:448>Warp Scrambler II</url>",
    "showinfo:47732//10566359327120000000000",
    "<url=showinfo:47732//105663593271>Twelve digits</url>",
    "<url=showinfo:47732//1000000000000>Thirteen digits</url>",
    "Tritanium x5",
  ];
  for (const s of samples) {
    it(`agrees on ${s.slice(0, 40)}`, () => {
      const server = parseAbyssalInput(s).modules.some((m) => m.typeId != null);
      expect(hasAbyssalLinks(s)).toBe(server);
      // _parser.js lists a link with an instance ID only when it is a rolled item.
      if (s.includes("<url=") && /\/\/\d/.test(s)) {
        const listed = (parseChatLinks(s) ?? []).length > 0;
        const plainTypeLink = /showinfo:\d+>/.test(s);
        if (!plainTypeLink) expect(listed).toBe(server);
      }
    });
  }
});

describe("deltaTone", () => {
  it("is good when the change goes the way the stat is better", () => {
    expect(deltaTone(1250, "up", "m")).toBe("good");
    expect(deltaTone(-2, "down", "GJ")).toBe("good");
  });
  it("is poor the other way", () => {
    expect(deltaTone(3.14, "down", "GJ")).toBe("poor");
    expect(deltaTone(-5, "up", "%")).toBe("poor");
  });
  it("is neutral with no direction, no change or one that rounds away", () => {
    expect(deltaTone(5, null)).toBe("neutral");
    expect(deltaTone(null, "up")).toBe("neutral");
    expect(deltaTone(0.0001, "up", "GJ")).toBe("neutral");
  });
});

describe("rollPayoff", () => {
  const combos = [
    { sourceId: 448, mutaplasmidId: 900, mutaplasmidName: "Unstable Warp Scrambler Mutaplasmid", cost: 50, values: [10, 20, 30, 60, 90, 200] },
    { sourceId: 448, mutaplasmidId: 901, cost: 20, values: [10, 40] },
  ];
  const m = { sourceTypeId: 448, mutaplasmidId: 900, estimatedValue: 75 };
  it("finds the combo and ranks the module against its rolls", () => {
    expect(rollPayoff(m, combos)).toMatchObject({ cost: 50, profit: 25, beats: 4 / 6, sampled: 6, few: false });
  });
  it("leaves the module's own entry out of the ranking", () => {
    const c = [{ ...combos[0], values: [10, 20, 30, 60, 90, 150, 200] }];
    // 150.4 rounds to its own entry, 150: it beats 5 of the 6 others, not itself too.
    expect(rollPayoff({ ...m, estimatedValue: 150.4 }, c)).toMatchObject({ beats: 5 / 6, sampled: 6 });
  });
  it("holds back the ranking under 5 rolls, but still prices the roll", () => {
    expect(rollPayoff({ ...m, mutaplasmidId: 901 }, combos)).toMatchObject({ cost: 20, profit: 55, beats: null, few: true });
  });
  it("leaves profit and ranking unknown without an estimate (never 0)", () => {
    expect(rollPayoff({ ...m, estimatedValue: null }, combos)).toMatchObject({ profit: null, beats: null });
  });
  it("leaves profit unknown without a cost", () => {
    expect(rollPayoff(m, [{ ...combos[0], cost: null }]).profit).toBe(null);
  });
  it("is null when the combo isn't in the sample", () => {
    expect(rollPayoff({ ...m, sourceTypeId: 1 }, combos)).toBe(null);
    expect(rollPayoff({ ...m, mutaplasmidId: null }, combos)).toBe(null);
  });
});

describe("fmtDelta under one unit", () => {
  it("keeps a change between -1 and 1 instead of reading 0", () => {
    expect(fmtDelta(-0.4, "GJ")).toBe("-0.4 GJ");
    expect(fmtDelta(0.25, "%")).toBe("+0.25%");
    expect(deltaTone(-0.4, "down", "GJ")).toBe("good");
  });
  it("still reads 0 for a change that rounds away", () => {
    expect(fmtDelta(-0.001, "GJ")).toBe("0 GJ");
    expect(fmtDelta(-0.001, "m3")).toBe("0 m3");
  });
});
