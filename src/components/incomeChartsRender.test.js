import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import { MonthlyStackedBars, CumulativeBalanceLine } from "./IncomeCharts.jsx";

// First paint through react-dom/server (the fundHeroRender.test.js pattern):
// the 0.145.0 charts hold hover state and draw HTML over a stretched SVG, so
// a hook-order slip or a bad index on first paint throws here.

const h = React.createElement;
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");

const bars = [
  { month: "2026-10", inflow: 6.7e9, outflow: 5e9, net: 1.7e9 },
  { month: "2026-11", inflow: 6e9, outflow: 3e9, net: 3e9 },
];

describe("MonthlyStackedBars", () => {
  it("reads the latest month on first paint, with a labeled scale", () => {
    const html = render(h(MonthlyStackedBars, { data: bars }));
    expect(html).toContain("Nov 2026");
    expect(html).toContain("+6.00B");
    expect(html).toContain("net");
    expect(html).toMatch(/\+\d+B/);
    expect(html).toContain("Oct");
  });

  it("says so when there is nothing to draw", () => {
    expect(render(h(MonthlyStackedBars, { data: [] }))).toContain("No data");
  });
});

describe("CumulativeBalanceLine", () => {
  const ts = (m) => Date.UTC(2026, m, 1);

  it("draws an area with the latest balance in the readout", () => {
    const html = render(h(CumulativeBalanceLine, { data: [{ ts: ts(9), balance: -2e9 }, { ts: ts(10), balance: 5e9 }] }));
    expect(html).toContain("Nov 2026");
    expect(html).toContain("+5.00B");
    expect(html).toContain("linearGradient");
  });

  it("needs two points", () => {
    expect(render(h(CumulativeBalanceLine, { data: [{ ts: ts(10), balance: 1 }] }))).toContain("at least two");
  });
});
