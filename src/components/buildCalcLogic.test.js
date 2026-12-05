import { describe, it, expect } from "vitest";
import {
  materialQuantity, rigSecurityMultiplier, materialBonuses, jobInstallCost, normalizeInputs,
  computeBuild, buildNotes, fmtPct, profitTone, readSettings, pushRecent, STORE_KEY, DEFAULTS,
  adjustedPriceMap, manufacturingIndices, withEsi, encodeMake, decodeMake,
  costStack, priceLadder, compareSystems, feeSummary,
  gateAdjacency, jumpsFrom, comparisonSystems, visibleComparison, readPins, togglePin, PINS_KEY, MAX_PINS,
  salePrice, breakEvenPrice, saleFeeShare, parseIskInput,
} from "./buildCalcLogic.js";

const DATA = {
  blueprint: { typeId: 1000, name: "Widget Blueprint" },
  product: { typeId: 2000, name: "Widget", quantityPerRun: 1, sell: 2_000_000, buy: 1_800_000, adjusted: 1_500_000 },
  materials: [
    { typeId: 34, name: "Tritanium", quantity: 100_000, sell: 5, buy: 4, adjusted: 4.5 },
    { typeId: 35, name: "Pyerite", quantity: 20_000, sell: 10, buy: 9, adjusted: 9.5 },
    { typeId: 99, name: "Doohickey", quantity: 1, sell: 100_000, buy: 90_000, adjusted: 95_000 },
  ],
  adjustedAvailable: true,
  system: { id: 30000142, name: "Jita", security: 0.946, region: "The Forge", costIndex: 0.05 },
  pricedAt: "2026-11-17T10:00:00Z",
};

const ZERO_FEES = { salesTaxPct: 0, brokerFeePct: 0, facilityTaxPct: 0, sccPct: 0 };

describe("materialQuantity", () => {
  it("applies ME and rounds up", () => {
    expect(materialQuantity(100, 1, { me: 10 })).toBe(90);
    expect(materialQuantity(105, 1, { me: 10 })).toBe(95); // 94.5 → 95
  });

  it("never drops below one unit per run", () => {
    expect(materialQuantity(1, 100, { me: 10 })).toBe(100);
    expect(materialQuantity(1, 1, { me: 10, structurePct: 1, rigPct: 4.2 })).toBe(1);
  });

  it("rounds to two decimals before the ceiling, as EVE does", () => {
    // 100 × 0.99 × 0.99 … would float to 98.01000000000001 without the round.
    expect(materialQuantity(100, 1, { structurePct: 1, rigPct: 1 })).toBe(99);
  });

  it("stacks ME, structure and rig multiplicatively", () => {
    // 1000 × 0.9 × 0.99 × 0.958 = 853.578 → 854
    expect(materialQuantity(1000, 1, { me: 10, structurePct: 1, rigPct: 4.2 })).toBe(854);
  });

  it("is 0 for nonsense", () => {
    expect(materialQuantity(0, 1)).toBe(0);
    expect(materialQuantity(10, 0)).toBe(0);
    expect(materialQuantity(null, 1)).toBe(0);
  });

  it("clamps ME into 0–10", () => {
    expect(materialQuantity(100, 1, { me: 25 })).toBe(90);
    expect(materialQuantity(100, 1, { me: -5 })).toBe(100);
  });
});

describe("rigSecurityMultiplier", () => {
  it("is 1 / 1.9 / 2.1 by security band, rounding as EVE shows it", () => {
    expect(rigSecurityMultiplier(0.946)).toBe(1);
    expect(rigSecurityMultiplier(0.45)).toBe(1);
    expect(rigSecurityMultiplier(0.44)).toBe(1.9);
    expect(rigSecurityMultiplier(0.1)).toBe(1.9);
    expect(rigSecurityMultiplier(0.04)).toBe(2.1);
    expect(rigSecurityMultiplier(-0.5)).toBe(2.1);
  });

  it("treats unknown security as high-sec (the smallest bonus)", () => {
    expect(rigSecurityMultiplier(null)).toBe(1);
    expect(rigSecurityMultiplier(undefined)).toBe(1);
  });
});

describe("materialBonuses", () => {
  it("gives an NPC station no rig, whatever the select says", () => {
    expect(materialBonuses({ structure: "station", rig: "t2", security: -1 })).toEqual({ structurePct: 0, rigPct: 0, jobCostPct: 0 });
  });

  it("scales the rig by security", () => {
    const b = materialBonuses({ structure: "raitaru", rig: "t1", security: 0.2 });
    expect(b.structurePct).toBe(1);
    expect(b.rigPct).toBeCloseTo(3.8);
    expect(b.jobCostPct).toBe(3);
  });
});

describe("jobInstallCost", () => {
  it("charges the index, facility tax and SCC on EIV at ME0", () => {
    const j = jobInstallCost({
      materials: [{ quantity: 10, adjusted: 100 }], runs: 2, costIndex: 0.05,
      jobCostPct: 0, facilityTaxPct: 0.25, sccPct: 4,
    });
    expect(j.eiv).toBe(2000);
    expect(j.systemCost).toBeCloseTo(100);
    expect(j.facilityTax).toBeCloseTo(5);
    expect(j.scc).toBeCloseTo(80);
    expect(j.total).toBeCloseTo(185);
  });

  it("lets the structure's bonus reduce the system cost only", () => {
    const j = jobInstallCost({ materials: [{ quantity: 1, adjusted: 1000 }], runs: 1, costIndex: 0.1, jobCostPct: 5, facilityTaxPct: 1, sccPct: 4 });
    expect(j.systemCost).toBeCloseTo(95);
    expect(j.facilityTax).toBeCloseTo(10);
    expect(j.scc).toBeCloseTo(40);
  });

  it("is null without an index — never a free job", () => {
    expect(jobInstallCost({ materials: [{ quantity: 1, adjusted: 1 }], runs: 1, costIndex: null })).toBeNull();
    expect(jobInstallCost({ materials: [{ quantity: 1, adjusted: 1 }], runs: 1, costIndex: undefined })).toBeNull();
  });

  it("keeps a real index of 0 (a quiet system is cheap, not unknown)", () => {
    const j = jobInstallCost({ materials: [{ quantity: 1, adjusted: 1000 }], runs: 1, costIndex: 0, sccPct: 4 });
    expect(j.systemCost).toBe(0);
    expect(j.total).toBeCloseTo(40);
  });

  it("is null when a material has no price of any kind", () => {
    expect(jobInstallCost({ materials: [{ quantity: 1, adjusted: 1 }, { quantity: 1, adjusted: null, average: null, sell: null }], runs: 1, costIndex: 0.1 })).toBeNull();
  });

  it("values a material with no adjusted price at ESI's average, then Jita sell, and says so", () => {
    const j = jobInstallCost({
      materials: [
        { typeId: 1, name: "Tritanium", quantity: 10, adjusted: 4, sell: 5 },
        { typeId: 2, name: "Sansha NET Resonator", quantity: 2, adjusted: null, average: 2_700_000, sell: 2_800_000 },
        { typeId: 3, name: "Life Support Backup Unit", quantity: 1, adjusted: null, average: null, sell: 100_000 },
      ],
      runs: 1, costIndex: 0.1, sccPct: 0,
    });
    expect(j.eiv).toBe(40 + 5_400_000 + 100_000);
    expect(j.estimated).toEqual([
      { typeId: 2, name: "Sansha NET Resonator", source: "average" },
      { typeId: 3, name: "Life Support Backup Unit", source: "jita" },
    ]);
  });

  it("is not an estimate when every material has an adjusted price", () => {
    expect(jobInstallCost({ materials: [{ quantity: 1, adjusted: 5, average: 9, sell: 10 }], runs: 1, costIndex: 0.1 }).estimated).toEqual([]);
  });
});

describe("normalizeInputs", () => {
  it("clamps into EVE's ranges and fills defaults", () => {
    const n = normalizeInputs({ runs: "0", me: "12", structure: "castle", buyFrom: "x", salesTaxPct: "" });
    expect(n.runs).toBe(1);
    expect(n.me).toBe(10);
    expect(n.structure).toBe("station");
    expect(n.buyFrom).toBe("sell");
    expect(n.salesTaxPct).toBe(DEFAULTS.salesTaxPct);
  });

  it("keeps an explicit 0 fee", () => {
    expect(normalizeInputs({ salesTaxPct: 0, brokerFeePct: "0" })).toMatchObject({ salesTaxPct: 0, brokerFeePct: 0 });
  });
});

describe("computeBuild", () => {
  it("adds materials, job cost and fees up to a profit", () => {
    const r = computeBuild(DATA, { runs: 1, me: 0, ...ZERO_FEES });
    // 100k×5 + 20k×10 + 1×100k = 800k
    expect(r.materialCost).toBe(800_000);
    // EIV = 100k×4.5 + 20k×9.5 + 95k = 735k; × 5% = 36,750
    expect(r.job.total).toBeCloseTo(36_750);
    expect(r.totalCost).toBeCloseTo(836_750);
    expect(r.gross).toBe(2_000_000);
    expect(r.profit).toBeCloseTo(1_163_250);
    expect(r.margin).toBeCloseTo(1_163_250 / 2_000_000);
    expect(r.costPerUnit).toBeCloseTo(836_750);
  });

  it("takes broker + tax off a sell order, tax only off an instant sale", () => {
    const sellOrder = computeBuild(DATA, { ...ZERO_FEES, salesTaxPct: 4, brokerFeePct: 3 });
    expect(sellOrder.saleBroker).toBeCloseTo(60_000);
    expect(sellOrder.salesTax).toBeCloseTo(80_000);
    expect(sellOrder.net).toBeCloseTo(1_860_000);
    const instant = computeBuild(DATA, { ...ZERO_FEES, salesTaxPct: 4, brokerFeePct: 3, sellTo: "buy" });
    expect(instant.gross).toBe(1_800_000);
    expect(instant.saleBroker).toBe(0);
    expect(instant.net).toBeCloseTo(1_728_000);
  });

  it("charges the broker fee on materials bought with buy orders", () => {
    const r = computeBuild(DATA, { ...ZERO_FEES, brokerFeePct: 3, buyFrom: "buy" });
    // 100k×4 + 20k×9 + 90k = 670k
    expect(r.materialCost).toBe(670_000);
    expect(r.materialBroker).toBeCloseTo(20_100);
  });

  it("scales by runs and the product's per-run quantity", () => {
    const data = { ...DATA, product: { ...DATA.product, quantityPerRun: 100 } };
    const r = computeBuild(data, { ...ZERO_FEES, runs: 3 });
    expect(r.units).toBe(300);
    expect(r.gross).toBe(600_000_000);
  });

  it("states no cost or profit when a material has no price", () => {
    const data = { ...DATA, materials: [...DATA.materials, { typeId: 7, name: "Mystery", quantity: 5, sell: null, buy: null, adjusted: 1 }] };
    const r = computeBuild(data, ZERO_FEES);
    expect(r.missing).toBe(1);
    expect(r.materialCost).toBeNull();
    expect(r.totalCost).toBeNull();
    expect(r.profit).toBeNull();
    expect(r.margin).toBeNull();
    expect(r.materialPartial).toBe(800_000);
    expect(r.notes.join(" ")).toMatch(/1 material has no Jita sell order price/);
  });

  it("states no revenue or profit when the product has no price", () => {
    const r = computeBuild({ ...DATA, product: { ...DATA.product, sell: null } }, ZERO_FEES);
    expect(r.gross).toBeNull();
    expect(r.profit).toBeNull();
    expect(r.totalCost).not.toBeNull();
  });

  it("leaves the job cost out, and says so, with no system", () => {
    const r = computeBuild({ ...DATA, system: null }, ZERO_FEES);
    expect(r.job).toBeNull();
    expect(r.jobIncluded).toBe(false);
    expect(r.totalCost).toBe(800_000);
    expect(r.notes.join(" ")).toMatch(/Pick the system/);
  });

  it("says why when the system has no index", () => {
    const r = computeBuild({ ...DATA, system: { ...DATA.system, costIndex: null } }, ZERO_FEES);
    expect(r.notes.join(" ")).toMatch(/No cost index for Jita/);
  });

  it("applies the rig bonus from the system's security", () => {
    const low = { ...DATA, system: { ...DATA.system, security: 0.3 } };
    const r = computeBuild(low, { ...ZERO_FEES, me: 10, structure: "raitaru", rig: "t1" });
    // 100000 × 0.9 × 0.99 × (1 − 0.038) = 85,714.2 → 85,715 (rounded to 2dp first)
    expect(r.lines[0].quantity).toBe(Math.max(1, Math.ceil(Math.round(100000 * 0.9 * 0.99 * (1 - 0.038) * 100) / 100)));
    expect(r.bonuses.rigPct).toBeCloseTo(3.8);
  });

  it("does not let ME lower the job cost", () => {
    const me0 = computeBuild(DATA, { ...ZERO_FEES, me: 0 });
    const me10 = computeBuild(DATA, { ...ZERO_FEES, me: 10 });
    expect(me10.job.total).toBeCloseTo(me0.job.total);
    expect(me10.materialCost).toBeLessThan(me0.materialCost);
  });
});

describe("buildNotes", () => {
  it("names the adjusted-price outage apart from a missing index", () => {
    const notes = buildNotes({ data: { ...DATA, adjustedAvailable: false }, missing: 0, job: null, unitSale: 1, inputs: {} });
    expect(notes.join(" ")).toMatch(/adjusted prices couldn't be read/);
  });
});

describe("formatting", () => {
  it("fmtPct signs and dashes", () => {
    expect(fmtPct(0.1234)).toBe("+12.3%");
    expect(fmtPct(-0.05)).toBe("−5.0%");
    expect(fmtPct(null)).toBe("—");
  });

  it("profitTone never colors an unknown", () => {
    expect(profitTone(null)).toBeUndefined();
    expect(profitTone(5)).toBe("sell");
    expect(profitTone(-5)).toBe("loss");
  });
});

describe("settings", () => {
  const store = (obj) => ({ getItem: (k) => (k in obj ? obj[k] : null), setItem() {} });

  it("starts the fees from the ones saved on Appraise", () => {
    const s = readSettings(store({ "conduit:appraise:salesTax": "3.37", "conduit:appraise:brokerFee": "1.5" }));
    expect(s.salesTaxPct).toBe(3.37);
    expect(s.brokerFeePct).toBe(1.5);
  });

  it("prefers what was set here, and survives junk", () => {
    const s = readSettings(store({ [STORE_KEY]: JSON.stringify({ salesTaxPct: 2, me: 7 }), "conduit:appraise:salesTax": "4" }));
    expect(s.salesTaxPct).toBe(2);
    expect(s.me).toBe(7);
    expect(readSettings(store({ [STORE_KEY]: "{not json" })).runs).toBe(1);
    expect(readSettings(null).runs).toBe(1);
  });

  it("pushRecent dedupes and caps", () => {
    let list = [];
    for (const n of ["A", "B", "a", "C", "D", "E", "F", "G", "H", "I"]) list = pushRecent(list, n);
    expect(list[0]).toBe("I");
    expect(list).toHaveLength(8);
    expect(list.filter((x) => x.toLowerCase() === "a")).toHaveLength(1);
  });
});

describe("ESI tables", () => {
  it("manufacturingIndices keeps a real 0 and skips systems without one", () => {
    expect(manufacturingIndices([
      { solar_system_id: 1, cost_indices: [{ activity: "manufacturing", cost_index: 0.05 }, { activity: "copying", cost_index: 0.1 }] },
      { solar_system_id: 2, cost_indices: [{ activity: "manufacturing", cost_index: 0 }] },
      { solar_system_id: 3, cost_indices: [{ activity: "invention", cost_index: 0.2 }] },
    ])).toEqual({ 1: 0.05, 2: 0 });
    expect(manufacturingIndices(null)).toEqual({});
  });

  it("adjustedPriceMap keeps adjusted and average apart, null rather than 0", () => {
    expect(adjustedPriceMap([
      { type_id: 34, adjusted_price: 4.5, average_price: 4.7 },
      { type_id: 35, adjusted_price: 0, average_price: 9 },
      { type_id: 36 },
    ])).toEqual({ 34: { adjusted: 4.5, average: 4.7 }, 35: { adjusted: null, average: 9 } });
  });

  const BARE = {
    product: { typeId: 2000, sell: 10 },
    materials: [{ typeId: 34, quantity: 10, sell: 1 }],
    system: { id: 30000142, name: "Jita", security: 0.9 },
  };

  it("withEsi folds both tables in", () => {
    const d = withEsi(BARE, { adjusted: { 34: { adjusted: 4, average: 4.2 }, 2000: { adjusted: 9, average: null } }, indices: { 30000142: 0.07 } });
    expect(d.materials[0].adjusted).toBe(4);
    expect(d.product.adjusted).toBe(9);
    expect(d.system.costIndex).toBe(0.07);
    expect(d.adjustedAvailable).toBe(true);
    expect(computeBuild(d, {}).job).not.toBeNull();
  });

  it("withEsi leaves the job cost out, and says why, when a table failed", () => {
    const noIdx = withEsi(BARE, { adjusted: { 34: { adjusted: 4, average: null } }, indices: null });
    expect(noIdx.system.costIndex).toBeNull();
    expect(computeBuild(noIdx, {}).notes.join(" ")).toMatch(/cost indices couldn't be read/);
    const noAdj = withEsi(BARE, { adjusted: null, indices: { 30000142: 0.07 } });
    expect(noAdj.materials[0].adjusted).toBeNull();
    expect(computeBuild(noAdj, {}).notes.join(" ")).toMatch(/adjusted prices couldn't be read/);
  });

  it("withEsi says 'no cost index' for a system missing from a table that loaded", () => {
    const d = withEsi(BARE, { adjusted: { 34: { adjusted: 4, average: null } }, indices: { 1: 0.1 } });
    expect(computeBuild(d, {}).notes.join(" ")).toMatch(/No cost index for Jita/);
  });
});

describe("a material CCP gives no adjusted price (0.152.1)", () => {
  const PHANTASM = {
    product: { typeId: 17718, name: "Phantasm", quantityPerRun: 1, sell: 210_800_000 },
    materials: [
      { typeId: 34, name: "Tritanium", quantity: 648_000, sell: 4.15 },
      { typeId: 17730, name: "Sansha NET Resonator", quantity: 60, sell: 2_800_000 },
    ],
    system: { id: 30003069, name: "Huola", security: 0.4 },
  };
  const esi = { 34: { adjusted: 4, average: 4.1 }, 17730: { adjusted: null, average: 2_650_000 } };

  it("includes the job cost, valued at ESI's average, and says it is an estimate", () => {
    const r = computeBuild(withEsi(PHANTASM, { adjusted: esi, indices: { 30003069: 0.05 } }), { sccPct: 0, facilityTaxPct: 0 });
    expect(r.jobIncluded).toBe(true);
    expect(r.job.eiv).toBeCloseTo(648_000 * 4 + 60 * 2_650_000);
    expect(r.notes.join(" ")).toMatch(/no adjusted price for Sansha NET Resonator.*an estimate/);
    expect(r.notes.join(" ")).not.toMatch(/isn't included/);
  });

  it("still leaves the job cost out when ESI's price table couldn't be read", () => {
    const r = computeBuild(withEsi(PHANTASM, { adjusted: null, indices: { 30003069: 0.05 } }), {});
    expect(r.job).toBeNull();
    expect(r.notes.join(" ")).toMatch(/adjusted prices couldn't be read/);
  });
});

describe("building components yourself (0.180.0)", () => {
  const COMP = {
    ...DATA,
    materials: [
      { typeId: 34, name: "Tritanium", quantity: 100_000, sell: 5, buy: 4, adjusted: 4.5 },
      { typeId: 99, name: "Doohickey", quantity: 10, sell: 100_000, buy: 90_000, adjusted: 95_000 },
    ],
    components: {
      99: {
        blueprintTypeId: 199,
        quantityPerRun: 1,
        materials: [{ typeId: 35, name: "Pyerite", quantity: 1000, sell: 10, buy: 9, adjusted: 10 }],
      },
    },
  };

  it("buys every material unless asked to build", () => {
    const r = computeBuild(COMP, { runs: 1, ...ZERO_FEES });
    expect(r.materialCost).toBe(500_000 + 1_000_000);
    expect(r.builtCount).toBe(0);
    expect(r.componentJobs).toBeNull();
    expect(r.lines.find((l) => l.typeId === 99).buildable).toBe(true);
    expect(r.lines.find((l) => l.typeId === 34).buildable).toBe(false);
  });

  it("swaps a built component's buy price for its own materials and job", () => {
    const r = computeBuild(COMP, { runs: 1, ...ZERO_FEES }, [99]);
    const line = r.lines.find((l) => l.typeId === 99);
    expect(line.built).toBe(true);
    expect(line.build.runs).toBe(10);
    expect(line.build.lines[0].quantity).toBe(10_000);
    // Materials: Tritanium 500k + Pyerite 10,000 × 10 = 100k.
    expect(r.materialCost).toBe(600_000);
    // Component job: EIV 1000 × 10 runs × 10 = 100k at a 5% index.
    expect(line.build.job.total).toBeCloseTo(5_000);
    expect(r.componentJobs).toBeCloseTo(5_000);
    expect(line.value).toBeCloseTo(105_000);
    expect(line.saving).toBeCloseTo(1_000_000 - 105_000);
    // The main job's EIV is still the main recipe's (the component's adjusted price).
    expect(r.job.eiv).toBe(100_000 * 4.5 + 10 * 95_000);
    expect(r.totalCost).toBeCloseTo(600_000 + r.job.total + 5_000);
  });

  it("applies the component ME, the structure and the rig to the component's materials", () => {
    const r = computeBuild(COMP, { runs: 1, componentMe: 10, structure: "raitaru", ...ZERO_FEES }, [99]);
    // 1000 × 10 × 0.9 × 0.99 = 8910
    expect(r.lines.find((l) => l.typeId === 99).build.lines[0].quantity).toBe(8910);
  });

  it("costs a whole run's output and reports the spare units", () => {
    const multi = { ...COMP, components: { 99: { ...COMP.components[99], quantityPerRun: 4 } } };
    const r = computeBuild(multi, { runs: 1, ...ZERO_FEES }, [99]);
    const b = r.lines.find((l) => l.typeId === 99).build;
    expect(b.runs).toBe(3);
    expect(b.made).toBe(12);
    expect(b.spare).toBe(2);
    expect(b.lines[0].quantity).toBe(3000);
  });

  it("an unpriced input to a built component makes the cost null, never free", () => {
    const noPrice = {
      ...COMP,
      components: { 99: { ...COMP.components[99], materials: [{ typeId: 35, name: "Pyerite", quantity: 1000, sell: null, buy: null, adjusted: 10 }] } },
    };
    const r = computeBuild(noPrice, { runs: 1, ...ZERO_FEES }, [99]);
    expect(r.materialCost).toBeNull();
    expect(r.profit).toBeNull();
    expect(r.lines.find((l) => l.typeId === 99).value).toBeNull();
    expect(r.notes.join(" ")).toMatch(/1 material has no Jita/);
  });

  it("a built component with no Jita price of its own is no longer missing", () => {
    const unsold = { ...COMP, materials: [COMP.materials[0], { ...COMP.materials[1], sell: null, buy: null }] };
    expect(computeBuild(unsold, { runs: 1 }).materialCost).toBeNull();
    const r = computeBuild(unsold, { runs: 1, ...ZERO_FEES }, [99]);
    expect(r.materialCost).toBe(600_000);
    expect(r.lines.find((l) => l.typeId === 99).saving).toBeNull();
  });

  it("leaves the component job out without a system, and says nothing extra", () => {
    const data = { ...COMP, system: null };
    const r = computeBuild(data, { runs: 1, ...ZERO_FEES }, [99]);
    expect(r.lines.find((l) => l.typeId === 99).build.job).toBeNull();
    expect(r.componentJobs).toBe(0);
    expect(r.componentJobGaps).toEqual(["Doohickey"]);
    expect(r.notes.filter((n) => /building Doohickey/.test(n))).toHaveLength(0);
  });

  it("names a component whose job cost can't be valued when the main one can", () => {
    const data = {
      ...COMP,
      components: { 99: { ...COMP.components[99], materials: [{ typeId: 35, name: "Pyerite", quantity: 1000, sell: null, buy: null, adjusted: null }] } },
    };
    const notes = computeBuild(data, { runs: 1 }, [99]).notes.join(" ");
    expect(notes).toMatch(/job cost of building Doohickey isn't included/);
  });

  it("ignores a built id that isn't a buildable material", () => {
    const r = computeBuild(COMP, { runs: 1, ...ZERO_FEES }, [34, 12345]);
    expect(r.builtCount).toBe(0);
  });

  it("says when the component check failed", () => {
    const r = computeBuild({ ...COMP, componentsChecked: false }, { runs: 1 });
    expect(r.notes.join(" ")).toMatch(/Couldn't check every material you could build/);
  });

  it("withEsi folds adjusted prices into component materials", () => {
    const out = withEsi({ ...COMP, components: { 99: { quantityPerRun: 1, materials: [{ typeId: 35, quantity: 1 }] } } },
      { adjusted: { 35: { adjusted: 7, average: 8 } } });
    expect(out.components[99].materials[0]).toMatchObject({ adjusted: 7, average: 8 });
  });

  it("clamps the component ME", () => {
    expect(normalizeInputs({ componentMe: 14 }).componentMe).toBe(10);
    expect(normalizeInputs({}).componentMe).toBe(0);
  });
});

describe("an estimated component job cost", () => {
  it("is named as an estimate", () => {
    const data = {
      ...DATA,
      materials: [{ typeId: 99, name: "Doohickey", quantity: 1, sell: 100_000, buy: 90_000, adjusted: 95_000 }],
      components: { 99: { quantityPerRun: 1, materials: [{ typeId: 70, name: "Odd", quantity: 1, sell: 50_000, buy: 40_000, adjusted: null, average: null }] } },
    };
    const r = computeBuild(data, { runs: 1 }, [99]);
    expect(r.componentJobEstimates).toEqual(["Doohickey"]);
    expect(r.notes.join(" ")).toMatch(/goes into Doohickey.*an estimate/);
  });
});

describe("Build choices in the link", () => {
  const data = {
    materials: [{ typeId: 34 }, { typeId: 57486 }, { typeId: 57479 }, { typeId: 57478 }],
    components: { 57479: {}, 57486: {}, 57478: {} },
  };

  it("leaves the link alone when nothing is built", () => {
    expect(encodeMake(data, [])).toBeNull();
  });

  it("says all when every component is built", () => {
    expect(encodeMake(data, [57478, 57479, 57486])).toBe("all");
    expect(decodeMake(data, "all").sort()).toEqual([57478, 57479, 57486]);
  });

  it("packs some into a short base-36 mask, in the materials' order, and round-trips", () => {
    // Order of buildables: 57486 (bit 0), 57479 (bit 1), 57478 (bit 2).
    expect(encodeMake(data, [57479])).toBe("2");
    expect(encodeMake(data, [57486, 57478])).toBe("5");
    expect(decodeMake(data, "5").sort()).toEqual([57478, 57486]);
  });

  it("keeps a capital's mix short", () => {
    const ids = Array.from({ length: 24 }, (_, i) => 21000 + i);
    const cap = { materials: ids.map((typeId) => ({ typeId })), components: Object.fromEntries(ids.map((id) => [id, {}])) };
    const some = ids.filter((_, i) => i % 3 !== 0);
    const code = encodeMake(cap, some);
    expect(code.length).toBeLessThanOrEqual(5);
    expect(decodeMake(cap, code)).toEqual(some);
  });

  it("ignores junk and bits past the parts list", () => {
    expect(decodeMake(data, "zzzz")).toEqual([57486, 57479, 57478]);
    expect(decodeMake(data, "57486,1")).toEqual([]);
    expect(decodeMake(data, "")).toEqual([]);
    expect(decodeMake(data, null)).toEqual([]);
  });
});

describe("pricing a product Jita doesn't sell (0.181.0)", () => {
  const CAP = { ...DATA, product: { ...DATA.product, sell: null, buy: null, average: 3_000_000 } };

  it("falls back to CCP's EVE-wide average, and says so", () => {
    const r = computeBuild(CAP, ZERO_FEES);
    expect(r.saleSource).toBe("average");
    expect(r.unitSale).toBe(3_000_000);
    expect(r.gross).toBe(3_000_000);
    expect(r.profit).not.toBeNull();
    expect(r.jitaSale).toBeNull();
    expect(r.referencePrice).toBe(3_000_000);
    expect(r.notes.join(" ")).toMatch(/EVE-wide average price — a reference/);
  });

  it("never uses the average when selling into buy orders", () => {
    const r = computeBuild(CAP, { ...ZERO_FEES, sellTo: "buy" });
    expect(r.saleSource).toBeNull();
    expect(r.profit).toBeNull();
    expect(r.notes.join(" ")).toMatch(/no Jita buy order price/);
  });

  it("an asking price overrides Jita and the average", () => {
    expect(computeBuild(CAP, ZERO_FEES, [], { askPrice: 2_500_000 }).saleSource).toBe("ask");
    const r = computeBuild(DATA, ZERO_FEES, [], { askPrice: 2_500_000 });
    expect(r.saleSource).toBe("ask");
    expect(r.unitSale).toBe(2_500_000);
    expect(r.jitaSale).toBe(2_000_000);
    expect(r.notes.join(" ")).not.toMatch(/average/);
  });

  it("ignores an asking price of 0 or less — never a free sale", () => {
    expect(salePrice(DATA.product, { sellTo: "sell" }, 0).source).toBe("jita");
    expect(salePrice(DATA.product, { sellTo: "sell" }, -5).source).toBe("jita");
  });

  it("states nothing with no Jita price, no average and no ask", () => {
    const r = computeBuild({ ...DATA, product: { ...DATA.product, sell: null } }, ZERO_FEES);
    expect(r.saleSource).toBeNull();
    expect(r.profit).toBeNull();
    expect(r.notes.join(" ")).toMatch(/Type your asking price/);
  });

  it("a contract pays no broker fee or sales tax", () => {
    const r = computeBuild(CAP, { ...ZERO_FEES, salesTaxPct: 4.5, brokerFeePct: 3, sellTo: "contract" });
    expect(r.saleBroker).toBe(0);
    expect(r.salesTax).toBe(0);
    expect(r.net).toBe(r.gross);
    expect(normalizeInputs({ sellTo: "contract" }).sellTo).toBe("contract");
    expect(normalizeInputs({ sellTo: "nonsense" }).sellTo).toBe("sell");
  });
});

describe("breakEvenPrice", () => {
  it("covers the cost after a sell order's fees", () => {
    const inputs = { sellTo: "sell", brokerFeePct: 3, salesTaxPct: 4.5 };
    expect(saleFeeShare(inputs)).toBeCloseTo(0.075);
    const p = breakEvenPrice(925_000, 1, inputs);
    expect(p).toBeCloseTo(1_000_000);
    // Selling at break-even nets exactly the cost.
    expect(p * (1 - saleFeeShare(inputs))).toBeCloseTo(925_000);
  });

  it("is per unit, and fee-free on a contract", () => {
    expect(breakEvenPrice(1_000, 4, { sellTo: "contract", brokerFeePct: 3, salesTaxPct: 4.5 })).toBe(250);
    expect(saleFeeShare({ sellTo: "buy", brokerFeePct: 3, salesTaxPct: 4.5 })).toBeCloseTo(0.045);
  });

  it("is null when the cost is unknown or the fees eat the sale", () => {
    expect(breakEvenPrice(null, 1, { sellTo: "sell" })).toBeNull();
    expect(breakEvenPrice(100, 1, { sellTo: "sell", brokerFeePct: 50, salesTaxPct: 50 })).toBeNull();
  });

  it("comes back on the result, null with an unpriced material", () => {
    const r = computeBuild(DATA, { ...ZERO_FEES, sellTo: "contract" });
    expect(r.breakEven).toBeCloseTo(r.totalCost);
    const unpriced = { ...DATA, materials: [...DATA.materials, { typeId: 7, name: "X", quantity: 1, sell: null }] };
    expect(computeBuild(unpriced, ZERO_FEES).breakEven).toBeNull();
  });
});

describe("parseIskInput", () => {
  it("reads shorthand and separators", () => {
    expect(parseIskInput("2.5b")).toBe(2_500_000_000);
    expect(parseIskInput("2,450m")).toBe(2_450_000_000);
    expect(parseIskInput("900K")).toBe(900_000);
    expect(parseIskInput("2 450 000 000")).toBe(2_450_000_000);
    expect(parseIskInput("1500000 ISK")).toBe(1_500_000);
    expect(parseIskInput(".5b")).toBe(500_000_000);
  });

  it("is null for anything else", () => {
    for (const v of ["", null, "abc", "2.5x", "0", "-3b", "1..2"]) expect(parseIskInput(v)).toBeNull();
  });

  it("refuses a decimal comma rather than misreading it", () => {
    for (const v of ["2,5b", "1.234,5m", "1 000,5", "12,34"]) expect(parseIskInput(v)).toBeNull();
    expect(parseIskInput("1,234,567")).toBe(1_234_567);
    expect(parseIskInput("2,450.5m")).toBe(2_450_500_000);
  });
});

// ── 0.182.0: verdict bar, price ladder, system comparison, fee summary ──────

describe("costStack", () => {
  const base = { totalCost: 100, materialCost: 80, materialBroker: 0, job: { total: 10 }, componentJobs: null, saleBroker: 5, salesTax: 5 };

  it("stacks materials, job and fees, then the profit", () => {
    const st = costStack({ ...base, gross: 200 });
    expect(st.parts.map((p) => [p.key, p.value])).toEqual([["materials", 80], ["job", 10], ["fees", 10]]);
    expect(st.profit.value).toBe(100);
    expect(st.loss).toBeNull();
    expect(st.salePct).toBe(100);
  });

  it("draws a loss as the overhang past the sale line", () => {
    const st = costStack({ ...base, gross: 80 });
    expect(st.loss.value).toBe(20);
    expect(st.profit).toBeNull();
    expect(st.salePct).toBeCloseTo(80);
  });

  it("is null when the cost or the sale isn't known — never a zero bar", () => {
    expect(costStack({ ...base, totalCost: null, gross: 200 })).toBeNull();
    expect(costStack({ ...base, gross: null })).toBeNull();
  });

  it("says when the job cost is missing from the bar", () => {
    expect(costStack({ ...base, job: null, gross: 200 }).jobMissing).toBe(true);
    expect(costStack({ ...base, gross: 200 }).jobMissing).toBe(false);
  });

  it("counts component jobs and the broker fee on buy orders", () => {
    const st = costStack({ ...base, materialBroker: 4, componentJobs: 6, gross: 200 });
    expect(st.parts.find((p) => p.key === "materials").value).toBe(84);
    expect(st.parts.find((p) => p.key === "job").value).toBe(16);
  });
});

describe("priceLadder", () => {
  it("places every known price and marks the one in use", () => {
    const l = priceLadder({ breakEven: 160, jitaSale: 150, referencePrice: 140, saleSource: "jita", unitSale: 150 });
    expect(l.marks.map((m) => m.key)).toEqual(["average", "jita", "breakEven"]);
    expect(l.marks.find((m) => m.key === "jita").inUse).toBe(true);
    expect(l.lo).toBeLessThan(140);
    expect(l.hi).toBeGreaterThan(160);
    expect(l.breakEvenPct).toBeGreaterThan(50);
  });

  it("leaves off a price nobody has — never at 0", () => {
    const l = priceLadder({ breakEven: 160, jitaSale: null, referencePrice: null, saleSource: null, unitSale: null });
    expect(l.marks).toHaveLength(1);
    expect(l.lo).toBeGreaterThan(0);
  });

  it("adds the asking price when it is the one in use", () => {
    const l = priceLadder({ breakEven: 160, jitaSale: 150, referencePrice: null, saleSource: "ask", unitSale: 170 });
    expect(l.marks.find((m) => m.key === "ask")).toMatchObject({ value: 170, inUse: true });
  });

  it("is null with nothing to draw", () => {
    expect(priceLadder({ breakEven: null, jitaSale: null, referencePrice: null })).toBeNull();
  });
});

describe("compareSystems", () => {
  const data = {
    product: { typeId: 2, quantityPerRun: 1, sell: 2_000_000, buy: 1_900_000 },
    materials: [{ typeId: 34, quantity: 100_000, sell: 5, buy: 4, adjusted: 5 }],
    components: {},
    adjustedAvailable: true,
    system: { id: 10, name: "Home", security: 0.9, costIndex: 0.05 },
  };
  const systems = [
    { systemId: 11, systemName: "Cheap", security: 0.6 },
    { systemId: 12, systemName: "Dear", security: 0.9 },
    { systemId: 13, systemName: "Unknown", security: 0.9 },
    { systemId: 10, systemName: "Home", security: 0.9 },
  ];
  const indices = { 10: 0.05, 11: 0.01, 12: 0.1 };

  it("re-costs the build in each system, best profit first, its own marked", () => {
    const rows = compareSystems(data, { runs: 1 }, [], { systems, indices });
    expect(rows.map((r) => r.name)).toEqual(["Cheap", "Home", "Dear", "Unknown"]);
    expect(rows.find((r) => r.current).name).toBe("Home");
    expect(rows[0].jobCost).toBeLessThan(rows[1].jobCost);
  });

  it("gives a system with no cost index a null profit, sorted last", () => {
    const rows = compareSystems(data, { runs: 1 }, [], { systems, indices });
    expect(rows.at(-1)).toMatchObject({ name: "Unknown", costIndex: null, jobCost: null, profit: null });
  });

  it("applies a low-sec system's bigger rig bonus", () => {
    const low = compareSystems(data, { runs: 1, structure: "raitaru", rig: "t1" }, [],
      { systems: [{ systemId: 11, systemName: "Low", security: 0.3 }], indices: { 10: 0.05, 11: 0.05 } });
    // Same index, so the low-sec row wins only on cheaper materials.
    expect(low[0].name).toBe("Low");
  });

  it("is empty without the cost index table or a build system", () => {
    expect(compareSystems(data, {}, [], { systems, indices: null })).toEqual([]);
    expect(compareSystems({ ...data, system: null }, {}, [], { systems, indices })).toEqual([]);
  });
});

describe("feeSummary", () => {
  it("says what the folded fees assume", () => {
    expect(feeSummary({})).toBe("0.25% facility · 4% SCC · buy from sell orders · sell order, 2.5% broker + 4.5% tax");
    expect(feeSummary({ sellTo: "contract", buyFrom: "buy", brokerFeePct: 1.5 })).toBe("0.25% facility · 4% SCC · buy from buy orders (1.5% broker) · contract, no fees");
  });
});

describe("nearby systems", () => {
  // A line A–B–C–D–E (ids 30000001…5) plus an island F (30000006) with no gates.
  const U = {
    GATE_BASE: 30000000,
    GATES: [1, 2, 2, 3, 3, 4, 4, 5],
    SYSTEMS: {
      30000001: ["A", 0.4], 30000002: ["B", 0.9], 30000003: ["C", 0.2],
      30000004: ["D", -0.3], 30000005: ["E", 0.5], 30000006: ["F", 0.1],
    },
  };

  it("walks the gates both ways", () => {
    expect(gateAdjacency(U).get(30000002).sort()).toEqual([30000001, 30000003]);
    expect([...jumpsFrom(U, 30000003, 1)].sort()).toEqual([[30000002, 1], [30000003, 0], [30000004, 1]]);
  });

  it("takes every system within range, any security", () => {
    const rows = comparisonSystems(U, 30000001, { maxJumps: 2 });
    expect(rows.map((r) => [r.systemName, r.jumps, r.security])).toEqual([["A", 0, 0.4], ["B", 1, 0.9], ["C", 2, 0.2]]);
  });

  it("adds pinned systems at any distance, and ones with no gate route", () => {
    const rows = comparisonSystems(U, 30000001, { maxJumps: 1, pins: [30000005, 30000006] });
    expect(rows.find((r) => r.systemName === "E")).toMatchObject({ jumps: 4, pinned: true });
    expect(rows.find((r) => r.systemName === "F")).toMatchObject({ jumps: null, pinned: true });
    expect(rows.some((r) => r.systemName === "C")).toBe(false);
  });

  it("is empty without the map", () => {
    expect(comparisonSystems(null, 30000001)).toEqual([]);
  });

  it("puts the build's own system first, the rest in profit order", () => {
    const rows = [{ id: 1 }, { id: 2 }, { id: 3, current: true }, { id: 4 }];
    expect(visibleComparison(rows).shown.map((r) => r.id)).toEqual([3, 1, 2, 4]);
  });

  it("hides quiet systems unless asked, never the current or a pinned one", () => {
    const rows = [
      { id: 1, quiet: true }, { id: 2, quiet: false }, { id: 3, quiet: true, pinned: true },
      { id: 4, quiet: true, current: true }, { id: 5, quiet: false },
    ];
    const v = visibleComparison(rows);
    expect(v.shown.map((r) => r.id)).toEqual([4, 2, 3, 5]);
    expect(v.hiddenQuiet).toBe(1);
    expect(visibleComparison(rows, { showQuiet: true }).shown).toHaveLength(5);
  });

  it("carries the jumps and pins through compareSystems", () => {
    const data = {
      product: { typeId: 2, quantityPerRun: 1, sell: 2_000_000, buy: 1_900_000 },
      materials: [{ typeId: 34, quantity: 100_000, sell: 5, buy: 4, adjusted: 5 }],
      components: {}, adjustedAvailable: true,
      system: { id: 30000001, name: "A", security: 0.4, costIndex: 0.05 },
    };
    const systems = comparisonSystems(U, 30000001, { maxJumps: 2, pins: [30000005] });
    const rows = compareSystems(data, { runs: 1 }, [], { systems, indices: { 30000001: 0.05, 30000002: 0.01, 30000003: 0.02 } });
    expect(rows.find((r) => r.current)).toMatchObject({ name: "A", jumps: 0 });
    expect(rows.find((r) => r.name === "E")).toMatchObject({ pinned: true, jumps: 4, profit: null });
    expect(rows[0].name).toBe("B");
    // 1% is an active system; under QUIET_INDEX would be quiet.
    expect(rows.find((r) => r.name === "B").quiet).toBe(false);
    const quiet = compareSystems(data, { runs: 1 }, [], { systems, indices: { 30000001: 0.05, 30000002: 0.001 } });
    expect(quiet.find((r) => r.name === "B").quiet).toBe(true);
  });
});

describe("pins", () => {
  it("toggles and caps", () => {
    expect(togglePin([1, 2], 2)).toEqual([1]);
    expect(togglePin([1], 3)).toEqual([1, 3]);
    const many = Array.from({ length: MAX_PINS }, (_, i) => i);
    expect(togglePin(many, 99)).toHaveLength(MAX_PINS);
    expect(togglePin(many, 99).at(-1)).toBe(99);
  });

  it("reads junk as no pins", () => {
    const store = (v) => ({ getItem: (k) => (k === PINS_KEY ? v : null) });
    expect(readPins(store("nope"))).toEqual([]);
    expect(readPins(store("[1,\"2\",\"x\",1]"))).toEqual([1, 2]);
    expect(readPins(null)).toEqual([]);
  });
});
