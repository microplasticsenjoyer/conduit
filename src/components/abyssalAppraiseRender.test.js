import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import AbyssalAppraise, { ModuleCard } from "./AbyssalAppraise.jsx";

const mod = {
  itemId: "1056635932712",
  typeId: 47732,
  typeName: "Abyssal Warp Scrambler",
  sourceName: "Warp Scrambler II",
  sourceMetaGroup: "Tech II",
  mutaplasmidName: "Unstable Warp Scrambler Mutaplasmid",
  estimatedValue: 238_000_000,
  estimatedAt: null,
  contract: { type: "item_exchange", price: 250_000_000, expires: null, bundled: true },
  attributes: [
    { id: 6, name: "Activation Cost", unit: "GJ", value: 9.14, baseValue: 6, derived: false, quality: 0.48 },
    { id: 54, name: "Optimal Range", unit: "m", value: 12496.5, baseValue: 11250, derived: false, quality: null },
  ],
  url: "https://mutamarket.com/modules/abyssal-warp-scrambler-1056635932712",
};

const strip = (s) => s.replaceAll("<!-- -->", "");

describe("Abyssal appraise first paint", () => {
  it("renders the empty form", () => {
    const out = strip(renderToString(React.createElement(AbyssalAppraise, { auth: { getAccessToken: async () => "t" } })));
    expect(out).toContain("PRICE");
  });
  it("renders a priced module, marking a bundle and an unknown roll", () => {
    const out = strip(renderToString(React.createElement(ModuleCard, { m: mod })));
    expect(out).toContain("238.00M ISK");
    expect(out).toContain("(bundle)");
    expect(out).toContain("48%");
    expect(out).toContain("+3.14 GJ");
    expect(out).toContain("—");
  });
  it("says 'No estimate' rather than 0 when MutaMarket has none", () => {
    const out = strip(renderToString(React.createElement(ModuleCard, { m: { ...mod, estimatedValue: null, contract: null } })));
    expect(out).toContain("No estimate");
    expect(out).toContain("Not listed");
    expect(out).not.toContain("0 ISK");
  });
});

import RollCalculator, { RollResults } from "./RollCalculator.jsx";
import AbyssalInPaste from "./AbyssalInPaste.jsx";

describe("Should I roll? and the in-paste panel, first paint", () => {
  const auth = { getAccessToken: async () => "t" };
  it("renders the roll calculator's picker while the list loads", () => {
    const out = strip(renderToString(React.createElement(RollCalculator, { auth })));
    expect(out).toContain("Loading…");
  });
  it("renders the in-paste panel in its loading state", () => {
    const out = strip(renderToString(React.createElement(AbyssalInPaste, { auth, rawInput: "x", onOpenAbyssal: () => {} })));
    expect(out).toContain("Pricing on MutaMarket");
  });
  it("opens on Should I roll? with ?mode=roll", () => {
    globalThis.window = { location: { search: "?tab=appraise&view=abyssal&mode=roll" } };
    try {
      const out = strip(renderToString(React.createElement(AbyssalAppraise, { auth })));
      expect(out).toContain("MODULE");
      expect(out).not.toContain("Link the module in any EVE chat");
    } finally {
      delete globalThis.window;
    }
  });
});

import { moduleLink } from "./AbyssalAppraise.jsx";

describe("module share link", () => {
  it("opens the Abyssal view on that item (the URL its preview reads)", () => {
    expect(moduleLink("1056635939419", "https://your-site.example")).toBe("https://your-site.example/?tab=appraise&view=abyssal&item=1056635939419");
  });
  it("renders a Copy link button on a card", () => {
    const out = strip(renderToString(React.createElement(ModuleCard, { m: mod })));
    expect(out).toContain("Copy link");
  });
});

describe("Should I roll? results, first paint", () => {
  const vals = [20e6, 40e6, 60e6, 80e6, 100e6, 150e6, 300e6, 900e6];
  const combo = (o) => ({
    sourceId: 5439, sourceName: "Warp Scrambler II", metaGroup: "Tech II",
    mutaplasmidId: 47736, mutaplasmidName: "Unstable Warp Scrambler Mutaplasmid",
    basePrice: 1e6, mutaplasmidPrice: 69e6, cost: 70e6, sampled: vals.length,
    p10: 34e6, low: 55e6, median: 90e6, high: 187.5e6, p90: 480e6, best: 900e6,
    values: vals, shareAboveCost: 5 / 8, ...o,
  });
  const data = {
    typeName: "Abyssal Warp Scrambler", sampled: 11, sampledAt: null, partial: false,
    combos: [
      combo({}),
      combo({ sourceId: 5399, sourceName: "Warp Scrambler I", metaGroup: "Tech I", mutaplasmidId: 47735, mutaplasmidName: "Decayed Warp Scrambler Mutaplasmid", cost: null, basePrice: null, sampled: 3, values: [1e6, 2e6, 3e6], shareAboveCost: null }),
    ],
  };
  it("renders the filters, sortable headers and a range bar per row", () => {
    const out = strip(renderToString(React.createElement(RollResults, { data })));
    expect(out).toContain("Unstable");
    expect(out).toContain("Decayed");
    expect(out).toContain("Profit");
    expect(out).toContain("aria-sort=\"descending\"");
    expect(out).toContain("No price");
    expect(out).toContain("log scale");
    expect(out).toContain("aria-expanded=\"false\"");
  });
  it("opens a row into tiles and a distribution chart", () => {
    const out = strip(renderToString(React.createElement(RollResults, { data, initialOpen: "5439:47736" })));
    expect(out).toContain("aria-expanded=\"true\"");
    expect(out).toContain("Beat the cost");
    expect(out).toContain("63%");
    expect(out).toContain("Doubled the cost");
    expect(out).toContain("WHAT 8 ROLLS ARE WORTH");
    expect(out).toContain("cost 70.00M");
  });
  it("holds back odds in an opened row with too few rolls", () => {
    const out = strip(renderToString(React.createElement(RollResults, { data, initialOpen: "5399:47735" })));
    expect(out).toContain("too few to call odds");
  });
});

import { ModulePicker } from "./RollCalculator.jsx";

describe("abyssal improvements (0.171.0), first paint", () => {
  it("colors the vs-base change by the stat's good direction", () => {
    const m = { ...mod, attributes: [{ ...mod.attributes[0], better: "down" }] };
    const out = strip(renderToString(React.createElement(ModuleCard, { m })));
    expect(out).toMatch(/delta_poor[^>]*>\+3\.14 GJ/);
  });
  it("shows whether the roll paid off", () => {
    const roll = { state: "ok", payoff: { cost: 70e6, profit: 168e6, beats: 0.82, sampled: 37, few: false } };
    const out = strip(renderToString(React.createElement(ModuleCard, { m: { ...mod, sourceTypeId: 448, mutaplasmidId: 900 }, rollCheck: roll, onOpenRoll: () => {} })));
    expect(out).toContain("DID THE ROLL PAY OFF?");
    expect(out).toContain("70.00M ISK");
    expect(out).toContain("+168.00M ISK");
    expect(out).toContain("Beats 82%");
    expect(out).toContain("See all rolls");
  });
  it("says so when the combo has no recent rolls, and while loading", () => {
    expect(strip(renderToString(React.createElement(ModuleCard, { m: mod, rollCheck: { state: "none" } })))).toContain("No recent rolls of Warp Scrambler II");
    expect(strip(renderToString(React.createElement(ModuleCard, { m: mod, rollCheck: { state: "loading" } })))).toContain("Checking recent rolls");
    const unlisted = strip(renderToString(React.createElement(ModuleCard, { m: mod, rollCheck: { state: "unlisted" }, onOpenRoll: () => {} })));
    expect(unlisted).toContain("no roll data for this module type");
    expect(unlisted).not.toContain("See all rolls");
  });
  it("holds back the ranking with few rolls and an unknown profit", () => {
    const roll = { state: "ok", payoff: { cost: null, profit: null, beats: null, sampled: 3, few: true } };
    const out = strip(renderToString(React.createElement(ModuleCard, { m: mod, rollCheck: roll })));
    expect(out).toContain("No Jita price");
    expect(out).toContain("Only 3 recent rolls");
  });
  it("renders the grouped picker with quick picks", () => {
    const types = [{ id: 2, name: "Abyssal Warp Scrambler" }, { id: 4, name: "Abyssal Large Shield Extender" }];
    const out = strip(renderToString(React.createElement(ModulePicker, { types, value: "2", onPick: () => {} })));
    expect(out).toContain("Scram");
    expect(out).toContain('label="Tackle"');
    expect(out).toContain('label="Shield"');
    expect(out).toContain(">Warp Scrambler<");
  });
});
