import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import { PochvenView, RiskNote, pochvenVerdict } from "./Pochven.jsx";
import { PochvenLine } from "./RoutePlanner.jsx";
import { buildUniverse } from "./jumpRoute.js";
import { pochvenShortcut, planPochven } from "./pochven.js";
import * as U from "../lib/jumpUniverse.js";

// First paint of the Pochven tab (0.176.0) and the Route Planner's Via
// Pochven line, through react-dom/server with the real universe.

const h = React.createElement;
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");
const u = buildUniverse(U);

describe("PochvenView", () => {
  it("draws the summary, the triangle, the exit hints, the landings and the filaments for Jita", () => {
    const html = render(h(PochvenView, { u, initial: { to: "Jita", from: "Amarr", filament: "border" } }));
    for (const t of ["Via Pochven · Border", "Gates only", "Saved", "Where to look for an exit", "If you land in", "Filaments in", "Krai Perun", "Border-5 / Border-15"]) {
      expect(html).toContain(t);
    }
    // All 27 systems on the map, Sakenta starred as the best exit.
    expect((html.match(/<g class="[^"]*"[^>]*data-band/g) ?? []).length).toBe(27);
    expect(html).toContain("★ 2.7");
    // The border filament's six landings are outlined.
    expect((html.match(/data-land="1"/g) ?? []).length).toBe(6);
  });

  it("explains instead of crashing on a destination inside Pochven", () => {
    const html = render(h(PochvenView, { u, initial: { to: "Kino", from: "", filament: "border" } }));
    expect(html).toContain("is in Pochven");
  });

  it("says a start it can't read is unrecognized, not that no route exists", () => {
    const html = render(h(PochvenView, { u, initial: { to: "Jita", from: "Nowhere123", filament: "border" } }));
    expect(html).toContain("start not recognized");
    expect(html).not.toContain("no gate route");
  });

  it("asks for a start rather than inventing a comparison", () => {
    const html = render(h(PochvenView, { u, initial: { to: "Amarr", from: "", filament: "perun" } }));
    expect(html).toContain("add a start to compare");
    expect(planPochven(u, { to: "Amarr" }).gates).toBeNull();
  });
});

describe("pochvenVerdict", () => {
  const border = { label: "Border" };
  it("speaks in the Route Planner's verdict voice", () => {
    expect(pochvenVerdict(planPochven(u, { to: "Jita", from: "Amarr" }), border)).toMatchObject({ tone: "good", text: expect.stringMatching(/^Pochven saves about/) });
    expect(pochvenVerdict(planPochven(u, { to: "Jita", from: "Perimeter" }), border)).toMatchObject({ tone: "flat", text: expect.stringMatching(/fly the gate route/) });
    expect(pochvenVerdict(planPochven(u, { to: "Jita" }), border).text).toMatch(/add a start/);
  });
});

describe("RiskNote", () => {
  it("warns about null-sec and the hull limit", () => {
    const html = render(h(RiskNote));
    expect(html).toContain("null-sec");
    expect(html).toContain("no freighters");
  });
});

describe("PochvenLine", () => {
  it("names the filament, the saving and the way to the tab", () => {
    const p = pochvenShortcut(u, { from: "Amarr", to: "Jita" });
    const html = render(h(PochvenLine, { pochven: p, onOpen() {} }));
    expect(html).toContain("Via Pochven");
    expect(html).toContain("Border filament");
    expect(html).toContain("shortest gate route (11)");
    expect(html).toContain("Plan it in Pochven");
    expect(html).not.toContain("ignores Prefer high-sec");
    expect(render(h(PochvenLine, { pochven: p, constrained: true, onOpen() {} }))).toContain("ignores Prefer high-sec");
  });
});
