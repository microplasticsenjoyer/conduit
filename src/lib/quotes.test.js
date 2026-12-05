import { describe, it, expect } from "vitest";
import { QUOTES, pickRandomQuote } from "./quotes";

describe("pickRandomQuote", () => {
  it("returns null for an empty list", () => {
    expect(pickRandomQuote([])).toBeNull();
  });

  it("returns null for a non-array", () => {
    expect(pickRandomQuote(null)).toBeNull();
    expect(pickRandomQuote(undefined, () => 0)).not.toBeNull(); // falls back to QUOTES
  });

  it("picks deterministically based on the injected rng", () => {
    const list = [{ text: "a" }, { text: "b" }, { text: "c" }];
    expect(pickRandomQuote(list, () => 0)).toBe(list[0]);
    expect(pickRandomQuote(list, () => 0.5)).toBe(list[1]);
    // rng is in [0, 1); 0.999… maps to the last index, never out of bounds.
    expect(pickRandomQuote(list, () => 0.999999)).toBe(list[2]);
  });

  it("only ever returns an in-range member of the list", () => {
    const list = [{ text: "a" }, { text: "b" }];
    for (let i = 0; i < 50; i++) {
      expect(list).toContain(pickRandomQuote(list));
    }
  });

  it("defaults to the bundled QUOTES list", () => {
    expect(QUOTES).toContain(pickRandomQuote(undefined, () => 0));
  });

  it("ships a non-empty seed list of well-formed quotes", () => {
    expect(QUOTES.length).toBeGreaterThan(0);
    for (const q of QUOTES) {
      expect(typeof q.text).toBe("string");
      expect(q.text.length).toBeGreaterThan(0);
    }
  });
});
