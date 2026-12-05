import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Hunt, { HuntNav } from "./Hunt.jsx";

// First-paint mounts (the killboardRender.test.js pattern) for Hunt's shell —
// the switch between Ratters and Fights. The two pages it holds have their own
// render tests (hunterRender.test.js); here they are lazy and still loading.
// Hunt has no boundary of its own (App's must catch the suspension, so App's
// TabTimer times the inner chunk), so it is mounted under one here: it must
// suspend to that fallback, never throw.

const h = React.createElement;
const auth = { isCorpMember: true, eveAuth: { characterId: 1 }, getAccessToken: async () => null };

describe("HuntNav", () => {
  it("names both inner tabs and marks the one on screen", () => {
    const html = renderToString(h(HuntNav, { tab: "pvp", onSwitch() {} }));
    expect(html).toContain("Ratters");
    expect(html).toContain("Fights");
    expect(html).toMatch(/aria-current="page"[^>]*>⚔ <!-- -->Fights|aria-current="page"[^>]*>⚔ Fights/);
    expect(html).toContain('aria-label="Hunt"');
  });
});

describe("Hunt", () => {
  for (const tab of ["hunter", "pvp"]) {
    it(`suspends to the enclosing boundary while ${tab} is still loading`, () => {
      const html = renderToString(h(React.Suspense, { fallback: h("p", null, "loading") }, h(Hunt, { tab, auth, onNavigate() {} })));
      expect(html).toContain("loading");
    });
  }
});
