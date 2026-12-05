import { describe, it, expect, vi, afterEach } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import SrpTab from "./SrpTab.jsx";

// Render smoke test in the shape of theraRender.test.js — catches a hook-order
// slip or a throw on first paint, which the pure helper tests structurally
// cannot. Data arrives by effect, which renderToString never runs, so each view
// renders its loading state; that is the point — every hook in the view still
// runs, including the kill preview's (0.110.0). Since 0.127.0 the tab is a
// shell over Srp*.jsx views, and every view keeps the shell's sub-tabs.

const auth = {
  eveAuth: { characterId: "1" },
  getAccessToken: async () => null,
};

function render(search) {
  vi.stubGlobal("window", {
    location: { search, pathname: "/" },
    history: { replaceState() {} },
  });
  return renderToString(React.createElement(SrpTab, { auth }));
}

describe("SRP tab renders", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("mounts the fleet list under the shell", () => {
    const html = render("?tab=srp");
    // "Ship Replacement" is now the shared PageHeader's title, rendered by App.
    expect(html).toContain("New fleet");
    for (const tab of ["Fleets", "My SRP", "Roundup"]) expect(html).toContain(tab);
    expect(html).toContain("Loading fleets");
  });

  it("mounts a fleet's detail view with a breadcrumb", () => {
    const html = render("?tab=srp&fleet=abc123");
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain("Loading fleet");
  });

  it("mounts My SRP", () => {
    expect(render("?tab=srp&view=mine")).toContain("Loading my SRP");
  });

  it("mounts the Roundup", () => {
    expect(render("?tab=srp&view=roundup")).toContain("Loading monthly roundup");
  });

  it("ignores SRP params when another tab owns the URL", () => {
    expect(render("?tab=hunter&fleet=abc123")).toContain("Loading fleets");
  });
});

// The scheduled-op panel (0.128.0) only appears on op fleets, which the
// loading-state mounts above never reach — so mount it directly, once per
// state, including the null paths (upcoming, failed read, quiet op).
describe("SRP op panel renders", async () => {
  const { default: OpPanel } = await import("./SrpOpPanel.jsx");
  const base = { fleetCompId: "c1", sheetName: "Roam", signups: 3, pilots: 5, canEnd: true, tallyError: null };
  const mount = (op) => renderToString(React.createElement(OpPanel, { auth, fleetId: "op1", op: { ...base, ...op }, onChanged() {} }));

  it("shows a live op's efficiency and the End op button", () => {
    const html = mount({
      window: { start: "2026-11-05T20:00:00Z", end: "2026-11-05T21:00:00Z", state: "live", endedBy: null },
      tally: { kills: 4, losses: 1, iskKilled: 300, iskLost: 100, efficiency: 0.75 },
    });
    expect(html).toContain("75%");
    expect(html).toContain("End op");
    expect(html).toContain("plus 2 of their alts");
  });

  it("waits for form-up without inventing numbers", () => {
    const html = mount({ window: { start: "2026-11-05T20:00:00Z", end: null, state: "upcoming", endedBy: null }, tally: null });
    expect(html).toContain("Counts once the op forms up");
    expect(html).not.toContain("End op");
    expect(html).not.toContain("0%");
  });

  it("says the read failed rather than showing zeros", () => {
    const html = mount({
      window: { start: "2026-11-05T20:00:00Z", end: "2026-11-05T22:00:00Z", state: "ended", endedBy: "manual" },
      tally: null, tallyError: "Couldn't read the killboard for this op",
    });
    expect(html).toContain("Couldn&#x27;t read the killboard");
    expect(html).toContain("Resume");
  });

  it("has no efficiency for a quiet op", () => {
    const html = mount({
      window: { start: "2026-11-05T20:00:00Z", end: "2026-11-06T02:00:00Z", state: "ended", endedBy: "cap" },
      tally: { kills: 0, losses: 0, iskKilled: 0, iskLost: 0, efficiency: null },
    });
    expect(html).toContain("No kills or losses");
    expect(html).not.toContain("End op");
  });
});
