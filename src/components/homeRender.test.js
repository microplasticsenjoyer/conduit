import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Home, { PvpChips, StatusStrip, JumpBackIn } from "./Home.jsx";

// Render smoke test (see theraRender.test.js): first paint in plain Node. Home
// fetches in effects, which don't run here, so this is every panel in its
// loading state — which is exactly the paint a member sees first.

const auth = { characterId: 1, characterName: "Test Pilot", corporationId: 98000001, getAccessToken: async () => null };

describe("Home renders", () => {
  it("mounts without throwing, with every panel present", () => {
    const html = renderToString(React.createElement(Home, { auth, onNavigate() {} }));
    for (const title of ["Announcements", "Action items", "Corp PvP", "Latest kills", "Doctrine stock", "Warzones", "Amarr / Minmatar", "Caldari / Gallente", "Forum"]) {
      expect(html).toContain(title);
    }
  });

  it("puts the Forum last, after the Warzone", () => {
    const html = renderToString(React.createElement(Home, { auth, onNavigate() {} }));
    expect(html.lastIndexOf(">Forum<")).toBeGreaterThan(html.indexOf("Caldari / Gallente"));
    expect(html.lastIndexOf(">Forum<")).toBeGreaterThan(html.indexOf("Doctrine stock"));
  });

  it("opens with the status strip, and never paints 0 pilots before the read", () => {
    const html = renderToString(React.createElement(Home, { auth, onNavigate() {} }));
    expect(html.indexOf("Server status")).toBeLessThan(html.indexOf("Announcements"));
    expect(html).toContain("Checking Tranquility");
    expect(html).not.toMatch(/>0<\/b>\s*pilots/);
    expect(html).toContain("downtime in");
  });

  it("opens with Announcements, then Action items", () => {
    const html = renderToString(React.createElement(Home, { auth, onNavigate() {} }));
    expect(html.indexOf("Announcements")).toBeLessThan(html.indexOf("Action items"));
    expect(html.indexOf("Action items")).toBeLessThan(html.indexOf("Corp PvP"));
    expect(html).not.toContain("Needs you");
    // The Appraise shortcut left Action items in 0.155.0 — it isn't an action.
    expect(html).not.toContain("Price something");
  });

  it("never claims an all-clear before anything has been read", () => {
    const html = renderToString(React.createElement(Home, { auth, onNavigate() {} }));
    expect(html).not.toContain("Nothing is waiting on you");
  });
});

describe("Home's PvP chips", () => {
  const render = (props) => renderToString(React.createElement(PvpChips, { go() {}, ...props })).replaceAll("<!-- -->", "");
  const pilots = [{ characterId: 7, characterName: "Kaz Orlov", kills: 34, iskDestroyed: 4.1e9 }];
  const kill = { killId: 1, iskValue: 1.8e9, victimShipTypeId: 17738, victimShipName: "Machariel" };
  const loss = { killId: 2, iskValue: 6.4e8, victimShipTypeId: 29984, victimShipName: "Tengu" };

  it("shows pilots out, the top pilot, the biggest kill and the worst loss", () => {
    const html = render({ pilotsTotal: 18, pilots, highlights: { kill, loss } });
    for (const t of ["Pilots out", "18", "Top pilot", "Kaz Orlov", "characters/7/portrait", "Biggest kill", "Machariel", "Worst loss", "Tengu"]) {
      expect(html).toContain(t);
    }
  });

  it("draws only the chips it has, and nothing when there is nothing", () => {
    const html = render({ pilotsTotal: 0, pilots: [], highlights: { kill: null, loss } });
    expect(html).toContain("Tengu");
    expect(html).not.toContain("Top pilot");
    expect(html).not.toContain("Pilots out");
    expect(render({ pilotsTotal: null, pilots: null, highlights: null })).toBe("");
  });
});

describe("Home's status strip", () => {
  const render = (initial, needCount = 3) =>
    renderToString(React.createElement(StatusStrip, { auth, needCount, initial })).replaceAll("<!-- -->", "");

  it("greets by the whole character name, never cut at a space", () => {
    const html = renderToString(React.createElement(StatusStrip, { auth: { eveAuth: { characterName: "Pilot One" } }, needCount: 0, initial: { live: null, history: null } })).replaceAll("<!-- -->", "");
    expect(html).toContain("Pilot One");
  });

  it("shows the count, a sparkline and the window's peak and low", () => {
    const points = Array.from({ length: 168 }, (_, i) => ({ hour: `h${i}`, peak: 20000 + (i % 24) * 400, low: 18000 + (i % 24) * 300 }));
    const html = render({ live: { players: 24318, vip: false }, history: { points, peak: { players: 29200, at: "h23" }, low: { players: 18000, at: "h0" } } });
    expect(html).toContain("24,318");
    expect(html).toContain("<polyline");
    expect(html).toContain("29.2k");
    expect(html).toContain("18.0k");
    expect(html).toContain("3 things need you");
  });

  it("says the server isn't answering rather than showing 0", () => {
    const html = render({ live: null, error: "Tranquility isn't answering", history: null });
    expect(html).toContain("answering");
    expect(html).not.toContain("pilots");
  });

  it("says you're caught up only when the action items say so", () => {
    expect(render({ live: null, history: null }, 0)).toContain("all caught up");
    expect(render({ live: null, history: null }, null)).not.toContain("all caught up");
  });
});

describe("Home's Jump back in", () => {
  const render = (initial) => renderToString(React.createElement(JumpBackIn, { go() {}, initial })).replaceAll("<!-- -->", "");
  it("draws a chip per remembered page, with its menu", () => {
    const html = render(["hunter", "srp", "thera"]);
    expect(html).toContain("Jump back in");
    expect(html).toContain("PvP");
    expect(html).toContain("SRP");
    expect(html).toContain("Thera");
  });
  it("is not drawn with nothing remembered", () => {
    expect(render([])).toBe("");
  });
});
