import { describe, it, expect } from "vitest";
import { readSrpNav, srpNavParams, srpSection } from "./srpNav.js";

describe("readSrpNav", () => {
  it("defaults to the fleet list", () => {
    expect(readSrpNav("?tab=srp")).toEqual({ view: "list", fleetId: null });
    expect(readSrpNav("")).toEqual({ view: "list", fleetId: null });
  });
  it("opens a fleet, My SRP and the Roundup", () => {
    expect(readSrpNav("?tab=srp&fleet=abc123")).toEqual({ view: "detail", fleetId: "abc123" });
    expect(readSrpNav("?tab=srp&view=mine")).toEqual({ view: "mine", fleetId: null });
    expect(readSrpNav("?tab=srp&view=roundup")).toEqual({ view: "roundup", fleetId: null });
  });
  it("lets a fleet win over a view", () => {
    expect(readSrpNav("?tab=srp&view=mine&fleet=x").view).toBe("detail");
  });
  it("honors returnTab after an SSO round trip", () => {
    expect(readSrpNav("?returnTab=srp&view=mine").view).toBe("mine");
  });
  it("ignores SRP params on another tab and unknown views", () => {
    expect(readSrpNav("?tab=hunter&fleet=abc").view).toBe("list");
    expect(readSrpNav("?tab=srp&view=create").view).toBe("list");
  });
});

describe("srpNavParams", () => {
  it("names every SRP key so the previous view's param is cleared", () => {
    expect(srpNavParams({ view: "list" })).toEqual({ fleet: null, view: null });
    expect(srpNavParams({ view: "detail", fleetId: "abc" })).toEqual({ fleet: "abc", view: null });
    expect(srpNavParams({ view: "mine" })).toEqual({ fleet: null, view: "mine" });
    expect(srpNavParams({ view: "roundup" })).toEqual({ fleet: null, view: "roundup" });
  });
  it("keeps the create form out of the URL", () => {
    expect(srpNavParams({ view: "create" })).toEqual({ fleet: null, view: null });
  });
  it("round-trips through readSrpNav", () => {
    for (const nav of [{ view: "detail", fleetId: "q1w2e3" }, { view: "mine", fleetId: null }, { view: "roundup", fleetId: null }]) {
      const p = new URLSearchParams({ tab: "srp" });
      for (const [k, v] of Object.entries(srpNavParams(nav))) if (v) p.set(k, v);
      expect(readSrpNav(`?${p}`)).toEqual(nav);
    }
  });
});

describe("srpSection", () => {
  it("lights Fleets for a fleet or the create form", () => {
    expect(srpSection({ view: "detail" })).toBe("list");
    expect(srpSection({ view: "create" })).toBe("list");
    expect(srpSection({ view: "mine" })).toBe("mine");
    expect(srpSection({ view: "roundup" })).toBe("roundup");
  });
});
