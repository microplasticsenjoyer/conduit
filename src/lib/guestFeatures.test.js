import { describe, it, expect } from "vitest";
import {
  GUEST_BASE_TABS, GUEST_FEATURE_TABS, guestTabsFor, filterTabOptions, hasGuestFeature, guestTabsSentence,
} from "./guestFeatures.js";
import { TAB_OPTIONS, tabEntries, barValue } from "./navMenus.js";
import { GUEST_FEATURE_KEYS } from "../../functions/api/_guest.js";

describe("GUEST_FEATURE_TABS mirrors the server registry", () => {
  it("names exactly the add-ons the server grants", () => {
    // A key only on the server is a checkbox in Admin → Guests that opens no
    // tab; a key only here is a tab the server will 403. Change them together.
    expect(Object.keys(GUEST_FEATURE_TABS).sort()).toEqual([...GUEST_FEATURE_KEYS].sort());
  });
});

describe("guestTabsFor", () => {
  it("is the base set for a guest with no add-ons", () => {
    expect(guestTabsFor([])).toEqual(GUEST_BASE_TABS);
    expect(guestTabsFor(null)).toEqual(GUEST_BASE_TABS);
  });

  it("adds Industry and the Build Calculator for the Industry add-on", () => {
    expect(guestTabsFor(["industry"])).toEqual([...GUEST_BASE_TABS, "industry", "build"]);
  });

  it("ignores keys it does not know", () => {
    expect(guestTabsFor(["admin", "srp"])).toEqual(GUEST_BASE_TABS);
  });

  it("never offers a corp-internal tab", () => {
    for (const t of ["srp", "killboard", "thera", "jump", "inventory", "finances", "forum", "admin"]) {
      expect(guestTabsFor(Object.keys(GUEST_FEATURE_TABS))).not.toContain(t);
    }
  });
});

describe("filterTabOptions", () => {
  const OPTIONS = [
    { value: "appraise", label: "Appraise" },
    { value: "srp", label: "SRP" },
    { type: "group", label: "Navigation", children: [
      { value: "map", label: "Map" }, { value: "thera", label: "Thera" },
    ] },
    { type: "group", label: "Corp", children: [{ value: "forum", label: "Forum" }] },
    { value: "industry", label: "Industry" },
  ];

  it("keeps allowed tabs, trims groups and drops empty ones", () => {
    const got = filterTabOptions(OPTIONS, ["appraise", "map"]);
    expect(got).toEqual([
      { value: "appraise", label: "Appraise" },
      { type: "group", label: "Navigation", children: [{ value: "map", label: "Map" }] },
    ]);
  });

  it("shows Industry only when it is allowed", () => {
    expect(filterTabOptions(OPTIONS, guestTabsFor([])).some((o) => o.value === "industry")).toBe(false);
    expect(filterTabOptions(OPTIONS, guestTabsFor(["industry"])).some((o) => o.value === "industry")).toBe(true);
  });
});

describe("hasGuestFeature", () => {
  it("is true only for a held, known add-on", () => {
    expect(hasGuestFeature(["industry"], "industry")).toBe(true);
    expect(hasGuestFeature([], "industry")).toBe(false);
    expect(hasGuestFeature(["bogus"], "bogus")).toBe(false);
    expect(hasGuestFeature(null, "industry")).toBe(false);
  });
});

describe("guestTabsSentence", () => {
  it("names every base tab by its menu label, in order — Hunt once for both its pages", () => {
    expect(guestTabsSentence()).toBe("Appraise, LP Store, Hunt, Warzone and Map");
    const labels = tabEntries(TAB_OPTIONS);
    for (const t of GUEST_BASE_TABS) expect(guestTabsSentence()).toContain(labels.find((o) => o.value === barValue(t)).label);
  });
  it("reads naturally for one or two", () => {
    expect(guestTabsSentence(["map"])).toBe("Map");
    expect(guestTabsSentence(["map", "lp"])).toBe("Map and LP Store");
    expect(guestTabsSentence([])).toBe("");
  });
});
