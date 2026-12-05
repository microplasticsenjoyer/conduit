import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import PageHeader, { PageActions, PageActionsContext, headerMeta, hasShareLink } from "./PageHeader.jsx";
import { TAB_OPTIONS, INNER_PAGES, EXTRA_PAGES, PRIVATE_PAGES, tabValues } from "../lib/navMenus.js";

// Since 0.161.0 App draws PageHeader for every page but Home, and pages no
// longer draw a title of their own — so every page App can open must resolve
// to a header, or it would open with no name at all.
const h = React.createElement;

describe("PageHeader", () => {
  it("has a title and description for every page on the bar, off it, and private", () => {
    const values = [
      ...tabValues(TAB_OPTIONS),
      ...INNER_PAGES.map((p) => p.value),
      ...EXTRA_PAGES.map((p) => p.value).filter((v) => v !== "home"),
      ...PRIVATE_PAGES.map((p) => p.value),
    ];
    for (const v of values) {
      const meta = headerMeta(v);
      expect(meta, v).toBeTruthy();
      expect(meta.label, v).toBeTruthy();
      expect(meta.description, v).toBeTruthy();
    }
  });

  it("gives an inner page its parent's header", () => {
    for (const p of INNER_PAGES) {
      expect(headerMeta(p.value)).toEqual(headerMeta(p.parent));
    }
  });

  it("renders the title, description and an actions slot", () => {
    const html = renderToString(h(PageHeader, { tab: "srp" }));
    expect(html).toContain("<h2");
    expect(html).toContain(headerMeta("srp").label);
    expect(html).toContain(headerMeta("srp").description);
  });

  it("offers Copy link on every page but a private one (0.174.0)", () => {
    expect(renderToString(h(PageHeader, { tab: "jump" }))).toContain("Copy link");
    expect(renderToString(h(PageHeader, { tab: "killboard" }))).toContain("Copy link");
    for (const p of PRIVATE_PAGES) {
      expect(hasShareLink(p.value), p.value).toBe(false);
      expect(renderToString(h(PageHeader, { tab: p.value }))).not.toContain("Copy link");
    }
  });

  it("renders nothing for an unknown tab", () => {
    expect(renderToString(h(PageHeader, { tab: "nope" }))).toBe("");
  });

  it("draws page actions inline when no header hosts them", () => {
    const html = renderToString(h(PageActions, null, h("button", null, "Refresh")));
    expect(html).toContain("Refresh");
    // With a null host (App before the header mounts) it still renders inline.
    const html2 = renderToString(
      h(PageActionsContext.Provider, { value: null }, h(PageActions, null, h("button", null, "Go"))),
    );
    expect(html2).toContain("Go");
  });
});
