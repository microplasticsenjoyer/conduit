import { describe, it, expect, vi, afterEach } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import LpStore from "./LpStore.jsx";

// Render smoke test in the shape of theraRender.test.js: react-dom/server runs
// in plain Node, so this keeps the no-jsdom rule while catching what the
// lpMath.js tests structurally cannot — a hook-ordering slip or a component
// that throws on first paint. Offers arrive by effect, which renderToString
// never runs, so only the controls render; that is enough to prove the tab
// mounts. LpStore reads localStorage and window during its first render, so
// a minimal stand-in for each is stubbed.

function stubBrowser(search = "?tab=lp") {
  const store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  });
  vi.stubGlobal("window", {
    innerWidth: 1280,
    location: { search, pathname: "/" },
    history: { replaceState() {} },
  });
}

describe("LP Store tab renders", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("mounts without throwing, with every fee input on first paint", () => {
    stubBrowser();
    const html = renderToString(React.createElement(LpStore, { onPrefsChange: () => {} }));
    expect(html).toContain("SALES TAX %");
    expect(html).toContain("BROKER FEE %");
    expect(html).toContain("MFG TAX %");
    // The price guide (0.175.0) mounts with the tab, its HIDE toggle open.
    expect(html).toContain("FACTION LP WORTH");
    expect(html).toContain("HIDE");
  });
});
