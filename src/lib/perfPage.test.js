import { describe, it, expect } from "vitest";
import { pageSettledAt, PAGE_QUIET_MS } from "./perf.js";

// "Until its data shows" (0.164.0): rendered, no calls in flight, and quiet.
describe("pageSettledAt", () => {
  const p = (o) => ({ tab: "home", start: 0, renderedAt: 100, lastEnd: null, inflight: 0, ...o });

  it("waits for the first paint", () => {
    expect(pageSettledAt(p({ renderedAt: null }), 5000)).toBeNull();
  });
  it("settles at the paint for a page with no calls", () => {
    expect(pageSettledAt(p(), 100 + PAGE_QUIET_MS)).toBe(100);
  });
  it("waits while a call is in flight, then settles at the last answer", () => {
    expect(pageSettledAt(p({ inflight: 1, lastEnd: 400 }), 5000)).toBeNull();
    expect(pageSettledAt(p({ lastEnd: 1400 }), 1400 + PAGE_QUIET_MS - 1)).toBeNull();
    expect(pageSettledAt(p({ lastEnd: 1400 }), 1400 + PAGE_QUIET_MS)).toBe(1400);
  });
});
