import { describe, it, expect } from "vitest";
import {
  classify, isRepeat, signed, pctText, hourLabel, holderLabel, groupRows, situation,
  risingByDistance, routeTo, hostileRows, layoutRadar, placeRadarLabels, dotRadius,
  alertsFor, planAlerts, nextFetchDelay, isDataStale, killsStalled, normalizeSensitivity, sensitivityRule,
  clampRadius, clampMinNpc, normalizeAlertMode, secBand, fmtSec,
  normalizeView, initialView, initialRegion, regionForSwitch, REGION_SPACES, isRegionData, areaOf, placeText, placeShort, groupRegions, layoutRegionMap,
} from "./hunterLogic.js";

// Real numbers from the D-Q04X radius, 26 Oct 2026, 20:00 → 21:00 EVE.
const S = (o) => ({ ship: 0, pod: 0, traffic: 0, trafficPrev: 0, sov: null, fw: null, npc: [], ...o });
const HOME = S({ id: 1, name: "D-Q04X", sec: -0.5, jumps: 0, parent: null, last: 32, prev: 71 });
const YZ = S({ id: 2, name: "YZ-LQL", sec: -0.1, jumps: 1, parent: 1, last: 0, prev: 37, ship: 2, pod: 1 });
const I_CUVX = S({ id: 3, name: "I-CUVX", sec: -0.1, jumps: 3, parent: 2, last: 76, prev: 2 });
const JRQMF = S({ id: 4, name: "J-RQMF", sec: -0.2, jumps: 4, parent: 3, last: 73, prev: 149, ship: 2, pod: 2 });
const TEG = S({ id: 5, name: "TEG-SD", sec: -0.3, jumps: 5, parent: 4, last: 1200, prev: 908, sov: "The Initiative." });
const F88 = S({ id: 6, name: "F-88PJ", sec: -0.9, jumps: 3, parent: 2, last: 2600, prev: 2560, sov: "The Initiative." });
const CFER = S({ id: 7, name: "C-FER9", sec: -0.6, jumps: 2, parent: 1, last: 0, prev: 442 });
const GAP = S({ id: 8, name: "LJ-TZW", sec: -0.2, jumps: 5, parent: 4, last: 148, prev: null });
const R14 = S({ id: 9, name: "14YI-D", sec: -0.1, jumps: 4, parent: 3, last: 97, prev: 97 });
const ALL = [HOME, YZ, I_CUVX, JRQMF, TEG, F88, CFER, GAP, R14];

describe("classify", () => {
  it("calls TEG-SD rising on Normal: +292 and +32%, 1,200 an hour", () => {
    expect(classify(TEG)).toBe("rising");
  });

  it("does not call F-88PJ rising — busy, but only +40", () => {
    expect(classify(F88)).toBe("steady");
  });

  it("calls a docked-up system falling", () => {
    expect(classify(CFER)).toBe("falling");
    expect(classify(JRQMF)).toBe("falling");
  });

  it("works nothing out across a missing hour", () => {
    expect(classify(GAP)).toBe("unknown");
  });

  it("moves with the sensitivity switch", () => {
    // I-CUVX 2 → 76: rising on Normal and High, not on Low (needs ≥150/h).
    expect(classify(I_CUVX, "normal")).toBe("rising");
    expect(classify(I_CUVX, "high")).toBe("rising");
    expect(classify(I_CUVX, "low")).toBe("steady");
    // F-88PJ +40: rising only on High's +25 floor? No — +2% misses High's 15% too.
    expect(classify(F88, "high")).toBe("steady");
  });
});

describe("text", () => {
  it("formats deltas and relative change honestly", () => {
    expect(signed(292)).toBe("+292");
    expect(signed(-205)).toBe("−205");
    expect(signed(null)).toBe("—");
    expect(pctText(TEG)).toBe("+32%");
    expect(pctText(I_CUVX)).toBe("was 2"); // not "+3700%"
    expect(pctText(S({ last: 98, prev: 0 }))).toBe("new");
    expect(pctText(GAP)).toBe("");
  });

  it("flags a same-count repeat instead of calling it steady", () => {
    expect(isRepeat(R14)).toBe(true);
    expect(isRepeat(S({ last: 0, prev: 0 }))).toBe(false);
    expect(isRepeat(TEG)).toBe(false);
  });

  it("labels the sov column without claiming NPC space it can't see", () => {
    expect(holderLabel(TEG)).toBe("The Initiative.");
    expect(holderLabel(HOME)).toBe("No sov holder");
    expect(holderLabel(S({ sec: 0.4 }))).toBe("Empire");
    expect(holderLabel(S({ sec: 0.2, fw: { occupierFactionId: 500001, contestedAmount: 0.42 } }))).toBe("FW · CAL 42%");
  });

  it("never says 'no holder' for a held system, or when sov wasn't read at all", () => {
    expect(holderLabel(S({ sec: -0.4, sovHeld: true }))).toBe("Held (name unknown)");
    expect(holderLabel(HOME, false)).toBe("—");
    expect(holderLabel(S({ sec: 0.4 }), false)).toBe("Empire");
  });

  it("reads hours and security", () => {
    expect(hourLabel("2026-10-26T21:00:00.000Z")).toBe("21:00");
    expect(hourLabel(null)).toBe("—");
    expect(fmtSec(-0.3)).toBe("-0.3");
    expect(fmtSec(null)).toBe("—");
    expect(secBand(-0.3)).toBe("null-sec");
    expect(secBand(0.4)).toBe("low-sec");
  });

  it("describes each sensitivity in numbers", () => {
    expect(sensitivityRule("normal")).toBe("up ≥50 kills and ≥25% on the hour before, ≥50/h now");
    expect(normalizeSensitivity("bogus")).toBe("normal");
  });
});

describe("groupRows", () => {
  it("groups Rising by change, Steady busiest first, Falling by drop", () => {
    const g = groupRows(ALL, { minNpc: 50 });
    expect(g.rising.map((r) => r.name)).toEqual(["TEG-SD", "I-CUVX"]);
    expect(g.steady.map((r) => r.name)).toEqual(["F-88PJ", "14YI-D", "D-Q04X"]);
    expect(g.falling.map((r) => r.name)).toEqual(["C-FER9", "J-RQMF"]);
    expect(g.unknown.map((r) => r.name)).toEqual(["LJ-TZW"]);
    // YZ-LQL (37 → 0) is under 50/h both hours: hidden, and counted.
    expect(g.hidden).toBe(1);
  });

  it("always keeps home, and applies Rising only / Hide PvP", () => {
    const g = groupRows(ALL, { minNpc: 50, risingOnly: true, hidePvp: true });
    expect([...g.rising, ...g.steady, ...g.falling, ...g.unknown].map((r) => r.name).sort()).toEqual(["D-Q04X", "I-CUVX", "TEG-SD"]);
  });
});

describe("situation", () => {
  it("counts over every system in range, whatever the filters hide", () => {
    const s = situation(ALL);
    expect(s.rising).toBe(2);
    expect(s.top.name).toBe("TEG-SD");
    expect(s.busiest.name).toBe("F-88PJ");
    expect(s.busiestState).toBe("steady");
    expect(s).toMatchObject({ pvpSystems: 2, ships: 4, pods: 3 });
  });

  it("counts rising systems by distance", () => {
    expect(risingByDistance(ALL, 5)).toEqual([
      { d: 1, n: 0, all: 1 }, { d: 2, n: 0, all: 1 }, { d: 3, n: 1, all: 2 },
      { d: 4, n: 0, all: 2 }, { d: 5, n: 1, all: 2 },
    ]);
  });
});

describe("routes and hostiles", () => {
  it("walks home → target", () => {
    expect(routeTo(ALL, 5).map((s) => s.name)).toEqual(["D-Q04X", "YZ-LQL", "I-CUVX", "J-RQMF", "TEG-SD"]);
    expect(routeTo(ALL, 999)).toEqual([]);
  });

  it("refuses to loop on a corrupt parent chain", () => {
    const a = S({ id: 1, jumps: 1, parent: 2 });
    const b = S({ id: 2, jumps: 1, parent: 1 });
    expect(routeTo([a, b], 1)).toEqual([]);
  });

  it("lists where ships died and whether it's on the route", () => {
    expect(hostileRows(ALL, 5).map((r) => [r.name, r.onRoute])).toEqual([["YZ-LQL", true], ["J-RQMF", true]]);
    expect(hostileRows(ALL, 6).map((r) => [r.name, r.onRoute])).toEqual([["YZ-LQL", true], ["J-RQMF", false]]);
  });
});

describe("radar", () => {
  it("puts home in the middle and each ring at its jump distance", () => {
    const pos = layoutRadar(ALL, { size: 360, radius: 5, pad: 24 });
    expect(pos.get(1)).toEqual({ x: 180, y: 180 });
    const ringOf = (id) => Math.round(Math.hypot(pos.get(id).x - 180, pos.get(id).y - 180) / ((180 - 24) / 5));
    for (const s of ALL) expect(ringOf(s.id)).toBe(s.jumps);
  });

  it("sizes dots by last-hour kills against the busiest", () => {
    expect(dotRadius(2600, 2600)).toBe(14);
    expect(dotRadius(0, 2600)).toBe(3);
    expect(dotRadius(null, 2600)).toBe(3);
  });

  it("never draws two labels on top of each other or on a dot", () => {
    const wanted = [
      { id: "a", name: "TEG-SD", x: 100, y: 100, r: 6 },
      { id: "b", name: "F2-2C3", x: 104, y: 104, r: 6 }, // nearly the same spot
    ];
    const placed = placeRadarLabels(wanted, [[94, 94, 106, 106], [98, 98, 110, 110]], { size: 360 });
    expect(placed.size).toBe(2);
    const [a, b] = [placed.get("a"), placed.get("b")];
    expect(a.anchor === b.anchor && a.x === b.x && a.y === b.y).toBe(false);
  });

  it("leaves a name out rather than overlapping when nothing is free", () => {
    const placed = placeRadarLabels([{ id: "a", name: "Serpentis Prime", x: 10, y: 10, r: 3 }], [[0, 0, 360, 360]], { size: 360 });
    expect(placed.size).toBe(0);
  });
});

describe("alertsFor", () => {
  const base = "2026-10-26T20:00:00.000Z";
  const next = "2026-10-26T21:00:00.000Z";

  it("stays quiet for the hour that was on screen when alerts were switched on", () => {
    expect(alertsFor({ hour: base, baselineHour: base, risingIds: [5], alerted: new Set() })).toEqual([]);
  });

  it("names rising systems once a newer hour lands, and never twice", () => {
    const alerted = new Set();
    expect(alertsFor({ hour: next, baselineHour: base, risingIds: [5, 3], alerted })).toEqual([5, 3]);
    alerted.add(`${next}|5`);
    expect(alertsFor({ hour: next, baselineHour: base, risingIds: [5, 3], alerted })).toEqual([3]);
  });

  it("re-arms instead of ringing when the reading is of somewhere else", () => {
    const alerted = new Set();
    // Switched on at 21:00 in D-Q04X r5.
    let r = planAlerts({ hour: base, context: "1|5|normal", risingIds: [5], state: null, alerted });
    expect(r.ids).toEqual([]);
    // 22:00 lands: rings for the riser.
    r = planAlerts({ hour: next, context: "1|5|normal", risingIds: [5], state: r.state, alerted });
    expect(r.ids).toEqual([5]);
    alerted.add(`${next}|5`);
    // Same hour, the pilot jumps: new risers 11 and 12 are new only because they moved.
    r = planAlerts({ hour: next, context: "2|5|normal", risingIds: [11, 12], state: r.state, alerted });
    expect(r.ids).toEqual([]);
    expect(r.state.baselineHour).toBe(next);
    // The next real hour rings again.
    const later = "2026-10-26T23:00:00.000Z";
    expect(planAlerts({ hour: later, context: "2|5|normal", risingIds: [11], state: r.state, alerted }).ids).toEqual([11]);
  });

  it("normalises the mode", () => {
    expect(normalizeAlertMode("both")).toBe("both");
    expect(normalizeAlertMode("loud")).toBe("off");
  });
});

describe("nextFetchDelay / isDataStale", () => {
  const now = Date.parse("2026-10-26T21:40:00Z");

  it("refetches shortly after ESI's next hour is due, and at least every 15 minutes", () => {
    const soon = Date.parse("2026-10-26T22:05:00Z");
    expect(nextFetchDelay({ hours: { nextExpected: "2026-10-26T22:09:07Z" }, nowMs: soon }))
      .toBe(Date.parse("2026-10-26T22:15:07Z") - soon);
    expect(nextFetchDelay({ hours: { nextExpected: "2026-10-26T22:09:07Z" }, nowMs: now })).toBe(15 * 60_000);
  });

  it("polls every 2 minutes while the newest hour is missing its kills", () => {
    expect(nextFetchDelay({ hours: { waitingOnKills: true }, nowMs: now })).toBe(120_000);
  });

  it("drops to the cron's 5-minute cadence once the next hour is late, not every 30s", () => {
    expect(nextFetchDelay({ hours: { last: "2026-10-26T21:00:00Z", nextExpected: "2026-10-26T21:20:00Z" }, nowMs: now })).toBe(300_000);
  });

  it("backs off when the kills are stalled or the data is stuck", () => {
    const stalled = { waitingOnKills: true, last: "2026-10-26T20:00:00Z", newestTraffic: "2026-10-26T22:00:00Z" };
    expect(killsStalled(stalled)).toBe(true);
    expect(killsStalled({ waitingOnKills: true, last: "2026-10-26T21:00:00Z", newestTraffic: "2026-10-26T22:00:00Z" })).toBe(false);
    expect(nextFetchDelay({ hours: stalled, nowMs: Date.parse("2026-10-26T22:20:00Z") })).toBe(300_000);
    // One hour behind but past ESI's moment for it: late too, not "a few minutes".
    const late = { waitingOnKills: true, last: "2026-10-26T21:00:00Z", newestTraffic: "2026-10-26T22:00:00Z", nextExpected: "2026-10-26T22:09:07Z" };
    expect(killsStalled(late, Date.parse("2026-10-26T22:12:00Z"))).toBe(false);
    expect(nextFetchDelay({ hours: late, nowMs: Date.parse("2026-10-26T22:12:00Z") })).toBe(120_000);
    expect(killsStalled(late, Date.parse("2026-10-26T22:40:00Z"))).toBe(true);
    expect(nextFetchDelay({ hours: late, nowMs: Date.parse("2026-10-26T22:40:00Z") })).toBe(300_000);
    expect(nextFetchDelay({ hours: { last: "2026-10-26T18:00:00Z", nextExpected: "2026-10-26T19:09:00Z" }, nowMs: now })).toBe(900_000);
  });

  it("backs off after failures", () => {
    expect(nextFetchDelay({ failures: 1 })).toBe(15_000);
    expect(nextFetchDelay({ failures: 3 })).toBe(60_000);
    expect(nextFetchDelay({ failures: 20 })).toBe(300_000);
  });

  it("calls the data stale once a whole hour has gone missing", () => {
    expect(isDataStale({ last: "2026-10-26T21:00:00Z" }, now)).toBe(false);
    expect(isDataStale({ last: "2026-10-26T19:00:00Z" }, now)).toBe(true);
    expect(isDataStale({ last: null }, now)).toBe(false);
  });
});

describe("clamps", () => {
  it("keeps radius and min NPC sane", () => {
    expect(clampRadius("12")).toBe(8);
    expect(clampRadius(undefined)).toBe(5);
    expect(clampMinNpc("-5")).toBe(0);
    expect(clampMinNpc("80")).toBe(80);
  });
});

describe("radius bounds mirror the server", () => {
  it("agree with hunter/_graph.js", async () => {
    const server = await import("../../functions/api/hunter/_graph.js");
    const client = await import("./hunterLogic.js");
    expect(client.MAX_RADIUS).toBe(server.MAX_HUNTER_RADIUS);
    expect(client.DEFAULT_RADIUS).toBe(server.DEFAULT_HUNTER_RADIUS);
  });
});

// ── Region view (0.116.0) ────────────────────────────────────────────────────
// The same rows with no home: jumps/parent null, a constellation and x/y.
const R = (o) => S({ jumps: null, parent: null, region: "Fountain", ...o });
const REGION = [
  R({ id: 11, name: "TEG-SD", constellation: "Phoenix", x: 100, y: 100, last: 1200, prev: 908 }),
  R({ id: 12, name: "Alpha", constellation: "Pegasus", x: 300, y: 500, last: 400, prev: 400 }),
  R({ id: 13, name: "Beta", constellation: "Pegasus", x: 500, y: 300, last: 400, prev: 400, ship: 1, pod: 0 }),
  R({ id: 14, name: "Gamma", constellation: "Phoenix", x: null, y: null, last: 0, prev: 0, ship: 3, pod: 2 }),
];

describe("views", () => {
  it("opens the view a link names, else the one this browser used last, else the region view", () => {
    expect(initialView({ view: "region", saved: "near" })).toBe("region");
    expect(initialView({ reg: "Fountain", saved: "near" })).toBe("region");
    expect(initialView({ sys: "D-Q04X", saved: "region" })).toBe("near"); // a system link is near-me
    expect(initialView({ view: "near" })).toBe("near");
    expect(initialView({ saved: "near" })).toBe("near");
    expect(initialView({ saved: "junk" })).toBe("region");
    expect(initialView()).toBe("region"); // the default (0.116.0)
    expect(normalizeView("near")).toBe("near");
    expect(normalizeView(undefined)).toBe("region");
  });

  it("opens the region view on the region asked for, else the last one, else Near me's last system — a guess", () => {
    expect(initialRegion({ reg: "Delve", savedRegion: "Fountain", savedHome: "D-Q04X" })).toEqual({ name: "Delve", guessed: false });
    expect(initialRegion({ savedRegion: "Fountain", savedHome: "1DQ1-A" })).toEqual({ name: "Fountain", guessed: false });
    expect(initialRegion({ savedHome: "D-Q04X" })).toEqual({ name: "D-Q04X", guessed: true }); // the server opens its region
    expect(initialRegion({ savedRegion: "  " })).toEqual({ name: "", guessed: false });
    expect(initialRegion()).toEqual({ name: "", guessed: false });
  });

  it("switches to the region asked for, else the chosen one; a guess yields to the system on screen", () => {
    // Opened on Jita's region as a guess, flew to Amarr in Near me: Domain, not The Forge.
    expect(regionForSwitch({ current: "Jita", guessed: true, onScreen: "Domain" })).toEqual({ name: "Domain", guessed: true });
    // A region the pilot picked stays picked.
    expect(regionForSwitch({ current: "Fountain", guessed: false, onScreen: "Domain" })).toEqual({ name: "Fountain", guessed: false });
    // Nothing chosen: the system on screen; nothing on screen (J-space): the picker.
    expect(regionForSwitch({ current: "", onScreen: "Delve" })).toEqual({ name: "Delve", guessed: false });
    expect(regionForSwitch({ current: "", onScreen: null })).toEqual({ name: "", guessed: false });
    // A Closer look link names it outright.
    expect(regionForSwitch({ asked: "Catch", current: "Jita", guessed: true, onScreen: "Domain" })).toEqual({ name: "Catch", guessed: false });
  });

  it("names the area each view covers", () => {
    const region = { scope: "region", region: { id: 10000058, name: "Fountain" } };
    expect(isRegionData(region)).toBe(true);
    expect(isRegionData({ scope: "radius" })).toBe(false);
    expect(isRegionData({ home: {} })).toBe(false); // a pre-0.116.0 nearby body
    expect(areaOf(region)).toMatchObject({ kind: "region", name: "Fountain", phrase: "in Fountain" });
    expect(areaOf({ scope: "radius", radius: 5, home: { name: "D-Q04X" } })).toMatchObject({ kind: "radius", phrase: "within 5 jumps" });
  });

  it("says where a system is without inventing a distance in a region", () => {
    expect(placeText(HOME)).toBe("you are here");
    expect(placeText(YZ)).toBe("1 jump from you");
    expect(placeText(TEG)).toBe("5 jumps from you");
    expect(placeText(REGION[0])).toBe("Phoenix constellation");
    expect(placeText(R({ constellation: null }))).toBe("Fountain");
    expect(placeShort(TEG)).toBe("5j");
    expect(placeShort(REGION[0])).toBe("Phoenix");
  });

  it("groups the region picker by space, dropping empty groups", () => {
    const groups = groupRegions([
      { id: 1, name: "Delve", space: "null" }, { id: 2, name: "The Forge", space: "empire" }, { id: 3, name: "Fountain", space: "null" },
    ]);
    expect(groups.map((g) => [g.label, g.regions.map((r) => r.name)])).toEqual([
      ["Null-sec", ["Delve", "Fountain"]], ["High & low-sec", ["The Forge"]],
    ]);
    expect(groupRegions(null)).toEqual([]);
  });
});

describe("region rows", () => {
  it("groups and sorts with no jumps to tie on — by name instead", () => {
    const g = groupRows(REGION, { minNpc: 0 });
    expect(g.rising.map((r) => r.name)).toEqual(["TEG-SD"]);
    expect(g.steady.map((r) => r.name)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(g.shown).toBe(4); // nothing is "home", so nothing is kept for being it
  });

  it("puts the most deaths first in a region's fights list", () => {
    expect(hostileRows(REGION, 11).map((r) => [r.name, r.onRoute])).toEqual([["Gamma", false], ["Beta", false]]);
  });

  it("lays the region out on its own coordinates, scaled into the panel, leaving out unplaced systems", () => {
    const { pos, width, height } = layoutRegionMap(REGION, { width: 372, maxHeight: 440, pad: 18 });
    expect(width).toBe(372);
    expect(height).toBeLessThanOrEqual(440);
    expect(pos.has(14)).toBe(false);
    for (const p of pos.values()) {
      expect(p.x).toBeGreaterThanOrEqual(18 - 1e-9);
      expect(p.x).toBeLessThanOrEqual(width - 18 + 1e-9);
      expect(p.y).toBeGreaterThanOrEqual(18 - 1e-9);
      expect(p.y).toBeLessThanOrEqual(height - 18 + 1e-9);
    }
    // Uniform scale: the map isn't stretched to fill the box.
    const a = pos.get(11), b = pos.get(12), c = pos.get(13);
    expect((c.x - a.x) / (b.y - a.y)).toBeCloseTo((500 - 100) / (500 - 100));
    expect(layoutRegionMap([]).pos.size).toBe(0);
    expect(layoutRegionMap([REGION[0]]).pos.get(11)).toEqual({ x: 186, y: 18 }); // one system: centred, no divide by zero
  });

  it("keeps labels inside a non-square frame", () => {
    const placed = placeRadarLabels([{ id: "a", name: "TEG-SD", x: 360, y: 100, r: 3 }], [], { width: 372, height: 200 });
    const l = placed.get("a");
    expect(l.anchor).toBe("end"); // no room to the right of the frame
    expect(dotRadius(2600, 2600, { min: 2.5, span: 7 })).toBe(9.5);
  });
});

describe("region spaces mirror the server", () => {
  it("every space the server names has a picker group, so no region drops out of the list", async () => {
    const { regionList } = await import("../../functions/api/hunter/_region.js");
    const keys = new Set(REGION_SPACES.map((g) => g.key));
    const list = regionList();
    for (const r of list) expect(keys.has(r.space), `${r.name}: ${r.space}`).toBe(true);
    expect(groupRegions(list).reduce((n, g) => n + g.regions.length, 0)).toBe(list.length);
  });
});
