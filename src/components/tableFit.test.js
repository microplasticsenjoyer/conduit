import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import { HullPerformance, PilotBoard } from "./CorpPvpStats.jsx";

// Tables that ran past their card on a tablet (0.183.1): Hull performance into
// Matchups on an iPad in landscape, Top pilots and Hunt's Fights nearby on an
// iPad in portrait. A viewport rule can't see a half-width card, and the
// desktop zoom (×1.25 from 768px) leaves a 768–875px screen under 700 CSS px,
// where `scrollTable` used to be off. These pin the pieces of the fix so a
// restyle can't quietly bring the overflow back.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");
const html = (el) => renderToString(el).replaceAll("<!-- -->", "");

describe("scrollTable covers the zoom band", () => {
  it("applies on phones and at 768–875px, where the zoomed layout is under 700 CSS px", () => {
    const css = read("../index.css");
    expect(css).toMatch(/@media \(max-width: 700px\), \(min-width: 768px\) and \(max-width: 875px\)\s*\{\s*table\.scrollTable/);
  });
});

describe("Killboard Overview tables fit their card", () => {
  const css = read("CorpPvpStats.module.css");

  // The hull table's own wrapper is the size container, never the panel: a
  // container is the containing block of a fixed descendant, so an InfoTip's
  // popover inside one is placed off its button.
  it("makes only the hull table's wrapper a size container, with a scrolling fallback", () => {
    expect(css).not.toMatch(/\.panel\s*\{[^}]*container-type/);
    expect(css).toMatch(/\.hullFit\s*\{\s*container-type:\s*inline-size/);
    expect(css).toMatch(/\.tableScroll\s*\{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/@container \(max-width: 520px\)\s*\{[\s\S]*?\.hullFit \.effTrack\s*\{\s*display:\s*none/);
    expect(css).toMatch(/@media \(max-width: 1100px\)\s*\{[\s\S]*?\.portrait\s*\{\s*display:\s*none/);
  });

  // One scroller, never two: a wrapper plus `scrollTable` nests a scroller in
  // a scroller (frontend.md, "Wide tables on phones").
  it("wraps the hull table once and gives Efficiency a short label", () => {
    const rows = [{ className: "Cruiser", flown: 97, iskDestroyed: 4.1e10, lost: 16, iskLost: 9.9e9, efficiency: 81 }];
    const out = html(React.createElement(HullPerformance, { rows }));
    expect(out).toMatch(/<div class="[^"]*tableScroll[^"]*hullFit[^"]*"><table/);
    expect(out).not.toContain("scrollTable");
    expect(out).toContain("Eff.");
  });

  it("wraps the pilot leaderboard once", () => {
    const pilots = [{ characterId: 1, characterName: "Mira Tal", kills: 3, losses: 1, iskDestroyed: 1e9, iskLost: 2e8, altCount: 0 }];
    const out = html(React.createElement(PilotBoard, { pilots, win: 604800, onPilot: () => {} }));
    expect(out).toMatch(/<div class="[^"]*tableScroll[^"]*"><table/);
    expect(out).not.toContain("hullFit");
    expect(out).not.toContain("scrollTable");
  });
});

describe("Hunt's Fights nearby fits the rail card", () => {
  it("tightens its cells under 1150px of container", () => {
    const css = read("HunterToolkit.module.css");
    expect(css).toMatch(/@container hunter \(max-width: 1150px\)\s*\{\s*\.hostile th, \.hostile td\s*\{\s*padding:\s*8px 6px/);
  });
});
