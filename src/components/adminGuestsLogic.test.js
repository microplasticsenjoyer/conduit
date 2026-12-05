import { describe, it, expect } from "vitest";
import { guestRowStatus, sortGuestRows, roleIsMissing, EXPIRING_SOON_MS } from "./adminGuestsLogic.js";

const now = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const g = (name, offsetMs) => ({ characterName: name, accessUntil: new Date(now + offsetMs).toISOString() });

describe("guestRowStatus", () => {
  it("is active with the time left when the end is far off", () => {
    expect(guestRowStatus(g("a", 20 * DAY + 1000), now)).toEqual({ kind: "active", label: "active", detail: "20 days left" });
  });
  it("flags a grant inside the last few days", () => {
    expect(guestRowStatus(g("a", EXPIRING_SOON_MS), now).kind).toBe("expiring");
    expect(guestRowStatus(g("a", EXPIRING_SOON_MS + 1), now).kind).toBe("active");
    expect(guestRowStatus(g("a", 1000), now).detail).toBe("less than a day left");
  });
  it("goes by the clock, not a stale active flag", () => {
    expect(guestRowStatus({ ...g("a", -1000), active: true }, now).kind).toBe("expired");
  });
  it("calls an unreadable expiry unknown, never expired", () => {
    expect(guestRowStatus({ accessUntil: null }, now).kind).toBe("unknown");
    expect(guestRowStatus({ accessUntil: "garbage" }, now).kind).toBe("unknown");
  });
});

describe("sortGuestRows", () => {
  it("puts live grants first, soonest to end on top, then the most recently lapsed", () => {
    const rows = [g("long", 30 * DAY), g("old", -30 * DAY), g("soon", DAY), g("recent", -DAY)];
    expect(sortGuestRows(rows, now).map((r) => r.characterName)).toEqual(["soon", "long", "recent", "old"]);
  });
  it("does not mutate its input and survives null", () => {
    const rows = [g("b", 2 * DAY), g("a", DAY)];
    sortGuestRows(rows, now);
    expect(rows[0].characterName).toBe("b");
    expect(sortGuestRows(null, now)).toEqual([]);
  });
});

describe("roleIsMissing", () => {
  const roles = [{ id: "1", name: "Member" }];
  it("flags a mapped role that is not on the server", () => {
    expect(roleIsMissing("2", roles)).toBe(true);
    expect(roleIsMissing("1", roles)).toBe(false);
    expect(roleIsMissing(1, roles)).toBe(false);
  });
  it("flags nothing when the role list did not load — unknown is not missing", () => {
    expect(roleIsMissing("2", [])).toBe(false);
    expect(roleIsMissing("2", undefined)).toBe(false);
  });
});
