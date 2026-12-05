import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import { PagesCard } from "./AdminHealth.jsx";

// Admin → Health's Pages view (0.164.0).
const html = (pages) => renderToString(React.createElement(PagesCard, { pages })).replaceAll("<!-- -->", "");

describe("PagesCard", () => {
  it("names pages, shows the layout split and a week's trend", () => {
    const out = html({
      windowDays: 30,
      layouts: { total: 10, layouts: [
        { key: "menus", sessions: 6, pct: 60 }, { key: "classic", sessions: 3, pct: 30 }, { key: "phone", sessions: 1, pct: 10 },
      ] },
      pages: [
        { key: "killboard", opens: 40, avgMs: 900, p50: { ms: 1000, over: false }, p95: { ms: 8000, over: true }, trend: { pct: -25 } },
        { key: "pvp", opens: 3, avgMs: 700, p50: { ms: 1000, over: false }, p95: { ms: 1000, over: false }, trend: null },
      ],
    });
    expect(out).toContain("Killboard");
    expect(out).toContain("Classic tabs <strong>30%</strong>");
    expect(out).toContain("25% faster");
    expect(out).toContain("&gt;8.0s");
    expect(out).toContain("—");
  });

  it("says so when nothing is measured or the read failed", () => {
    expect(html({ windowDays: 30, layouts: { total: 0, layouts: [] }, pages: [] })).toContain("No page opens measured yet");
    expect(html(null)).toContain("Couldn&#x27;t read page timings");
  });
});
