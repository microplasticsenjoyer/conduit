import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import FundHero from "./FundHero.jsx";
import { RATE_SCHEDULES } from "../../functions/api/fund/_helpers.js";

// The Trust Fund headline, mounted through react-dom/server: it has to paint
// with a full history, a single month, and no history at all.

const GROWTH = [
  { month: "2026-05", principal: 40e9, interestPaid: 0 },
  { month: "2026-06", principal: 45e9, interestPaid: 0.8e9 },
  { month: "2026-07", principal: 50e9, interestPaid: 1.7e9 },
  { month: "2026-08", principal: 58e9, interestPaid: 2.7e9 },
];
const base = { principal: 58e9, investorCount: 4, firstActivityMonth: "2026-05", currentMonth: "2026-08", schedule: RATE_SCHEDULES[0] };

describe("FundHero", () => {
  it("renders the figure, the growth, the chips and the chart", () => {
    const html = renderToString(React.createElement(FundHero, { ...base, growth: GROWTH })).replace(/<!-- -->/g, "");
    expect(html).toContain("In the fund");
    expect(html).toContain("Paying interest for 4 months");
    expect(html).toContain("since May 2026");
    expect(html).toContain("Up to 4%");
    expect(html).toContain("interest paid out");
    expect(html).toContain("<svg");
    expect(html).toContain("Fund size");
  });

  it("labels a schedule that hasn't started with its start month", () => {
    const html = renderToString(React.createElement(FundHero, { ...base, growth: GROWTH, schedule: null, upcomingSchedule: RATE_SCHEDULES[0] })).replace(/<!-- -->/g, "");
    expect(html).toContain("Up to 4%");
    expect(html).toContain("from Nov 2026");
    const now = renderToString(React.createElement(FundHero, { ...base, growth: GROWTH })).replace(/<!-- -->/g, "");
    expect(now).not.toContain("from Nov 2026");
  });

  it("doesn't claim an empty fund is running", () => {
    const html = renderToString(React.createElement(FundHero, { ...base, principal: 0, investorCount: 0, growth: [{ month: "2026-11", principal: 0, interestPaid: 0 }], firstActivityMonth: "2026-11", currentMonth: "2026-11" })).replace(/<!-- -->/g, "");
    expect(html).not.toContain("Paying interest for");
    expect(html).toContain("Pooled investment fund");
  });

  it("paints with one month and with no history", () => {
    const one = renderToString(React.createElement(FundHero, { ...base, growth: GROWTH.slice(0, 1) }));
    expect(one).toContain("<svg");
    expect(one).not.toContain("since ");
    const none = renderToString(React.createElement(FundHero, { ...base, growth: undefined, schedule: null, firstActivityMonth: null }));
    expect(none).toContain("In the fund");
    expect(none).not.toContain("<svg");
    expect(none).not.toContain("Up to");
  });
});
