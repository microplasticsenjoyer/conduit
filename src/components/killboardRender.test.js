import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import ActivityChart from "./ActivityChart.jsx";
import ActivityHeatmap from "./ActivityHeatmap.jsx";
import KillShowcase from "./KillShowcase.jsx";
import RingGauge from "./RingGauge.jsx";
import GangCompare from "./GangCompare.jsx";
import { HullPerformance, PodGauges, TrendTile, PilotBoard, EffBar, EntityList } from "./CorpPvpStats.jsx";
import Butterfly from "./Butterfly.jsx";
import RegionMap, { shareColor } from "./RegionMap.jsx";
import { Record } from "./KillRecords.jsx";
import { DayHeader, KillRow, ShipList } from "./Killboard.jsx";
import { periodDelta, groupFeedByDay } from "./killboardLogic.js";
import FitWheel from "./FitWheel.jsx";
import KillLocation from "./KillLocation.jsx";
import { KillFacts, Involved, FitBreakdown, AttackerList } from "./Killboard.jsx";

// Render smoke tests in the style of inventoryRender.test.js — react-dom/server
// in plain Node, no jsdom. These catch what pure-helper tests structurally
// cannot: a component that throws on first paint, or a guard that renders
// nothing when it should render something.
//
// The Highlights showcase is the reason this file exists. It shipped unable to
// render at all — every card carried a null killId and was filtered away — and
// no test noticed, because the only coverage was a pure aggregation test whose
// fixtures didn't match production. A "does it actually appear" assertion is
// the check that was missing.

const series = (n, from = Date.parse("2026-07-01T00:00:00Z")) =>
  Array.from({ length: n }, (_, i) => ({
    t: new Date(from + i * 86400000).toISOString(),
    kills: i % 3,
    losses: i % 2,
    iskDestroyed: i * 1e6,
    iskLost: i * 5e5,
  }));

describe("ActivityChart", () => {
  it("renders a labeled axis and an accessible summary", () => {
    const html = renderToString(React.createElement(ActivityChart, { data: series(30) }));
    expect(html).toContain("Activity");
    expect(html).toContain("role=\"img\"");   // no longer aria-hidden
    expect(html).toContain("30 Jul");          // last bucket labeled
    expect(html).toContain("1 Jul");           // first bucket labeled
  });

  it("offers the Count / ISK / Efficiency toggle", () => {
    const html = renderToString(React.createElement(ActivityChart, { data: series(7) }));
    expect(html).toContain("Count");
    expect(html).toContain("ISK");
    expect(html).toContain("Efficiency");
  });

  it("draws bars, and none for a bucket with nothing in it", () => {
    const html = renderToString(React.createElement(ActivityChart, { data: series(6) }));
    // series(6): kills = i % 3 → 4 non-zero buckets; losses = i % 2 → 3.
    expect(html.match(/<rect class="[^"]*barKills/g)).toHaveLength(4);
    expect(html.match(/<rect class="[^"]*barLosses/g)).toHaveLength(3);
  });

  it("names monthly buckets by month", () => {
    const monthly = ["2026-01-01", "2026-02-01", "2026-03-01"].map((d, i) => ({ t: `${d}T00:00:00.000Z`, kills: i, losses: 1, iskDestroyed: 0, iskLost: 0 }));
    const html = renderToString(React.createElement(ActivityChart, { data: monthly })).replaceAll("<!-- -->", "");
    expect(html).toContain("per month");
    expect(html).toContain("Jan 26");
  });

  it("still declines to draw a single point", () => {
    expect(renderToString(React.createElement(ActivityChart, { data: series(1) }))).toBe("");
    expect(renderToString(React.createElement(ActivityChart, { data: [] }))).toBe("");
  });

  it("survives a series with no ISK fields", () => {
    const bare = [
      { t: "2026-07-01T00:00:00Z", kills: 1, losses: 0 },
      { t: "2026-07-02T00:00:00Z", kills: 0, losses: 2 },
    ];
    expect(renderToString(React.createElement(ActivityChart, { data: bare })).length).toBeGreaterThan(50);
  });
});

describe("ActivityHeatmap", () => {
  const grid = (v = 0) => Array.from({ length: 7 }, () => new Array(24).fill(v));
  it("renders a 7x24 grid when there is any activity", () => {
    const d = grid();
    d[1][18] = 3;
    const html = renderToString(React.createElement(ActivityHeatmap, { data: d }));
    expect(html).toContain("When we fight");
    expect(html).toContain("Mon");
  });
  it("states the busiest hour in words and offers the local-time toggle", () => {
    const d = grid();
    d[2][4] = 9;
    d[1][18] = 3;
    const html = renderToString(React.createElement(ActivityHeatmap, { data: d })).replaceAll("<!-- -->", "");
    expect(html).toContain("Busiest hour");
    expect(html).toContain("Tue 04:00");
    expect(html).toContain("9 killmails of 12");
    expect(html).toContain("Local");
  });
  it("renders nothing for an all-zero week", () => {
    expect(renderToString(React.createElement(ActivityHeatmap, { data: grid(0) }))).toBe("");
  });
  it("marks the compact variant Home uses, and only when asked", () => {
    const d = grid();
    d[1][18] = 3;
    expect(renderToString(React.createElement(ActivityHeatmap, { data: d, compact: true }))).toContain('data-compact="1"');
    expect(renderToString(React.createElement(ActivityHeatmap, { data: d }))).not.toContain("data-compact");
  });
  it("opens on local time, with EVE time a click away", () => {
    const d = grid();
    d[1][18] = 3;
    const html = renderToString(React.createElement(ActivityHeatmap, { data: d }));
    expect(html).toContain("local time");
    expect(html).not.toContain("EVE time (UTC)");
    expect(html).toContain("EVE");
  });
});

describe("KillShowcase", () => {
  // The regression this file was written for.
  it("shows up to three losses after the kills, each saying where and when", () => {
    const html = renderToString(React.createElement(KillShowcase, {
      kills: [{ killId: 1, iskValue: 5e8, victimShipName: "Praxis", victimShipTypeId: 47466 }],
      losses: [
        { killId: 2, iskValue: 9e8, victimShipName: "Loki", victimShipTypeId: 29990, systemName: "KBP7-G", time: "2026-11-01T00:00:00Z" },
        { killId: 3, iskValue: 4e8, victimShipName: "Capsule", victimShipTypeId: 670 },
      ],
    })).replaceAll("<!-- -->", "");
    expect(html).toContain("Loki");
    expect(html).toContain("KBP7-G");
    expect(html).toContain("loss #1");
    expect(html).toContain("loss #2");
  });

  it("still renders the single-loss payload an older cache carries", () => {
    const html = renderToString(React.createElement(KillShowcase, { kills: [], loss: { killId: 7, iskValue: 1e9, victimShipName: "Capsule" } }));
    expect(html).toContain("Capsule");
  });

  it("renders cards for kills that carry a killId", () => {
    const html = renderToString(React.createElement(KillShowcase, {
      kills: [{ killId: 987654, iskValue: 4.2e8, victimShipTypeId: 670, victimShipName: "Capsule", victimName: "Some Pilot" }],
      loss: { killId: 111, iskValue: 9e8, victimShipTypeId: 621, victimShipName: "Caracal", victimName: "Our Pilot" },
      onKill: () => {},
    }));
    expect(html).toContain("Highlights");
    expect(html).toContain("Capsule");
    expect(html).toContain("worst loss");
  });

  it("renders nothing when every card lacks a killId (the old broken shape)", () => {
    const html = renderToString(React.createElement(KillShowcase, {
      kills: [{ killId: null, iskValue: 4.2e8, victimShipName: "Capsule" }],
      loss: null,
      onKill: () => {},
    }));
    expect(html).toBe("");
  });
});

describe("RingGauge", () => {
  it("renders a share-of-a-whole gauge with its value and caption", () => {
    const html = renderToString(React.createElement(RingGauge, {
      fraction: 10 / 18,
      value: "56%",
      label: "Solo kills",
      sub: "10 solo · 8 gang",
      color: "var(--accent)",
      track: "var(--buy)",
    }));
    expect(html).toContain("Solo kills");
    expect(html).toContain("10 solo");
    expect(html).not.toContain("Win rate");
  });
});

describe("GangCompare", () => {
  // The ring this replaced drew our *share* of bodies on grid while showing our
  // *average* in the middle, with nothing naming either color. Both figures
  // must be on screen, each next to its own label.
  it("labels both sides and states the ratio", () => {
    const html = renderToString(React.createElement(GangCompare, { ours: 1.7, theirs: 4.4 }));
    expect(html).toContain("Avg. gang size");
    expect(html).toContain("Ours");
    expect(html).toContain("Theirs");
    expect(html).toContain("1.7");
    expect(html).toContain("4.4");
    expect(html).toContain("outnumbered 2.6:1");
  });

  it("renders an empty window without inventing numbers", () => {
    const html = renderToString(React.createElement(GangCompare, { ours: null, theirs: null }));
    expect(html).toContain("no engagements");
    expect(html).toContain("—");
  });
});

describe("HullPerformance", () => {
  const rows = [
    { className: "Frigate", flown: 13, iskDestroyed: 1.9e8, lost: 24, iskLost: 3e8, efficiency: 38.8 },
    { className: "Battleship", flown: 0, iskDestroyed: 0, lost: 2, iskLost: 9e8, efficiency: null },
  ];

  it("puts each hull's kills and losses on one row", () => {
    const html = renderToString(React.createElement(HullPerformance, { rows })).replaceAll("<!-- -->", "");
    expect(html).toContain("Hull performance");
    expect(html).toContain("Frigate");
    expect(html).toContain("39%");
  });

  it("reports capsules under the table instead of as a row", () => {
    const withPod = [...rows, { className: "Capsule", flown: 1, iskDestroyed: 1e6, lost: 32, iskLost: 1.8e9, efficiency: 0.1 }];
    const html = renderToString(React.createElement(HullPerformance, { rows: withPod })).replaceAll("<!-- -->", "");
    expect(html).toContain("32 capsules lost");
    expect(html).not.toContain(">Capsule<");
  });

  it("shows a dash, not 0%, for a hull with only one side of the ratio", () => {
    const html = renderToString(React.createElement(HullPerformance, { rows }));
    expect(html).not.toContain("0%");
  });

  it("renders nothing with no hulls at all", () => {
    expect(renderToString(React.createElement(HullPerformance, { rows: [] }))).toBe("");
    expect(renderToString(React.createElement(HullPerformance, { rows: null }))).toBe("");
  });
});

describe("PodGauges", () => {
  it("shows both directions with their denominators", () => {
    // renderToString puts <!-- --> between adjacent interpolations, so the
    // visible text only exists once those are stripped.
    const html = renderToString(React.createElement(PodGauges, {
      pods: { killed: 3, shipKills: 15, killedRate: 0.2, lost: 24, shipLosses: 33, lostRate: 24 / 33 },
    })).replaceAll("<!-- -->", "");
    expect(html).toContain("20%");
    expect(html).toContain("73%");
    expect(html).toContain("3 of 15 ship kills");
    expect(html).toContain("24 of 33 ship losses");
  });

  it("renders nothing when there were no ship kills or losses to rate", () => {
    expect(renderToString(React.createElement(PodGauges, { pods: null }))).toBe("");
    expect(renderToString(React.createElement(PodGauges, {
      pods: { killed: 0, shipKills: 0, killedRate: null, lost: 0, shipLosses: 0, lostRate: null },
    }))).toBe("");
  });
});

describe("TrendTile", () => {
  const render = (props) => renderToString(React.createElement(TrendTile, props)).replaceAll("<!-- -->", "");
  it("shows the change against the previous period with an arrow, not color alone", () => {
    const html = render({ label: "Kills", value: "90", tone: "kill", delta: periodDelta(90, 60), vs: "vs previous 30 days", series: [1, 0, 4] });
    expect(html).toContain("▲");
    expect(html).toContain("30");
    expect(html).toContain("(+50%)");
    expect(html).toContain("vs previous 30 days");
    expect(html).toContain("delta_good");
  });
  it("grades rising losses as bad", () => {
    const html = render({ label: "Losses", value: "82", tone: "loss", delta: periodDelta(82, 41, { goodWhenUp: false }), vs: "vs previous 30 days", series: [] });
    expect(html).toContain("delta_bad");
  });
  it("shows no delta at all when there is no previous period", () => {
    const html = render({ label: "Kills", value: "90", tone: "kill", delta: periodDelta(90, undefined), vs: null, series: [1, 2] });
    expect(html).not.toContain("▲");
    expect(html).not.toContain("vs previous");
  });
});

describe("PilotBoard", () => {
  const pilots = [
    { characterId: 1, characterName: "Alpha", kills: 10, finalBlows: 4, losses: 2, iskDestroyed: 3e8, iskLost: 1e8, altCount: 1, altNames: ["Alt"] },
    { characterId: 2, characterName: "Bravo", kills: 0, finalBlows: 0, losses: 0, iskDestroyed: 0, iskLost: 0, altCount: 0, altNames: [] },
  ];
  it("ranks pilots with portraits, sortable headers and an efficiency bar", () => {
    const html = renderToString(React.createElement(PilotBoard, { pilots, win: 604800, onPilot: () => {} })).replaceAll("<!-- -->", "");
    expect(html).toContain("Alpha");
    expect(html).toContain("characters/1/portrait");
    expect(html).toContain("thSortBtn");
    expect(html).toContain("75%");
    expect(html).toContain("+1");
  });
  it("shows a dash — not 0% — for a pilot with no ISK either way", () => {
    expect(renderToString(React.createElement(EffBar, { value: null }))).toContain("—");
    expect(renderToString(React.createElement(EffBar, { value: null }))).not.toContain("%");
  });
  it("says when the board is a cut of a longer list", () => {
    const html = renderToString(React.createElement(PilotBoard, { pilots, total: 40, win: 604800 })).replaceAll("<!-- -->", "");
    expect(html).toContain("top 2 of 40 by kills");
    const whole = renderToString(React.createElement(PilotBoard, { pilots, total: 2, win: 604800 })).replaceAll("<!-- -->", "");
    expect(whole).not.toContain("by kills");
  });
  it("has no final-blows column", () => {
    const html = renderToString(React.createElement(PilotBoard, { pilots, win: 604800 }));
    expect(html).not.toContain(">FB<");
    expect(html).not.toContain("Final blow");
  });
  it("says so when nobody is attributable", () => {
    expect(renderToString(React.createElement(PilotBoard, { pilots: [], win: 604800 }))).toContain("No attributable pilots");
  });
});

describe("Matchups EntityList", () => {
  const rows = [
    { kind: "alliance", id: 99003581, name: "Fraternity.", count: 9 },
    { kind: "corporation", id: 98535868, name: "ChuangShi", count: 4 },
  ];
  it("links and badges an alliance as an alliance, and marks a lone corp", () => {
    const html = renderToString(React.createElement(EntityList, { title: "Kill us most", tone: "loss", rows })).replaceAll("<!-- -->", "");
    expect(html).toContain("zkillboard.com/alliance/99003581/");
    expect(html).toContain("alliances/99003581/logo");
    expect(html).toContain("zkillboard.com/corporation/98535868/");
    expect(html).toContain("corporations/98535868/logo");
    // Only the corporation row carries the "corp" tag.
    expect(html.match(/corpTag/g)).toHaveLength(1);
  });
  it("falls back to a labeled id when the name didn't resolve", () => {
    const html = renderToString(React.createElement(EntityList, { title: "We kill most", tone: "sell", rows: [{ kind: "alliance", id: 7, count: 1 }] })).replaceAll("<!-- -->", "");
    expect(html).toContain("Alliance 7");
  });
  it("says so when the window has none", () => {
    expect(renderToString(React.createElement(EntityList, { title: "We kill most", tone: "sell", rows: [] }))).toContain("Nothing in the window");
  });
});

describe("Butterfly", () => {
  const props = {
    title: "Hulls killed vs. lost", leftLabel: "we lost", rightLabel: "we killed",
    left: [{ className: "Frigate", count: 12 }, { className: "Capsule", count: 32 }],
    right: [{ className: "Frigate", count: 24 }, { className: "Cruiser", count: 19 }],
  };
  it("puts both sides of a class on one row with the counts printed", () => {
    const html = renderToString(React.createElement(Butterfly, props)).replaceAll("<!-- -->", "");
    expect(html).toContain("Frigate");
    expect(html).toContain("we lost");
    expect(html).toContain("we killed");
    expect(html).toContain("Frigate: 12 we lost");
    expect(html).toContain("Frigate: 24 we killed");
    // A class on one side only is a real zero on the other.
    expect(html).toContain("Cruiser: 0 we lost");
  });
  it("makes a half a button only when it has somewhere to go", () => {
    const plain = renderToString(React.createElement(Butterfly, props));
    expect(plain).not.toContain("<button");
    const linked = renderToString(React.createElement(Butterfly, { ...props, onLeft: () => {}, onRight: () => {} }));
    // Capsule has no kills, so only its loss half is clickable: 2 + 1 + 1.
    expect(linked.match(/<button/g)).toHaveLength(4);
  });
  it("says so when there is nothing to chart", () => {
    expect(renderToString(React.createElement(Butterfly, { ...props, left: [], right: [] }))).toContain("Nothing in this window");
  });
});

describe("RegionMap", () => {
  const base = { nodes: [[1, "Providence", 400, 600], [2, "Querious", 350, 650], [3, "The Forge", 489, 366]], jumps: [[1, 2], [2, 3]] };
  const regions = [
    { region: "Providence", regionId: 1, x: 400, y: 600, kills: 17, losses: 21 },
    { region: "Querious", regionId: 2, x: 350, y: 650, kills: 13, losses: 2 },
    { region: "A-R00001", regionId: null, x: null, y: null, kills: 0, losses: 3 },
  ];
  it("draws a labeled bubble per region we fought in, on the jump graph", () => {
    const html = renderToString(React.createElement(RegionMap, { regions, base, onRegion: () => {} })).replaceAll("<!-- -->", "");
    expect(html).toContain("Providence");
    expect(html).toContain("Querious: 13 kills, 2 losses");
    expect(html.match(/<line/g)).toHaveLength(2);
    // W-space has no place on the k-space map; it is listed, not dropped.
    expect(html).toContain("A-R00001 0/3");
  });
  it("renders nothing when no region can be placed", () => {
    expect(renderToString(React.createElement(RegionMap, { regions: [regions[2]], base }))).toBe("");
    expect(renderToString(React.createElement(RegionMap, { regions: null, base }))).toBe("");
  });
  it("colors by outcome through a neutral midpoint", () => {
    expect(shareColor(1)).toContain("var(--sell) 100%");
    expect(shareColor(0)).toContain("var(--danger) 100%");
    expect(shareColor(0.5)).toContain(" 0%");
    expect(shareColor(null)).toBe("var(--text-faint)");
  });
});

describe("Feed rows and day headers", () => {
  const row = (id, time, isLoss, totalValue) => ({
    killmailId: id, time, isLoss, totalValue, attackerCount: 3, solo: false,
    system: { id: 30000142, name: "Jita", region: "The Forge" },
    victim: { characterId: 5, characterName: "Victim", shipTypeId: 587, shipName: "Rifter", shipClass: "Frigate" },
  });
  it("heads a day with its tally, and admits when the day is cut off", () => {
    const [g] = groupFeedByDay([row(1, "2026-11-14T10:00:00Z", false, 1e8), row(2, "2026-11-14T09:00:00Z", true, 5e7)], true);
    const html = renderToString(React.createElement(DayHeader, { g })).replaceAll("<!-- -->", "");
    expect(html).toContain("Sat 14 Nov");
    expect(html).toContain("</b> kill · ");
    expect(html).toContain("</b> loss · ");
    expect(html).toContain("so far");
  });
  it("draws a billion-ISK mail louder than a routine one", () => {
    const noop = () => {};
    const big = renderToString(React.createElement(KillRow, { k: row(1, "2026-11-14T10:00:00Z", false, 2e9), onKill: noop, onPilot: noop }));
    const small = renderToString(React.createElement(KillRow, { k: row(2, "2026-11-14T10:00:00Z", false, 1e6), onKill: noop, onPilot: noop }));
    expect(big).toContain("1B+");
    expect(big).toContain("rowBig");
    expect(small).not.toContain("1B+");
    expect(small).not.toContain("rowBig");
  });
  it("makes the system and ship names filters only inside the Feed", () => {
    const noop = () => {};
    const k = row(1, "2026-11-14T10:00:00Z", false, 1e6);
    const inFeed = renderToString(React.createElement(KillRow, { k, onKill: noop, onPilot: noop, onSystem: noop, onShip: noop }));
    const onPilotPage = renderToString(React.createElement(KillRow, { k, onKill: noop, onPilot: noop }));
    expect(inFeed).toContain("Show only Jita killmails");
    expect(onPilotPage).not.toContain("Show only Jita killmails");
  });
});

describe("ShipList and Record", () => {
  it("ranks hulls with a bar and the count", () => {
    const html = renderToString(React.createElement(ShipList, {
      title: "Top ships flown", tone: "ours",
      rows: [{ typeId: 587, name: "Rifter", shipClass: "Frigate", count: 8 }, { typeId: 603, name: "Merlin", shipClass: "Frigate", count: 2 }],
    })).replaceAll("<!-- -->", "");
    expect(html).toContain("Rifter");
    expect(html).toContain("width:25%");
  });
  it("renders a dash for an empty list", () => {
    expect(renderToString(React.createElement(ShipList, { title: "Top ships lost", rows: [] }))).toContain("—");
  });
  it("renders a record with its figure and when it was set", () => {
    const html = renderToString(React.createElement(Record, { label: "Longest kill streak", value: "9 days", detail: "Mon 2 Nov → Tue 10 Nov", note: "consecutive days" }));
    expect(html).toContain("Longest kill streak");
    expect(html).toContain("9 days");
  });
});

describe("FitWheel", () => {
  const fit = [
    { slot: "high", items: [
      { typeId: 3025, name: "Heavy Ion Blaster II", slotIndex: 1, qtyDestroyed: 1, qtyDropped: 0, value: 1.57e6 },
      { typeId: 3025, name: "Heavy Ion Blaster II", slotIndex: 4, qtyDestroyed: 0, qtyDropped: 1, value: 1.57e6 },
    ] },
    { slot: "med", items: [
      { typeId: 41219, name: "X-Large Ancillary Shield Booster", slotIndex: 1, qtyDestroyed: 1, qtyDropped: 0, value: 3.75e6 },
    ] },
    { slot: "cargo", items: [{ typeId: 222, name: "Antimatter Charge M", slotIndex: null, qtyDestroyed: 80, qtyDropped: 0, value: 1e5 }] },
  ];

  it("draws a rack per group with its label and seats the modules", () => {
    const html = renderToString(React.createElement(FitWheel, { shipTypeId: 623, shipName: "Moa", fit }));
    expect(html).toContain("High");
    expect(html).toContain("Mid");
    expect(html).toContain("Heavy Ion Blaster II");
    expect(html).toContain("types/623/render");    // hull in the middle
  });

  it("keeps cargo off the wheel — it isn't a rack", () => {
    const html = renderToString(React.createElement(FitWheel, { shipTypeId: 623, shipName: "Moa", fit }));
    expect(html).not.toContain("Antimatter Charge M");
  });

  it("renders nothing for a pod, rather than an empty circle", () => {
    expect(renderToString(React.createElement(FitWheel, { shipTypeId: 670, shipName: "Capsule", fit: [] }))).toBe("");
  });
});

describe("KillLocation", () => {
  const system = {
    id: 30003067, name: "Kourmonen", region: "The Bleak Lands", regionName: "The Bleak Lands",
    constellation: "Sasen", security: 0.3, secClass: "low",
    neighbours: [
      { id: 30003068, name: "Huola", security: 0.4, secClass: "low", region: "The Bleak Lands", dx: 40, dy: -20 },
      { id: 30003069, name: "Otelen", security: 0.4, secClass: "low", region: "The Bleak Lands", dx: -30, dy: 25 },
      { id: 30002537, name: "Amamake", security: 0.4, secClass: "low", region: "Heimatar", dx: null, dy: null },
    ],
  };

  it("names the system, its constellation and region, and maps the gates", () => {
    const html = renderToString(React.createElement(KillLocation, { system }));
    expect(html).toContain("Kourmonen");
    expect(html).toContain("Sasen");
    expect(html).toContain("The Bleak Lands");
    expect(html).toContain("Huola");
    expect(html).toContain("Amamake");     // cross-region gate still on the map
    expect(html).toContain("0.3");
  });

  it("offers the in-app hops only when it can navigate", () => {
    const plain = renderToString(React.createElement(KillLocation, { system }));
    expect(plain).not.toContain("Scan this area");
    const wired = renderToString(React.createElement(KillLocation, { system, onNavigate: () => {} }));
    expect(wired).toContain("Scan this area");
    expect(wired).toContain("Region map");
  });

  it("renders nothing without a system", () => {
    expect(renderToString(React.createElement(KillLocation, { system: null }))).toBe("");
    expect(renderToString(React.createElement(KillLocation, { system: { id: null } }))).toBe("");
  });

  it("survives a system with no gates at all", () => {
    const wh = { id: 31000001, name: "J100014", region: null, security: -0.99, neighbours: [] };
    const html = renderToString(React.createElement(KillLocation, { system: wh }));
    expect(html).toContain("J100014");
    expect(html).toContain("-1.0");
  });
});

describe("KillFacts", () => {
  const data = {
    time: "2026-09-05T22:26:00Z",
    totalValue: 82.56e6, fittedValue: 72.18e6, destroyedValue: 60e6, droppedValue: 22.56e6,
    totalDamage: 4849,
    victim: { shipName: "Moa", shipClass: "Cruiser", damageTaken: 4849 },
    attackerSummary: { players: 2, npcs: 1 },
  };

  it("splits the ISK into destroyed and dropped, and separates pilots from NPCs", () => {
    const html = renderToString(React.createElement(KillFacts, { data })).replaceAll("<!-- -->", "");
    expect(html).toContain("Moa (Cruiser)");
    expect(html).toContain("Destroyed");
    expect(html).toContain("Dropped");
    expect(html).toContain("4,849");
    expect(html).toContain("2 pilots + 1 NPC");
  });

  it("leaves out a row the mail has nothing for rather than printing a dash", () => {
    const sparse = { ...data, victim: { shipName: null, shipClass: null, damageTaken: null }, attackerSummary: null };
    const html = renderToString(React.createElement(KillFacts, { data: sparse }));
    expect(html).not.toContain("Damage taken");
    expect(html).not.toContain("Attackers");
    expect(html).toContain("Total");
  });
});

describe("Involved", () => {
  const summary = {
    players: 3, npcs: 0, total: 3, totalDamage: 900,
    alliances: [{ id: 100, name: "Clandestine Vector", count: 2, damage: 800 }],
    corporations: [{ id: 10, name: "Example Corp", count: 2, damage: 800 }],
    shipClasses: [{ className: "Frigate", count: 2 }],
  };

  it("ranks the entities that showed up and names the hulls on grid", () => {
    const html = renderToString(React.createElement(Involved, { summary, region: "The Bleak Lands" }));
    expect(html).toContain("Clandestine Vector");
    expect(html).toContain("Example Corp");
    expect(html).toContain("Frigate");
    expect(html).toContain("The Bleak Lands");
  });

  it("renders nothing when nobody could be attributed — an NPC-only mail", () => {
    const npcOnly = { ...summary, alliances: [], corporations: [], shipClasses: [] };
    expect(renderToString(React.createElement(Involved, { summary: npcOnly }))).toBe("");
    expect(renderToString(React.createElement(Involved, { summary: null }))).toBe("");
  });
});

describe("FitBreakdown", () => {
  const gun = (dropped) => ({ typeId: 3049, name: "Dual Light Beam Laser II", qtyDestroyed: dropped ? 0 : 1, qtyDropped: dropped ? 1 : 0, value: 430e3 });
  const fit = [{ slot: "high", value: 1.72e6, droppedValue: 860e3, items: [gun(true), gun(false), gun(true), gun(false)] }];

  it("folds a rack of identical modules into one row with the dropped count", () => {
    const html = renderToString(React.createElement(FitBreakdown, { fit })).replaceAll("<!-- -->", "");
    expect(html.match(/Dual Light Beam Laser II<\/span>/g)).toHaveLength(1);
    expect(html).toContain("×4");
    expect(html).toContain('title="2 dropped"');
  });

  it("says so when the mail carried nothing", () => {
    expect(renderToString(React.createElement(FitBreakdown, { fit: [] }))).toContain("No items on the mail");
  });
});

describe("AttackerList", () => {
  const att = (i, finalBlow = false) => ({
    characterId: 2000 + i, characterName: `Pilot ${i}`, corporationId: 98000001, corporationName: "Corp",
    shipName: "Rifter", weaponName: null, damageDone: 100 - i, damageShare: 0.04, finalBlow, topDamage: i === 0,
  });

  it("lists everyone in a scrolling box past five, with a hint", () => {
    const attackers = Array.from({ length: 24 }, (_, i) => att(i, i === 17));
    const html = renderToString(React.createElement(AttackerList, { attackers, onPilot: () => {} })).replaceAll("<!-- -->", "");
    expect(html).toContain("Pilot 23");
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("Scroll for 19 more");
  });

  it("doesn't scroll when everyone fits", () => {
    const html = renderToString(React.createElement(AttackerList, { attackers: [att(0, true), att(1)], onPilot: () => {} }));
    expect(html).not.toContain("Scroll for");
    expect(html).not.toContain('tabindex="0"');
  });
});
