import { describe, it, expect } from "vitest";
import { bottomNavLayout, activeSlot, BOTTOM_SLOTS } from "./bottomNav.js";
import { TAB_OPTIONS } from "./navMenus.js";
import { filterTabOptions } from "./guestFeatures.js";

describe("bottomNavLayout", () => {
  it("gives a member Home, three menus and More", () => {
    const l = bottomNavLayout(TAB_OPTIONS);
    expect(l.slots.map((s) => s.label)).toEqual(["Home", "Trade", "Fleet", "PvP", "More"]);
    expect(l.slots).toHaveLength(BOTTOM_SLOTS);
  });

  it("puts the menus that don't fit, then the account pages, in More", () => {
    const l = bottomNavLayout(TAB_OPTIONS, { admin: false });
    expect(l.more.map((g) => g.label)).toEqual(["Navigation", "Corp", "You"]);
    expect(l.more.at(-1).children.map((c) => c.value)).toEqual(["profile", "about"]);
    expect(bottomNavLayout(TAB_OPTIONS, { admin: true }).more.at(-1).children.map((c) => c.value)).toEqual(["profile", "admin", "about"]);
  });

  it("gives a guest no Home and up to four menus", () => {
    const guest = filterTabOptions(TAB_OPTIONS, ["appraise", "lp", "hunter", "pvp", "warzone", "map"]);
    const l = bottomNavLayout(guest, { home: false });
    expect(l.slots[0].label).not.toBe("Home");
    expect(l.slots.at(-1).more).toBe(true);
    expect(l.slots.length).toBeLessThanOrEqual(BOTTOM_SLOTS);
  });

  it("taps straight through a one-page menu instead of opening a sheet", () => {
    const l = bottomNavLayout([{ type: "group", label: "Trade", children: [{ value: "appraise", label: "Appraise" }] }], { home: false });
    expect(l.slots[0]).toMatchObject({ value: "appraise" });
    expect(l.slots[0].group).toBeUndefined();
  });
});

describe("activeSlot", () => {
  const l = bottomNavLayout(TAB_OPTIONS);
  it("lights the slot holding the page, inner pages by their parent", () => {
    expect(activeSlot(l, "home")).toBe("home");
    expect(activeSlot(l, "killboard")).toBe("PvP");
    expect(activeSlot(l, "pvp")).toBe("PvP"); // Fights, inside Hunt
  });
  it("lights More for its menus and the account pages", () => {
    expect(activeSlot(l, "forum")).toBe("more");
    expect(activeSlot(l, "thera")).toBe("more");
    expect(activeSlot(l, "profile")).toBe("more");
  });
});
