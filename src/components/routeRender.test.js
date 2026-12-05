import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Routes, { RoutesNav } from "./Routes.jsx";
import { Planner, PageHead, HolesLine, Summary, RouteTable } from "./RoutePlanner.jsx";
import { buildUniverse } from "./jumpRoute.js";
import { planGateRoute, THERA_ID } from "./gateRoute.js";
import { NO_ACTIVITY } from "./jumpLogic.js";
import * as U from "../lib/jumpUniverse.js";

// First paint through react-dom/server (the jumpRender.test.js pattern) for
// the Routes shell and the Route Planner's sections, with the real universe.

const h = React.createElement;
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");
const auth = { isCorpMember: true, eveAuth: { characterId: 1 }, getAccessToken: async () => null };
const u = buildUniverse(U);
const NOW = Date.parse("2026-11-17T12:00:00Z");
const idOf = (name) => u.ids[u.byName.get(name.toLowerCase())];
const sig = (name, s) => ({
  hub: "thera", hubSystemId: THERA_ID, systemId: idOf(name), kspace: true, shipSize: "large",
  expiresAt: new Date(NOW + 6 * 3600_000).toISOString(), signature: s, hubSignature: `T-${s}`,
});
const HOLES = { payload: { signatures: [sig("Jita", "ABC-123"), sig("1DQ1-A", "DEF-456")], fetchedAt: new Date(NOW).toISOString(), degraded: false }, error: null, loading: false };
const ACT = { payload: null, error: null, loading: false };

describe("RoutesNav", () => {
  it("names all four inner tabs and marks the one on screen", () => {
    const html = render(h(RoutesNav, { tab: "jump", onSwitch() {} }));
    for (const l of ["Route Planner", "Jump Planner", "Thera", "Pochven"]) expect(html).toContain(l);
    expect(html).toMatch(/aria-current="page"[^>]*><span[^>]*>✦ <\/span>Jump Planner/);
  });
});

describe("Routes", () => {
  for (const tab of ["route", "jump", "thera", "pochven"]) {
    it(`suspends to the enclosing boundary while ${tab} is still loading`, () => {
      const html = render(h(React.Suspense, { fallback: h("p", null, "loading") }, h(Routes, { tab, auth, onNavigate() {} })));
      expect(html).toContain("loading");
    });
  }
});

describe("Route Planner", () => {
  it("draws its title", () => {
    expect(render(h(PageHead))).toContain("for fleets without a jump drive");
  });

  it("asks for both ends on first open", () => {
    const html = render(h(Planner, { auth, u, initial: { state: { from: "", to: "", size: "medium", minHours: 1, pace: 60, safer: false, avoid: [] }, holes: HOLES, activity: ACT, nowMs: NOW } }));
    expect(html).toContain("Pick a start and a destination");
  });

  it("plans a route through Thera, with the jumps it saves", () => {
    const state = { from: "Jita", to: "1DQ1-A", size: "large", minHours: 1, pace: 60, safer: false, avoid: ["Nowhere"] };
    const html = render(h(Planner, { auth, u, initial: { state, holes: HOLES, activity: ACT, nowMs: NOW } }));
    expect(html).toContain("Wormholes save");
    expect(html).toContain("ABC-123");
    expect(html).toContain("Thera");
    expect(html).toContain("Not avoided");
  });

  it("says so when there is no hole list, rather than looking like no holes", () => {
    const html = render(h(HolesLine, { holes: { payload: null, error: "boom", loading: false }, plan: null, onRefresh() {} }));
    expect(html).toContain("No wormhole list");
  });

  it("draws the summary and the table with unknown kills as —", () => {
    const plan = planGateRoute(u, { from: "Jita", to: "1DQ1-A", signatures: HOLES.payload.signatures, minSize: "large", nowMs: NOW });
    expect(render(h(Summary, { plan, pace: 60 }))).toContain("With wormholes");
    const html = render(h(RouteTable, { route: plan.best, actFor: () => NO_ACTIVITY, onAvoid() {}, onCopy() {} }));
    expect(html).toContain("◌ Wormhole");
    expect(html).toContain("—");
  });
});
