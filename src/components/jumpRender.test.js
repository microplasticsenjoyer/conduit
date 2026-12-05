import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import JumpPlanner, {
  Planner, PageHead, ControlBar, ActivityLine, PlanBody, RouteSection, SaferPanel, AlternativesPanel, SpotsPanel,
  MapSection, MoreSection, QuoteSection, LandingPanel, RiskLegend, LancerLine,
} from "./JumpPlanner.jsx";
import RouteMap, { Legend } from "./JumpRouteMap.jsx";
import { buildUniverse } from "./jumpRoute.js";
import { buildPlan, buildTrip } from "./jumpPlan.js";
import { quoteHaul, DEFAULT_RATES } from "./jumpQuote.js";
import { hullFromRow } from "./jumpLogic.js";
import * as U from "../lib/jumpUniverse.js";

// First paint through react-dom/server, the hunterRender.test.js pattern. The
// planner's activity, spots and prices arrive by effect, so each section is
// exported and mounted here with real data from jumpUniverse.js and a plan
// built by the same buildPlan the page runs.

const auth = { isCorpMember: true, getAccessToken: async () => null, login: () => {} };
const noop = () => {};
const render = (el) => renderToString(el).replace(/<!-- -->/g, "").replace(/ /g, " ");

const u = buildUniverse(U);
const hulls = U.HULLS.map(hullFromRow);
const DATA = { mod: U, u, hulls };
const rhea = hulls.find((h) => h.name === "Rhea");
const SKILLS = { jdc: 5, jfc: 4, ship: 4 };
const idOf = (name) => Number(Object.keys(U.SYSTEMS).find((id) => U.SYSTEMS[id][0] === name));

const ACTIVITY = {
  window: { from: "2026-10-31T15:00:00.000Z", to: "2026-11-01T14:00:00.000Z", hours: 24, killHours: 23, jumpHours: 24 },
  lastHour: "2026-11-01T14:00:00.000Z",
  systems: {},
  generatedAt: "2026-11-01T14:20:00.000Z",
};
const NO_ACTIVITY = { window: { from: null, to: null, hours: 24, killHours: 0, jumpHours: 0 }, lastHour: null, systems: {} };
// The fixture's reading is twenty minutes old at NOW. Without a pinned clock it
// would read as stale (the last-hour column goes unknown past three hours).
const NOW = Date.parse("2026-11-01T14:20:00.000Z");

const INPUT = {
  hull: rhea, skills: SKILLS, from: "Huola", to: "Eruka", vias: [], avoid: [], stationsOnly: true, preferSpots: true,
  spots: new Set(), activity: ACTIVITY, startFatigue: 0, isotopes: U.ISOTOPES, isotopePrice: 650, nowMs: NOW,
};
function plan(over = {}) {
  return buildPlan(u, { ...INPUT, ...over });
}
// A camped Ahbazon (0.120.0): one ship kill a day everywhere, 45 in Ahbazon,
// and a reading that covers high-sec — so a quieter trip to Jita exists.
const CAMPED = {
  ...ACTIVITY,
  covers: "kspace",
  systems: { ...Object.fromEntries(Object.keys(U.SYSTEMS).map((id) => [id, [1, 0, 200, 0, 0]])), [idOf("Ahbazon")]: [45, 20, 3000, 3, 2] },
};
const campedPlan = (over = {}) => plan({ to: "Jita", activity: CAMPED, ...over });
const LANCERS = (name, hoursAgo = 3) => ({
  fetchedAt: "2026-11-01T14:00:00.000Z",
  windowDays: 7,
  systems: { [idOf(name)]: { seen: 3, kills: 3, lost: 0, last: new Date(NOW - hoursAgo * 3600_000).toISOString(), types: [77284, 77283] } },
});
function trip(over = {}) {
  return buildTrip(u, { ...INPUT, turnaroundMin: 30, ...over });
}
const route = (p, extra = {}) =>
  render(React.createElement(RouteSection, { plan: p, hull: rhea, isotopeName: "Nitrogen Isotopes", onAvoid: noop, onCopy: noop, ...extra }));
const spotsProps = (list = []) => ({ list, loading: false });
const more = (t, extra = {}) =>
  render(React.createElement(MoreSection, {
    trip: t, tab: "alts", onTab: noop, onTakeRoute: noop, onUse: noop, onAvoid: noop, onLand: noop, u, spots: spotsProps(),
    onAddSpot: noop, onRemoveSpot: noop, onNoteSpot: noop, ...extra,
  }));

describe("JumpPlanner first paint", () => {
  it("shows the page head and a loading state before the map data arrives", () => {
    const html = render(React.createElement(JumpPlanner, { auth }));
    expect(html).toContain("Loading the map of New Eden");
    expect(html).toMatch(/NPC stations and quiet systems first/);
    expect(render(React.createElement(PageHead))).toContain("Cyno routes");
  });
  it("opens on an invitation, not an error, with nothing chosen", () => {
    const html = render(React.createElement(Planner, { auth, data: DATA, initial: { activity: ACTIVITY, spots: [] } }));
    expect(html).toMatch(/Pick where you are and where you&#x27;re going/);
    expect(html).toContain("Range");
    expect(html).toContain("10.00 LY");
    expect(html).toMatch(/Our cyno spots/);
    expect(html).toMatch(/not citadels/);
  });
  it("plans a route on first paint when one is given", () => {
    const html = render(React.createElement(Planner, {
      auth, data: DATA, initial: { ship: "Rhea", sk: "544", from: "Huola", to: "Eruka", activity: ACTIVITY, spots: [] },
    }));
    expect(html).toContain("Route");
    expect(html).toContain("Huola");
    expect(html).toContain("Eruka");
    expect(html).toMatch(/Dotlan ↗/);
    expect(html).toContain("Hauling quote");
    // Everything secondary is one tabbed panel, the alternatives open by default.
    expect(html).toMatch(/role="tablist" aria-label="More for this route"/);
    expect(html).toMatch(/Midpoint swaps/);
  });
  it("opens a round trip from the link, both ways added up", () => {
    const html = render(React.createElement(Planner, {
      auth, data: DATA, initial: { ship: "Rhea", sk: "544", from: "Huola", to: "Eruka", rt: "1", activity: ACTIVITY, spots: [], nowMs: NOW },
    }));
    expect(html).toMatch(/\d+ out · \d+ back/);
    expect(html).toContain("Fatigue when home");
    expect(html).toContain("→ There");
    expect(html).toContain("← Back");
    expect(html).toMatch(/there and back · \d+ jumps/);
  });
});

describe("ControlBar", () => {
  const state = { hullName: "Rhea", skills: SKILLS, from: "Huola", to: "Eruka", vias: ["Auner"], avoid: ["Tasti"], stationsOnly: true, preferSpots: true };
  it("shows the JF skill only for a JF hull, the vias and the avoid list", () => {
    const html = render(React.createElement(ControlBar, {
      u, hulls, hull: rhea, state, set: noop, startFatigue: 0, onStartFatigue: noop, onMyLocation: noop, locating: false, onImport: noop, isotopeName: "Nitrogen Isotopes",
    }));
    expect(html).toContain("Jump Freighters");
    expect(html).toContain("Auner");
    // 0.120.0: the avoid list is its own box in the WHERE row, typed into.
    expect(html).toMatch(/>Avoid<\/span>[\s\S]*Tasti[\s\S]*aria-label="Avoid a system"/);
    expect(html).toContain("Stop avoiding Tasti");
    expect(html).toMatch(/3,600 Nitrogen Isotopes per LY/);
    expect(html).toMatch(/fuel bay 12,000 m³/);
    const archon = hulls.find((h) => h.name === "Archon");
    const carrier = render(React.createElement(ControlBar, {
      u, hulls, hull: archon, state: { ...state, hullName: "Archon" }, set: noop, startFatigue: 0, onStartFatigue: noop, onMyLocation: noop, locating: false, onImport: noop, isotopeName: "Helium Isotopes",
    }));
    expect(carrier).not.toContain("Jump Freighters");
    expect(carrier).toContain("7.00 LY");
  });
});

describe("ActivityLine", () => {
  it("says how many hours were read, and never calls a missing reading quiet", () => {
    expect(render(React.createElement(ActivityLine, { activity: { payload: ACTIVITY }, nowMs: NOW }))).toMatch(/last <b>23 of 24<\/b> hours[\s\S]*14:00 EVE/);
    const stale = render(React.createElement(ActivityLine, { activity: { payload: ACTIVITY }, nowMs: NOW + 5 * 3600_000 }));
    expect(stale).toMatch(/hours behind/);
    expect(stale).not.toMatch(/last <b>23 of 24<\/b> hours/);
    expect(render(React.createElement(ActivityLine, { activity: { payload: NO_ACTIVITY } }))).toMatch(/No kills hour has landed yet/);
    expect(render(React.createElement(ActivityLine, { activity: { payload: null, error: "boom" } }))).toMatch(/No activity reading[\s\S]*boom/);
    expect(render(React.createElement(ActivityLine, { activity: { payload: null, loading: true } }))).toMatch(/Reading the last 24 hours/);
  });
});

describe("PlanBody", () => {
  it("prints an error and the hint that explains it", () => {
    const html = render(React.createElement(PlanBody, { trip: { out: { ok: false, error: "No route from A to B.", hint: "Switch Midpoints to \"Any low/null\"." } } }));
    expect(html).toContain("No route from A to B.");
    expect(html).toMatch(/Any low\/null/);
  });
  it("refuses a carrier in high-sec in words", () => {
    const archon = hulls.find((h) => h.name === "Archon");
    const html = render(React.createElement(PlanBody, { trip: { out: plan({ hull: archon, from: "Jita", to: "Tama" }) } }));
    expect(html).toMatch(/carrier can&#x27;t be in high-sec/);
  });
});

describe("RouteSection", () => {
  it("draws every stop with its jump, fuel, timers, stations and activity", () => {
    const p = plan();
    const html = route(p);
    for (const s of p.stops) expect(html).toContain(s.name);
    expect(html).toContain("Nitrogen Isotopes");
    expect(html).toMatch(/fits the 12,000 m³ fuel bay/);
    expect(html).toContain("Copy route");
    expect(html).toContain("evemaps.dotlan.net/jump/Rhea,544/");
    expect(html).toContain("✕ avoid");
    expect(html).toContain("ISK");
  });
  it("gives each leg its stargate jumps, and the trip by stargate — Dotlan's \"(9 jumps)\"", () => {
    const p = plan({ vias: ["Auner", "Tasti"] });
    const html = route(p);
    expect(html).toContain("9 gates");
    expect(html).toContain("11 gates");
    expect(html).toContain("17 gates");
    expect(html).toContain("28 by stargate");
    expect(html).toMatch(/never through Zarzakh/);
  });
  it("shows a dash, not a zero, when activity is unknown, and not priced when there's no price", () => {
    const p = plan({ activity: NO_ACTIVITY, isotopePrice: null });
    const html = route(p);
    expect(html).toContain("not priced");
    expect(html).not.toMatch(/⚔ 0/);
  });
  it("says high-sec stations aren't listed rather than that there are none", () => {
    const p = plan({ from: "Jita", to: "Tama" });
    const html = route(p);
    expect(html).toMatch(/High-sec stations aren&#x27;t listed/);
  });
  it("colours each tile and its column by the kind of number it is, in the validated order", () => {
    const html = route(plan());
    const tiles = [...html.matchAll(/<div class="_tile_[^"]*" data-fam="([a-z]+)"/g)].map((m) => m[1]);
    // Changing this order means re-running the dataviz validator — see the
    // stylesheet's Totals block — not just this test.
    expect(tiles).toEqual(["distance", "distance", "fuel", "fuel", "time", "time"]);
    const heads = [...html.matchAll(/<th data-fam="([a-z]+)"[^>]*>([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`);
    expect(heads).toEqual(["distance:Jump", "fuel:Fuel", "time:Then wait", "time:Fatigue"]);
    // A family is identity, never status: the kills columns carry none.
    expect(html).not.toMatch(/data-fam="[a-z]+"[^>]*>Kills 24h/);
  });
  it("marks a fuel load over the bay as a warning, beside its words", () => {
    const p = plan();
    const over = { ...p, totals: { ...p.totals, m3: 20000, fitsBay: false } };
    const html = route(over);
    expect(html).toMatch(/data-fam="fuel" data-warn="1"/);
    expect(html).toMatch(/more than the 12,000 m³ fuel bay/);
    const fits = route(p);
    expect(fits).not.toMatch(/data-warn/);
  });
  it("badges a corp cyno spot and a via", () => {
    const p = plan({ vias: ["Auner"], spots: new Set([idOf("Tasti")]) });
    const html = route(p);
    expect(html).toContain(">via<");
    if (p.stops.some((s) => s.name === "Tasti")) expect(html).toContain("◆ spot");
  });
});

describe("SaferPanel", () => {
  it("says it can't judge without activity, or that nothing is quieter", () => {
    expect(render(React.createElement(SaferPanel, { plan: plan({ activity: NO_ACTIVITY }), onTakeRoute: noop }))).toMatch(/can&#x27;t be judged/);
    const none = render(React.createElement(SaferPanel, { plan: plan(), onTakeRoute: noop }));
    expect(none).toMatch(/No route up to 3 jumps longer is clearly quieter/);
    expect(none).toMatch(/Avoid a system to plan around it anyway/);
  });
  it("shows each quieter trip — its landing, what it avoids — and a way to take it", () => {
    const p = campedPlan();
    expect(p.safer.status).toBe("shown");
    const o = p.safer.options[0];
    let took = null;
    const html = render(React.createElement(SaferPanel, { plan: p, onTakeRoute: (use) => (took = use) }));
    expect(html).toMatch(/up to 3 jumps more — landing anywhere, its gates in counted/);
    expect(html).toMatch(/avoids <b>[^<]*Ahbazon/);
    expect(html).toMatch(new RegExp(`lands in <b>${o.landing}</b>`));
    expect(html).toMatch(/Risk \d+, against \d+ for the route above/);
    for (const st of o.route.stops) expect(html).toContain(st.name);
    for (const st of o.gateStops) expect(html).toContain(st.name);
    expect(html).toContain("Use this route");
    expect(took).toBeNull();
  });
});

describe("AlternativesPanel", () => {
  it("lists swaps per stop, marks the one on the route, and offers Use and avoid", () => {
    const p = plan();
    const html = render(React.createElement(AlternativesPanel, { plan: p, onUse: noop, onAvoid: noop }));
    expect(html).toMatch(/Stop 1 — instead of/);
    expect(html).toContain("on route");
    expect(html).toContain(">Use<");
    expect(html).toMatch(/keeps the jump count/);
  });
  it("says so when every stop is the pilot's own via", () => {
    const p = plan({ vias: ["Auner", "Tasti"] });
    expect(render(React.createElement(AlternativesPanel, { plan: p, onUse: noop, onAvoid: noop }))).toMatch(/Every stop is a via you chose/);
  });
});

describe("SpotsPanel", () => {
  const spot = {
    id: "u1", systemId: idOf("Tama"), systemName: "Tama", sec: 0.3, region: "The Citadel", note: "alt in the RSS station",
    addedBy: { id: 7, name: "Hauler" }, createdAt: "x", updatedBy: { id: 8, name: "Other" }, updatedAt: "y", canRemove: true,
  };
  it("lists the spots with their notes and who touched them", () => {
    const html = render(React.createElement(SpotsPanel, { u, spots: { list: [spot], loading: false }, onAdd: noop, onRemove: noop, onNote: noop }));
    expect(html).toContain("Tama");
    expect(html).toContain("alt in the RSS station");
    expect(html).toContain("Hauler");
    expect(html).toMatch(/note by Other/);
    expect(html).toContain("Remove");
    expect(html).toContain("+ Add spot");
  });
  it("invites the first spot, and says when the list couldn't load", () => {
    expect(render(React.createElement(SpotsPanel, { u, spots: { list: [], loading: false }, onAdd: noop, onRemove: noop, onNote: noop }))).toMatch(/No cyno spots yet/);
    expect(render(React.createElement(SpotsPanel, { u, spots: { list: [], loading: false, error: "waiting on a database update" }, onAdd: noop, onRemove: noop, onNote: noop }))).toContain("waiting on a database update");
  });
});

describe("Route map", () => {
  const mapOf = (p, extra = {}) =>
    render(React.createElement(RouteMap, { u, plan: p, range: p.range, activity: ACTIVITY, spots: new Set(), onUse: noop, ...extra }));
  const count = (html, re) => (html.match(re) || []).length;

  it("draws every stop, a range circle round every launch point, and the region names", () => {
    const p = plan();
    const html = mapOf(p);
    expect(html).toMatch(/role="img"[^>]*aria-label="Route map: Huola → [^"]*Eruka/);
    for (const s of p.stops) expect(html).toContain(s.name);
    // One range circle per stop that jumps — every stop but the destination.
    expect(count(html, /class="_range(On)?_/g)).toBe(p.stops.length - 1);
    expect(html).toContain("The Forge");
    expect(html).toContain("⌖ Route");
    expect(html).toContain("stargates (brighter across a region border)");
    expect(html).toContain("⤢ New Eden");
    expect(html).toMatch(/drawn flat, from above/);
  });
  it("draws the stargates under it, and each jump as an arc", () => {
    const p = plan();
    const html = mapOf(p);
    expect(count(html, /class="_gate_/g)).toBe(1);
    expect(count(html, /class="_gateCross_/g)).toBe(1);
    expect(html).toMatch(/vector-effect="non-scaling-stroke"/);
    const route = html.match(/<path d="([^"]*)" class="_routeLine_/);
    expect(route).toBeTruthy();
    expect(count(route[1], /Q/g)).toBe(p.legs.length);
    expect(html).not.toMatch(/<polyline/);
  });
  it("draws the quieter route dashed only when it is shown", () => {
    const base = plan();
    expect(mapOf(base)).not.toMatch(/_saferLine_/);
    const shown = campedPlan();
    const html = mapOf(shown);
    expect(html).toMatch(/_saferLine_/);
    // The first option only lands somewhere quieter: "same jumps", never "+0 jumps".
    expect(shown.safer.options[0].delta).toBe(0);
    expect(html).toContain("quieter route (same jumps)");
    expect(html).not.toContain("+0 jump");
  });
  it("marks the corp's cyno spots", () => {
    const p = plan();
    const html = mapOf(p, { spots: new Set([idOf("Auner")]) });
    expect(html).toContain("one of the corp&#x27;s cyno spots");
    expect(html).toContain("our cyno spot");
  });
  it("draws kills only with a reading, and says so without one", () => {
    const busy = { ...ACTIVITY, systems: { [idOf("Auner")]: [7, 2, 300, 1, 0] } };
    const p = plan({ activity: busy });
    const html = mapOf(p, { activity: busy });
    expect(html).toMatch(/Auner: 7 ship kills in 24 h/);
    expect(html).toContain("ship kills, 24 h");
    const none = mapOf(plan({ activity: NO_ACTIVITY }), { activity: NO_ACTIVITY });
    expect(none).toContain("no kill reading");
    expect(none).not.toMatch(/ship kills in 24 h/);
  });
  it("rings a stop that had a kill in the last hour", () => {
    const p = plan();
    const hotStop = p.stops[1];
    const hot = { ...ACTIVITY, systems: { [hotStop.id]: [2, 0, 10, 1, 0] } };
    const again = plan({ activity: hot, vias: [hotStop.name] });
    expect(mapOf(again, { activity: hot })).toMatch(/_hotRing_/);
  });
  it("offers the alternatives on a stop the planner chose", () => {
    const p = plan();
    const html = mapOf(p);
    expect(html).toMatch(/aria-label="Show alternatives for /);
    expect(html).toContain("Hover or tap a stop");
  });
  it("sits in the page as section 03, beside the quote, after the route", () => {
    const p = plan();
    const html = render(React.createElement(MapSection, { plan: p, u, activity: ACTIVITY, spotIds: new Set(), onUse: noop }));
    expect(html).toMatch(/03[\s\S]*Route map/);
    const t = trip();
    const quoteInput = { volumeText: "", setVolumeText: noop, collateralText: "", setCollateralText: noop, rates: { ...DEFAULT_RATES }, setRates: noop, onCopyContract: noop };
    const body = render(React.createElement(PlanBody, { trip: t, hull: rhea, isotopeName: "Nitrogen Isotopes", onUse: noop, onAvoid: noop, onCopy: noop, u, activity: ACTIVITY, spotIds: new Set(), quote: null, quoteInput }));
    expect(body).toMatch(/01[\s\S]*Route[\s\S]*02[\s\S]*Hauling quote[\s\S]*03[\s\S]*Route map/);
  });
  it("leaves the quote out for anything but a jump freighter, and gives the map the row", () => {
    const html = render(React.createElement(Planner, {
      auth, data: DATA, initial: { ship: "Naglfar", sk: "540", from: "Tama", to: "Amamake", activity: ACTIVITY, spots: [], nowMs: NOW },
    }));
    expect(html).toContain("Route map");
    expect(html).not.toContain("Hauling quote");
    expect(html).not.toMatch(/_duo_/);
    expect(html).toMatch(/02<\/span><h2[^>]*>Route map/);
    expect(html).toMatch(/_secNum_[^"]*">03<\/span><div[^>]*role="tablist"/);
    const jf = render(React.createElement(Planner, {
      auth, data: DATA, initial: { ship: "Rhea", sk: "544", from: "Tama", to: "Amamake", activity: ACTIVITY, spots: [], nowMs: NOW },
    }));
    expect(jf).toContain("Hauling quote");
    expect(jf).toMatch(/03<\/span><h2[^>]*>Route map/);
    expect(jf).toMatch(/_secNum_[^"]*">04<\/span><div[^>]*role="tablist"/);
  });
  it("draws the gates into a high-sec destination, dotted, and says so in the legend", () => {
    const p = plan({ from: "1DQ1-A", to: "Jita" });
    const html = mapOf(p);
    expect(count(html, /class="_gatePathLine_/g)).toBe(1);
    expect(html).toContain("by stargate into Jita");
    expect(html).toMatch(/Jita 0\.9 — gate \d+ of \d+/);
    expect(mapOf(plan())).not.toMatch(/_gatePathLine_/);
  });
  it("draws high-sec kills only from a reading that covers high-sec", () => {
    const p = plan();
    expect(mapOf(p)).toContain("ship kills, 24 h, low &amp; null-sec");
    expect(mapOf(p, { activity: { ...ACTIVITY, covers: "kspace" } })).not.toContain("low &amp; null-sec");
  });
  it("has a legend that never claims quiet without a reading", () => {
    const html = render(React.createElement(Legend, { danger: { known: false, dots: [] }, safer: false, spots: false, hasAlternatives: false }));
    expect(html).toContain("no kill reading");
    expect(html).not.toContain("our cyno spot");
  });
  it("keys the background's security colors (0.141.1)", () => {
    const html = render(React.createElement(Legend, { danger: { known: true, dots: [] }, safer: false, spots: false, hasAlternatives: false }));
    expect(html).toContain("systems by security, high → null");
    expect((html.match(/swSecDot/g) || []).length).toBe(6);
  });
  it("draws the background as filled dots, never zero-length strokes (0.141.1)", () => {
    const html = mapOf(plan());
    expect(html).not.toMatch(/\dh0[^.\d]/);
    expect(html).toMatch(/a[\d.]+ [\d.]+ 0 1 0 [\d.]+ 0a/);
  });
});

describe("the risk stripe", () => {
  it("edges every row by how busy it has been, and keys it", () => {
    const first = plan();
    const busyId = first.stops[1].id;
    const act = { ...ACTIVITY, systems: { [busyId]: [12, 0, 400, 0, 0] } };
    const p = plan({ activity: act, vias: [first.stops[1].name] });
    const html = route(p);
    const levels = [...html.matchAll(/<td class="_riskCell_[^"]*" data-risk="([a-z]+)" title="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    expect(levels).toHaveLength(p.stops.length);
    expect(levels[1]).toEqual(["busy", "Busy: 12 ship kills in 24 h, none in the last hour"]);
    expect(levels[0][0]).toBe("quiet");
    const legend = render(React.createElement(RiskLegend));
    expect(legend).toContain("no ship kills in 24 h");
    expect(legend).toContain("10+ ship kills in 24 h, or one in the last hour");
    expect(legend).toContain("no kill reading");
  });
  it("is dashed — unknown — without a reading, never quiet", () => {
    const html = route(plan({ activity: NO_ACTIVITY }));
    expect(html).not.toMatch(/data-risk="quiet" title/);
    expect(html).toMatch(/data-risk="unknown" title="No kill reading/);
  });
});

describe("the totals tiles line up", () => {
  it("give every tile the same three rows, one-line labels and at most two sub-lines", () => {
    for (const html of [route(plan()), route(trip().out, { out: trip().out, back: trip().back, round: trip().round }), route(plan({ from: "1DQ1-A", to: "Jita" }))]) {
      const tiles = html.split('<div class="_tile_').slice(1);
      expect(tiles).toHaveLength(6);
      for (const t of tiles) {
        // label, the value row (ring + value), the sub-lines — in that order, every time.
        expect(t).toMatch(/_tileLabel_[\s\S]*_tileMain_[\s\S]*_tileValue_[\s\S]*_tileSub_/);
        expect((t.match(/_tileSubLine_/g) ?? []).length).toBeLessThanOrEqual(2);
        // A label never carries "both ways" (it would wrap and push its number down).
        expect(t).not.toMatch(/_tileLabel_[^"]*">[^<]*both ways/);
      }
    }
  });
});

describe("fatigue gauges", () => {
  it("rings the longest wait against 30 minutes and fatigue against 5 hours, in the time tiles", () => {
    const p = plan({ vias: ["Auner", "Tasti"] });
    const html = route(p);
    expect(html).toMatch(/role="img" aria-label="Longest wait [^"]* of the 30 minute maximum"/);
    expect(html).toMatch(/role="img" aria-label="Fatigue [^"]* of the 5 hour maximum"/);
    expect(html).toMatch(/of a 5h max · estimate/);
    // A bar under every leg's wait (but the last) and every leg's fatigue.
    expect(count(html, /class="_capBar_/g)).toBe(p.legs.length * 2 - 1);
  });
  it("says when fatigue hits the cap, as a warning", () => {
    const t = trip({ from: "1DQ1-A", to: "Jita", startFatigue: 290 });
    const html = route(t.out);
    expect(html).toMatch(/at the 5h cap/);
    expect(html).toMatch(/data-fam="time" data-warn="1"/);
  });
});
const count = (html, re) => (html.match(re) || []).length;

describe("finishing in high-sec", () => {
  it("lists the gates after the landing, with each one's activity", () => {
    const p = plan({ from: "1DQ1-A", to: "Jita", activity: { ...ACTIVITY, covers: "kspace" } });
    const html = route(p);
    expect(html).toMatch(new RegExp(`Then by stargate — ${p.gateEnd.gates} gates from ${p.gateEnd.landing} into Jita`));
    expect(html).toContain(">land<");
    expect(count(html, /data-role="gate"/g)).toBe(p.gateEnd.gates - 1);
    expect(html).toMatch(/data-role="to"/);
    expect(html).toContain("gate 1");
    expect(html).toMatch(/\d+ jumps \+ \d+ gates/);
  });
  it("offers the landings in their own tab, and lets the pilot pick one", () => {
    const t = trip({ from: "1DQ1-A", to: "Jita" });
    const html = more(t, { tab: "land" });
    expect(html).toContain("Where to land");
    expect(html).toContain("The way there — landing before gating into <b>Jita</b>");
    expect(html).toContain("chosen");
    expect(html).toContain("Land here");
    expect(more(trip(), { tab: "land" })).not.toContain("Where to land");
    const both = render(React.createElement(LandingPanel, { out: t.out, back: trip({ from: "Jita", to: "1DQ1-A" }).back, onLand: noop }));
    expect(both).toContain("The way back");
  });
  it("says when the pilot's landing couldn't be used", () => {
    const html = route(plan({ from: "1DQ1-A", to: "Jita", landing: "Huola" }));
    expect(html).toMatch(/Huola can&#x27;t be the landing for this trip/);
  });
});

describe("round trip", () => {
  it("adds both ways in the tiles and offers the way back", () => {
    const t = trip();
    const html = route(t.out, { out: t.out, back: t.back, round: t.round });
    expect(html).toMatch(new RegExp(`${t.out.totals.jumps} out · ${t.back.totals.jumps} back`));
    expect(html).toMatch(/m³ both ways/);
    expect(html).toContain("Fatigue when home");
    expect(html).toMatch(/at the far end/);
    expect(html).toMatch(/aria-selected="true"[^>]*>→ There/);
  });
  it("draws the way back's stops, with no avoid buttons", () => {
    const t = trip();
    const html = route(t.back, { out: t.out, back: t.back, round: t.round, shown: "back" });
    expect(html).toMatch(/aria-selected="true"[^>]*>← Back/);
    expect(html).not.toContain("✕ avoid");
    expect(html).toMatch(/data-role="from"><td[^>]*>▸<\/td><td[^>]*><span[^>]*><b>Eruka<\/b>/);
    expect(html).toMatch(/data-role="to"><td[^>]*>\d+<\/td><td[^>]*><span[^>]*><b>Huola<\/b>/);
  });
  it("says when the way back can't be planned", () => {
    const t = trip();
    const html = route(t.out, { out: t.out, back: { ok: false, error: "No route from X to Y." }, round: null });
    expect(html).toContain("The way back can&#x27;t be planned: No route from X to Y.");
    expect(html).toMatch(/disabled=""[^>]*>← Back/);
  });
  it("notes in the panel that swaps are for the way there", () => {
    expect(more(trip(), { roundTrip: true })).toContain("For the way there — the way back flies the same stops in reverse.");
    expect(more(trip())).not.toContain("For the way there");
  });
});

describe("04 — one panel, four tabs", () => {
  it("offers the spots alone before there is a route", () => {
    const html = more({ out: { ok: false, empty: true } }, { tab: "alts" });
    expect(html).toContain("Our cyno spots");
    expect(html).not.toContain("Midpoint swaps");
    expect(html).toMatch(/No cyno spots yet/);
  });
  it("marks a quieter route on its tab, and shows the one asked for", () => {
    const shown = campedPlan();
    const html = more({ out: shown }, { tab: "safer" });
    expect(html).toMatch(/Quieter routes<span class="_tabDot_[^"]*">●/);
    expect(html).toContain("Use this route");
    expect(html).toMatch(/aria-selected="true"[^>]*>Quieter routes/);
  });
  it("calls out the quieter route under the totals", () => {
    const shown = campedPlan();
    const html = route(shown);
    expect(html).toMatch(/A quieter route<\/b> \((one more jump|\d more jumps|same jumps)[^)]*\) avoids <b>[^<]*Ahbazon/);
    expect(html).toMatch(/Show (it|them) ↓/);
  });
});

describe("02 Hauling quote", () => {
  const t = trip();
  const props = (over = {}) => ({
    trip: t, hull: rhea, volumeText: "62,500", setVolumeText: noop, collateralText: "2.5b", setCollateralText: noop,
    rates: { ...DEFAULT_RATES }, setRates: noop, onCopyContract: noop, ...over,
  });
  it("shows the reward, every line that makes it, and a way to copy the contract", () => {
    const quote = quoteHaul({ volume: 62_500, collateral: 2.5e9, rates: DEFAULT_RATES, out: t.out.totals, back: t.back.totals });
    const html = render(React.createElement(QuoteSection, props({ quote })));
    expect(html).toContain("Hauling quote");
    expect(html).toContain(`${quote.reward.toLocaleString("en-US")} ISK`);
    expect(html).toContain("Fuel, there and back");
    expect(html).toContain("Jumps, there and back");
    expect(html).toContain("Volume");
    expect(html).toContain("Collateral");
    expect(html).toContain("⧉ Copy contract details");
    // What Copy gives you, shown before it is copied, and what the hauler keeps.
    expect(html).toMatch(/<pre class="_contractText_[^"]*">Courier: Huola → Eruka\nReward: [\d,]+ ISK/);
    expect(html).toContain("Your take");
    expect(html).toContain(`${(quote.take / 1e6).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}M ISK`);
    expect(html).toMatch(/reward less [\d.]+M of fuel, there and back/);
    expect(html).toContain("Per jump");
    expect(html).toContain("Your rates");
    expect(html).toContain("saved in this browser");
    expect(html).toMatch(/Huola → Eruka/);
  });
  it("says fuel isn't priced rather than charging nothing for it", () => {
    const quote = quoteHaul({ volume: 1000, collateral: 0, rates: DEFAULT_RATES, out: { ...t.out.totals, isk: null }, back: t.back.totals });
    const html = render(React.createElement(QuoteSection, props({ quote })));
    expect(html).toMatch(/Fuel isn&#x27;t priced right now — the reward leaves it out/);
    expect(html).toContain("not priced");
    expect(html).toContain("fuel not priced");
  });
  it("says what it can't read in the boxes, and quotes nothing until it can", () => {
    const quote = quoteHaul({ volume: null, collateral: null, rates: DEFAULT_RATES, out: t.out.totals, back: t.back.totals });
    const html = render(React.createElement(QuoteSection, props({ volumeText: "lots", collateralText: "rich", quote })));
    expect(html).toMatch(/Cargo is a number of m³/);
    expect(html).toMatch(/Collateral reads like 2\.5b/);
    expect(html).toContain("Enter the cargo and the collateral (0 for none) to see the reward.");
    expect(html).not.toMatch(/_rewardValue_[^"]*">[\d,]+ ISK/);
    expect(html).toMatch(/disabled=""[^>]*>⧉ Copy contract details/);
    expect(html).toContain("needs the reward");
  });
  it("on the real page, empty boxes give no reward and no copy", () => {
    const page = render(React.createElement(Planner, {
      auth, data: DATA, initial: { ship: "Rhea", sk: "544", from: "Huola", to: "Eruka", activity: ACTIVITY, spots: [], nowMs: NOW, volume: "", collateral: "" },
    }));
    expect(page).toContain("Enter the cargo and the collateral (0 for none) to see the reward.");
    expect(page).toMatch(/disabled=""[^>]*>⧉ Copy contract details/);
  });
  it("names the minimum when it sets the reward", () => {
    const quote = quoteHaul({ volume: 1, collateral: 0, rates: { ...DEFAULT_RATES, fuel: false, perJump: 0 }, out: t.out.totals, back: t.back.totals });
    const html = render(React.createElement(QuoteSection, props({ quote })));
    expect(html).toContain("the lines above add up to");
  });
});

describe("ControlBar on a phone", () => {
  it("folds the ship and options behind one line saying what they are", () => {
    const state = { hullName: "Rhea", skills: SKILLS, from: "Huola", to: "Eruka", vias: [], avoid: [], stationsOnly: true, preferSpots: true, roundTrip: true, turnaround: 30 };
    const html = render(React.createElement(ControlBar, {
      u, hulls, hull: rhea, state, set: noop, startFatigue: 0, onStartFatigue: noop, onMyLocation: noop, locating: false, onImport: noop, isotopeName: "Nitrogen Isotopes",
    }));
    expect(html).toMatch(/aria-expanded="false"/);
    expect(html).toContain("Rhea · V/IV/IV · stations + spots · round trip");
    expect(html).toMatch(/data-how="closed"/);
    expect(html).toContain("⇆ Round trip");
    expect(html).toContain("stay");
  });
});

// ── 0.120.0: avoiding the landing and the gates, Lancer sightings ───────────

describe("avoiding the landing and the gates in", () => {
  it("says the gates in are all high-sec, and why a landing pick was refused", () => {
    const p = plan({ to: "Jita", landing: "Kedama" });
    const html = route(p);
    expect(html).toMatch(/Then by stargate — \d+ gates from [^<]+ into Jita,\s+all high-sec/);
    expect(html).toMatch(/Kedama can&#x27;t be the landing for this trip \(out of reach, more than 20 gates out, avoided, or its way in\s+would pass through low-sec\)/);
  });
  it("offers ✕ avoid on the landing row and every gate row, never on the destination", () => {
    const p = plan({ to: "Jita" });
    const html = route(p);
    expect(html).toContain(`title="Land somewhere else, and never gate through ${p.gateEnd.landing}"`);
    for (const g of p.gateEnd.stops.slice(0, -1)) expect(html).toContain(`Gate in another way, never through ${g.name}`);
    expect(html).not.toContain("never through Jita");
  });
  it("offers ✕ on every landing in Where to land, and says the gates stay in high-sec", () => {
    const p = plan({ to: "Jita" });
    const html = render(React.createElement(LandingPanel, { out: p, onLand: noop, onAvoid: noop }));
    expect(html).toMatch(/through\s+high-sec only, and never through a system you avoid/);
    for (const o of p.gateEnd.options) expect(html).toContain(`Never land in or gate through ${o.name}`);
    expect(html).toMatch(/then no Lancer on the way in/);
  });
});

describe("Lancer sightings", () => {
  it("flags the row, names the systems in an alert, and offers to avoid the planner's ones", () => {
    const p = plan({ to: "Jita", lancers: LANCERS("Hykkota"), landing: "Ahbazon" });
    let avoided = null;
    const html = route(p, { onAvoid: (names) => (avoided = names) });
    expect(html).toMatch(/_lancerTag_[^"]*" data-recent="1" title="Lancer dreadnoughts \(Karura, Bane\) on 3 kills here/);
    expect(html).toMatch(/⚠ Lancer 3h ago/);
    expect(html).toMatch(/role="alert"[\s\S]*dreadnoughts were seen on this trip in the last 7 days:[\s\S]*<b[^>]*>Hykkota<\/b>/);
    expect(html).toContain("✕ Avoid Hykkota");
    expect(avoided).toBeNull();
  });
  it("names the pilot's own start but offers no avoid for it", () => {
    const p = plan({ lancers: LANCERS("Huola") });
    const html = route(p);
    expect(html).toMatch(/Huola<\/b> <span[^>]*>\(3h ago, your start\)/);
    expect(html).not.toMatch(/✕ Avoid Huola/);
  });
  it("never says a quieter route avoids every Lancer when the Lancer is on the pilot's own start", () => {
    const p = campedPlan({ lancers: LANCERS("Huola") });
    expect(p.safer.status).toBe("shown");
    const html = route(p);
    expect(html).toMatch(/A quieter route<\/b>/);
    expect(html).not.toMatch(/every Lancer sighting/);
    const none = render(React.createElement(SaferPanel, { plan: { ...plan({ lancers: LANCERS("Huola") }), safer: { status: "none", maxExtra: 3 } }, onTakeRoute: noop }));
    expect(none).not.toMatch(/Avoid the Lancer systems above/);
    // A Lancer the planner picked is one an option can shed — then it may say so.
    const picked = campedPlan({ lancers: LANCERS("Hykkota"), landing: "Ahbazon" });
    expect(picked.lancers.some((l) => l.avoidable)).toBe(true);
    if (picked.safer.status === "shown" && picked.safer.options[0].lancer === false) {
      expect(route(picked)).toMatch(/every Lancer sighting the planner had picked/);
    }
  });
  it("says it is reading, rather than showing nothing, while the sightings load", () => {
    expect(render(React.createElement(LancerLine, { lancers: { payload: null, error: null, loading: true } }))).toMatch(/Reading where Lancer dreadnoughts were seen/);
    // Sightings stored by a run whose marker failed are still flagged — and said.
    const unmarked = { ...LANCERS("Hykkota"), fetchedAt: null };
    const html = render(React.createElement(LancerLine, { lancers: { payload: unmarked, loading: false }, nowMs: NOW }));
    expect(html).toMatch(/seen in <b>1<\/b> system/);
    expect(html).toMatch(/last read time unknown/);
    expect(html).not.toMatch(/hasn&#x27;t run yet/);
  });
  it("says whether there is a reading at all", () => {
    expect(render(React.createElement(LancerLine, { lancers: { payload: null, error: "Request failed (503)", loading: false } }))).toMatch(
      /No Lancer reading<\/b> \(Request failed \(503\)\) — systems where Lancer dreadnoughts were seen aren&#x27;t flagged/,
    );
    expect(render(React.createElement(LancerLine, { lancers: { payload: { fetchedAt: null, systems: {} }, loading: false } }))).toMatch(/hasn&#x27;t run yet/);
    const ok = render(React.createElement(LancerLine, { lancers: { payload: LANCERS("Hykkota"), loading: false }, nowMs: NOW }));
    expect(ok).toMatch(/seen in <b>1<\/b> system over the last 7 days \(zKillboard, read 20m ago\)/);
    expect(ok).not.toMatch(/behind/);
    const old = render(React.createElement(LancerLine, { lancers: { payload: LANCERS("Hykkota"), loading: false }, nowMs: NOW + 12 * 3600_000 }));
    expect(old).toMatch(/the reading is behind, so an unflagged system isn&#x27;t cleared/);
  });
  it("marks the system on the map and keys it", () => {
    const p = plan({ to: "Jita", lancers: LANCERS("Hykkota"), landing: "Ahbazon" });
    const html = render(React.createElement(RouteMap, { u, plan: p, range: p.range, activity: ACTIVITY, spots: new Set(), onUse: noop }));
    expect(html).toMatch(/_lancerMark_/);
    expect(html).toContain("⚠ Hykkota: a Lancer dreadnought was seen here in the last week");
    expect(html).toContain("⚠ Lancer seen in the last week");
    expect(render(React.createElement(RouteMap, { u, plan: plan(), range: 10, activity: ACTIVITY, spots: new Set(), onUse: noop }))).not.toMatch(/_lancerMark_/);
  });
});
