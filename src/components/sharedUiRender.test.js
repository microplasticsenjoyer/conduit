import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import React from "react";
import StatTile, { statTone } from "./StatTile.jsx";
import PageHeader from "./PageHeader.jsx";
import InfoTip from "./InfoTip.jsx";
import SortTh from "./SortTh.jsx";
import Summary from "./Summary.jsx";
import AuthGate from "./AuthGate.jsx";

// Render smoke tests for the shared pieces every tab now leans on. Plain
// react-dom/server, no DOM: they catch a first-paint throw or a hook slip.

const h = React.createElement;
const render = (el) => renderToString(el);

describe("StatTile", () => {
  it("renders label, value and sub", () => {
    const html = render(h(StatTile, { label: "Kills", value: "42", sub: "this week" }));
    expect(html).toContain("Kills");
    expect(html).toContain("42");
    expect(html).toContain("this week");
  });

  it("maps tones, aliases kill to sell, and ignores an unknown tone", () => {
    expect(statTone("kill")).toBe("sell");
    expect(statTone("loss")).toBe("loss");
    expect(statTone("warn")).toBe("warn");
    expect(statTone("rainbow")).toBeUndefined();
    expect(statTone(undefined)).toBeUndefined();
    expect(render(h(StatTile, { label: "x", value: "1", tone: "loss" }))).toContain('data-tone="loss"');
    expect(render(h(StatTile, { label: "x", value: "—" }))).not.toContain("data-tone");
  });
});

describe("PageHeader", () => {
  it("names the page and describes it", () => {
    const html = render(h(PageHeader, { tab: "lp" }));
    expect(html).toContain("LP Store");
    expect(html).toContain("Best ISK per LP");
  });

  it("renders nothing for a value that names no page", () => {
    expect(render(h(PageHeader, { tab: "nope" }))).toBe("");
  });
});

describe("InfoTip", () => {
  it("is a closed, labeled button until opened", () => {
    const html = render(h(InfoTip, null, "After fees"));
    expect(html).toContain("<button");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("After fees");
  });

  it("sits beside a sort button, never inside it", () => {
    const html = render(h("table", null, h("thead", null, h("tr", null, h(SortTh, { info: "Explained", onClick() {} }, "NET SELL")))));
    // Two sibling buttons: the sort button closes before the tip's opens.
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.indexOf("</button>")).toBeLessThan(html.lastIndexOf("<button"));
  });

  it("leaves a header without info exactly as it was", () => {
    const html = render(h("table", null, h("thead", null, h("tr", null, h(SortTh, { onClick() {} }, "QTY")))));
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toContain("thSortWrap");
  });
});

describe("Summary value bar", () => {
  const base = { totalBuy: 90, totalSell: 100, count: 3 };

  it("shows where the value is, and names unpriced lines", () => {
    const items = [{ name: "Tritanium", sellTotal: 70 }, { name: "Pyerite", sellTotal: 30 }, { name: "Oddity", sellTotal: 0 }];
    const html = render(h(Summary, { ...base, items }));
    expect(html).toContain("WHERE THE VALUE IS");
    expect(html).toContain("Tritanium");
    expect(html).toContain("70%");
    expect(html).toContain("no sell orders");
  });

  it("draws no bar for a single line or with no items", () => {
    expect(render(h(Summary, { ...base, items: [{ name: "Only", sellTotal: 100 }] }))).not.toContain("WHERE THE VALUE IS");
    expect(render(h(Summary, base))).not.toContain("WHERE THE VALUE IS");
  });
});

describe("AuthGate", () => {
  it("keeps both doors and lists none of the tool's pages", () => {
    const html = render(h(AuthGate, { onLogin() {} }));
    expect(html).toContain("Member / applicant login");
    expect(html).toContain("Guest login");
    // Non-members must not see what is here before they log in.
    expect(html).not.toMatch(/What(&#x27;|&apos;|')s inside/i);
    for (const page of ["Appraise", "LP Store", "Build Calculator", "Doctrines", "Killboard", "Thera", "Alliance Finances", "Standings", "Paid guest"]) {
      expect(html).not.toContain(page);
    }
  });
});
