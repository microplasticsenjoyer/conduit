import { describe, it, expect } from "vitest";
import {
  hullFromRow, maxRange, fuelPerLy, fuelForJump, skillsFromCode, skillsCode, clampLevel, hasShipSkill,
  inRange, isBorderline, cynoLegal, reasonNotDestination, reasonCannotStart, jumpTimers, simulateFatigue,
  activityOf, lastHourStale, LAST_HOUR_MAX_AGE_MS, stopRisk, compareRisk, saferWorthShowing, parseDotlanLink, dotlanLink, matchHull,
  fmtLy, fmtMinutes, routeText, parseNameList, formatNameList, NO_CYNO_REGIONS, LY_M, RANGE_EPSILON,
  riskLevel, riskTitle, RISK_LEVELS, RISK_LABELS, BUSY_KILLS_24H, activityCovered, isHighsecEnd, canEnterHighsec,
  lancerOf, lancerRisk, lancerTitle, lancersStale, agoText, LANCER_RISK_DAY, LANCER_RISK_WEEK, initialAvoid, MAX_AVOID,
  jumpDeltaLabel,
} from "./jumpLogic.js";
import * as U from "../lib/jumpUniverse.js";
import { SYSTEMS as PVP, ADJACENCY } from "../../functions/api/pvp/_systems.js";
import { isCynoSystem, NO_CYNO_REGIONS as SERVER_NO_CYNO, activitySystemIds, ACTIVITY_COVERS } from "../../functions/api/jump/_jump.js";

const HULLS = U.HULLS.map(hullFromRow);
const hull = (name) => HULLS.find((h) => h.name === name);
const sys = (name) => {
  const [id, r] = Object.entries(U.SYSTEMS).find(([, row]) => row[0] === name);
  return { id: Number(id), name: r[0], sec: r[1], region: U.REGIONS[r[2]], x: r[3], y: r[4], z: r[5] };
};
const ly = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe("hulls", () => {
  it("carry the attributes ESI gave the generator", () => {
    expect(hull("Rhea")).toMatchObject({ group: "Jump Freighter", baseLy: 5, fuelPerLy: 10000, fatigueMult: 0.1, fuelBonusPct: -10 });
    expect(hull("Archon")).toMatchObject({ group: "Carrier", baseLy: 3.5, fuelPerLy: 3000, fatigueMult: 1, fuelBonusPct: null });
    expect(hasShipSkill(hull("Rhea"))).toBe(true);
    expect(hasShipSkill(hull("Archon"))).toBe(false);
    for (const g of ["Jump Freighter", "Black Ops", "Carrier", "Dreadnought", "Force Auxiliary"]) {
      expect(HULLS.some((h) => h.group === g), g).toBe(true);
    }
    // Only JF hulls have a fuel skill bonus — the generator refuses otherwise.
    expect(HULLS.filter(hasShipSkill).every((h) => h.group === "Jump Freighter")).toBe(true);
    for (const h of HULLS) expect(U.ISOTOPES[h.fuelType], h.name).toBeTruthy();
  });
});

describe("range and fuel", () => {
  it("adds 20% of the base range per Jump Drive Calibration level", () => {
    expect(maxRange(hull("Rhea"), 5)).toBe(10);
    expect(maxRange(hull("Archon"), 5)).toBeCloseTo(7, 10);
    expect(maxRange(hull("Archon"), 0)).toBe(3.5);
    expect(maxRange(hull("Rhea"), 9)).toBe(10); // clamped to V
  });
  it("cuts fuel 10% per JFC level, and 10% per Jump Freighters level on a JF only", () => {
    expect(fuelPerLy(hull("Rhea"), { jdc: 5, jfc: 4, ship: 4 })).toBeCloseTo(3600, 6);
    expect(fuelPerLy(hull("Rhea"), { jdc: 5, jfc: 5, ship: 5 })).toBeCloseTo(2500, 6);
    expect(fuelPerLy(hull("Archon"), { jdc: 5, jfc: 5, ship: 0 })).toBeCloseTo(1500, 6);
    expect(fuelPerLy(hull("Archon"), { jdc: 5, jfc: 5, ship: 5 })).toBeCloseTo(1500, 6);
  });
  it("rounds fuel up — but not a whole number up by a float's dust", () => {
    expect(fuelForJump(hull("Rhea"), 2, { jfc: 4, ship: 4 })).toBe(7200);
    expect(fuelForJump(hull("Rhea"), 2.0001, { jfc: 4, ship: 4 })).toBe(7201);
  });
  it("matches Dotlan on the example route, or reads one more (never fewer)", () => {
    // Dotlan, Rhea 544 (2026-11-01): 30,923 / 34,035 / 29,795.
    const legs = [["Huola", "Auner", 30923], ["Auner", "Tasti", 34035], ["Tasti", "Eruka", 29795]];
    for (const [a, b, dotlan] of legs) {
      const d = ly(sys(a), sys(b));
      expect(d).toBeLessThan(10);
      const f = fuelForJump(hull("Rhea"), d, { jfc: 4, ship: 4 });
      expect(f - dotlan, `${a} → ${b}`).toBeGreaterThanOrEqual(0);
      expect(f - dotlan, `${a} → ${b}`).toBeLessThanOrEqual(1);
    }
    // And Dotlan's distances (Archon 555): 6.425 / 6.879 / 4.966.
    expect(ly(sys("Tama"), sys("Ane")).toFixed(3)).toBe("6.425");
    expect(ly(sys("Ane"), sys("Zarer")).toFixed(3)).toBe("6.879");
    expect(ly(sys("Zarer"), sys("Gasavak")).toFixed(3)).toBe("4.966");
  });
  it("uses EVE's light year", () => {
    expect(LY_M).toBe(9.46e15);
  });
  it("treats a hop at the very limit as out, and one just inside as borderline", () => {
    expect(inRange(10, 10)).toBe(false);
    expect(inRange(10 - 2 * RANGE_EPSILON, 10)).toBe(true);
    expect(isBorderline(9.995, 10)).toBe(true);
    expect(isBorderline(9.9, 10)).toBe(false);
  });
});

describe("skills", () => {
  it("reads two or three digits, Dotlan-style", () => {
    expect(skillsFromCode("544")).toEqual({ jdc: 5, jfc: 4, ship: 4 });
    expect(skillsFromCode("55", { ship: 3 })).toEqual({ jdc: 5, jfc: 5, ship: 3 });
    expect(skillsFromCode("6")).toBeNull();
    expect(skillsFromCode("569")).toBeNull();
    expect(skillsFromCode(null)).toBeNull();
  });
  it("always writes three digits (Dotlan ignores two)", () => {
    expect(skillsCode({ jdc: 5, jfc: 4, ship: 4 })).toBe("544");
    expect(skillsCode({ jdc: 5, jfc: 5, ship: 0 })).toBe("550");
  });
  it("clamps levels", () => {
    expect(clampLevel("7")).toBe(5);
    expect(clampLevel(-1)).toBe(0);
    expect(clampLevel("x", 3)).toBe(3);
  });
});

describe("where a cyno can be lit", () => {
  it("is the server's rule exactly, for every k-space system", () => {
    expect([...NO_CYNO_REGIONS].sort()).toEqual([...SERVER_NO_CYNO].sort());
    let checked = 0;
    for (const [id, row] of Object.entries(PVP)) {
      const n = Number(id);
      if (n < 30000000 || n >= 31000000) continue;
      const mine = U.SYSTEMS[n];
      expect(mine, `${row[0]} missing from jumpUniverse`).toBeTruthy();
      expect(mine[0]).toBe(row[0]);
      expect(mine[1]).toBe(row[1]);
      expect(U.REGIONS[mine[2]]).toBe(row[2]);
      const s = { id: n, sec: mine[1], region: U.REGIONS[mine[2]] };
      if (cynoLegal(s) !== isCynoSystem(n)) throw new Error(`${row[0]}: client and server disagree`);
      checked++;
    }
    expect(checked).toBe(Object.keys(U.SYSTEMS).length);
  });
  it("has the server's stargates exactly — every k-space gate once, nothing more", () => {
    const mine = new Set();
    for (let k = 0; k < U.GATES.length; k += 2) {
      const a = U.GATES[k] + U.GATE_BASE;
      const b = U.GATES[k + 1] + U.GATE_BASE;
      expect(a).toBeLessThan(b);
      mine.add(`${a}-${b}`);
    }
    expect(mine.size).toBe(U.GATES.length / 2);
    const theirs = new Set();
    for (const [id, list] of Object.entries(ADJACENCY)) {
      const a = Number(id);
      if (!U.SYSTEMS[a]) continue;
      for (const b of list) if (U.SYSTEMS[b] && a < b) theirs.add(`${a}-${b}`);
    }
    expect([...mine].sort()).toEqual([...theirs].sort());
  });
  it("explains a destination it refuses", () => {
    expect(reasonNotDestination(sys("Tama"))).toBeNull();
    expect(reasonNotDestination(sys("Jita"))).toMatch(/high-sec/);
    expect(reasonNotDestination(sys("Zarzakh"))).toMatch(/No cyno/);
    const poch = Object.values(U.SYSTEMS).find((r) => U.REGIONS[r[2]] === "Pochven");
    expect(reasonNotDestination({ name: poch[0], sec: poch[1], region: "Pochven" })).toMatch(/Pochven/);
  });
  it("lets only a JF or a Black Ops start in high-sec", () => {
    expect(reasonCannotStart(sys("Jita"), hull("Rhea"))).toBeNull();
    expect(reasonCannotStart(sys("Jita"), hull("Redeemer"))).toBeNull();
    expect(reasonCannotStart(sys("Jita"), hull("Archon"))).toMatch(/carrier can't be in high-sec/);
    expect(reasonCannotStart(sys("Tama"), hull("Archon"))).toBeNull();
    expect(reasonCannotStart(sys("Zarzakh"), hull("Rhea"))).toMatch(/can't be used/);
  });
});

describe("fatigue (estimate)", () => {
  it("follows the published formula", () => {
    // Carrier, 5 LY, fresh: reactivation 1 + 5 = 6 min; fatigue 10 × 6 = 60 min.
    expect(jumpTimers(0, 5, hull("Archon"))).toMatchObject({ effLy: 5, reactivationMin: 6, fatigueAfterMin: 60 });
    // A JF counts a tenth of the distance.
    const jf = jumpTimers(0, 10, hull("Rhea"));
    expect(jf.effLy).toBeCloseTo(1, 10);
    expect(jf.reactivationMin).toBeCloseTo(2, 10);
    expect(jf.fatigueAfterMin).toBeCloseTo(20, 10);
    // Caps: reactivation 30 min, fatigue 5 h.
    expect(jumpTimers(200, 7, hull("Archon"))).toMatchObject({ reactivationMin: 20, fatigueAfterMin: 300 });
    expect(jumpTimers(299, 7, hull("Archon")).reactivationMin).toBeCloseTo(29.9, 10);
    expect(jumpTimers(600, 7, hull("Archon")).reactivationMin).toBe(30);
  });
  it("lets fatigue decay during the wait before the next jump", () => {
    const sim = simulateFatigue([5, 5], hull("Archon"), 0);
    expect(sim.jumps[0]).toMatchObject({ fatigueBeforeMin: 0, reactivationMin: 6, fatigueAfterMin: 60 });
    // Waited 6 minutes: 54 carried in; reactivation max(6, 5.4) = 6; fatigue 54 × 6.
    expect(sim.jumps[1]).toMatchObject({ fatigueBeforeMin: 54, reactivationMin: 6, fatigueAfterMin: 300 });
    expect(sim.waitMin).toBe(6);
    expect(sim.arrivalFatigueMin).toBe(300);
  });
  it("starts from the fatigue you already carry", () => {
    expect(simulateFatigue([5], hull("Archon"), 120).jumps[0]).toMatchObject({ fatigueBeforeMin: 120, reactivationMin: 12 });
    expect(simulateFatigue([], hull("Archon"), 30)).toEqual({ jumps: [], waitMin: 0, arrivalFatigueMin: 30 });
  });
});

describe("activity", () => {
  const payload = { window: { killHours: 24, jumpHours: 23 }, systems: { 30002813: [4, 2, 900, 1, 0] } };
  it("is 0 for a system with nothing recorded — only when hours were read", () => {
    expect(activityOf(30002813, payload)).toEqual({ kills24: 4, pods24: 2, jumps24: 900, killsLastHour: 1, podsLastHour: 0 });
    expect(activityOf(30000001, payload)).toEqual({ kills24: 0, pods24: 0, jumps24: 0, killsLastHour: 0, podsLastHour: 0 });
    const none = { window: { killHours: 0, jumpHours: 0 }, systems: {} };
    expect(activityOf(30000001, none)).toEqual({ kills24: null, pods24: null, jumps24: null, killsLastHour: null, podsLastHour: null });
    expect(activityOf(30000001, null).kills24).toBeNull();
  });
  it("is unknown — never 0 — for a system the reading doesn't cover", () => {
    // The server reads only cyno systems, so a high-sec From has no row: that
    // is "not read", not "nothing happened".
    expect(activityOf(30000142, payload, { covered: false })).toEqual({ kills24: null, pods24: null, jumps24: null, killsLastHour: null, podsLastHour: null });
    expect(activityOf(30002813, payload, { covered: false }).kills24).toBeNull();
  });
  it("leaves the last hour unknown once the reading is stale, and keeps the 24 h figures", () => {
    const a = activityOf(30002813, payload, { lastHourStale: true });
    expect(a).toMatchObject({ kills24: 4, pods24: 2, jumps24: 900, killsLastHour: null, podsLastHour: null });
    expect(stopRisk(a)).toBe(13); // no last-hour weight from an hour that isn't the last one
  });
  it("calls a reading stale past three hours, and nothing stale without one", () => {
    const at = Date.parse("2026-11-01T14:00:00.000Z");
    const p = { lastHour: "2026-11-01T14:00:00.000Z" };
    expect(lastHourStale(p, at + LAST_HOUR_MAX_AGE_MS)).toBe(false);
    expect(lastHourStale(p, at + LAST_HOUR_MAX_AGE_MS + 1)).toBe(true);
    expect(lastHourStale({ lastHour: null }, at)).toBe(false);
    expect(lastHourStale(null, at)).toBe(false);
  });
  it("scores risk, and never ranks the unknown as quiet", () => {
    expect(stopRisk({ kills24: 4, killsLastHour: 1, jumps24: 900 })).toBe(18);
    expect(stopRisk({ kills24: 0, killsLastHour: 0, jumps24: null })).toBe(0);
    expect(stopRisk({ kills24: null })).toBeNull();
    expect([null, 3, 0].sort(compareRisk)).toEqual([0, 3, null]);
  });
  it("offers the +1 route only when it is clearly quieter", () => {
    expect(saferWorthShowing({ risk: 20, hot: false }, { risk: 10, hot: false })).toBe(true);
    expect(saferWorthShowing({ risk: 20, hot: false }, { risk: 16, hot: false })).toBe(false); // not 25% quieter
    expect(saferWorthShowing({ risk: 3, hot: false }, { risk: 1, hot: false })).toBe(false); // under 3 lower
    expect(saferWorthShowing({ risk: 6, hot: true }, { risk: 6, hot: false })).toBe(true); // avoids a live camp
    expect(saferWorthShowing({ risk: 6, hot: true }, { risk: 40, hot: false })).toBe(false); // …but not into a busier route
    expect(saferWorthShowing({ risk: null, hot: false }, { risk: 0, hot: false })).toBe(false);
    expect(saferWorthShowing({ risk: 20, hot: false }, null)).toBe(false);
  });
});

describe("Dotlan links", () => {
  it("reads the planner's link format", () => {
    expect(parseDotlanLink("https://evemaps.dotlan.net/jump/Rhea,544/Huola:Auner:Tasti:Eruka")).toEqual({
      hullName: "Rhea", skills: { jdc: 5, jfc: 4, ship: 4 }, systems: ["Huola", "Auner", "Tasti", "Eruka"],
    });
    expect(parseDotlanLink("evemaps.dotlan.net/jump/Moros_Navy_Issue,55,x/New_Caldari:Tama?foo=1")).toMatchObject({
      hullName: "Moros Navy Issue", skills: { jdc: 5, jfc: 5 }, systems: ["New Caldari", "Tama"],
    });
    expect(parseDotlanLink("https://evemaps.dotlan.net/map/Delve")).toBeNull();
    expect(parseDotlanLink("https://evemaps.dotlan.net/jump/Rhea,544/Huola")).toBeNull();
    expect(parseDotlanLink("https://example.com/jump/Rhea,544/A:B")).toBeNull();
    expect(parseDotlanLink("https://evemaps.dotlan.net/jump/Rhea,544/Huola:Au%ZZner")).toBeNull(); // a broken escape is no link, not a crash
    expect(parseDotlanLink("https://evemaps.dotlan.net/jump/Rhea,544/New%20Caldari:Tama")?.systems).toEqual(["New Caldari", "Tama"]);
  });
  it("builds one back, three skill digits and underscores", () => {
    expect(dotlanLink(hull("Rhea"), { jdc: 5, jfc: 4, ship: 4 }, ["Huola", "New Caldari"])).toBe(
      "https://evemaps.dotlan.net/jump/Rhea,544/Huola:New_Caldari",
    );
    expect(dotlanLink(null, {}, ["A"])).toBeNull();
  });
  it("matches a hull by name or not at all", () => {
    expect(matchHull(HULLS, "rhea")?.name).toBe("Rhea");
    expect(matchHull(HULLS, "Bowhead")).toBeNull();
  });
});

describe("formatting", () => {
  it("formats light years and minutes", () => {
    expect(fmtLy(8.58979)).toBe("8.59");
    expect(fmtLy(null)).toBe("—");
    expect(fmtMinutes(0.5)).toBe("30s");
    expect(fmtMinutes(7.5)).toBe("7m 30s");
    expect(fmtMinutes(6)).toBe("6m");
    expect(fmtMinutes(65)).toBe("1h 05m");
    expect(fmtMinutes(null)).toBe("—");
  });
  it("writes the route for Discord", () => {
    const text = routeText({
      hull: hull("Rhea"), skills: { jdc: 5, jfc: 4, ship: 4 },
      stops: [{ name: "Huola" }, { name: "Auner" }, { name: "Eruka" }],
      legs: [{ ly: 8.59, fuel: 30924 }, { ly: 9.1, fuel: 32760 }],
      fuelName: "Nitrogen Isotopes",
    });
    expect(text).toMatch(/^Rhea \(JDC V · JFC IV · JF IV\) — Huola → Eruka: 2 jumps, 17\.69 LY, 63,684 Nitrogen Isotopes/);
    expect(text).toMatch(/1\. Huola → Auner — 8\.59 LY · 30,924/);
  });
  it("round-trips a name list", () => {
    expect(parseNameList("New_Caldari:Tama::")).toEqual(["New Caldari", "Tama"]);
    expect(formatNameList(["New Caldari", "Tama"])).toBe("New_Caldari:Tama");
    expect(formatNameList([])).toBe("");
  });
});

describe("the risk stripe", () => {
  it("grades a system by its kills, and never calls a missing reading quiet", () => {
    expect(riskLevel({ kills24: null, killsLastHour: null })).toBe("unknown");
    expect(riskLevel(null)).toBe("unknown");
    expect(riskLevel({ kills24: 0, killsLastHour: 0 })).toBe("quiet");
    expect(riskLevel({ kills24: 0, killsLastHour: null })).toBe("quiet");
    expect(riskLevel({ kills24: 1, killsLastHour: 0 })).toBe("some");
    expect(riskLevel({ kills24: BUSY_KILLS_24H - 1, killsLastHour: 0 })).toBe("some");
    expect(riskLevel({ kills24: BUSY_KILLS_24H, killsLastHour: 0 })).toBe("busy");
    // A kill in the last hour is busy however quiet the day was.
    expect(riskLevel({ kills24: 1, killsLastHour: 1 })).toBe("busy");
  });
  it("labels every level, and says the numbers on hover", () => {
    for (const k of RISK_LEVELS) expect(RISK_LABELS[k]).toBeTruthy();
    expect(riskTitle({ kills24: 3, killsLastHour: 0 })).toBe("Some kills: 3 ship kills in 24 h, none in the last hour");
    expect(riskTitle({ kills24: 12, killsLastHour: 2 })).toBe("Busy: 12 ship kills in 24 h, 2 in the last hour");
    expect(riskTitle({ kills24: 1, killsLastHour: null })).toBe("Some kills: 1 ship kill in 24 h");
    expect(riskTitle({ kills24: null })).toMatch(/No kill reading/);
  });
});

describe("high-sec ends", () => {
  it("is a high-sec end only for reachable k-space at 0.5 and up", () => {
    expect(isHighsecEnd(sys("Jita"))).toBe(true);
    expect(isHighsecEnd(sys("Tama"))).toBe(false);
    expect(isHighsecEnd({ id: 31000005, sec: 0.9, region: "J-space" })).toBe(false);
    expect(isHighsecEnd(null)).toBe(false);
  });
  it("lets only a jump freighter or a Black Ops into high-sec", () => {
    expect(canEnterHighsec(hull("Rhea"))).toBe(true);
    expect(canEnterHighsec(HULLS.find((h) => h.group === "Black Ops"))).toBe(true);
    expect(canEnterHighsec(hull("Archon"))).toBe(false);
    expect(canEnterHighsec(null)).toBe(false);
  });
  it("reads high-sec activity only from a payload that says it covers it", () => {
    expect(activityCovered(sys("Tama"), null)).toBe(true);
    expect(activityCovered(sys("Jita"), { systems: {} })).toBe(false);
    expect(activityCovered(sys("Jita"), { covers: "kspace", systems: {} })).toBe(true);
    expect(activityCovered({ id: 31000005, sec: -1, region: "J-space" }, { covers: "kspace" })).toBe(false);
  });
  it("writes the gates into Discord's copy of the route", () => {
    const stops = [{ name: "1DQ1-A" }, { name: "Ahbazon" }];
    const legs = [{ ly: 9.1, fuel: 30000 }];
    const text = routeText({ hull: hull("Rhea"), skills: { jdc: 5, jfc: 4, ship: 4 }, stops, legs, gateEnd: { gates: 2, stops: [{ name: "Hykkota" }, { name: "Jita" }] } });
    expect(text).toMatch(/1DQ1-A → Jita: 1 jump, then 2 gates/);
    expect(text).toMatch(/Then by gate: Ahbazon → Hykkota → Jita$/);
  });
});

describe("activity coverage mirrors the server's read", () => {
  it("covers exactly the systems the server reads, for every k-space system", () => {
    const read = new Set(activitySystemIds());
    const payload = { covers: ACTIVITY_COVERS, systems: {} };
    let checked = 0;
    for (const [key, row] of Object.entries(PVP)) {
      const id = Number(key);
      if (id < 30000000 || id >= 31000000) continue;
      const s = { id, name: row[0], sec: row[1], region: row[2] };
      expect(activityCovered(s, payload), `${row[0]}`).toBe(read.has(id));
      checked++;
    }
    expect(checked).toBeGreaterThan(5000);
  });
});

describe("Lancer sightings (0.120.0)", () => {
  const now = Date.parse("2026-11-02T20:00:00Z");
  const payload = {
    fetchedAt: "2026-11-02T19:30:00Z",
    systems: {
      30002537: { seen: 3, kills: 2, lost: 1, last: "2026-11-02T15:00:00Z", types: [77284, 77283, 99999] },
      30003086: { seen: 1, kills: 1, lost: 0, last: "2026-10-30T20:00:00Z", types: [] },
      30000142: { seen: 0, kills: 0, lost: 0, last: null, types: [] },
    },
  };
  it("reads a sighting, its age on the given clock, and its hulls by name", () => {
    expect(lancerOf(30002537, payload, now)).toEqual({
      seen: 3, kills: 2, lost: 1, lastMs: Date.parse("2026-11-02T15:00:00Z"), recent: true, ago: "5h ago", types: ["Karura", "Bane"],
    });
    expect(lancerOf(30003086, payload, now)).toMatchObject({ recent: false, ago: "3d ago" });
  });
  it("is null for no sighting, a zero row, and no reading at all", () => {
    expect(lancerOf(30000001, payload, now)).toBeNull();
    expect(lancerOf(30000142, payload, now)).toBeNull();
    expect(lancerOf(30002537, null, now)).toBeNull();
  });
  it("weighs a sighting heavily, a fresh one more", () => {
    expect(lancerRisk(null)).toBe(0);
    expect(lancerRisk(lancerOf(30003086, payload, now))).toBe(LANCER_RISK_WEEK);
    expect(lancerRisk(lancerOf(30002537, payload, now))).toBe(LANCER_RISK_DAY);
    expect(LANCER_RISK_DAY).toBeGreaterThan(LANCER_RISK_WEEK);
  });
  it("words its age and its tooltip", () => {
    expect(agoText(now - 5 * 60_000, now)).toBe("5m ago");
    expect(agoText(now - 30 * 3600_000, now)).toBe("30h ago");
    expect(agoText(null, now)).toBe("lately");
    expect(lancerTitle(lancerOf(30002537, payload, now))).toBe(
      "Lancer dreadnoughts (Karura, Bane) on 2 kills, 1 lost here in the last 7 days — the latest 5h ago. From zKillboard.",
    );
  });
  it("calls a reading stale past six hours, and one that never ran stale too", () => {
    expect(lancersStale(payload, now)).toBe(false);
    expect(lancersStale(payload, now + 7 * 3600_000)).toBe(true);
    expect(lancersStale({ fetchedAt: null, systems: {} }, now)).toBe(true);
    expect(lancersStale(null, now)).toBe(false);
  });
  it("is worth an extra jump to leave every Lancer behind, unless that route is busier", () => {
    expect(saferWorthShowing({ risk: 50, hot: false, lancer: true }, { risk: 48, hot: false, lancer: false })).toBe(true);
    expect(saferWorthShowing({ risk: 50, hot: false, lancer: true }, { risk: 60, hot: false, lancer: false })).toBe(false);
    expect(saferWorthShowing({ risk: 50, hot: false, lancer: true }, { risk: 48, hot: false, lancer: true })).toBe(false);
  });
});

describe("initialAvoid (0.120.0)", () => {
  it("takes a link's own list over the saved one, even an empty one", () => {
    expect(initialAvoid("Ahbazon:Uedama", ["Tama"])).toEqual(["Ahbazon", "Uedama"]);
    expect(initialAvoid("", ["Tama"])).toEqual([]);
  });
  it("falls back to the saved list, cleaned", () => {
    expect(initialAvoid(null, ["Tama", " Tama ", 7, "", "Ahbazon"])).toEqual(["Tama", "Ahbazon"]);
    expect(initialAvoid(null, "Tama")).toEqual([]);
    expect(initialAvoid(null, Array.from({ length: 80 }, (_, k) => `S${k}`))).toHaveLength(MAX_AVOID);
  });
});

describe("jumpDeltaLabel (0.120.0)", () => {
  it("counts against the route on screen, never as +0", () => {
    expect(jumpDeltaLabel(0)).toBe("same jumps");
    expect(jumpDeltaLabel(1)).toBe("+1 jump");
    expect(jumpDeltaLabel(3)).toBe("+3 jumps");
    expect(jumpDeltaLabel(-1)).toBe("1 fewer jump");
    expect(jumpDeltaLabel(-2)).toBe("2 fewer jumps");
    expect(jumpDeltaLabel(undefined)).toBe("same jumps");
  });
});
