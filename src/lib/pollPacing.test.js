import { describe, it, expect } from "vitest";
import { DOZE_MS, MAX_BACKOFF_MS, DOZE_AFTER_MS, DORMANT_AFTER_MS, ACTIVITY_EVENTS } from "./pollPacing.js";

// The pacing is what keeps a polling tab inside the free-plan request budget,
// so it is asserted rather than eyeballed.
describe("poll pacing", () => {
  it("dozes after a few quiet minutes and stops after half an hour", () => {
    expect(DOZE_AFTER_MS).toBe(3 * 60 * 1000);
    expect(DORMANT_AFTER_MS).toBe(30 * 60 * 1000);
    expect(DOZE_AFTER_MS).toBeLessThan(DORMANT_AFTER_MS);
  });

  it("dozes at a minute and never backs off past one", () => {
    expect(DOZE_MS).toBe(60000);
    expect(MAX_BACKOFF_MS).toBe(60000);
  });

  it("does not count mousemove as use", () => {
    expect(ACTIVITY_EVENTS).not.toContain("mousemove");
    expect(ACTIVITY_EVENTS).toContain("pointerdown");
    expect(ACTIVITY_EVENTS).toContain("keydown");
  });
});
