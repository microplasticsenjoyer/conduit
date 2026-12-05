import { describe, it, expect } from "vitest";
import { tokenHasScope, waypointUrl, describeWaypointFailure, parseJwtPayload, WAYPOINT_SCOPE } from "./esiUi.js";

function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64({ alg: "none" })}.${b64(payload)}.sig`;
}

describe("tokenHasScope", () => {
  it("reads an array scp", () => {
    expect(tokenHasScope(fakeJwt({ scp: ["a", WAYPOINT_SCOPE] }), WAYPOINT_SCOPE)).toBe(true);
    expect(tokenHasScope(fakeJwt({ scp: ["a"] }), WAYPOINT_SCOPE)).toBe(false);
  });
  it("reads a single-string scp (EVE's shape for one scope)", () => {
    expect(tokenHasScope(fakeJwt({ scp: WAYPOINT_SCOPE }), WAYPOINT_SCOPE)).toBe(true);
    expect(tokenHasScope(fakeJwt({ scp: "other" }), WAYPOINT_SCOPE)).toBe(false);
  });
  it("is false for garbage", () => {
    expect(tokenHasScope("not.a.jwt", WAYPOINT_SCOPE)).toBe(false);
    expect(tokenHasScope(null, WAYPOINT_SCOPE)).toBe(false);
    expect(parseJwtPayload("x")).toBeNull();
  });
});

describe("waypointUrl", () => {
  it("sets a destination by default (clear others, not at beginning)", () => {
    const u = new URL(waypointUrl(30002187));
    expect(u.pathname).toBe("/latest/ui/autopilot/waypoint/");
    expect(u.searchParams.get("destination_id")).toBe("30002187");
    expect(u.searchParams.get("clear_other_waypoints")).toBe("true");
    expect(u.searchParams.get("add_to_beginning")).toBe("false");
  });
  it("adds a waypoint without clearing", () => {
    const u = new URL(waypointUrl(30002187, { clearOthers: false, addToBeginning: true }));
    expect(u.searchParams.get("clear_other_waypoints")).toBe("false");
    expect(u.searchParams.get("add_to_beginning")).toBe("true");
  });
  it("rejects a bad id", () => {
    expect(() => waypointUrl("abc")).toThrow();
    expect(() => waypointUrl(0)).toThrow();
  });
});

describe("describeWaypointFailure", () => {
  it("maps the statuses a member can act on", () => {
    expect(describeWaypointFailure(403)).toMatch(/log out and back in/);
    expect(describeWaypointFailure(420)).toMatch(/rate limit/);
    expect(describeWaypointFailure(503)).toMatch(/ESI is having trouble/);
    expect(describeWaypointFailure(400)).toMatch(/game client running/);
  });
});
