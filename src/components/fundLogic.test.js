import { describe, it, expect } from "vitest";
import {
  KINDS,
  actionableMonths,
  activityChartRows,
  bracketRows,
  scheduleCeiling,
  buildInvestorCsv,
  buildLedgerCsv,
  dayLabel,
  defaultPayoutMonth,
  interestBannerText,
  monthLabel,
  iskForClipboard,
  parseIskInput,
  kindLabel,
  ledgerQuery,
  nextMonth,
  pctLabel,
  rateLabel,
  shortIsk,
  sortRows,
  toIncomeChartData,
  defaultEntryMonth,
  niceCeil,
  growthChart,
  nearestPoint,
  growthDelta,
  topRatePct,
  monthsRunning,
  investorShares,
  donutArcs,
  monthlyInterestPaid,
  SHARE_COLORS,
  SHARE_OTHER_COLOR,
  actionableMonths as actionableMonthsForAck,
  MONTH_STATUS_LABEL as STATUS_LABELS,
  defaultFlatRateMonth,
} from "./fundLogic.js";
import { ALL_KINDS, RATE_SCHEDULES } from "../../functions/api/fund/_helpers.js";

describe("KINDS", () => {
  // The client decides what a member can submit; the server decides what it
  // will accept. They agree today only because someone kept two lists in step —
  // this is the check that makes that enforceable rather than a habit.
  it("matches the server's ALL_KINDS exactly, in order", () => {
    expect(KINDS.map((k) => k.value)).toEqual(ALL_KINDS);
  });

  it("gives every kind a label and a class", () => {
    for (const k of KINDS) {
      expect(k.label.length).toBeGreaterThan(0);
      expect(k.cls).toMatch(/^kind/);
    }
  });

  it("falls back to the raw value for an unknown kind", () => {
    expect(kindLabel("deposit")).toBe("Deposit");
    expect(kindLabel("mystery")).toBe("mystery");
  });
});

describe("nextMonth", () => {
  it("rolls December into January", () => {
    expect(nextMonth("2026-12")).toBe("2027-01");
  });

  it("returns null for junk rather than 'NaN-NaN'", () => {
    expect(nextMonth("")).toBeNull();
    expect(nextMonth("nope")).toBeNull();
    expect(nextMonth(undefined)).toBeNull();
  });
});

describe("activityChartRows", () => {
  const data = [
    { month: "2026-05", deposits: 81e9, payouts: 620e6 },
    { month: "2026-06", deposits: 0, payouts: 1.62e9 },
  ];

  // The fund was seeded with every investor's principal backdated to one month.
  // Left in, that bar dwarfs everything and every real month renders flat.
  it("zeroes the inception month's deposits when it leads the window", () => {
    const rows = activityChartRows(data, "2026-05");
    expect(rows[0].deposits).toBe(0);
    expect(rows[0].inceptionTrimmed).toBe(true);
    expect(rows[0].payouts).toBe(620e6); // payouts are real, keep them
  });

  it("leaves the data alone once the window has scrolled past inception", () => {
    const rows = activityChartRows(data, "2026-01");
    expect(rows[0].deposits).toBe(81e9);
    expect(rows[0].inceptionTrimmed).toBeUndefined();
  });

  it("does not mutate its input", () => {
    const copy = JSON.parse(JSON.stringify(data));
    activityChartRows(data, "2026-05");
    expect(data).toEqual(copy);
  });
});

describe("toIncomeChartData", () => {
  it("renames fund fields onto the shape MonthlyStackedBars takes", () => {
    expect(toIncomeChartData([{ month: "2026-05", deposits: 10, payouts: 4 }]))
      .toEqual([{ month: "2026-05", inflow: 10, outflow: 4, net: 6 }]);
  });
});

describe("interest status helpers", () => {
  const status = [
    { month: "2026-05", status: "done" },
    { month: "2026-06", status: "mismatch", delta: 405e6 },
    { month: "2026-07", status: "missing" },
    { month: "2026-08", status: "missing" },
    { month: "2026-09", status: "due" },
  ];

  // `due` is the current month, which has simply not been run yet. Treating it
  // as a problem would put a warning on screen every single day.
  it("treats only missing and mismatch as actionable", () => {
    expect(actionableMonths(status).map((m) => m.month))
      .toEqual(["2026-06", "2026-07", "2026-08"]);
  });

  it("summarises both problems in one line", () => {
    const text = interestBannerText(status);
    expect(text).toContain("2 months unpaid");
    expect(text).toContain("2026-07, 2026-08");
    expect(text).toContain("2026-06");
  });

  it("says nothing when every month is settled", () => {
    expect(interestBannerText([{ month: "2026-09", status: "due" }])).toBeNull();
    expect(interestBannerText([])).toBeNull();
    expect(interestBannerText(undefined)).toBeNull();
  });
});

describe("sortRows", () => {
  const rows = [
    { name: "b", amount: 2 },
    { name: "a", amount: 10 },
    { name: "c", amount: null },
  ];

  it("sorts numerically in both directions", () => {
    expect(sortRows(rows, "amount", "desc").map((r) => r.name)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, "amount", "asc").map((r) => r.name)).toEqual(["b", "a", "c"]);
  });

  it("keeps nulls last in both directions", () => {
    expect(sortRows(rows, "amount", "asc").at(-1).name).toBe("c");
    expect(sortRows(rows, "amount", "desc").at(-1).name).toBe("c");
  });

  it("does not mutate the input and passes through with no key", () => {
    const before = rows.map((r) => r.name);
    sortRows(rows, "amount", "asc");
    expect(rows.map((r) => r.name)).toEqual(before);
    expect(sortRows(rows, null)).toBe(rows);
  });
});

describe("ledgerQuery", () => {
  it("omits empty filters rather than sending them blank", () => {
    expect(ledgerQuery({ limit: 25 })).toBe("limit=25");
  });

  it("includes the filters that are set", () => {
    const q = ledgerQuery({ limit: 25, offset: 50, kind: "interest", month: "2026-07" });
    expect(q).toContain("offset=50");
    expect(q).toContain("kind=interest");
    expect(q).toContain("month=2026-07");
  });
});

describe("buildLedgerCsv", () => {
  it("escapes a note containing a comma and a quote", () => {
    const csv = buildLedgerCsv([
      {
        recordedAt: "2026-09-01T00:00:00Z", characterName: "Pilot Two", kind: "deposit",
        amount: 25e9, effectiveMonth: "2026-09",
        notes: 'wire, per "the agreement"', recordedByName: "Pilot One",
      },
    ]);
    const [head, row] = csv.split("\n");
    expect(head).toContain("Character");
    expect(row).toContain('"wire, per ""the agreement"""');
  });

  it("emits a header even with no rows", () => {
    expect(buildLedgerCsv([]).split("\n")).toHaveLength(1);
  });
});

describe("interest schedule display", () => {
  it("shortIsk drops trailing .00 only", () => {
    expect(shortIsk(2e9)).toBe("2B");
    expect(shortIsk(12.5e9)).toBe("12.50B");
    expect(shortIsk(500e6)).toBe("500M");
  });

  it("bracketRows labels each slice and closes with the no-interest row", () => {
    const rows = bracketRows(RATE_SCHEDULES[0].brackets);
    expect(rows.map((r) => r.label)).toEqual(["First 2B", "2B – 10B", "10B – 15B", "15B – 30B", "Above 30B"]);
    expect(rows.map((r) => r.ratePct)).toEqual([4, 2, 1.4, 0.6, 0]);
    // the most each slice can pay: 80M + 160M + 70M + 90M = the 400M ceiling
    expect(rows.reduce((s, r) => s + r.maxMonthly, 0)).toBe(400e6);
    // the running total a balance at the top of each slice earns, all slices below included
    expect(rows.map((r) => r.totalAtTop)).toEqual([80e6, 240e6, 310e6, 400e6, 400e6]);
    expect(rows.map((r) => r.effectivePctAtTop)).toEqual([4, 2.4, 2.07, 1.33, null]);
  });

  it("bracketRows survives a missing schedule", () => {
    expect(bracketRows(null)).toEqual([]);
  });

  it("rateLabel reads a flat month as its rate and a tiered one as blended", () => {
    expect(rateLabel("flat", 2)).toBe("2.00%");
    expect(rateLabel("tiered", 1.46)).toBe("tiered · 1.46% blended");
    expect(rateLabel("tiered", null)).toBe("tiered");
    expect(rateLabel("flat", null)).toBe("—");
  });

  it("pctLabel is a dash, not 0.00%, for an unknown rate", () => {
    expect(pctLabel(null)).toBe("—");
    expect(pctLabel(1.36)).toBe("1.36%");
  });

  it("investor CSV carries both months", () => {
    const csv = buildInvestorCsv([{ characterName: "A", monthlyReturn: 1, nextMonthReturn: 2, effectivePct: null, nextEffectivePct: 1.5 }]);
    expect(csv.split("\n")[0]).toContain("Next month est. (ISK)");
  });
});

describe("defaultEntryMonth", () => {
  it("dates next month while the current month is still flat-rate", () => {
    expect(defaultEntryMonth("2026-11", "2026-12")).toBe("2026-12");
  });
  it("dates this month once the tiered schedule is in force, or with no schedule", () => {
    expect(defaultEntryMonth("2026-12", "2026-12")).toBe("2026-12");
    expect(defaultEntryMonth("2027-03", "2026-12")).toBe("2027-03");
    expect(defaultEntryMonth("2026-11", null)).toBe("2026-11");
  });
});

describe("parseIskInput rounding", () => {
  it("is null, not 0, for an amount that rounds to nothing", () => {
    expect(parseIskInput("0.001")).toBeNull();
    expect(parseIskInput("0.004")).toBeNull();
    expect(parseIskInput("0.005")).toBe(0.01);
  });
});

describe("parseIskInput", () => {
  it.each([
    ["5b", 5e9],
    ["5B", 5e9],
    ["1.5b", 1.5e9],
    ["500m", 500e6],
    ["250k", 250e3],
    ["2.5 bil", 2.5e9],
    ["5,000,000,000", 5e9],
    ["5 000 000 000 ISK", 5e9],
    [".5b", 500e6],
    ["1234.567", 1234.57],
  ])("reads %s as %d ISK", (text, isk) => {
    expect(parseIskInput(text)).toBe(isk);
  });

  it("returns null — never 0 — for anything that isn't an amount", () => {
    for (const bad of ["", "   ", "abc", "5x", "5bb", "0", "0b", "1.2.3", "--5", null, undefined]) {
      expect(parseIskInput(bad)).toBeNull();
    }
  });

  it("only takes a minus sign for a correction", () => {
    expect(parseIskInput("-500m")).toBeNull();
    expect(parseIskInput("-500m", { allowNegative: true })).toBe(-500e6);
  });
});

describe("iskForClipboard", () => {
  it("gives EVE's Give ISK box plain digits", () => {
    expect(iskForClipboard(340e6)).toBe("340000000");
    expect(iskForClipboard(200000000.02)).toBe("200000000.02");
    expect(iskForClipboard(NaN)).toBe("");
  });
});

describe("payout checklist months", () => {
  const status = [
    { month: "2026-09", status: "missing" },
    { month: "2026-10", status: "partial" },
    { month: "2026-11", status: "partial" },
  ];

  it("counts a half-paid past month as needing attention, but not the current one", () => {
    expect(actionableMonths(status).map((m) => m.month)).toEqual(["2026-09", "2026-10"]);
    expect(interestBannerText(status)).toContain("1 partly paid (2026-10)");
  });

  it("opens on the oldest month still owed, else this month", () => {
    expect(defaultPayoutMonth(status, "2026-11")).toBe("2026-09");
    expect(defaultPayoutMonth([{ month: "2026-11", status: "due" }], "2026-11")).toBe("2026-11");
    // a wrong-amount month needs an undo, not a payout — don't open on it
    expect(defaultPayoutMonth([{ month: "2026-06", status: "mismatch" }, { month: "2026-11", status: "due" }], "2026-11")).toBe("2026-11");
  });
});

describe("monthLabel / dayLabel", () => {
  it("reads months and days the way people say them", () => {
    expect(monthLabel("2026-12")).toBe("Dec 2026");
    expect(monthLabel("junk")).toBe("junk");
    expect(dayLabel("2026-12-30T23:30:00Z")).toBe("Dec 30, 2026"); // UTC, EVE time
    expect(dayLabel(null)).toBe("—");
  });
});

describe("FundHero helpers", () => {
  const growth = [
    { month: "2026-05", principal: 40e9, interestPaid: 0 },
    { month: "2026-06", principal: 45e9, interestPaid: 1e9 },
    { month: "2026-07", principal: 44e9, interestPaid: 2e9 },
    { month: "2026-08", principal: 58e9, interestPaid: 3e9 },
  ];

  it("rounds the axis top up to a round step × 10^n", () => {
    expect(niceCeil(58e9)).toBe(60e9);
    expect(niceCeil(61e9)).toBe(70e9);
    expect(niceCeil(44e9)).toBe(50e9);
    expect(niceCeil(1.9e9)).toBe(2e9);
    expect(niceCeil(0)).toBe(1);
    expect(niceCeil(null)).toBe(1);
  });

  it("draws the area from a zero baseline across the full width", () => {
    const c = growthChart(growth, { width: 100, height: 100, padX: 0, padTop: 0, padBottom: 0 });
    expect(c.yMax).toBe(70e9);   // 58B + 5% headroom → 70B
    expect(c.points[0].x).toBe(0);
    expect(c.points[3].x).toBe(100);
    expect(c.points[3].y).toBeCloseTo(100 - (58 / 70) * 100);
    expect(c.area).toMatch(/L0\.0,100 Z$/);
    expect(growthChart([], {})).toBeNull();
    expect(growthChart(null, {})).toBeNull();
  });

  it("draws no scale for an empty fund", () => {
    expect(growthChart([{ month: "2026-11", principal: 0, interestPaid: 0 }]).gridlines).toEqual([]);
  });

  it("draws a lone month as a flat line", () => {
    const c = growthChart(growth.slice(0, 1), { width: 100, height: 100, padX: 0, padTop: 0, padBottom: 0 });
    expect(c.line).toBe("M0.0,20.0 L100.0,20.0");   // 40B of a 50B axis
  });

  it("finds the month nearest the pointer", () => {
    const c = growthChart(growth, { width: 300, height: 100, padX: 0 });
    expect(nearestPoint(c.points, 140).month).toBe("2026-06");
    expect(nearestPoint(c.points, 1000).month).toBe("2026-08");
    expect(nearestPoint([], 10)).toBeNull();
  });

  it("measures growth over the last three months, null with under two", () => {
    expect(growthDelta(growth, 3)).toEqual({ fromMonth: "2026-05", change: 18e9, pct: 45 });
    expect(growthDelta(growth.slice(0, 2), 3)).toEqual({ fromMonth: "2026-05", change: 5e9, pct: 12.5 });
    expect(growthDelta(growth.slice(0, 1))).toBeNull();
    expect(growthDelta([{ month: "2026-05", principal: 0 }, { month: "2026-06", principal: 5e9 }]).pct).toBeNull();
  });

  it("reads the best rate off the schedule and counts months running", () => {
    expect(topRatePct(RATE_SCHEDULES[0])).toBe(4);
    expect(topRatePct(null)).toBeNull();
    expect(monthsRunning("2026-05", "2026-11")).toBe(7);
    expect(monthsRunning("2026-11", "2027-01")).toBe(3);
    expect(monthsRunning(null, "2026-11")).toBeNull();
    expect(monthsRunning("2026-12", "2026-11")).toBeNull();
  });
});

describe("investorShares", () => {
  const inv = (id, balance) => ({ characterId: id, characterName: `P${id}`, balance });

  it("lists funded investors largest first and skips withdrawn ones", () => {
    const s = investorShares([inv(1, 10e9), inv(2, 30e9), inv(3, 0)], 40e9);
    expect(s.map((x) => x.characterId)).toEqual([2, 1]);
    expect(s[0].pct).toBe(75);
    expect(investorShares([], 0)).toEqual([]);
    expect(investorShares(null, 10)).toEqual([]);
  });

  it("colors in slice order, so only validated neighbors ever touch", () => {
    const s = investorShares([inv(1, 10e9), inv(2, 9e9), inv(3, 1e9), inv(4, 1e9), inv(5, 1e9), inv(6, 8e9)], 30e9);
    expect(s.map((x) => x.color)).toEqual(SHARE_COLORS.slice(0, 6));
  });

  it("skips violet with exactly seven slices, where it would close the ring beside blue", () => {
    const seven = investorShares(Array.from({ length: 7 }, (_, i) => inv(i + 1, (7 - i) * 1e9)), 28e9);
    expect(seven.map((x) => x.color)).not.toContain(SHARE_COLORS[6]);
    expect(seven.at(-1).color).toBe(SHARE_COLORS[7]);
    const eight = investorShares(Array.from({ length: 8 }, (_, i) => inv(i + 1, (8 - i) * 1e9)), 36e9);
    expect(eight.map((x) => x.color)).toEqual(SHARE_COLORS);
  });

  it("folds the smallest holdings into Other past eight, never a ninth hue", () => {
    const many = Array.from({ length: 11 }, (_, i) => inv(i + 1, (i + 1) * 1e9));
    const s = investorShares(many, 66e9);
    expect(s).toHaveLength(8);
    expect(s.at(-1)).toMatchObject({ characterId: null, characterName: "4 others", color: SHARE_OTHER_COLOR, balance: 10e9 });
    expect(new Set(s.slice(0, 7).map((x) => x.color)).size).toBe(7);
  });
});

describe("donutArcs", () => {
  it("draws a full ring for one investor and gapped arcs for several", () => {
    expect(donutArcs([{ pct: 100, color: "#000" }])[0].full).toBe(true);
    const arcs = donutArcs([{ pct: 75 }, { pct: 25 }], { size: 100, thickness: 20 });
    expect(arcs).toHaveLength(2);
    expect(arcs[0].d).toMatch(/^M.* A40,40 0 1 1 /);   // > 180°: the large arc
    expect(arcs[1].d).toMatch(/ A40,40 0 0 1 /);
    expect(arcs.some((a) => /NaN/.test(a.d))).toBe(false);
    expect(donutArcs([])).toEqual([]);
  });
});

describe("monthlyInterestPaid", () => {
  it("turns the running total into each month's payout for the year", () => {
    const growth = [
      { month: "2025-12", interestPaid: 1e9 },
      { month: "2026-01", interestPaid: 1.5e9 },
      { month: "2026-02", interestPaid: 1.5e9 },
      { month: "2026-03", interestPaid: 2.25e9 },
    ];
    expect(monthlyInterestPaid(growth, "2026")).toEqual([
      { month: "2026-01", amount: 0.5e9 },
      { month: "2026-02", amount: 0 },
      { month: "2026-03", amount: 0.75e9 },
    ]);
    expect(monthlyInterestPaid(undefined, "2026")).toEqual([]);
  });
});

describe("an acknowledged month", () => {
  it("has a label and never reaches the catching-up banner", () => {
    expect(STATUS_LABELS.acknowledged).toBe("paid as intended");
    const list = [
      { month: "2026-06", status: "acknowledged" },
      { month: "2026-07", status: "mismatch" },
      { month: "2026-09", status: "due" },
    ];
    expect(actionableMonthsForAck(list).map((m) => m.month)).toEqual(["2026-07"]);
  });
});

describe("scheduleCeiling", () => {
  it("is the most any balance earns and where it's reached", () => {
    expect(scheduleCeiling(RATE_SCHEDULES[0].brackets)).toEqual({ amount: 400e6, balance: 30e9, effectivePct: 1.33 });
    expect(scheduleCeiling([])).toBeNull();
    expect(scheduleCeiling(undefined)).toBeNull();
  });
});

describe("defaultFlatRateMonth", () => {
  it("opens on the last flat month once the schedule has started", () => {
    expect(defaultFlatRateMonth("2026-11", "2026-11")).toBe("2026-10");
    expect(defaultFlatRateMonth("2027-03", "2026-11")).toBe("2026-10");
    expect(defaultFlatRateMonth("2026-01", "2026-01")).toBe("2025-12");
  });
  it("keeps this month while it's still flat", () => {
    expect(defaultFlatRateMonth("2026-10", "2026-11")).toBe("2026-10");
    expect(defaultFlatRateMonth("2026-10", null)).toBe("2026-10");
  });
});
