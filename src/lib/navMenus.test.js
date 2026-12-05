import { describe, it, expect } from "vitest";
import {
  TAB_OPTIONS, CLASSIC_TAB_OPTIONS, NAV_LAYOUTS, tabValues, tabEntries, groupOf, menuTarget,
  normalizeLayout, effectiveLayout, optionsForLayout, nameAction, caretAction, pageMeta, EXTRA_PAGES,
  INNER_PAGES, INNER_TABS, barValue, innerPageValues, paletteEntries,
} from "./navMenus.js";
import { filterTabOptions, guestTabsFor, GUEST_BASE_TABS } from "./guestFeatures.js";
import { STATIC_META } from "../../functions/_meta.js";

// Every page the site has, by ?tab= value — the bar must list each exactly
// once. A tab missing from the bar is unreachable except by URL; a tab listed
// twice lights up two menus.
// PvP Discovery (`pvp`) is not on the bar since 0.142.0: it is Hunt's Fights
// tab, an INNER_PAGES entry — see "inner pages" below. Since 0.151.0 the Jump
// Planner (`jump`) and Thera (`thera`) are likewise inner tabs of Routes.
const ALL_TABS = [
  "appraise", "lp", "build", "industry",
  "inventory", "fleets", "srp",
  "hunter", "killboard", "warzone",
  "map", "route",
  "finances", "forum",
];

describe("the five menus", () => {
  it("are Trade, Fleet, PvP, Navigation, Corp — in that order, all menus", () => {
    expect(TAB_OPTIONS.map((o) => o.label)).toEqual(["Trade", "Fleet", "PvP", "Navigation", "Corp"]);
    for (const o of TAB_OPTIONS) expect(o.type).toBe("group");
  });

  it("list every page exactly once", () => {
    const values = tabValues(TAB_OPTIONS);
    expect([...values].sort()).toEqual([...ALL_TABS].sort());
    expect(new Set(values).size).toBe(values.length);
  });

  it("describe every page in a line short enough for a phone", () => {
    for (const c of tabEntries(TAB_OPTIONS)) {
      expect(c.label).toBeTruthy();
      expect(c.description, c.value).toBeTruthy();
      expect(c.description.length, c.value).toBeLessThanOrEqual(56);
    }
  });

  it("open on Appraise from Trade, the site's landing page", () => {
    expect(menuTarget(groupOf(TAB_OPTIONS, "appraise"), null)).toBe("appraise");
  });

  it("give every content page a link preview", () => {
    for (const v of [...ALL_TABS, ...innerPageValues()].filter((t) => t !== "appraise")) expect(STATIC_META[v], v).toBeTruthy();
  });
});

describe("groupOf / menuTarget", () => {
  it("finds the menu a page lives in", () => {
    expect(groupOf(TAB_OPTIONS, "fleets").label).toBe("Fleet");
    expect(groupOf(TAB_OPTIONS, "route").label).toBe("Navigation");
    expect(groupOf(TAB_OPTIONS, "profile")).toBeNull();
  });

  it("returns to the page last used in a menu, if it's still there", () => {
    const fleet = groupOf(TAB_OPTIONS, "srp");
    expect(menuTarget(fleet, "srp")).toBe("srp");
    expect(menuTarget(fleet, "killboard")).toBe("inventory"); // not this menu's
    expect(menuTarget(fleet, null)).toBe("inventory");
    expect(menuTarget({ children: [] }, "x")).toBeNull();
  });
});

describe("nameAction / caretAction — hover on desktop, first tap on touch", () => {
  it("opens the list on a finger's first tap, wherever you are", () => {
    expect(nameAction({ pointerType: "touch", open: false, inMenu: false })).toBe("open");
    expect(nameAction({ pointerType: "touch", open: false, inMenu: true })).toBe("open");
    expect(nameAction({ pointerType: "pen", open: false, inMenu: false })).toBe("open");
  });

  it("goes to the page on a second tap, or closes the menu you're in", () => {
    expect(nameAction({ pointerType: "touch", open: true, inMenu: false })).toBe("go");
    expect(nameAction({ pointerType: "touch", open: true, inMenu: true })).toBe("close");
  });

  it("keeps a mouse click one click to a page — hovering already showed the list", () => {
    expect(nameAction({ pointerType: "mouse", open: true, inMenu: false })).toBe("go");
    expect(nameAction({ pointerType: "mouse", open: true, inMenu: true })).toBe("open");
  });

  it("leaves the keyboard's split button as it was", () => {
    expect(nameAction({ pointerType: "", open: false, inMenu: false })).toBe("go");
    expect(nameAction({ pointerType: "", open: false, inMenu: true })).toBe("toggle");
  });

  it("never shuts a hovered list when the mouse clicks its ▾", () => {
    expect(caretAction({ pointerType: "mouse" })).toBe("open");
    expect(caretAction({ pointerType: "touch" })).toBe("toggle");
    expect(caretAction({ pointerType: "" })).toBe("toggle");
  });
});

describe("guests", () => {
  it("see Trade, PvP and Navigation, each trimmed to what they may open", () => {
    const menus = filterTabOptions(TAB_OPTIONS, GUEST_BASE_TABS);
    expect(menus.map((m) => m.label)).toEqual(["Trade", "PvP", "Navigation"]);
    expect(tabValues(menus).sort()).toEqual([...new Set(GUEST_BASE_TABS.map(barValue))].sort());
  });

  it("get Industry inside Trade with the Industry add-on", () => {
    const trade = filterTabOptions(TAB_OPTIONS, guestTabsFor(["industry"]))[0];
    expect(trade.children.map((c) => c.value)).toContain("industry");
  });

  it("never see a corp-only menu", () => {
    const labels = filterTabOptions(TAB_OPTIONS, guestTabsFor(["industry"])).map((m) => m.label);
    expect(labels).not.toContain("Fleet");
    expect(labels).not.toContain("Corp");
  });

  it("find Hunt (Ratters + Fights) under PvP, one click from the bar", () => {
    const pvp = filterTabOptions(TAB_OPTIONS, GUEST_BASE_TABS).find((m) => m.label === "PvP");
    expect(pvp.children.map((c) => c.value)).toEqual(["hunter", "warzone"]);
    // Both of Hunt's inner pages are theirs, so the palette lists both.
    expect(paletteEntries([pvp], GUEST_BASE_TABS).map((e) => e.value)).toEqual(["hunter", "pvp", "warzone"]);
  });

  it("are sent to a page they may open when the last-used one isn't theirs", () => {
    const pvp = filterTabOptions(TAB_OPTIONS, GUEST_BASE_TABS).find((m) => m.label === "PvP");
    expect(menuTarget(pvp, "killboard")).toBe("hunter");
  });
});

describe("the classic tabs", () => {
  // The opt-in layout is a second list of the same pages. A page added to one
  // and not the other is unreachable for half the corp, so this is the check.
  it("list exactly the pages the menus do, each once", () => {
    const classic = tabValues(CLASSIC_TAB_OPTIONS);
    expect([...classic].sort()).toEqual([...tabValues(TAB_OPTIONS)].sort());
    expect(new Set(classic).size).toBe(classic.length);
  });

  it("are the old bar, with Fleet Comp beside Doctrines", () => {
    expect(CLASSIC_TAB_OPTIONS.map((o) => o.label)).toEqual([
      "Appraise", "LP Store", "Build Calculator", "SRP", "Hunt", "Killboard", "Navigation",
      "Doctrines", "Fleet Comp", "Industry", "Alliance Finances", "Forum",
    ]);
    const nav = CLASSIC_TAB_OPTIONS.filter((o) => o.type === "group");
    expect(nav).toHaveLength(1);
    expect(nav[0].children.map((c) => c.value)).toEqual(["map", "warzone", "route"]);
  });

  it("share the menus' page entries, so a label or description is written once", () => {
    const menus = Object.fromEntries(tabEntries(TAB_OPTIONS).map((p) => [p.value, p]));
    for (const p of tabEntries(CLASSIC_TAB_OPTIONS)) expect(p, p.value).toBe(menus[p.value]);
  });

  it("trim for guests the same way, never showing a corp-only page", () => {
    const base = filterTabOptions(CLASSIC_TAB_OPTIONS, GUEST_BASE_TABS);
    // Every base tab, PvP Discovery reached as Hunt's inner Fights tab.
    expect(tabValues(base).sort()).toEqual([...new Set(GUEST_BASE_TABS.map(barValue))].sort());
    const withIndustry = tabValues(filterTabOptions(CLASSIC_TAB_OPTIONS, guestTabsFor(["industry"])));
    expect(withIndustry).toContain("industry");
    expect(withIndustry).toContain("build");
    expect(tabValues(base)).not.toContain("build");
    for (const corpOnly of ["srp", "killboard", "inventory", "fleets", "route", "thera", "jump", "finances", "forum"]) {
      expect(withIndustry, corpOnly).not.toContain(corpOnly);
    }
  });
});

describe("the layout choice", () => {
  it("defaults to the menus for anything but an explicit classic", () => {
    expect(normalizeLayout("classic")).toBe("classic");
    for (const v of [undefined, null, "", "compact", "tabs", "CLASSIC"]) expect(normalizeLayout(v)).toBe("compact");
  });

  it("is always the menus on a phone", () => {
    expect(effectiveLayout("classic", false)).toBe("classic");
    expect(effectiveLayout("classic", true)).toBe("compact");
    expect(effectiveLayout("compact", false)).toBe("compact");
  });

  it("maps each layout to its bar, and offers both in the footer", () => {
    expect(optionsForLayout("classic")).toBe(CLASSIC_TAB_OPTIONS);
    expect(optionsForLayout("compact")).toBe(TAB_OPTIONS);
    expect(optionsForLayout("nonsense")).toBe(TAB_OPTIONS);
    expect(NAV_LAYOUTS.map((l) => l.value)).toEqual(["compact", "classic"]);
    for (const l of NAV_LAYOUTS) expect(l.hint).toBeTruthy();
  });
});

describe("pageMeta", () => {
  it("names and describes every page on the bar", () => {
    for (const v of tabValues(TAB_OPTIONS)) {
      const m = pageMeta(v);
      expect(m?.label, v).toBeTruthy();
      expect(m?.description, v).toBeTruthy();
    }
    expect(pageMeta("thera")).toEqual({ label: "Thera", description: "Thera & Turnur connections, with Discord alerts" });
  });

  it("no longer lists the retired Chain page", () => {
    expect(tabValues(TAB_OPTIONS)).not.toContain("wh");
    expect(tabValues(CLASSIC_TAB_OPTIONS)).not.toContain("wh");
  });

  it("covers the pages that are not on the bar", () => {
    for (const v of ["home", "profile", "admin", "about"]) expect(pageMeta(v)?.description, v).toBeTruthy();
    expect(pageMeta("home").label).toBe("Home");
  });

  it("keeps the off-bar pages off the bar", () => {
    const onBar = tabValues(TAB_OPTIONS);
    for (const p of EXTRA_PAGES) expect(onBar).not.toContain(p.value);
  });

  it("is null for a value that names no page", () => {
    expect(pageMeta("nope")).toBeNull();
    expect(pageMeta(undefined)).toBeNull();
  });
});

describe("inner pages — Hunt's Ratters and Fights (0.142.0)", () => {
  it("are one bar entry, Hunt, whose first inner tab is its own page", () => {
    const hunt = tabEntries(TAB_OPTIONS).find((e) => e.value === "hunter");
    expect(hunt.label).toBe("Hunt");
    expect(INNER_TABS.hunter.map((t) => t.value)).toEqual(["hunter", "pvp"]);
    expect(INNER_TABS.hunter.map((t) => t.label)).toEqual(["Ratters", "Fights"]);
  });

  it("are never also on the bar, and always point at a bar entry", () => {
    const onBar = tabValues(TAB_OPTIONS);
    for (const p of INNER_PAGES) {
      expect(onBar, p.value).not.toContain(p.value);
      expect(onBar, p.parent).toContain(p.parent);
      expect(p.description.length).toBeLessThanOrEqual(56);
    }
  });

  it("light up their parent on the bar, and every other page itself", () => {
    expect(barValue("pvp")).toBe("hunter");
    expect(barValue("hunter")).toBe("hunter");
    expect(barValue("killboard")).toBe("killboard");
  });

  it("are listed in the palette under their old names, so 'pvp' and 'hunter' still find them", () => {
    const labels = paletteEntries(TAB_OPTIONS).map((e) => e.label);
    expect(labels).toContain("Hunt: Fights (PvP Discovery)");
    expect(labels).toContain("Hunt: Ratters (Hunter)");
    expect(labels).not.toContain("Hunt");
    const values = paletteEntries(TAB_OPTIONS).map((e) => e.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it("leave a guest's palette without an inner page they may not open", () => {
    expect(paletteEntries(TAB_OPTIONS, ["hunter"]).map((e) => e.value)).not.toContain("pvp");
  });

  it("have a page name of their own", () => {
    expect(pageMeta("pvp").label).toBe("Fights");
  });

  it("are in the classic bar once too, as Hunt", () => {
    const values = tabValues(CLASSIC_TAB_OPTIONS);
    expect(values).toContain("hunter");
    expect(values).not.toContain("pvp");
  });
});

describe("inner pages — Routes' Route Planner, Jump Planner, Thera and Pochven (0.151.0, 0.176.0)", () => {
  it("are one bar entry, Routes, in Navigation, whose first inner tab is the Route Planner", () => {
    const routes = tabEntries(TAB_OPTIONS).find((e) => e.value === "route");
    expect(routes.label).toBe("Routes");
    expect(groupOf(TAB_OPTIONS, "route").label).toBe("Navigation");
    expect(INNER_TABS.route.map((t) => t.value)).toEqual(["route", "jump", "pochven", "thera"]);
    expect(INNER_TABS.route.map((t) => t.label)).toEqual(["Route Planner", "Jump Planner", "Pochven", "Thera"]);
  });

  it("light up Routes on the bar", () => {
    expect(barValue("jump")).toBe("route");
    expect(barValue("thera")).toBe("route");
    expect(barValue("pochven")).toBe("route");
    expect(barValue("route")).toBe("route");
  });

  it("keep the old page names findable in the palette", () => {
    const labels = paletteEntries(TAB_OPTIONS).map((e) => e.label);
    expect(labels).toEqual(expect.arrayContaining(["Routes: Route Planner", "Routes: Jump Planner", "Routes: Thera"]));
    expect(labels).not.toContain("Routes");
  });

  it("keep their own page names", () => {
    expect(pageMeta("jump").label).toBe("Jump Planner");
    expect(pageMeta("thera").label).toBe("Thera");
    expect(pageMeta("route").label).toBe("Routes");
  });

  it("are never offered to a guest", () => {
    expect(GUEST_BASE_TABS).not.toContain("route");
    const values = paletteEntries(TAB_OPTIONS, GUEST_BASE_TABS).map((e) => e.value);
    for (const t of ["route", "jump", "thera"]) expect(values).not.toContain(t);
  });
});

describe("private pages", () => {
  it("are on nobody's bar by default", async () => {
    const { withPrivatePages, PRIVATE_PAGES } = await import("./navMenus.js");
    expect(withPrivatePages(TAB_OPTIONS, [])).toBe(TAB_OPTIONS);
    for (const p of PRIVATE_PAGES) expect(tabValues(TAB_OPTIONS)).not.toContain(p.value);
    for (const p of PRIVATE_PAGES) expect(tabValues(CLASSIC_TAB_OPTIONS)).not.toContain(p.value);
  });
  it("Conduit ships none", async () => {
    const { PRIVATE_PAGES } = await import("./navMenus.js");
    expect(PRIVATE_PAGES).toEqual([]);
  });
});
