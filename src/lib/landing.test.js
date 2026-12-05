import { describe, it, expect } from "vitest";
import { tabFromParams, initialTab, appraiseUrl, resolveTabRequest } from "./landing.js";
import { TAB_OPTIONS, tabValues, innerPageValues } from "./navMenus.js";

const VALID = ["lp", "inventory", "killboard", "finances", "profile", "admin", "about"];
const at = (search) => tabFromParams(new URLSearchParams(search), VALID);

describe("tabFromParams", () => {
  it("opens the landing page for a URL with no tab", () => {
    expect(at("")).toBe("home");
    expect(at("?utm=x")).toBe("home");
  });

  it("opens Appraise only when it is named, or for a shared appraisal", () => {
    expect(at("?tab=appraise")).toBe("appraise");
    expect(at("?a=k7mx2q")).toBe("appraise");
    // A shared appraisal wins over any tab on the same URL.
    expect(at("?tab=lp&a=k7mx2q")).toBe("appraise");
  });

  it("opens a named page, and falls back to the landing page for an unknown one", () => {
    expect(at("?tab=lp")).toBe("lp");
    expect(at("?returnTab=killboard")).toBe("killboard");
    expect(at("?tab=nonsense")).toBe("home");
    // "home" is never spelled in a URL, but naming it lands there all the same.
    expect(at("?tab=home")).toBe("home");
  });

  it("keeps the legacy tab names working", () => {
    expect(at("?tab=fund")).toBe("finances");
    expect(at("?tab=projects")).toBe("finances");
    expect(at("?tab=corpstats")).toBe("killboard");
  });

  it("sends a link to the retired Chain page to the landing page", () => {
    // Against the real bar, so a page re-added under the old value would fail here.
    const real = (q) => tabFromParams(new URLSearchParams(q), [...tabValues(TAB_OPTIONS), ...innerPageValues()]);
    expect(real("?tab=wh")).toBe("home");
    expect(real("?tab=wh&map=abc&whsys=31000005")).toBe("home");
    // Thera is an inner tab of Routes since 0.151.0 — still its own page.
    expect(real("?tab=thera")).toBe("thera");
    expect(real("?tab=route")).toBe("route");
  });
});

describe("initialTab", () => {
  it("surfaces Profile on the Discord callback", () => {
    expect(initialTab({ pathname: "/discord/callback", search: "?code=x" }, VALID)).toBe("profile");
  });

  it("starts a plain login on the landing page, not on the callback's Doctrines", () => {
    expect(initialTab({ pathname: "/", search: "?tab=inventory&sso=callback&code=x&state=y" }, VALID)).toBe("home");
  });

  it("otherwise reads the URL", () => {
    expect(initialTab({ pathname: "/", search: "?tab=inventory" }, VALID)).toBe("inventory");
    expect(initialTab({ pathname: "/", search: "" }, VALID)).toBe("home");
  });
});

describe("appraiseUrl / resolveTabRequest", () => {
  it("names Appraise for a member and keeps the bare path for a guest", () => {
    expect(appraiseUrl(true, "/")).toBe("/?tab=appraise");
    expect(appraiseUrl(false, "/")).toBe("/");
  });

  it("gives a non-member Appraise when they ask for Home", () => {
    expect(resolveTabRequest("home", false)).toBe("appraise");
    expect(resolveTabRequest("home", true)).toBe("home");
    expect(resolveTabRequest("lp", false)).toBe("lp");
  });
});
