import { describe, it, expect } from "vitest";
import { buildPlan, buildTrip, legOf, clampTurnaround, roundTotals, DEFAULT_TURNAROUND_MIN, MAX_LANDING_OPTIONS } from "./jumpPlan.js";
import { buildUniverse, gateJumps, indexOfName, MAX_GATE_IN } from "./jumpRoute.js";
import { hullFromRow, fuelForJump, cynoLegal } from "./jumpLogic.js";
import * as U from "../lib/jumpUniverse.js";

const u = buildUniverse(U);
const hulls = U.HULLS.map(hullFromRow);
const hull = (n) => hulls.find((h) => h.name === n);
const ACT = { window: { killHours: 24, jumpHours: 24 }, systems: {} };
const base = {
  hull: hull("Rhea"), skills: { jdc: 5, jfc: 4, ship: 4 }, from: "Huola", to: "Eruka", vias: [], avoid: [],
  stationsOnly: true, preferSpots: true, spots: new Set(), activity: ACT, startFatigue: 0, isotopes: U.ISOTOPES, isotopePrice: null,
};
const plan = (over) => buildPlan(u, { ...base, ...over });

describe("buildPlan — inputs", () => {
  it("is empty, not an error, until both ends are chosen", () => {
    expect(plan({ to: "" })).toEqual({ ok: false, empty: true });
  });
  it("says what's wrong in words", () => {
    expect(plan({ hull: null }).error).toBe("Pick a ship.");
    expect(plan({ to: "Thera" }).error).toMatch(/wormhole space/);
    expect(plan({ hull: hull("Archon"), from: "Tama", to: "Jita" }).error).toMatch(/carrier can't enter high-sec, so it can't go to Jita/);
    expect(plan({ vias: ["Jita"] }).error).toMatch(/Jita is high-sec/); // a via still needs a cyno
    expect(plan({ vias: ["Nowhere"] }).error).toMatch(/Via "Nowhere"/);
    expect(plan({ hull: hull("Archon"), from: "Jita", to: "Tama" }).error).toMatch(/carrier can't be in high-sec/);
    expect(plan({ to: "Huola" }).error).toMatch(/listed twice in a row/);
  });
  it("starts a JF in high-sec", () => {
    expect(plan({ from: "Jita", to: "Tama" }).ok).toBe(true);
  });
  it("names a typo as a typo", () => {
    expect(plan({ from: "Juta" }).error).toMatch(/"Juta" isn't a k-space system we know — check the spelling/);
  });
  it("reads a high-sec start as unknown activity, never as quiet", () => {
    // The server reads only systems a cyno can be lit in; Jita has no row.
    const busy = { window: { killHours: 24, jumpHours: 24 }, systems: { 30000142: [99, 9, 9999, 5, 0] } };
    const p = plan({ from: "Jita", to: "Tama", activity: busy });
    expect(p.stops[0].activity).toEqual({ kills24: null, pods24: null, jumps24: null, killsLastHour: null, podsLastHour: null });
    expect(p.stops[0].risk).toBeNull();
    expect(p.stops[0].hot).toBe(false);
    expect(p.stops[p.stops.length - 1].activity.kills24).toBe(0); // Tama is read, and had none
  });
  it("leaves the last hour unknown when the reading is hours old", () => {
    const hot = { window: { killHours: 24, jumpHours: 24 }, lastHour: "2026-11-01T14:00:00.000Z", systems: { 30002813: [4, 0, 50, 2, 0] } };
    const fresh = plan({ from: "Jita", to: "Tama", activity: hot, nowMs: Date.parse("2026-11-01T14:30:00Z") });
    const stale = plan({ from: "Jita", to: "Tama", activity: hot, nowMs: Date.parse("2026-11-01T20:00:00Z") });
    const last = (p) => p.stops[p.stops.length - 1];
    expect(last(fresh).hot).toBe(true);
    expect(last(stale).hot).toBe(false);
    expect(last(stale).activity).toMatchObject({ kills24: 4, killsLastHour: null });
  });
});

describe("buildPlan — the route", () => {
  it("adds up fuel and light years from its own legs", () => {
    const p = plan();
    expect(p.ok).toBe(true);
    expect(p.totals.jumps).toBe(p.stops.length - 1);
    expect(p.totals.fuel).toBe(p.legs.reduce((s, l) => s + fuelForJump(base.hull, l.ly, base.skills), 0));
    expect(p.totals.fitsBay).toBe(true);
    expect(p.totals.isk).toBeNull(); // no price, no figure
    expect(plan({ isotopePrice: 650 }).totals.isk).toBe(p.totals.fuel * 650);
    expect(p.stops[0].role).toBe("from");
    expect(p.stops[p.stops.length - 1].role).toBe("to");
  });
  it("counts each leg by stargate, and the whole trip From to To", () => {
    const p = plan({ vias: ["Auner", "Tasti"] });
    expect(p.legs.map((l) => l.gates)).toEqual([9, 11, 17]);
    expect(p.totals.byGate).toBe(28); // not the 37 the legs add up to
  });
  it("says when the fuel won't fit the bay", () => {
    const p = plan({ from: "Jita", to: "1DQ1-A", skills: { jdc: 5, jfc: 0, ship: 0 }, stationsOnly: false });
    expect(p.totals.fitsBay).toBe(false);
  });
  it("never stops at an avoided system, but an avoided via is still flown", () => {
    const first = plan();
    const stop = first.stops[1].name;
    const again = plan({ avoid: [stop] });
    expect(again.stops.map((s) => s.name)).not.toContain(stop);
    const via = plan({ vias: [stop], avoid: [stop] });
    expect(via.stops.map((s) => s.name)).toContain(stop);
  });
  it("offers alternatives for the planner's stops, never for a via", () => {
    const p = plan({ vias: ["Auner"] });
    const names = p.alternatives.map((g) => g.stop.name);
    expect(names).not.toContain("Auner");
    for (const g of p.alternatives) {
      expect(g.list.length).toBeLessThanOrEqual(12);
      expect(g.total).toBe(g.list.length + g.more);
    }
  });
  it("judges the +1 route only with an activity reading", () => {
    expect(plan({ activity: { window: { killHours: 0, jumpHours: 0 }, systems: {} } }).safer.status).toBe("unknown");
    expect(plan({ activity: null }).safer.status).toBe("unknown");
    expect(plan().safer.status).toBe("none"); // everything quiet: nothing is quieter
  });
  it("routes around a busy stop when an equally short quiet one exists", () => {
    const first = plan();
    const busy = { ...ACT, systems: { [first.stops[1].id]: [40, 10, 2000, 3, 1] } };
    expect(plan({ activity: busy }).stops[1].name).not.toBe(first.stops[1].name);
  });
  it("links the same route on Dotlan and writes it for Discord", () => {
    const p = plan();
    expect(p.dotlan).toMatch(/^https:\/\/evemaps\.dotlan\.net\/jump\/Rhea,544\/Huola:/);
    expect(p.text).toMatch(/^Rhea \(JDC V · JFC IV · JF IV\) — Huola → Eruka/);
  });
});

describe("legOf", () => {
  it("says which of the pilot's legs a stop sits in", () => {
    // points A(0) → V(3) → B(5); path A x y V z B
    const points = [0, 3, 5];
    const path = [0, 1, 2, 3, 4, 5];
    expect(legOf(points, path, 1)).toBe(0);
    expect(legOf(points, path, 2)).toBe(0);
    expect(legOf(points, path, 4)).toBe(1);
  });
});

const idx = (name) => indexOfName(u, name);

describe("buildPlan — finishing in high-sec by gate", () => {
  const jita = () => plan({ from: "1DQ1-A", to: "Jita" });
  it("lands a jump freighter in low or null-sec and gates the rest of the way", () => {
    const p = jita();
    expect(p.ok).toBe(true);
    const land = p.stops[p.stops.length - 1];
    expect(land.land).toBe(true);
    expect(land.role).toBe("land");
    expect(cynoLegal(land)).toBe(true);
    const g = p.gateEnd;
    expect(g.landing).toBe(land.name);
    expect(g.stops[g.stops.length - 1]).toMatchObject({ name: "Jita", role: "to" });
    expect(g.stops.slice(0, -1).every((s) => s.role === "gate")).toBe(true);
    expect(g.gates).toBe(g.stops.length);
    expect(g.gates).toBe(gateJumps(u, idx(land.name), idx("Jita")));
    expect(g.gates).toBeLessThanOrEqual(MAX_GATE_IN);
    expect(p.totals.gates).toBe(g.gates);
    // Never through Zarzakh.
    expect(g.stops.map((s) => s.name)).not.toContain("Zarzakh");
    expect(p.text).toMatch(/1DQ1-A → Jita: \d+ jumps, then \d+ gates/);
    expect(p.text).toMatch(new RegExp(`Then by gate: ${land.name} → .* → Jita$`));
    // Dotlan can't plan into high-sec: its link carries the jumps only.
    expect(p.dotlan).not.toMatch(/Jita/);
  });
  it("counts the trip by stargate to the destination, not to the landing", () => {
    const p = jita();
    expect(p.totals.byGate).toBe(gateJumps(u, idx("1DQ1-A"), idx("Jita")));
    expect(p.totals.byGate).not.toBe(gateJumps(u, idx("1DQ1-A"), idx(p.gateEnd.landing)));
  });
  it("gives every landing the jumps for the whole trip, vias included", () => {
    const direct = jita();
    expect(direct.gateEnd.options.find((o) => o.current).jumps).toBe(direct.totals.jumps);
    const via = plan({ from: "1DQ1-A", to: "Jita", vias: [direct.stops[2].name] });
    const chosen = via.gateEnd.options.find((o) => o.current);
    expect(chosen.jumps).toBe(via.totals.jumps);
    for (const o of via.gateEnd.options) expect(o.jumps).toBeGreaterThanOrEqual(chosen.jumps);
  });
  it("ranks the landings by jumps, then gates, and marks the one taken", () => {
    const opts = jita().gateEnd.options;
    expect(opts.length).toBeGreaterThan(1);
    expect(opts.length).toBeLessThanOrEqual(MAX_LANDING_OPTIONS);
    for (let k = 1; k < opts.length; k++) {
      const a = opts[k - 1];
      const b = opts[k];
      expect(a.jumps < b.jumps || (a.jumps === b.jumps && a.gates <= b.gates)).toBe(true);
    }
    expect(opts.filter((o) => o.current)).toHaveLength(1);
    expect(opts[0].current).toBe(true);
  });
  it("lands where the pilot picks, and says so when it can't", () => {
    const second = jita().gateEnd.options[1];
    const p = plan({ from: "1DQ1-A", to: "Jita", landing: second.name });
    expect(p.gateEnd.landing).toBe(second.name);
    expect(p.gateEnd.ignored).toBeNull();
    const bad = plan({ from: "1DQ1-A", to: "Jita", landing: "Huola" });
    expect(bad.ok).toBe(true);
    expect(bad.gateEnd.ignored).toBe("Huola");
    expect(bad.gateEnd.landing).toBe(jita().gateEnd.landing);
  });
  it("lands at the last via when it already sits by the destination", () => {
    const land = jita().gateEnd.landing;
    const p = plan({ from: "1DQ1-A", to: "Jita", vias: [land] });
    const last = p.stops[p.stops.length - 1];
    expect(last.name).toBe(land);
    expect(last.role).toBe("via");
    expect(last.land).toBe(true);
  });
  it("never lands in an avoided system", () => {
    const land = jita().gateEnd.landing;
    const p = plan({ from: "1DQ1-A", to: "Jita", avoid: [land] });
    expect(p.gateEnd.landing).not.toBe(land);
  });
  it("reads the gates' kills only from a payload that covers high-sec", () => {
    const g = jita().gateEnd;
    const ids = g.stops.map((s) => s.id);
    const systems = Object.fromEntries(ids.map((id) => [id, [3, 0, 900, 1, 0]]));
    const old = plan({ from: "1DQ1-A", to: "Jita", activity: { ...ACT, systems } });
    const wide = plan({ from: "1DQ1-A", to: "Jita", activity: { ...ACT, covers: "kspace", systems } });
    expect(old.gateEnd.stops[0].activity.kills24).toBeNull(); // high-sec, never read
    expect(wide.gateEnd.stops[0].activity.kills24).toBe(3);
    expect(wide.gateEnd.stops[0].hot).toBe(true);
  });
});

describe("buildTrip — there and back", () => {
  const trip = (over) => buildTrip(u, { ...base, isotopePrice: 650, ...over });
  it("flies the same cyno stops home in reverse, and adds the two up", () => {
    const t = trip({ turnaroundMin: 30 });
    expect(t.back.ok).toBe(true);
    const outMids = t.out.stops.slice(1, -1).map((s) => s.name);
    const backMids = t.back.stops.slice(1, -1).map((s) => s.name);
    expect(backMids).toEqual([...outMids].reverse());
    expect(t.back.stops[0].name).toBe("Eruka");
    expect(t.back.stops[t.back.stops.length - 1].name).toBe("Huola");
    // The planner's stops stay stops on the way back — only the pilot's vias are vias.
    expect(t.back.stops.slice(1, -1).every((s) => s.role === "stop")).toBe(true);
    expect(t.round.jumps).toBe(t.out.totals.jumps + t.back.totals.jumps);
    expect(t.round.fuel).toBe(t.out.totals.fuel + t.back.totals.fuel);
    expect(t.round.isk).toBe(t.out.totals.isk + t.back.totals.isk);
    expect(t.back.alternatives).toEqual([]);
    expect(t.back.safer.status).toBe("skipped");
  });
  it("carries fatigue home, less the turnaround or the last reactivation, whichever is longer", () => {
    const t = trip({ turnaroundMin: 30 });
    const lastReact = t.out.legs[t.out.legs.length - 1].reactivationMin;
    const carried = Math.max(0, t.out.totals.arrivalFatigueMin - Math.max(30, lastReact));
    expect(t.back.legs[0].fatigueBeforeMin).toBeCloseTo(carried, 6);
    const rested = trip({ turnaroundMin: 600 });
    expect(rested.back.legs[0].fatigueBeforeMin).toBe(0);
    expect(rested.round.turnaroundMin).toBe(600);
  });
  it("keeps the pilot's vias as vias, reversed", () => {
    const t = trip({ vias: ["Auner", "Tasti"] });
    expect(t.back.stops.filter((s) => s.role === "via").map((s) => s.name)).toEqual(["Tasti", "Auner"]);
  });
  it("starts the way back from a high-sec destination and lands near a high-sec home", () => {
    const t = trip({ from: "1DQ1-A", to: "Jita" });
    expect(t.back.ok).toBe(true);
    expect(t.back.stops[0].name).toBe("Jita"); // a JF jumps straight out of high-sec
    const home = trip({ from: "Jita", to: "1DQ1-A" });
    expect(home.back.gateEnd.stops.at(-1).name).toBe("Jita");
    const second = home.back.gateEnd.options[1];
    expect(trip({ from: "Jita", to: "1DQ1-A", landingBack: second.name }).back.gateEnd.landing).toBe(second.name);
  });
  it("prices the round trip only when both ways are priced", () => {
    expect(trip({ isotopePrice: null }).round.isk).toBeNull();
  });
  it("has no way back without a way there", () => {
    expect(trip({ to: "Nowhere" })).toMatchObject({ back: null, round: null });
  });
  it("clamps the turnaround", () => {
    expect(clampTurnaround("x")).toBe(DEFAULT_TURNAROUND_MIN);
    expect(clampTurnaround(-5)).toBe(DEFAULT_TURNAROUND_MIN);
    expect(clampTurnaround(12.4)).toBe(12);
    expect(clampTurnaround(99999)).toBe(1440);
  });
  it("says a round trip fits the bay only if both ways' fuel does", () => {
    const o = { jumps: 2, gates: 0, ly: 18, fuel: 60000, m3: 1800, isk: 1, waitMin: 2, longestWaitMin: 2, arrivalFatigueMin: 20, peakFatigueMin: 20 };
    expect(roundTotals({ totals: o }, { totals: o }, 30, { fuelBay: 4000 }).fitsBay).toBe(true);
    expect(roundTotals({ totals: o }, { totals: o }, 30, { fuelBay: 3000 }).fitsBay).toBe(false);
    expect(roundTotals({ totals: o }, { totals: { ...o, isk: null } }, 30, { fuelBay: 3000 }).isk).toBeNull();
  });
  it("keeps the gauges' readings: longest wait and peak fatigue", () => {
    const p = plan({ vias: ["Auner", "Tasti"] });
    expect(p.totals.longestWaitMin).toBe(Math.max(...p.legs.slice(0, -1).map((l) => l.reactivationMin)));
    expect(p.totals.peakFatigueMin).toBe(Math.max(...p.legs.map((l) => l.fatigueAfterMin)));
  });
});

// ── 0.120.0: avoid everywhere, quieter routes past +1, Lancer sightings ──────

const sysId = (name) => u.ids[idx(name)];
const everywhere = (row) => Object.fromEntries(Array.from(u.ids, (id) => [id, row]));
const NOW = Date.parse("2026-11-02T20:00:00Z");
const camped = (extra = {}) => ({
  window: { killHours: 24, jumpHours: 24 }, covers: "kspace", lastHour: "2026-11-02T19:00:00.000Z",
  systems: { ...everywhere([1, 0, 200, 0, 0]), [sysId("Ahbazon")]: [45, 20, 3000, 3, 2], ...extra },
});
const lancerAt = (name, hoursAgo = 5) => ({
  fetchedAt: "2026-11-02T19:30:00.000Z",
  systems: { [sysId(name)]: { seen: 2, kills: 2, lost: 0, last: new Date(NOW - hoursAgo * 3600_000).toISOString(), types: [77284] } },
});
const huolaJita = (over) => plan({ from: "Huola", to: "Jita", nowMs: NOW, ...over });

describe("buildPlan — avoiding a system (0.120.0)", () => {
  it("lands in Ahbazon by default, and never touches it once it's avoided — not even by gate", () => {
    const first = huolaJita({ activity: ACT });
    expect(first.gateEnd.landing).toBe("Ahbazon");
    const p = huolaJita({ activity: ACT, avoid: ["Ahbazon"] });
    expect(p.ok).toBe(true);
    const all = [...p.stops, ...p.gateEnd.stops].map((s) => s.name);
    expect(all).not.toContain("Ahbazon");
    for (const o of p.gateEnd.options) expect(o.name).not.toBe("Ahbazon");
  });
  it("keeps the gates in to high-sec", () => {
    const p = huolaJita({ activity: ACT, avoid: ["Ahbazon"] });
    for (const s of p.gateEnd.stops) expect(s.sec).toBeGreaterThanOrEqual(0.5);
  });
  it("lands next to high-sec and gates in through high-sec only, at every trade hub, both ways", () => {
    // A freighter's gates in must never trade low-sec for a shorter route.
    const hubs = ["Jita", "Amarr", "Dodixie", "Rens", "Hek"];
    let backs = 0;
    for (const hub of hubs) {
      // Low and null-sec homes, and another hub — whose way back gates in too.
      for (const from of ["Huola", "1DQ1-A", "Tama", "Kor-Azor Prime", hub === "Jita" ? "Amarr" : "Jita"]) {
        const t = buildTrip(u, { ...base, from, to: hub, activity: ACT, turnaroundMin: 30 });
        expect(t.out.gateEnd, `${from} → ${hub}`).not.toBeNull();
        if (t.back.gateEnd) backs++;
        for (const p of [t.out, t.back]) {
          expect(p.ok, `${from} → ${hub}`).toBe(true);
          if (!p.gateEnd) continue; // home is low or null-sec: nothing to gate
          expect(p.stops.at(-1).sec, `${from} → ${hub} lands in ${p.stops.at(-1).name}`).toBeLessThan(0.5);
          for (const g of p.gateEnd.stops) expect(g.sec, `${from} → ${hub} gates through ${g.name}`).toBeGreaterThanOrEqual(0.5);
          for (const o of p.gateEnd.options) expect(o.sec).toBeLessThan(0.5);
        }
      }
    }
    expect(backs).toBeGreaterThanOrEqual(hubs.length); // Kor-Azor Prime is high-sec too
  });
  it("refuses a landing whose way in would pass through low-sec, and says why", () => {
    // Eruka by its shortest gate route reaches Jita through four low-sec
    // systems; Kedama has no high-sec way in at all.
    const p = huolaJita({ activity: ACT, landing: "Kedama" });
    expect(p.gateEnd.ignored).toBe("Kedama");
    expect(p.gateEnd.landing).not.toBe("Kedama");
  });
  it("can land in Eruka, 17 high-sec gates out", () => {
    const p = huolaJita({ activity: ACT, vias: ["Auner", "Maila"], landing: "Eruka" });
    expect(p.gateEnd.ignored).toBeNull();
    expect(p.gateEnd.landing).toBe("Eruka");
    expect(p.gateEnd.gates).toBe(17);
  });
  it("doesn't blame an avoid list that has nothing to do with the trip", () => {
    const short = { ...base, skills: { jdc: 4, jfc: 4, ship: 4 }, from: "DG-8VJ", to: "Jita", activity: ACT };
    const bare = buildPlan(u, short);
    if (bare.ok) return; // in reach after all: nothing to explain
    const avoiding = buildPlan(u, { ...short, avoid: ["Tama"] });
    expect(avoiding.ok).toBe(false);
    expect(avoiding.hint).toBe(bare.hint);
    expect(avoiding.hint).not.toMatch(/avoid list/);
  });
  it("says the avoid list is what blocks a high-sec end", () => {
    const j = idx("Jita");
    const around = Array.from(u.gateNbr.slice(u.gateOff[j], u.gateOff[j + 1]), (k) => u.name[k]);
    const p = plan({ from: "1DQ1-A", to: "Jita", avoid: around });
    expect(p.ok).toBe(false);
    expect(p.hint).toMatch(/avoid list/);
  });
});

describe("buildPlan — quieter routes (0.120.0)", () => {
  it("offers a longer, quieter trip around a camped landing, landing included", () => {
    const p = huolaJita({ activity: camped() });
    expect(p.gateEnd.landing).toBe("Ahbazon");
    expect(p.safer.status).toBe("shown");
    const o = p.safer.options[0];
    expect(o.avoids).toContain("Ahbazon");
    expect(o.landing).not.toBe("Ahbazon");
    expect(o.risk).toBeLessThan(p.safer.shownRisk);
    expect(o.use.landing).toBe(o.landing);
    expect(o.use.vias).toEqual(o.route.stops.slice(1, -1).map((s) => s.name));
    expect(o.route.stops.at(-1)).toMatchObject({ name: o.landing, land: true, role: "land" });
    expect(o.gateStops.at(-1).name).toBe("Jita");
  });
  it("climbs a ladder: every option quieter than the one before, never more than three jumps on", () => {
    const p = plan({ from: "1DQ1-A", to: "Jita", activity: camped(), nowMs: NOW });
    expect(p.safer.status).toBe("shown");
    const opts = p.safer.options;
    for (let k = 1; k < opts.length; k++) {
      expect(opts[k].extra).toBeGreaterThan(opts[k - 1].extra);
      expect(opts[k].risk).toBeLessThan(opts[k - 1].risk);
    }
    for (const o of opts) {
      expect(o.extra).toBeLessThanOrEqual(p.safer.maxExtra);
      expect(o.jumps).toBe(o.route.totals.jumps);
      expect(o.jumps).toBe(p.totals.jumps + o.extra);
    }
  });
  it("taking an option reproduces it", () => {
    const p = huolaJita({ activity: camped() });
    const o = p.safer.options[0];
    const again = huolaJita({ activity: camped(), vias: o.use.vias, landing: o.use.landing });
    expect(again.stops.map((s) => s.name)).toEqual(o.route.stops.map((s) => s.name));
    expect(again.gateEnd.landing).toBe(o.landing);
  });
  it("labels each option against the route on screen, a pinned longer landing included", () => {
    // Olettiers is a 5-jump landing from 1DQ1-A where the others are 4.
    const pinned = plan({ from: "1DQ1-A", to: "Jita", landing: "Olettiers", activity: camped({ [sysId("Olettiers")]: [60, 10, 900, 4, 1] }), nowMs: NOW });
    expect(pinned.gateEnd.landing).toBe("Olettiers");
    if (pinned.safer.status === "shown") {
      for (const o of pinned.safer.options) {
        expect(o.delta).toBe(o.route.totals.jumps - pinned.totals.jumps);
        expect(o.sameJumps).toBe(o.delta === 0);
      }
      expect(pinned.safer.options.some((o) => o.delta < 0)).toBe(true); // a 4-jump trip is "1 fewer jump"
    }
    const free = huolaJita({ activity: camped() });
    for (const o of free.safer.options) expect(o.delta).toBe(o.extra); // unpinned, the fewest jumps IS the route on screen
  });
  it("shows nothing when everything is equally quiet, and can't judge without a reading", () => {
    expect(huolaJita({ activity: ACT }).safer.status).toBe("none");
    expect(huolaJita({ activity: null }).safer.status).toBe("unknown");
  });
});

describe("buildPlan — Lancer sightings (0.120.0)", () => {
  it("flags every row a Lancer was seen in and lists them for the alert", () => {
    const p = huolaJita({ activity: ACT, lancers: lancerAt("Hykkota"), landing: "Ahbazon" });
    const gate = p.gateEnd.stops.find((s) => s.name === "Hykkota");
    expect(gate.lancer).toMatchObject({ seen: 2, recent: true, types: ["Karura"] });
    expect(p.stops.every((s) => s.lancer === null)).toBe(true);
    expect(p.lancers).toEqual([expect.objectContaining({ name: "Hykkota", role: "gate", avoidable: true })]);
  });
  it("lands somewhere without one when it can, at the same jumps", () => {
    const p = huolaJita({ activity: ACT, lancers: lancerAt("Ahbazon") });
    expect(p.gateEnd.landing).not.toBe("Ahbazon");
    expect(p.totals.jumps).toBe(1);
    const ahb = p.gateEnd.options.find((o) => o.name === "Ahbazon");
    if (ahb) expect(ahb.approachLancer).toBe(true);
  });
  it("never lets the pilot's own points be avoided from the alert", () => {
    const p = huolaJita({ activity: ACT, lancers: lancerAt("Huola") });
    expect(p.lancers).toEqual([expect.objectContaining({ name: "Huola", role: "from", avoidable: false })]);
  });
  it("adds to a known risk, and never makes an unknown one known", () => {
    const w = huolaJita({ activity: camped(), lancers: lancerAt("Hykkota"), landing: "Ahbazon" });
    expect(w.gateEnd.stops.find((s) => s.name === "Hykkota").risk).toBe(100 + 1 + 2); // a day-old sighting, 1 kill, 200 jumps
    const blind = huolaJita({ activity: null, lancers: lancerAt("Hykkota"), landing: "Ahbazon" });
    const g = blind.gateEnd.stops.find((s) => s.name === "Hykkota");
    expect(g.risk).toBeNull();
    expect(g.lancer).not.toBeNull(); // still flagged
  });
});
