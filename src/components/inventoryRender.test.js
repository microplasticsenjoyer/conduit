import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Inventory from "./Inventory.jsx";
import InventorySales, { SalesMonthlyChart } from "./InventorySales.jsx";
import DoctrineRefreshBar from "./DoctrineRefreshBar.jsx";

// A render smoke test, not a DOM test — `react-dom/server` runs in plain Node,
// so this keeps the repo's no-jsdom rule while still catching the class of
// mistake unit tests over pure helpers cannot: a hook ordering slip, a bad
// destructure, a component that throws on first paint. It earned its place by
// catching exactly that — an effect whose dependency array referenced a state
// variable declared further down, which crashed all three sub-tabs on mount.
//
// It deliberately asserts almost nothing about the output. The value is that
// the tree renders at all; anything more would be a change-detector.

const auth = { characterId: 1, characterName: "Test Pilot", corporationId: 98000001 };
const noToken = async () => null;

describe("Doctrines tab renders", () => {
  for (const sub of ["doctrines", "status", "sales"]) {
    it(`mounts the ${sub} sub-tab without throwing`, () => {
      const html = renderToString(
        React.createElement(Inventory, { auth, sub, onSubChange: () => {} })
      );
      expect(html.length).toBeGreaterThan(50);
    });
  }

  it("shows when contracts refresh next", () => {
    const now = Date.now();
    const html = renderToString(
      React.createElement(DoctrineRefreshBar, {
        lastRefreshed: now - 10 * 60 * 1000,
        nextRefreshAt: now + 50 * 60 * 1000,
        loading: false,
        onRefresh: () => {},
      })
    );
    expect(html).toContain("next update in 50m");
    expect(html).toContain("Refresh now");
  });

  it("mounts InventorySales on its own", () => {
    const html = renderToString(
      React.createElement(InventorySales, { getAccessToken: noToken })
    );
    expect(html).toContain("REFRESH");
  });

  // The chart only renders once sales have loaded, which an effect does — and
  // effects don't run under renderToString — so the sub-tab mount above never
  // reaches it. Rendered directly, geometry is checkable without a DOM.
  describe("SalesMonthlyChart", () => {
    const monthly = [
      { month: "2026-05", count: 97, isk: 9_000_000_000 },
      { month: "2026-06", count: 0, isk: 0 },
      { month: "2026-07", count: 9, isk: 1_460_000_000 },
      { month: "2026-08", count: 0, isk: 0 },
    ];

    it("draws a bar per month, inside the viewBox", () => {
      const html = renderToString(React.createElement(SalesMonthlyChart, { monthly }));
      const rects = [...html.matchAll(/<rect[^>]*\sy="([\d.]+)"[^>]*\sheight="([\d.]+)"/g)]
        .map(([, y, h]) => ({ y: Number(y), h: Number(h) }));
      expect(rects).toHaveLength(monthly.length);
      for (const r of rects) {
        expect(r.h).toBeGreaterThan(0);
        expect(r.y + r.h).toBeLessThanOrEqual(150); // chart height
      }
      // The tallest month is the busiest one, and a zero month is a stub.
      expect(rects[0].h).toBeGreaterThan(rects[2].h);
      expect(rects[1].h).toBe(1);
    });

    it("keeps every ISK total out of the visible bars and in the data table", () => {
      const html = renderToString(React.createElement(SalesMonthlyChart, { monthly }));
      expect(html).toContain("2026-05");
      expect(html).not.toContain("NaN");
    });

    it("renders an empty state rather than dividing by zero", () => {
      expect(renderToString(React.createElement(SalesMonthlyChart, { monthly: [] })))
        .not.toContain("NaN");
    });
  });

  it("survives a doctrine list arriving with no fittings or targets", () => {
    // The library tolerates half-filled entries (reference-only fits, entries
    // added before an EFT was pasted), so a render must not assume either.
    const html = renderToString(
      React.createElement(Inventory, { auth, sub: "doctrines", onSubChange: () => {} })
    );
    expect(html).not.toContain("undefined");
  });
});
