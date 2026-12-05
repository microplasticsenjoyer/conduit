import { describe, it, expect } from "vitest";
import {
  normalizeTitle,
  contractPattern,
  docColor,
  hexToRgba,
  parseEftHeader,
  parseEftFitting,
  fittingHash,
  validateContract,
  stockStatus,
  burnRates,
  burnLabel,
  sortStatusRows,
  sortRows,
  priceDrift,
  buildCsv,
  restockRows,
  DOC_COLORS,
  applyMarkup,
  markupPct,
  markupFromPercent,
  monthSeries,
} from "./doctrineLogic.js";

describe("normalizeTitle", () => {
  it("lowercases and trims", () => {
    expect(normalizeTitle("  WOLFPACK - Coercer  ")).toBe("wolfpack - coercer");
  });

  it("collapses whitespace runs, including non-breaking spaces", () => {
    expect(normalizeTitle("WOLFPACK  -   Coercer")).toBe("wolfpack - coercer");
    expect(normalizeTitle("WOLFPACK - Coercer")).toBe("wolfpack - coercer");
  });

  it("unifies unicode dashes to a plain hyphen", () => {
    for (const dash of ["‐", "‑", "‒", "–", "—", "―", "−"]) {
      expect(normalizeTitle(`WOLFPACK ${dash} Coercer`)).toBe("wolfpack - coercer");
    }
  });

  it("strips zero-width characters and the BOM", () => {
    expect(normalizeTitle("WOLF​PACK - Coercer")).toBe("wolfpack - coercer");
    expect(normalizeTitle("﻿WOLFPACK - Coercer")).toBe("wolfpack - coercer");
  });

  it("NFKC-normalizes composed and decomposed forms to the same string", () => {
    expect(normalizeTitle("Ná - Fit")).toBe(normalizeTitle("Ná - Fit"));
  });

  it("returns an empty string for non-strings", () => {
    expect(normalizeTitle(null)).toBe("");
    expect(normalizeTitle(undefined)).toBe("");
    expect(normalizeTitle(42)).toBe("");
  });
});

describe("contractPattern", () => {
  it("builds the normalized 'DOCTRINE - Fit' title", () => {
    expect(contractPattern({ doctrine: "WOLFPACK", name: "Coercer Navy Issue" }))
      .toBe("wolfpack - coercer navy issue");
  });

  it("tolerates a missing half rather than throwing", () => {
    expect(contractPattern({})).toBe("-");
  });
});

describe("docColor", () => {
  it("is deterministic for the same tag", () => {
    expect(docColor("WOLFPACK")).toBe(docColor("WOLFPACK"));
  });

  it("ignores case", () => {
    expect(docColor("wolfpack")).toBe(docColor("WOLFPACK"));
  });

  it("always returns a palette entry, even for empty or null tags", () => {
    expect(DOC_COLORS).toContain(docColor(""));
    expect(DOC_COLORS).toContain(docColor(null));
    expect(DOC_COLORS).toContain(docColor("A".repeat(500)));
  });
});

describe("hexToRgba", () => {
  it("converts a #rrggbb hex at the given alpha", () => {
    expect(hexToRgba("#b794c6", 0.13)).toBe("rgba(183, 148, 198, 0.13)");
    expect(hexToRgba("#000000", 1)).toBe("rgba(0, 0, 0, 1)");
    expect(hexToRgba("#ffffff", 0.5)).toBe("rgba(255, 255, 255, 0.5)");
  });

  it("degrades to transparent black rather than NaN on junk input", () => {
    expect(hexToRgba("nope", 0.2)).toBe("rgba(0, 0, 0, 0.2)");
  });
});

describe("parseEftHeader", () => {
  it("extracts ship and fit name", () => {
    expect(parseEftHeader("[Coercer Navy Issue, Wolfpack DPS]\nGatling Pulse Laser II"))
      .toEqual({ ship: "Coercer Navy Issue", fitName: "Wolfpack DPS" });
  });

  it("keeps commas that appear inside the fit name", () => {
    expect(parseEftHeader("[Rifter, Cheap, Cheerful]"))
      .toEqual({ ship: "Rifter", fitName: "Cheap, Cheerful" });
  });

  it("returns null when there is no EFT header", () => {
    expect(parseEftHeader("")).toBeNull();
    expect(parseEftHeader(null)).toBeNull();
    expect(parseEftHeader("Gatling Pulse Laser II")).toBeNull();
    expect(parseEftHeader("[NoComma]")).toBeNull();
    expect(parseEftHeader("[, Just a fit name]")).toBeNull();
  });
});

describe("parseEftFitting", () => {
  it("counts the hull once, from the header line", () => {
    const items = parseEftFitting("[Rifter, Solo]\n200mm AutoCannon II");
    expect(items).toContainEqual({ name: "Rifter", qty: 1 });
    expect(items).toContainEqual({ name: "200mm AutoCannon II", qty: 1 });
  });

  it("honours the 'x N' quantity suffix", () => {
    expect(parseEftFitting("Nanite Repair Paste x50"))
      .toEqual([{ name: "Nanite Repair Paste", qty: 50 }]);
  });

  it("sums repeated lines", () => {
    expect(parseEftFitting("200mm AutoCannon II\n200mm AutoCannon II\n200mm AutoCannon II x2"))
      .toEqual([{ name: "200mm AutoCannon II", qty: 4 }]);
  });

  it("drops bracketed slot separators after the header", () => {
    const items = parseEftFitting("[Rifter, Solo]\n[Empty High slot]\n200mm AutoCannon II");
    expect(items.map((i) => i.name)).toEqual(["Rifter", "200mm AutoCannon II"]);
  });

  it("drops the unbracketed empty-slot variant so it isn't counted unresolved", () => {
    for (const slot of ["high", "med", "mid", "low", "rig", "subsystem"]) {
      expect(parseEftFitting(`Empty ${slot} slot`)).toEqual([]);
      expect(parseEftFitting(`EMPTY ${slot.toUpperCase()} SLOT`)).toEqual([]);
    }
  });

  it("skips comment lines and blanks", () => {
    expect(parseEftFitting("// a note\n# another\n\nRifter")).toEqual([{ name: "Rifter", qty: 1 }]);
  });

  it("returns an empty array for non-strings", () => {
    expect(parseEftFitting(null)).toEqual([]);
    expect(parseEftFitting(undefined)).toEqual([]);
  });
});

describe("fittingHash", () => {
  it("is stable for the same text", () => {
    expect(fittingHash("[Rifter, Solo]")).toBe(fittingHash("[Rifter, Solo]"));
  });

  it("changes when the fitting changes", () => {
    expect(fittingHash("[Rifter, Solo]")).not.toBe(fittingHash("[Rifter, Solo!]"));
  });

  it("handles null without throwing", () => {
    expect(typeof fittingHash(null)).toBe("string");
  });
});

describe("validateContract", () => {
  const required = [
    { name: "Rifter", type_id: 587, qty: 1 },
    { name: "200mm AutoCannon II", type_id: 2905, qty: 3 },
  ];

  it("passes when every required item is present at qty", () => {
    const r = validateContract([
      { type_id: 587, quantity: 1, is_included: true },
      { type_id: 2905, quantity: 3, is_included: true },
    ], required);
    expect(r.complete).toBe(true);
    expect(r.missing).toEqual([]);
  });

  it("allows extras", () => {
    const r = validateContract([
      { type_id: 587, quantity: 1, is_included: true },
      { type_id: 2905, quantity: 8, is_included: true },
      { type_id: 12345, quantity: 100, is_included: true },
    ], required);
    expect(r.complete).toBe(true);
  });

  it("sums duplicate stacks of the same type", () => {
    const r = validateContract([
      { type_id: 587, quantity: 1, is_included: true },
      { type_id: 2905, quantity: 2, is_included: true },
      { type_id: 2905, quantity: 1, is_included: true },
    ], required);
    expect(r.complete).toBe(true);
  });

  it("ignores items the contract is asking for rather than giving", () => {
    const r = validateContract([
      { type_id: 587, quantity: 1, is_included: true },
      { type_id: 2905, quantity: 3, is_included: false },
    ], required);
    expect(r.complete).toBe(false);
    expect(r.missing).toEqual([
      { name: "200mm AutoCannon II", type_id: 2905, need: 3, have: 0 },
    ]);
  });

  it("enumerates partial shortfalls with what is actually there", () => {
    const r = validateContract([
      { type_id: 587, quantity: 1, is_included: true },
      { type_id: 2905, quantity: 1, is_included: true },
    ], required);
    expect(r.missing).toEqual([
      { name: "200mm AutoCannon II", type_id: 2905, need: 3, have: 1 },
    ]);
  });

  it("treats an empty contract as missing everything", () => {
    expect(validateContract([], required).missing).toHaveLength(2);
    expect(validateContract(null, required).missing).toHaveLength(2);
  });

  it("is vacuously complete with no requirements", () => {
    expect(validateContract([], []).complete).toBe(true);
    expect(validateContract([], null).complete).toBe(true);
  });
});

describe("stockStatus", () => {
  it("is null until contracts have loaded — unknown is not 'needed'", () => {
    expect(stockStatus(0, 5, false)).toBeNull();
  });

  it("classifies against the target", () => {
    expect(stockStatus(0, 5, true)).toBe("needed");
    expect(stockStatus(2, 5, true)).toBe("low");
    expect(stockStatus(5, 5, true)).toBe("in_stock");
    expect(stockStatus(9, 5, true)).toBe("in_stock");
  });
});

describe("burnRates", () => {
  const doctrine = [
    { doctrine: "WOLFPACK", name: "Coercer", target: 5 },
    { doctrine: "WOLFPACK", name: "Unsold", target: 5 },
    { doctrine: "REF", name: "Reference", target: 0 },
  ];
  const finished = [
    { title: "WOLFPACK - Coercer" },
    { title: "  wolfpack \u00A0\u2013 Coercer " }, // nbsp + en dash + sloppy spacing, same fit
    { title: "REF - Reference" },
  ];

  it("counts sales per entry over the window", () => {
    const map = burnRates(finished, doctrine, 30);
    expect(map.get("WOLFPACK|Coercer")).toEqual({ sold: 2, perDay: 2 / 30 });
  });

  it("omits entries with no sales rather than reporting zero", () => {
    expect(burnRates(finished, doctrine, 30).has("WOLFPACK|Unsold")).toBe(false);
  });

  it("ignores reference-only fits (target 0)", () => {
    expect(burnRates(finished, doctrine, 30).has("REF|Reference")).toBe(false);
  });

  it("returns an empty map for missing or nonsensical input", () => {
    expect(burnRates(null, doctrine, 30).size).toBe(0);
    expect(burnRates([], doctrine, 30).size).toBe(0);
    expect(burnRates(finished, doctrine, 0).size).toBe(0);
  });
});

describe("burnLabel", () => {
  it("says nothing when there is no sales history", () => {
    expect(burnLabel(null, 5)).toBeNull();
    expect(burnLabel({ perDay: 0 }, 5)).toBeNull();
  });

  it("reports the rate alone when stock is empty — no 0-day projection", () => {
    expect(burnLabel({ perDay: 1 }, 0)).toEqual({ label: "~7.0/wk sold", urgent: false });
  });

  it("flags under a week as urgent", () => {
    const r = burnLabel({ perDay: 1 }, 3);
    expect(r.urgent).toBe(true);
    expect(r.label).toContain("3d left");
  });

  it("reports days left without urgency under a month", () => {
    const r = burnLabel({ perDay: 1 }, 20);
    expect(r.urgent).toBe(false);
    expect(r.label).toContain("20d left");
  });

  it("drops the projection entirely past a month", () => {
    expect(burnLabel({ perDay: 1 }, 90)).toEqual({ label: "7.0/wk", urgent: false });
  });

  it("switches to a per-day rate when weekly sales are below one", () => {
    expect(burnLabel({ perDay: 0.1 }, 0).label).toBe("~0.10/day sold");
  });

  it("never claims zero days left", () => {
    expect(burnLabel({ perDay: 100 }, 1).label).toContain("1d left");
  });
});

describe("sortStatusRows", () => {
  const rows = [
    { key: "a", doctrine: "BRAWL", name: "Zealot", currentStock: 5, target: 5, avgListed: 300, status: "in_stock" },
    { key: "b", doctrine: "ALPHA", name: "Rifter", currentStock: 0, target: 3, avgListed: null, status: "needed" },
    { key: "c", doctrine: "CHARLIE", name: "Muninn", currentStock: 1, target: 4, avgListed: 100, status: "low" },
  ];

  it("orders by urgency by default", () => {
    expect(sortStatusRows(rows, "status", "asc").map((r) => r.status))
      .toEqual(["needed", "low", "in_stock"]);
  });

  it("reverses on desc", () => {
    expect(sortStatusRows(rows, "status", "desc").map((r) => r.status))
      .toEqual(["in_stock", "low", "needed"]);
  });

  it("sorts strings alphabetically", () => {
    expect(sortStatusRows(rows, "doctrine", "asc").map((r) => r.doctrine))
      .toEqual(["ALPHA", "BRAWL", "CHARLIE"]);
  });

  it("sorts a missing average below every real price", () => {
    expect(sortStatusRows(rows, "avg", "asc")[0].avgListed).toBeNull();
  });

  it("reads suggested prices from the external map", () => {
    const prices = { a: 10, b: 30, c: 20 };
    expect(sortStatusRows(rows, "suggested", "desc", prices).map((r) => r.key))
      .toEqual(["b", "c", "a"]);
  });

  it("does not mutate the input array", () => {
    const before = [...rows];
    sortStatusRows(rows, "doctrine", "asc");
    expect(rows).toEqual(before);
  });
});

describe("sortRows", () => {
  const rows = [
    { name: "b", isk: 200, avgPrice: null },
    { name: "a", isk: 300, avgPrice: 5 },
    { name: "c", isk: 100, avgPrice: 9 },
  ];

  it("sorts numerically", () => {
    expect(sortRows(rows, "isk", "desc").map((r) => r.isk)).toEqual([300, 200, 100]);
  });

  it("sorts strings alphabetically", () => {
    expect(sortRows(rows, "name", "asc").map((r) => r.name)).toEqual(["a", "b", "c"]);
  });

  it("sorts nulls last in both directions — unknown is not small", () => {
    expect(sortRows(rows, "avgPrice", "asc").at(-1).avgPrice).toBeNull();
    expect(sortRows(rows, "avgPrice", "desc").at(-1).avgPrice).toBeNull();
  });

  it("returns a copy untouched when no column is given", () => {
    const out = sortRows(rows, null, "asc");
    expect(out).toEqual(rows);
    expect(out).not.toBe(rows);
  });

  it("tolerates missing input", () => {
    expect(sortRows(null, "isk", "asc")).toEqual([]);
  });
});

describe("priceDrift", () => {
  it("returns null when there is nothing to compare", () => {
    expect(priceDrift({ count: 0, isk: 0 })).toBeNull();
    expect(priceDrift({ avgPrice: 100, recentAvgPrice: null })).toBeNull();
    expect(priceDrift({ avgPrice: 0, recentAvgPrice: 50, count: 9, recentCount: 9 })).toBeNull();
  });

  it("computes the percentage move", () => {
    const d = priceDrift({ avgPrice: 100, recentAvgPrice: 130, count: 9, recentCount: 9 });
    expect(d.pct).toBeCloseTo(0.3);
    expect(d.significant).toBe(true);
  });

  it("is not significant below the threshold", () => {
    expect(priceDrift({ avgPrice: 100, recentAvgPrice: 105, count: 9, recentCount: 9 }).significant)
      .toBe(false);
  });

  it("is not significant on a tiny sample, however big the move", () => {
    const d = priceDrift({ avgPrice: 100, recentAvgPrice: 20, count: 9, recentCount: 1 });
    expect(d.pct).toBeCloseTo(-0.8);
    expect(d.significant).toBe(false);
  });

  it("derives the all-time average from totals when avgPrice is absent", () => {
    const d = priceDrift({ isk: 900, count: 9, recentAvgPrice: 200, recentCount: 9 });
    expect(d.pct).toBeCloseTo(1.0);
  });
});

describe("buildCsv", () => {
  const cols = [
    { key: "doctrine", label: "Doctrine" },
    { key: "isk", label: "ISK" },
  ];

  it("writes a header row and one row per record", () => {
    expect(buildCsv([{ doctrine: "WOLFPACK", isk: 12 }], cols))
      .toBe("Doctrine,ISK\nWOLFPACK,12");
  });

  it("quotes cells containing commas, quotes or newlines", () => {
    expect(buildCsv([{ doctrine: 'A, "B"', isk: 1 }], cols))
      .toBe('Doctrine,ISK\n"A, ""B""",1');
    expect(buildCsv([{ doctrine: "two\nlines", isk: 1 }], cols))
      .toBe('Doctrine,ISK\n"two\nlines",1');
  });

  it("renders null and undefined as empty cells", () => {
    expect(buildCsv([{ doctrine: null, isk: undefined }], cols)).toBe("Doctrine,ISK\n,");
  });

  it("supports computed columns", () => {
    const out = buildCsv([{ a: 2, b: 3 }], [{ label: "Sum", value: (r) => r.a + r.b }]);
    expect(out).toBe("Sum\n5");
  });

  it("emits just the header for no rows", () => {
    expect(buildCsv([], cols)).toBe("Doctrine,ISK");
    expect(buildCsv(null, cols)).toBe("Doctrine,ISK");
  });
});

describe("restockRows", () => {
  const rows = [
    { key: "a", doctrine: "W", name: "Coercer", currentStock: 1, target: 5, status: "low" },
    { key: "b", doctrine: "W", name: "Rifter", currentStock: 0, target: 2, status: "needed" },
    { key: "c", doctrine: "W", name: "Zealot", currentStock: 5, target: 5, status: "in_stock" },
  ];

  it("keeps only rows that need restocking", () => {
    expect(restockRows(rows).map((r) => r.fitting)).toEqual(["Coercer", "Rifter"]);
  });

  it("computes the shortfall and extends it by the unit price", () => {
    const [coercer] = restockRows(rows, { a: 100 });
    expect(coercer.need).toBe(4);
    expect(coercer.totalPrice).toBe(400);
  });

  it("leaves the total null when the price is unknown, rather than zero", () => {
    const [coercer] = restockRows(rows, {});
    expect(coercer.unitPrice).toBeNull();
    expect(coercer.totalPrice).toBeNull();
  });

  it("never reports a negative shortfall for overstocked rows", () => {
    const over = [{ key: "d", doctrine: "W", name: "Over", currentStock: 9, target: 5, status: "low" }];
    expect(restockRows(over)[0].need).toBe(0);
  });
});

describe("markupFromPercent", () => {
  it("converts a typed percentage to a multiplier", () => {
    expect(markupFromPercent("10")).toBe(1.1);
    expect(markupFromPercent("15")).toBe(1.15);
    expect(markupFromPercent(0)).toBe(1);
    expect(markupFromPercent("100")).toBe(2);
  });

  it("tolerates surrounding whitespace", () => {
    expect(markupFromPercent("  12  ")).toBe(1.12);
  });

  it("rounds away float noise so it isn't stored and echoed back forever", () => {
    // 1 + 7/100 is 1.0700000000000003 in IEEE754.
    expect(markupFromPercent("7")).toBe(1.07);
    expect(String(markupFromPercent("7"))).toBe("1.07");
  });

  it("rejects anything outside the accepted band", () => {
    expect(markupFromPercent("-1")).toBeNull();
    expect(markupFromPercent("101")).toBeNull();
    expect(markupFromPercent("900")).toBeNull();
  });

  it("rejects non-numeric input rather than coercing it", () => {
    for (const bad of ["", "  ", "abc", null, undefined, {}]) {
      expect(markupFromPercent(bad)).toBeNull();
    }
  });
});

describe("markupPct", () => {
  it("converts a multiplier back to whole percent", () => {
    expect(markupPct(1.1)).toBe(10);
    expect(markupPct(1)).toBe(0);
    expect(markupPct(1.155)).toBe(16);
  });

  it("falls back to the default for junk, so a header never reads NaN%", () => {
    expect(markupPct(undefined)).toBe(10);
    expect(markupPct(NaN)).toBe(10);
  });

  it("round-trips with markupFromPercent", () => {
    for (const p of [0, 5, 10, 15, 33, 100]) {
      expect(markupPct(markupFromPercent(String(p)))).toBe(p);
    }
  });
});

describe("applyMarkup", () => {
  it("scales every raw total", () => {
    expect(applyMarkup({ a: 100, b: 250 }, 1.1)).toEqual({ a: 110.00000000000001, b: 275 });
  });

  it("is identity at 0% markup", () => {
    expect(applyMarkup({ a: 100 }, 1)).toEqual({ a: 100 });
  });

  it("drops non-finite raw values instead of emitting NaN into the table", () => {
    expect(applyMarkup({ a: 100, b: null, c: undefined, d: "x", e: NaN }, 1.1)).toEqual({ a: 110.00000000000001 });
  });

  it("falls back to the default markup rather than zeroing every price", () => {
    expect(applyMarkup({ a: 100 }, 0)).toEqual({ a: 110.00000000000001 });
    expect(applyMarkup({ a: 100 }, NaN)).toEqual({ a: 110.00000000000001 });
    expect(applyMarkup({ a: 100 }, -2)).toEqual({ a: 110.00000000000001 });
  });

  it("handles a missing map", () => {
    expect(applyMarkup(null, 1.1)).toEqual({});
    expect(applyMarkup(undefined, 1.1)).toEqual({});
  });
});

describe("monthSeries", () => {
  const now = new Date(Date.UTC(2026, 7, 14)); // 2026-08

  it("zero-fills the months the rollup skipped", () => {
    const out = monthSeries(
      [{ month: "2026-05", count: 9, isk: 100 }, { month: "2026-07", count: 2, isk: 20 }],
      12,
      now
    );
    expect(out.map((m) => m.month)).toEqual(["2026-05", "2026-06", "2026-07", "2026-08"]);
    expect(out.map((m) => m.count)).toEqual([9, 0, 2, 0]);
    expect(out.map((m) => m.isk)).toEqual([100, 0, 20, 0]);
  });

  it("extends to the current month, so a quiet month shows as an empty bar", () => {
    const out = monthSeries([{ month: "2026-05", count: 1, isk: 5 }], 6, now);
    expect(out[out.length - 1]).toEqual({ month: "2026-08", count: 0, isk: 0 });
  });

  it("caps the window at the history that exists", () => {
    const out = monthSeries([{ month: "2026-07", count: 3, isk: 30 }], 24, now);
    expect(out).toHaveLength(2); // 07 + the current 08, not 24 empty bars
  });

  it("honours the window when there is more history than it asks for", () => {
    const monthly = [];
    for (let i = 1; i <= 12; i++) monthly.push({ month: `2025-${String(i).padStart(2, "0")}`, count: i, isk: i });
    const out = monthSeries(monthly, 6, now);
    expect(out).toHaveLength(6);
    expect(out[0].month).toBe("2026-03");
    expect(out[out.length - 1].month).toBe("2026-08");
  });

  it("crosses a year boundary", () => {
    const out = monthSeries([{ month: "2025-11", count: 4, isk: 40 }], 12, new Date(Date.UTC(2026, 0, 5)));
    expect(out.map((m) => m.month)).toEqual(["2025-11", "2025-12", "2026-01"]);
  });

  it("keeps a month stamped ahead of now rather than truncating it", () => {
    const out = monthSeries([{ month: "2026-09", count: 1, isk: 1 }], 12, now);
    expect(out.map((m) => m.month)).toEqual(["2026-09"]);
  });

  it("drops unparseable month keys", () => {
    const out = monthSeries(
      [{ month: "nonsense", count: 5, isk: 5 }, { month: "2026-13", count: 5, isk: 5 }, { month: "2026-08", count: 1, isk: 1 }],
      12,
      now
    );
    expect(out).toEqual([{ month: "2026-08", count: 1, isk: 1 }]);
  });

  it("returns nothing when there is no history at all", () => {
    expect(monthSeries([], 12, now)).toEqual([]);
    expect(monthSeries(null, 12, now)).toEqual([]);
  });
});

import {
  contractTitle,
  entryProblem,
  nextAutoRefreshAt,
  countdownLabel,
  AUTO_REFRESH_MS,
  AUTO_RETRY_MS,
} from "./doctrineLogic.js";

describe("contractTitle", () => {
  it("joins tag and name the way the matcher expects", () => {
    expect(contractTitle({ doctrine: "AKITE", name: "Sentinel Spendy" })).toBe("AKITE - Sentinel Spendy");
  });
  it("trims stray whitespace", () => {
    expect(contractTitle({ doctrine: " AKITE ", name: " Brutix " })).toBe("AKITE - Brutix");
  });
  it("produces a title that matches its own entry", () => {
    const e = { doctrine: "ABRAWL", name: "Exequror Navy Issue" };
    expect(normalizeTitle(contractTitle(e))).toBe(contractPattern(e));
  });
});

describe("entryProblem", () => {
  const lib = [{ id: "a", doctrine: "AKITE", name: "Brutix" }];
  it("refuses an empty tag or name", () => {
    expect(entryProblem({ doctrine: "", name: "X" }, [])).toMatch(/tag/);
    expect(entryProblem({ doctrine: "AKITE", name: "   " }, [])).toMatch(/name/);
  });
  it("refuses a duplicate even with different case and spacing", () => {
    expect(entryProblem({ doctrine: "akite", name: "  brutix " }, lib)).toMatch(/already/);
  });
  it("accepts a new title", () => {
    expect(entryProblem({ doctrine: "AKITE", name: "Sentinel" }, lib)).toBeNull();
  });
});

describe("nextAutoRefreshAt", () => {
  it("is due now when this browser never refreshed", () => {
    expect(nextAutoRefreshAt(null, null)).toBe(0);
  });
  it("is an hour after the last refresh", () => {
    expect(nextAutoRefreshAt(1000, null)).toBe(1000 + AUTO_REFRESH_MS);
  });
  it("backs off after a failure instead of retrying immediately", () => {
    const failed = 5000;
    expect(nextAutoRefreshAt(null, failed)).toBe(failed + AUTO_RETRY_MS);
    // The hourly attempt failed: retry after the back-off, not right away.
    const hourly = AUTO_REFRESH_MS + 10;
    expect(nextAutoRefreshAt(10, hourly)).toBe(hourly + AUTO_RETRY_MS);
  });
});

describe("countdownLabel", () => {
  it("rounds up to the minute", () => {
    expect(countdownLabel(61 * 1000)).toBe("in 2m");
    expect(countdownLabel(59 * 60 * 1000)).toBe("in 59m");
  });
  it("shows hours past the hour", () => {
    expect(countdownLabel(60 * 60 * 1000)).toBe("in 1h");
    expect(countdownLabel(65 * 60 * 1000)).toBe("in 1h 5m");
  });
  it("says any moment when due", () => {
    expect(countdownLabel(0)).toBe("any moment");
    expect(countdownLabel(-5)).toBe("any moment");
  });
});
