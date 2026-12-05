import { describe, it, expect, vi, afterEach } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import LpPlanner from "./LpPlanner.jsx";

// The Spend my LP panel (0.175.0) with a plan, an empty state and the
// waiting-for-history state — first paint only, through react-dom/server.

function stubStorage(plan) {
  vi.stubGlobal("localStorage", {
    getItem: (k) => (k === "conduit:lpStore:plan" && plan ? JSON.stringify(plan) : null),
    setItem: () => {},
  });
}

const offer = {
  offerId: 1, typeID: 1, name: "Federation Navy Comet", lpCost: 12000, quantity: 1, iskCost: 4_800_000,
  adjMaterialCost: 0, revenueSell: 19_000_000, iskPerLpGross: 1183, liquidity: "liquid", inputs: [],
  activity: { dailyVolume: 58, daysTraded: 30, avgPrice: 19_000_000 },
};

describe("Spend my LP renders", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows a plan with totals for the LP held", () => {
    stubStorage({ lp: "120000", days: "7" });
    const html = renderToString(React.createElement(LpPlanner, { offers: [offer], lpPrice: 900, historyLoaded: true, onClose() {} }));
    expect(html).toContain("Federation Navy Comet");
    expect(html).toContain("120,000");
    expect(html).toContain("After LP at");
  });

  it("asks for LP when none is entered, and waits for history first", () => {
    stubStorage(null);
    expect(renderToString(React.createElement(LpPlanner, { offers: [offer], lpPrice: 0, historyLoaded: true, onClose() {} })))
      .toContain("Enter the LP you have");
    expect(renderToString(React.createElement(LpPlanner, { offers: [offer], lpPrice: 0, historyLoaded: false, onClose() {} })))
      .toContain("Waiting for trade history");
  });

  it("plans only the picked kinds of item", () => {
    stubStorage({ lp: "500000", days: "7", types: ["20"] });
    const implant = { ...offer, offerId: 2, typeID: 2, name: "Hardwiring Implant", categoryId: 20, lpCost: 10000 };
    const ship = { ...offer, categoryId: 6 };
    const html = renderToString(React.createElement(LpPlanner, {
      offers: [ship, implant], lpPrice: 0, historyLoaded: true, categoryLabels: { 6: "Ships", 20: "Implants" }, onClose() {},
    }));
    expect(html).toContain("Implants");
    expect(html).toContain("Hardwiring Implant");
    expect(html).not.toContain("Federation Navy Comet");
  });
});
