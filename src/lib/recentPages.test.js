import { describe, it, expect } from "vitest";
import { pushRecent, normalizeRecent, recentChips, isRecentable, readRecent, writeRecent, RECENT_KEY } from "./recentPages.js";

describe("recentPages", () => {
  it("moves the opened page to the front, deduped", () => {
    expect(pushRecent(["srp", "hunter", "appraise"], "hunter")).toEqual(["hunter", "srp", "appraise"]);
  });
  it("never records Home, the chip pages or the private desk", () => {
    for (const t of ["home", "about", "profile"]) {
      expect(isRecentable(t)).toBe(false);
      expect(pushRecent(["srp"], t)).toEqual(["srp"]);
    }
  });
  it("drops unknown values a stale or tampered list carries", () => {
    expect(normalizeRecent(["srp", "nope", 3, "srp", "thera"])).toEqual(["srp", "thera"]);
    expect(normalizeRecent("srp")).toEqual([]);
  });
  it("caps what it keeps", () => {
    let l = [];
    for (const t of ["appraise", "lp", "build", "inventory", "fleets", "srp", "hunter", "killboard"]) l = pushRecent(l, t);
    expect(l).toHaveLength(6);
    expect(l[0]).toBe("killboard");
  });
  it("labels chips with the page and its menu; inner pages name their own tab", () => {
    expect(recentChips(["hunter", "pvp", "thera"])).toEqual([
      { value: "hunter", label: expect.any(String), group: "PvP" },
      { value: "pvp", label: "Fights", group: "PvP" },
      { value: "thera", label: "Thera", group: "Navigation" },
    ]);
  });
  it("round-trips through storage and survives junk", () => {
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    writeRecent(["srp", "home", "hunter"], storage);
    expect(readRecent(storage)).toEqual(["srp", "hunter"]);
    mem.set(RECENT_KEY, "{not json");
    expect(readRecent(storage)).toEqual([]);
  });
});
