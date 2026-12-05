import { describe, it, expect } from "vitest";
import {
  buildLossCsv, lossToCsvRow, LOSS_CSV_HEADER,
  lossMatchesSearch, compareLosses,
} from "./srpLosses.js";

const sample = [
  {
    characterName: "Bob", shipName: "Rifter", killTime: "2026-06-01T12:00:00Z",
    lossValue: 12345678.9, paymentAmount: 8000000, status: "approved",
    decidedBy: "FC One", decidedAt: "2026-06-02T00:00:00Z", paidAt: null,
    notes: "primary", zkillUrl: "https://zkillboard.com/kill/1/",
  },
  {
    characterName: "Al, Jr", shipName: "Punisher", killTime: "2026-06-03T12:00:00Z",
    lossValue: 5000000, paymentAmount: null, status: "pending",
    notes: 'had a "comma"', zkillUrl: "https://zkillboard.com/kill/2/",
  },
];

describe("buildLossCsv", () => {
  it("emits a header row matching LOSS_CSV_HEADER", () => {
    const lines = buildLossCsv(sample).split("\n");
    expect(lines[0]).toBe(LOSS_CSV_HEADER.join(","));
    expect(lines).toHaveLength(3);
  });

  // By header name, not position, so adding a column doesn't rewrite the test.
  const col = (name) => LOSS_CSV_HEADER.indexOf(name);

  it("rounds loss value and only emits payment for approved losses", () => {
    expect(lossToCsvRow(sample[0])[col("Loss Value")]).toBe(12345679);
    expect(lossToCsvRow(sample[0])[col("Payment")]).toBe(8000000);
    expect(lossToCsvRow(sample[1])[col("Payment")]).toBe(""); // pending -> no payment
  });

  it("names the main an alt's loss belongs to, and leaves it blank otherwise", () => {
    expect(col("Main")).toBe(col("Character") + 1);
    expect(lossToCsvRow({ ...sample[0], mainCharacterName: "Real Main" })[col("Main")]).toBe("Real Main");
    expect(lossToCsvRow(sample[0])[col("Main")]).toBe("");
  });

  it("escapes commas and quotes per RFC-4180", () => {
    const csv = buildLossCsv(sample);
    expect(csv).toContain('"Al, Jr"');
    expect(csv).toContain('"had a ""comma"""');
  });

  it("handles an empty list as header-only", () => {
    expect(buildLossCsv([])).toBe(LOSS_CSV_HEADER.join(","));
    expect(buildLossCsv(undefined)).toBe(LOSS_CSV_HEADER.join(","));
  });
});

describe("lossMatchesSearch", () => {
  it("matches across name, ship, and notes case-insensitively", () => {
    expect(lossMatchesSearch(sample[0], "rifter")).toBe(true);
    expect(lossMatchesSearch(sample[0], "PRIMARY")).toBe(true);
    expect(lossMatchesSearch(sample[0], "bob")).toBe(true);
    expect(lossMatchesSearch(sample[0], "punisher")).toBe(false);
  });
  it("finds an alt's loss by its main's name", () => {
    const alt = { ...sample[0], characterName: "Jita Alt", mainCharacterName: "Real Main" };
    expect(lossMatchesSearch(alt, "real main")).toBe(true);
    expect(lossMatchesSearch(sample[0], "real main")).toBe(false);
  });
  it("matches everything on an empty query", () => {
    expect(lossMatchesSearch(sample[1], "  ")).toBe(true);
  });
});

describe("compareLosses", () => {
  it("sorts numbers by magnitude with dir", () => {
    expect(compareLosses(sample[0], sample[1], "lossValue", "desc")).toBeLessThan(0);
    expect(compareLosses(sample[0], sample[1], "lossValue", "asc")).toBeGreaterThan(0);
  });
  it("sorts strings alphabetically", () => {
    // "al, jr" < "bob"
    expect(compareLosses(sample[1], sample[0], "characterName", "asc")).toBeLessThan(0);
  });
  it("pushes nullish values last regardless of dir", () => {
    const withNull = { characterName: null };
    expect(compareLosses(withNull, sample[0], "characterName", "asc")).toBe(1);
    expect(compareLosses(sample[0], withNull, "characterName", "desc")).toBe(-1);
  });
});
