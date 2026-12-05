import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import Tabs from "./Tabs.jsx";
import { TAB_OPTIONS, CLASSIC_TAB_OPTIONS } from "../lib/navMenus.js";
import NavLayoutToggle from "./NavLayoutToggle.jsx";

// The bar, mounted in plain Node — the render-smoke pattern. Pins the parts of
// the split-button menus a pure test can't: that each menu renders its name and
// a separate ▾ that announces a menu, and that only the menu you're in is
// marked current.

const h = React.createElement;
const render = (el) => renderToString(el).replace(/<!-- -->/g, "");

describe("the top bar", () => {
  const html = render(h(Tabs, { value: "fleets", onChange: () => {}, options: TAB_OPTIONS }));

  it("renders the five menus as a navigation landmark", () => {
    expect(html).toContain('role="navigation"');
    for (const label of ["Trade", "Fleet", "PvP", "Navigation", "Corp"]) expect(html).toContain(`>${label}`);
  });

  it("says which page you're on, in the menu you're in only", () => {
    // The suffix is its own span, dimmed beside the menu name.
    expect(html).toMatch(/>Fleet<span[^>]*> · Fleet Comp</);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("gives every menu a ▾ that opens it, closed by default", () => {
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(5);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(5);
    expect(html).not.toContain('role="menu"');
  });

  it("still renders a plain sub-tab row as a tablist", () => {
    const sub = render(h(Tabs, {
      value: "b", onChange: () => {}, variant: "sub",
      options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
    }));
    expect(sub).toContain('role="tablist"');
    expect(sub).toContain('aria-selected="true"');
  });
});

describe("the classic bar", () => {
  const html = render(h(Tabs, { value: "fleets", onChange: () => {}, options: CLASSIC_TAB_OPTIONS }));

  it("renders every page as its own tab around one Navigation menu", () => {
    expect(html).toContain('role="navigation"');
    for (const label of ["Appraise", "LP Store", "SRP", "Doctrines", "Fleet Comp", "Forum"]) expect(html).toContain(`>${label}</button>`);
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(1);
  });

  it("marks the current page as a page link, not a selected tab", () => {
    // A tab role outside a tablist is invalid ARIA; in a navigation landmark
    // the current page is aria-current.
    expect(html).not.toContain('role="tab"');
    expect(html).not.toContain("aria-selected");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>Fleet Comp</);
  });

  it("names the Navigation page you're on, like the menus do", () => {
    const onMap = render(h(Tabs, { value: "warzone", onChange: () => {}, options: CLASSIC_TAB_OPTIONS }));
    expect(onMap).toMatch(/>Navigation<span[^>]*> · Warzone</);
  });
});

describe("the footer layout switch", () => {
  it("offers both layouts and says which is on", () => {
    const html = render(h(NavLayoutToggle, { value: "classic", onChange: () => {} }));
    expect(html).toContain('role="radiogroup"');
    expect(html).toMatch(/aria-checked="true"[^>]*>Classic</);
    expect(html).toMatch(/aria-checked="false"[^>]*>Menus</);
  });
});
