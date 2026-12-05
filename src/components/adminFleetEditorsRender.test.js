import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import { FleetEditorsPanel } from "./Admin.jsx";

// Admin → Admins → Fleet Comp editors (0.125.0), mounted on first paint with
// data, the fleetCompRender pattern: what it says an editor can and can't do,
// the list, and an unapplied migration saying so rather than an empty list.
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");
const auth = { getAccessToken: async () => "t" };

describe("Fleet Comp editors panel", () => {
  it("lists editors and says they aren't admins", () => {
    const html = render(React.createElement(FleetEditorsPanel, {
      auth,
      initial: { loading: false, error: null, notReady: null, editors: [{ characterId: 9, characterName: "Fit Fixer", grantedAt: "2026-11-07T00:00:00Z", grantedByName: "Boss" }] },
    }));
    expect(html).toContain("Fleet Comp editors");
    expect(html).toContain("Not admins");
    expect(html).toContain("Fit Fixer");
    expect(html).toContain("by Boss");
    expect(html).toContain("Add editor");
  });

  it("says when the migration hasn't been applied", () => {
    const html = render(React.createElement(FleetEditorsPanel, {
      auth, initial: { loading: false, error: null, notReady: "waiting on a database update", editors: [] },
    }));
    expect(html).toContain("waiting on a database update");
    expect(html).toContain("No Fleet Comp editors yet");
  });
});
