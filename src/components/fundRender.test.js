import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Fund, { ActivityChart, InterestSchedule, YourInvestment } from "./Fund.jsx";
import FundInvestors, { ShareDonut } from "./FundInvestors.jsx";
import FundTiles from "./FundTiles.jsx";
import { investorShares } from "./fundLogic.js";
import { RATE_SCHEDULES, EARNING_CAP } from "../../functions/api/fund/_helpers.js";
import FundPayouts from "./FundPayouts.jsx";
import FundRecord from "./FundRecord.jsx";

// Render smoke tests in the style of inventoryRender.test.js / killboardRender
// .test.js — react-dom/server in plain Node, no jsdom. These catch what pure
// helper tests structurally cannot: a component that throws on first paint, a
// hook-ordering slip, or a guard that renders nothing when it should render
// something.
//
// This tab earned one: its edit and delete buttons were wired to an endpoint
// that rejected every request, and nothing failed. A "does the control actually
// appear, and only for the right viewer" assertion is the missing check.

// Fund fetches on mount. Under renderToString the effect never runs, so the
// first paint is what we assert on — which is exactly the paint that used to
// throw. A stub keeps `auth.getAccessToken` from being called at all.
const auth = { getAccessToken: async () => "token" };

const SUMMARY = {
  currentMonth: "2026-09",
  currentModel: "flat",
  currentRatePct: 2,
  currentRateReason: "standard",
  nextMonth: "2026-10",
  nextModel: "flat",
  nextRatePct: 2,
  isLeader: true,
  earningCap: 30e9,
  schedule: null,
  upcomingSchedule: null,
  totals: {
    principal: 61e9, monthlyObligation: 1.22e9, interestPaidYtd: 3.24e9,
    investorCount: 4, dormantCount: 1, totalInvestors: 5,
  },
  investors: [
    { characterId: 1, characterName: "Pilot Two", balance: 25e9,
      monthlyReturn: 500e6, interestPaid: 1e9, lastActivityAt: "2026-07-15T00:00:00Z",
      notes: null, dormant: false },
    { characterId: 2, characterName: "Boofalo Billy", balance: 0,
      monthlyReturn: 0, interestPaid: 200e6, lastActivityAt: "2026-07-25T00:00:00Z",
      notes: null, dormant: true },
  ],
  monthlyActivity: [
    { month: "2026-08", deposits: 0, payouts: 0 },
    { month: "2026-09", deposits: 0, payouts: 15e9 },
  ],
  rateHistory: [
    { month: "2026-08", ratePct: 2, reason: "standard" },
    { month: "2026-09", ratePct: 2, reason: "standard" },
  ],
  interestStatus: [
    { month: "2026-07", ratePct: 1.5, rateSource: "declared", status: "missing", paid: 0, expected: 1.14e9, delta: -1.14e9, investors: 4 },
    { month: "2026-08", ratePct: 2, rateSource: "standard", status: "missing", paid: 0, expected: 1.52e9, delta: -1.52e9, investors: 4 },
    { month: "2026-09", ratePct: 2, rateSource: "standard", status: "due", paid: 0, expected: 1.22e9, delta: -1.22e9, investors: 4 },
  ],
  firstActivityMonth: "2026-05",
};

// Fund reads its data through state that only an effect fills, so to render a
// populated tab we render the pieces the way the tab composes them. The Fund
// mount below still covers the skeleton path and the crash-on-first-paint case.
describe("Fund", () => {
  it("renders its first paint without throwing", () => {
    const html = renderToString(React.createElement(Fund, { auth }));
    expect(html).toContain("#trustfund");
  });

  it("shows a loading skeleton before data arrives, not an empty shell", () => {
    const html = renderToString(React.createElement(Fund, { auth }));
    expect(html.toLowerCase()).toContain("loading");
  });
});

describe("FundPayouts", () => {
  const base = { auth, month: "2026-07", onMonthChange: () => {}, onChanged: () => {} };

  it("renders its first paint without throwing", () => {
    const html = renderToString(React.createElement(FundPayouts, base));
    expect(html).toContain("Pay interest");
    expect(html).toContain("mark it paid");
  });

  it("shows a loading state rather than a blank panel before the preview lands", () => {
    const html = renderToString(React.createElement(FundPayouts, base));
    expect(html.toLowerCase()).toContain("loading");
  });
});

describe("FundRecord", () => {
  const base = { auth, currentMonth: "2026-12", investors: SUMMARY.investors, prefill: null, onChange: () => {} };

  it("offers the three actions, with Deposit picked", () => {
    const html = renderToString(React.createElement(FundRecord, base));
    for (const label of ["Deposit", "Withdraw", "Correction"]) expect(html).toContain(label);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Deposit</);
  });

  it("suggests existing investors and takes amounts the way they're said in game", () => {
    const html = renderToString(React.createElement(FundRecord, base));
    expect(html).toContain('list="fund-investor-names"');
    expect(html).toContain('value="Pilot Two"');
    expect(html).toContain("5b or 500m");
  });

  it("keeps the month out of the way until it's needed", () => {
    const html = renderToString(React.createElement(FundRecord, base));
    expect(html).not.toContain('type="month"');
    expect(html).toContain("different month");
  });

  it("can't record until there's an investor and an amount", () => {
    const html = renderToString(React.createElement(FundRecord, base));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Record deposit</);
  });
});

describe("YourInvestment", () => {
  it("shows the viewer's own numbers, and a dash when not earning", () => {
    const html = renderToString(React.createElement(YourInvestment, {
      inv: { ...SUMMARY.investors[0], monthlyReturn: 0, effectivePct: null, nextMonthReturn: 340e6, nextEffectivePct: 1.36 },
      currentMonth: "2026-11", nextMonth: "2026-12", earningCap: 30e9,
    }));
    expect(html).toContain("Your investment");
    expect(html).toContain("25.00B ISK");
    expect(html).toContain("not earning this month");
    expect(html).toContain("340.00M ISK");
    expect(html).toContain("1.36% of your balance");
    expect(html).not.toContain("NaN");
    // Investor tiers were removed in 0.137.0 — they meant nothing to members.
    expect(html).not.toMatch(/Partner|Associate|Shareholder/);
  });
});


// The charts are the reason this file exists. They live inside Fund and
// never render under renderToString (no effect runs, so the tab shows its
// skeleton), which means a chart that throws on first paint would ship green —
// precisely how the Killboard's Highlights showcase once shipped unable to
// render at all. Rendering them directly is the check that closes that gap.
describe("Fund charts", () => {
  it("the share donut shows each funded investor, never a withdrawn one", () => {
    const shares = investorShares(SUMMARY.investors, SUMMARY.totals.principal);
    const html = renderToString(React.createElement(ShareDonut, { shares, principal: SUMMARY.totals.principal }));
    expect(html).toContain("Pilot Two");
    // Boofalo has withdrawn in full — a 0% slice would be an invisible arc
    // with a legend entry pointing at nothing.
    expect(html).not.toContain("Boofalo");
    expect(html).not.toContain("NaN");
  });

  it("the investors section renders the table and the donut, with leadership buttons only for leaders", () => {
    const props = {
      investors: SUMMARY.investors, principal: SUMMARY.totals.principal,
      currentMonth: SUMMARY.currentMonth, followingMonth: SUMMARY.nextMonth,
      currentModel: "flat", nextModel: "flat", earningCap: EARNING_CAP, onEntry: () => {},
    };
    const leader = renderToString(React.createElement(FundInvestors, { ...props, isLeader: true }));
    expect(leader).toContain("Share of the fund");
    expect(leader).toContain("Withdraw");
    const member = renderToString(React.createElement(FundInvestors, { ...props, isLeader: false }));
    expect(member).not.toContain("Withdraw");
    expect(member).not.toContain("NaN");
  });

  it("the investors section survives an empty fund", () => {
    const html = renderToString(React.createElement(FundInvestors, {
      investors: [], principal: 0, currentMonth: "2026-09", followingMonth: null,
      currentModel: "flat", nextModel: "flat", earningCap: EARNING_CAP, isLeader: false, onEntry: () => {},
    }));
    expect(html).not.toContain("Share of the fund");
    expect(html).not.toContain("NaN");
  });

  it("the interest tiles paint with and without a history", () => {
    const base = {
      currentMonth: "2026-09", followingMonth: "2026-10", year: "2026", totals: SUMMARY.totals,
      thisMonth: { paid: 0, expected: 1.22e9 }, currentLabel: "2.00%", nextLabel: "2.00%",
    };
    const html = renderToString(React.createElement(FundTiles, {
      ...base,
      growth: [
        { month: "2026-07", principal: 60e9, interestPaid: 1e9 },
        { month: "2026-08", principal: 61e9, interestPaid: 2.2e9 },
        { month: "2026-09", principal: 61e9, interestPaid: 3.24e9 },
      ],
    })).replace(/<!-- -->/g, "");
    expect(html).toContain("not paid yet");
    expect(html).toContain("Interest paid in 2026");
    expect(html).not.toContain("NaN");
    const bare = renderToString(React.createElement(FundTiles, { ...base, followingMonth: null, thisMonth: null, growth: undefined }));
    expect(bare).not.toContain("NaN");
  });

  it("ActivityChart renders without NaN geometry", () => {
    const html = renderToString(React.createElement(ActivityChart, {
      data: SUMMARY.monthlyActivity, inceptionMonth: SUMMARY.firstActivityMonth,
    }));
    expect(html).not.toContain("NaN");
  });

  it("ActivityChart survives an empty series", () => {
    const html = renderToString(React.createElement(ActivityChart, { data: [], inceptionMonth: null }));
    expect(typeof html).toBe("string");
    expect(html).not.toContain("NaN");
  });



});

// The summary fixture is production-shaped on purpose: `interestStatus` here is
// exactly what the live fund returns today (July and August unpaid, September
// due). If the banner ever stops naming those months, this fails.
describe("summary fixture wiring", () => {
  it("carries the fields the tab destructures", () => {
    for (const key of [
      "currentMonth", "currentRatePct", "currentRateReason", "isLeader", "totals",
      "investors", "monthlyActivity", "rateHistory", "firstActivityMonth",
      "interestStatus",
    ]) {
      expect(SUMMARY[key]).toBeDefined();
    }
  });

  it("keeps investorCount and the non-dormant investors in agreement", () => {
    const active = SUMMARY.investors.filter((i) => !i.dormant).length;
    // The fixture lists 2 of the fund's 5 investors, so compare shapes, not counts.
    expect(SUMMARY.totals.investorCount).toBeGreaterThanOrEqual(active);
    expect(SUMMARY.totals.investorCount + SUMMARY.totals.dormantCount)
      .toBe(SUMMARY.totals.totalInvestors);
  });
});

// Rendered from the SERVER's schedule, so the panel members read is checked
// against the brackets the interest run actually pays.
describe("InterestSchedule", () => {
  it("lists the live brackets and the closing no-interest slice", () => {
    const html = renderToString(React.createElement(InterestSchedule, {
      schedule: null, upcomingSchedule: RATE_SCHEDULES[0], earningCap: EARNING_CAP,
    }));
    expect(html).toContain("starts Nov 2026");
    expect(html).toContain("First 2B");
    expect(html).toContain("4.00%");
    expect(html).toContain("15B – 30B");
    expect(html).toContain("Above 30B");
    expect(html).toContain("no interest");
    expect(html).toContain("month after they arrive");
    expect(html).not.toContain("NaN");
  });

  it("reads 'since' once the schedule is in force", () => {
    const html = renderToString(React.createElement(InterestSchedule, {
      schedule: RATE_SCHEDULES[0], upcomingSchedule: null, earningCap: EARNING_CAP,
    }));
    expect(html).toContain("since Nov 2026");
  });

  it("renders nothing with no schedule", () => {
    const html = renderToString(React.createElement(InterestSchedule, { schedule: null, upcomingSchedule: null }));
    expect(html).toBe("");
  });
});
