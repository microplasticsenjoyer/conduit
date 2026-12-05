import { describe, it, expect } from "vitest";
import { pollDue } from "./visiblePoll.js";

describe("pollDue", () => {
  it("is due once a full interval has passed", () => {
    expect(pollDue(1000, 1000 + 299_999, 300_000)).toBe(false);
    expect(pollDue(1000, 1000 + 300_000, 300_000)).toBe(true);
  });
  it("is always due without a previous run", () => {
    expect(pollDue(null, 5, 300_000)).toBe(true);
    expect(pollDue(undefined, 5, 300_000)).toBe(true);
  });
});
