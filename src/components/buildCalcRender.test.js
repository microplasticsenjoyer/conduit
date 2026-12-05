import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import BuildCalculator, { BuildResult } from "./BuildCalculator.jsx";
import { computeBuild } from "./buildCalcLogic.js";

// First paint through react-dom/server (the industryRender pattern). The data
// arrives by effect, so BuildResult gets its own mount with a payload.

const h = React.createElement;
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");
const auth = { getAccessToken: async () => "token" };

const DATA = {
  blueprint: { typeId: 1000, name: "Widget Blueprint" },
  product: { typeId: 2000, name: "Widget", quantityPerRun: 1, sell: 2_000_000, buy: 1_800_000, adjusted: 1_500_000 },
  materials: [
    { typeId: 34, name: "Tritanium", quantity: 100_000, sell: 5, buy: 4, adjusted: 4.5 },
    { typeId: 99, name: "Doohickey", quantity: 1, sell: null, buy: null, adjusted: 95_000 },
  ],
  adjustedAvailable: true,
  system: { id: 30000142, name: "Jita", security: 0.946, region: "The Forge", costIndex: 0.05 },
  pricedAt: "2026-11-17T10:00:00Z",
};

describe("Build Calculator", () => {
  it("renders the form on first paint", () => {
    const html = render(h(BuildCalculator, { auth }));
    // The page title now comes from App's shared PageHeader (0.161.0).
    for (const label of ["Blueprint or item", "Build system", "Runs", "Material efficiency", "Facility tax", "Broker fee", "Sales tax"]) {
      expect(html).toContain(label);
    }
  });

  it("draws a priced build", () => {
    const priced = { ...DATA, materials: [DATA.materials[0]] };
    const html = render(h(BuildResult, { data: priced, result: computeBuild(priced, { runs: 1 }) }));
    expect(html).toContain("Widget");
    expect(html).toContain("Profit");
    expect(html).toContain("Tritanium");
    expect(html).toContain("SCC surcharge");
    // The verdict card (0.182.0): a big profit, the cost bar, and no
    // "Profit per unit" for a single unit (it would repeat Profit).
    expect(html).toContain("Cost per unit");
    expect(html).toMatch(/data-key="materials"/);
    expect(html).not.toContain("Profit per unit");
  });

  it("says a profit is not stated when a material has no price — never 0", () => {
    const html = render(h(BuildResult, { data: DATA, result: computeBuild(DATA, { runs: 1 }) }));
    expect(html).toContain("no price");
    expect(html).toContain("not stated");
    expect(html).toMatch(/1 material has no Jita sell order price/);
  });

  it("prices a hull Jita doesn't sell at the EVE-wide average, with a break-even", () => {
    const cap = { ...DATA, materials: [DATA.materials[0]], product: { ...DATA.product, sell: null, buy: null, average: 3_000_000 } };
    const pricing = { ask: "", setAsk: () => {} };
    const html = render(h(BuildResult, { data: cap, result: computeBuild(cap, { runs: 1 }), pricing }));
    expect(html).toContain("Your asking price");
    expect(html).toContain("Break-even");
    expect(html).toContain("EVE-wide average");
    expect(html).toContain("in use");
    expect(html).toContain("no Jita sell orders");
    expect(html).toContain("Sale at EVE-wide average");
  });

  it("flags an asking price it can't read", () => {
    const pricing = { ask: "lots", setAsk: () => {} };
    const html = render(h(BuildResult, { data: DATA, result: computeBuild(DATA, { runs: 1 }), pricing }));
    expect(html).toContain("Not a price");
  });

  it("renders with no system picked", () => {
    const data = { ...DATA, system: null };
    const html = render(h(BuildResult, { data, result: computeBuild(data, {}) }));
    expect(html).toContain("not included");
  });
});

describe("an estimated job cost", () => {
  it("marks the EIV estimated when a material has no adjusted price", () => {
    const data = {
      ...DATA,
      materials: [DATA.materials[0], { typeId: 17730, name: "Sansha NET Resonator", quantity: 60, sell: 2_800_000, buy: 2_700_000, adjusted: null, average: 2_650_000 }],
    };
    const html = render(h(BuildResult, { data, result: computeBuild(data, { runs: 1 }) }));
    expect(html).toContain("EIV, estimated");
    expect(html).toContain("no adjusted price for Sansha NET Resonator");
  });
});

describe("Jita price history", () => {
  const rows = Array.from({ length: 60 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 8, 1) + i * 86_400_000).toISOString().slice(0, 10);
    return { date: d, average: 1_000_000 + i * 10_000, highest: 1_100_000, lowest: 900_000, volume: 10 + i, order_count: 5 };
  });

  it("is under a result once the product is known", () => {
    const priced = { ...DATA, materials: [DATA.materials[0]] };
    const html = render(h(BuildResult, { data: priced, result: computeBuild(priced, { runs: 1 }) }));
    expect(html).toContain("Jita price history");
    expect(html).toContain("Loading Jita history");
  });

  it("draws the price and volume charts", async () => {
    const { default: PriceHistory } = await import("./PriceHistory.jsx");
    const { normalizeHistory } = await import("./priceHistoryLogic.js");
    const html = render(h(PriceHistory, { typeId: 2000, name: "Widget", initialDays: normalizeHistory(rows), now: Date.UTC(2026, 9, 31, 6) }));
    expect(html).toContain("Daily average");
    expect(html).toContain("30-day average");
    expect(html).toContain("Units traded per day");
    expect(html).toContain("Position in range");
    expect(html).toContain("Oct 30, 2026");
  });

  it("says so when nothing ever traded", async () => {
    const { default: PriceHistory } = await import("./PriceHistory.jsx");
    const html = render(h(PriceHistory, { typeId: 2000, name: "Widget", initialDays: [] }));
    expect(html).toContain("No Jita trading on record");
  });

  it("names the last trade when the range holds too little", async () => {
    const { default: PriceHistory } = await import("./PriceHistory.jsx");
    const { normalizeHistory } = await import("./priceHistoryLogic.js");
    const html = render(h(PriceHistory, { typeId: 2000, name: "Widget", initialDays: normalizeHistory(rows), now: Date.UTC(2027, 5, 1) }));
    expect(html).toContain("Fewer than two days traded");
    expect(html).toContain("Oct 30, 2026");
  });
});

describe("build-your-own components (0.180.0)", () => {
  const data = {
    ...DATA,
    materials: [DATA.materials[0], { typeId: 99, name: "Doohickey", quantity: 2, sell: 100_000, buy: 90_000, adjusted: 95_000 }],
    components: { 99: { blueprintTypeId: 199, quantityPerRun: 1, materials: [{ typeId: 35, name: "Pyerite", quantity: 1000, sell: 10, buy: 9, adjusted: 10 }] } },
  };
  const components = { toggle() {}, setAll() {}, me: 0, setMe() {}, commitMe() {} };

  it("offers Buy / Build on a buildable material", () => {
    const html = render(h(BuildResult, { data, result: computeBuild(data, {}), components }));
    expect(html).toContain("1 component you can build yourself");
    expect(html).toContain("Build all");
    expect(html).toContain("Component ME");
    expect(html).not.toContain("Pyerite");
  });

  it("lists a built component's materials, its job and the saving", () => {
    const html = render(h(BuildResult, { data, result: computeBuild(data, {}, [99]), components }));
    expect(html).toContain("Pyerite");
    expect(html).toContain("Component jobs");
    expect(html).toMatch(/Job · 2 runs/);
    expect(html).toMatch(/saves /);
  });

  it("asks for another Calculate when some materials weren't checked", () => {
    const partial = { ...data, componentsChecked: false };
    const html = render(h(BuildResult, { data: partial, result: computeBuild(partial, {}), components }));
    expect(html).toContain("press Calculate again to see if you can build them");
  });

  it("renders without component controls (no toggles)", () => {
    const html = render(h(BuildResult, { data, result: computeBuild(data, {}) }));
    expect(html).not.toContain("Build all");
  });
});

describe("the 0.182.0 layout", () => {
  const priced = { ...DATA, materials: [DATA.materials[0]] };

  it("folds the fees under a one-line summary", () => {
    const html = render(h(BuildCalculator, { auth }));
    expect(html).toContain("Fees and trading");
    expect(html).toMatch(/0\.25% facility · 4% SCC/);
    expect(html).toContain('aria-label="One run more"');
  });

  it("shows Profit per unit only for more than one unit", () => {
    const html = render(h(BuildResult, { data: priced, result: computeBuild(priced, { runs: 3 }) }));
    expect(html).toContain("Profit per unit");
  });

  it("draws the price ladder with a break-even and the price in use", () => {
    const pricing = { ask: "", setAsk: () => {} };
    const html = render(h(BuildResult, { data: priced, result: computeBuild(priced, { runs: 1 }), pricing }));
    expect(html).toContain('data-key="breakEven"');
    expect(html).toMatch(/data-key="jita" data-in-use="1"/);
  });

  it("lists the same build elsewhere, the current system marked", () => {
    const compare = {
      loading: false,
      pick: () => {},
      ready: true,
      jumps: 5,
      setJumps: () => {},
      togglePin: () => {},
      rows: [
        { id: 1, name: "Sobaseki", security: 0.3, costIndex: 0.03, jobCost: 30_000, profit: 1_000_000, current: false, jumps: 2, pinned: true },
        { id: 30000142, name: "Jita", security: 0.9, costIndex: 0.05, jobCost: 41_000, profit: 900_000, current: true, jumps: 0, pinned: false },
        { id: 2, name: "Nowhere", security: null, costIndex: null, jobCost: null, profit: null, current: false, jumps: null, pinned: false },
      ],
    };
    const html = render(h(BuildResult, { data: { ...priced, indicesAvailable: true }, result: computeBuild(priced, { runs: 1 }), compare }));
    expect(html).toContain("Same build elsewhere");
    expect(html).toContain("2 jumps");
    expect(html).toContain('aria-label="Unpin Sobaseki"');
    expect(html).toContain("5 jumps");
    expect(html).toContain("Sobaseki");
    expect(html).toContain("not stated");
    expect(html).toContain(">now<");
  });
});

describe("the sale price key (0.182.1)", () => {
  it("names close prices in a key under the line, not on it", () => {
    const data = { ...DATA, materials: [DATA.materials[0]], product: { ...DATA.product, sell: 149_800_000, average: 149_710_000 } };
    const pricing = { ask: "150m", setAsk: () => {} };
    const html = render(h(BuildResult, { data, result: computeBuild(data, { runs: 1 }, [], { askPrice: 150_000_000 }), pricing }));
    // Every price once in the key, in price order; the line itself has no text.
    const key = html.slice(html.indexOf("_ladderKey"));
    expect(key.indexOf("EVE-wide avg")).toBeLessThan(key.indexOf("Jita sell"));
    expect(key.indexOf("Jita sell")).toBeLessThan(key.indexOf("Your price"));
    const line = html.slice(html.indexOf("_ladder_"), html.indexOf("_ladderKey"));
    expect(line).not.toMatch(/Jita|Your price|EVE-wide/);
  });
});

describe("My prices (0.183.0)", () => {
  const mine = {
    saved: [{ typeId: DATA.materials[0].typeId, name: DATA.materials[0].name, price: 1, updatedAt: "2026-01-01T00:00:00Z" }],
    session: {}, enabled: true, setEnabled: () => {}, busy: false, error: null, status: "ok",
    map: new Map([[DATA.materials[0].typeId, 1]]),
    save: async () => true, once: () => {}, remove: async () => true, importList: async () => ({}), clearAll: async () => true, resetSession: () => {},
  };
  it("marks a material at the member's price and says how many", () => {
    const result = computeBuild(DATA, { runs: 1 }, [], { myPrices: mine.map });
    const html = render(h(BuildResult, { data: DATA, result, mine }));
    expect(html).toContain("My prices (1)");
    expect(html).toContain("Set your price for");
    expect(html).toMatch(/1 of \d+ materials at your prices/);
    expect(html).toContain("_mineRow");
  });
  it("renders without My prices (no editing, plain prices)", () => {
    const html = render(h(BuildResult, { data: DATA, result: computeBuild(DATA, { runs: 1 }) }));
    expect(html).not.toContain("Set your price for");
    expect(html).not.toContain("My prices");
  });
  it("mounts the tab with My prices loading", () => {
    expect(() => render(h(BuildCalculator, { auth }))).not.toThrow();
  });
});

describe("My prices editor (0.183.0)", () => {
  it("flags a price far from Jita as a likely typo", async () => {
    const { PriceEditorRow } = await import("./BuildMyPrices.jsx");
    const mine = { saved: [], status: "ok", busy: false, error: null, save: async () => true, once: () => {}, remove: async () => true };
    const line = { typeId: 34, name: "Tritanium", mine: true, unitPrice: 3_600_000, jitaUnit: 4 };
    const html = render(h("table", null, h("tbody", null, h(PriceEditorRow, { line, mine, onClose: () => {} }))));
    expect(html).toContain("900,000× Jita");
    const ok = render(h("table", null, h("tbody", null, h(PriceEditorRow, { line: { ...line, unitPrice: 3.6 }, mine, onClose: () => {} }))));
    expect(ok).not.toContain("× Jita");
  });
});
