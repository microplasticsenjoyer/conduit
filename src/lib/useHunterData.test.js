import { describe, it, expect } from "vitest";
import { hunterQuery, hunterUrl } from "./useHunterData.js";

describe("hunterQuery", () => {
  it("asks by system ID when it has one (a tracked pilot), else by name", () => {
    expect(hunterQuery({ sysId: 30004622, sys: "Jita" }, 5)).toBe("sysId=30004622&radius=5");
    expect(hunterQuery({ sys: "D-Q04X" }, 3)).toBe("sys=D-Q04X&radius=3");
  });

  it("asks nothing without a system", () => {
    expect(hunterQuery(null, 5)).toBeNull();
    expect(hunterQuery({}, 5)).toBeNull();
  });
});

describe("hunterUrl", () => {
  it("reads a region from the region endpoint, encoded", () => {
    expect(hunterUrl({ region: "The Forge" }, 5)).toBe("/api/hunter/region?region=The%20Forge");
    expect(hunterUrl({ region: " D-Q04X " }, 5)).toBe("/api/hunter/region?region=D-Q04X");
  });

  it("never asks the region endpoint with a blank region — that answers the picker list instead", () => {
    expect(hunterUrl({ region: "" }, 5)).toBeNull();
    expect(hunterUrl({ region: "   " }, 5)).toBeNull();
  });

  it("reads a system's radius from nearby, and nothing without a target", () => {
    expect(hunterUrl({ sys: "D-Q04X" }, 3)).toBe("/api/hunter/nearby?sys=D-Q04X&radius=3");
    expect(hunterUrl({ sysId: 30004622 }, 5)).toBe("/api/hunter/nearby?sysId=30004622&radius=5");
    expect(hunterUrl(null, 5)).toBeNull();
  });
});
