import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Header from "./Header.jsx";
import BottomNav from "./BottomNav.jsx";
import Tabs from "./Tabs.jsx";
import { TAB_OPTIONS } from "../lib/navMenus.js";
import { QUOTES } from "../lib/quotes.js";

// The 0.163.0 app bars: first paint must not throw, and each says the right thing.
const auth = { eveAuth: { characterId: 1, characterName: "Pilot One" }, logout: () => {} };
const html = (el) => renderToString(el).replaceAll("<!-- -->", "");

describe("Header (one-row bar)", () => {
  it("holds the menus it is given, and no tagline or corp quote", () => {
    const out = html(React.createElement(Header, {
      auth, onNavigate: () => {}, onOpenPalette: () => {},
      nav: React.createElement(Tabs, { value: "killboard", onChange: () => {}, options: TAB_OPTIONS, variant: "bar" }),
    }));
    expect(out).toContain("data-bar");
    expect(out).toContain("Fleet");
    expect(out).toContain("Search");
    expect(out).not.toContain("EVE corp tools");
    for (const q of QUOTES) expect(out).not.toContain(q.text);
  });

  it("names the open page and its menu for the phone bar", () => {
    const out = html(React.createElement(Header, { auth, page: { label: "Killboard", group: "PvP" } }));
    expect(out).toContain("Killboard");
    expect(out).toContain("PvP");
  });

  it("keeps the big logo and tagline when signed out", () => {
    const out = html(React.createElement(Header, { auth: {} }));
    expect(out).toContain("EVE corp tools");
    expect(out).not.toContain("data-bar");
  });
});

describe("BottomNav", () => {
  it("draws Home, three menus and More, the open page's menu lit", () => {
    const out = html(React.createElement(BottomNav, { options: TAB_OPTIONS, value: "killboard", onChange: () => {} }));
    for (const label of ["Home", "Trade", "Fleet", "PvP", "More"]) expect(out).toContain(label);
    expect(out).toMatch(/data-on="true"[^>]*aria-current="page"|aria-current="page"[^>]*data-on/);
    expect(out).not.toContain('role="dialog"'); // no sheet open on first paint
  });
});

describe("LoadingScreen (corp quote while a page opens)", async () => {
  const { default: LoadingScreen } = await import("./LoadingScreen.jsx");
  it("shows a corp quote above the skeleton rows", () => {
    const out = html(React.createElement(LoadingScreen, { rows: 3, rng: () => 0 }));
    expect(out).toContain(QUOTES[0].text);
    expect(out).toContain("skeleton");
  });
});
