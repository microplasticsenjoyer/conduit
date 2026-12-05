import { describe, it, expect } from "vitest";
import {
  pickerSince, killOffFleet, monthStartMs, monthEndMs, monthInputValue, filableLosses,
  killIdFromInput, previewFromPicker,
} from "./srpPicker.js";
import { parseKillId } from "../../functions/api/srp/_kill.js";

describe("pickerSince", () => {
  it("starts at the month start for a fleet dated mid-month", () => {
    const now = Date.parse("2026-09-20T12:00:00Z");
    expect(pickerSince("2026-09-15T20:00:00Z", now)).toBe("2026-09-01T00:00:00.000Z");
  });
  it("keeps two days of slack when the fleet is dated the 1st", () => {
    const now = Date.parse("2026-09-01T18:00:00Z");
    expect(pickerSince("2026-09-01T18:00:00Z", now)).toBe("2026-08-18T18:00:00.000Z");
  });
  it("never asks for less than the last two weeks", () => {
    // The reported bug: September's entry created on Aug 31 asked for losses
    // since Aug 30 and listed nothing, while an older fleet listed plenty.
    const now = Date.parse("2026-09-02T12:00:00Z");
    expect(pickerSince("2026-09-01T06:07:00Z", now)).toBe("2026-08-19T12:00:00.000Z");
  });
  it("still reaches back past the fortnight for an older fleet", () => {
    const now = Date.parse("2026-09-02T12:00:00Z");
    expect(pickerSince("2026-06-30T20:00:00Z", now)).toBe("2026-06-01T00:00:00.000Z");
  });
  it("falls back to two weeks back with no fleet date", () => {
    const now = Date.parse("2026-09-02T12:00:00Z");
    expect(pickerSince(null, now)).toBe("2026-08-19T12:00:00.000Z");
    expect(pickerSince("garbage", now)).toBe("2026-08-19T12:00:00.000Z");
  });
  it("starts a month fleet exactly at its month, with no op slack", () => {
    const now = Date.parse("2026-09-25T12:00:00Z");
    expect(pickerSince("2026-09-01T00:00:00Z", now, { coversMonth: true }))
      .toBe("2026-09-01T00:00:00.000Z");
  });
  it("keeps the fortnight floor for a month fleet early in its month", () => {
    const now = Date.parse("2026-09-03T12:00:00Z");
    expect(pickerSince("2026-09-01T00:00:00Z", now, { coversMonth: true }))
      .toBe("2026-08-20T12:00:00.000Z");
  });
});

describe("filableLosses", () => {
  const rows = [
    { killId: 1, claimed: null },
    { killId: 2, claimed: { fleetName: "August SRP", status: "approved" } },
    { killId: 3 },
  ];
  it("drops losses already filed for SRP", () => {
    expect(filableLosses(rows).map((l) => l.killId)).toEqual([1, 3]);
  });
  it("handles the not-yet-loaded state", () => {
    expect(filableLosses(null)).toEqual([]);
    expect(filableLosses(undefined)).toEqual([]);
  });
});

describe("killOffFleet", () => {
  const fleet = "2026-09-15T20:00:00Z";
  it("accepts any kill in the fleet's month", () => {
    expect(killOffFleet("2026-09-02T03:00:00Z", fleet)).toBe(false);
    expect(killOffFleet("2026-09-30T23:59:00Z", fleet)).toBe(false);
  });
  it("accepts a kill within the gap even across a month boundary", () => {
    expect(killOffFleet("2026-08-31T23:00:00Z", "2026-09-01T02:00:00Z")).toBe(false);
  });
  it("flags a kill from another month outside the gap", () => {
    expect(killOffFleet("2026-08-10T20:00:00Z", fleet)).toBe(true);
    expect(killOffFleet("2026-10-02T20:00:00Z", fleet)).toBe(true);
  });
  it("never warns on unparseable input", () => {
    expect(killOffFleet(null, fleet)).toBe(false);
    expect(killOffFleet("2026-09-02T03:00:00Z", undefined)).toBe(false);
  });

  describe("on a month fleet", () => {
    const month = "2026-09-01T00:00:00Z";
    const opts = { coversMonth: true };
    it("accepts the whole month, edges included", () => {
      expect(killOffFleet("2026-09-01T00:00:00Z", month, opts)).toBe(false);
      expect(killOffFleet("2026-09-30T23:59:59Z", month, opts)).toBe(false);
    });
    it("flags anything outside it, with no 48h grace", () => {
      expect(killOffFleet("2026-08-31T23:00:00Z", month, opts)).toBe(true);
      expect(killOffFleet("2026-10-01T00:00:01Z", month, opts)).toBe(true);
    });
  });
});

describe("month boundaries", () => {
  it("monthStartMs is UTC", () => {
    expect(new Date(monthStartMs("2026-09-15T23:59:59Z")).toISOString()).toBe("2026-09-01T00:00:00.000Z");
  });
  it("monthEndMs is the next month's start, rolling the year", () => {
    expect(new Date(monthEndMs("2026-09-15T23:59:59Z")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(new Date(monthEndMs("2026-12-02T00:00:00Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
  it("monthInputValue is the YYYY-MM an <input type=month> takes", () => {
    expect(monthInputValue("2026-09-01T00:00:00Z")).toBe("2026-09");
    expect(monthInputValue("nope")).toBe("");
  });
});

describe("killIdFromInput", () => {
  // A real MIRROR test (0.110.1): the preview must fire for exactly what the
  // submit accepts, so the client copy is checked against the server's
  // parseKillId itself rather than against literals that would keep passing if
  // the server's pattern changed.
  it("agrees with the server's parseKillId on every input", () => {
    const inputs = [
      "https://zkillboard.com/kill/12345678/", "zkillboard.com/kill/42", "  https://zkillboard.com/kill/7  ",
      "HTTPS://ZKILLBOARD.COM/KILL/9/", "https://evil.example/kill/1", "https://zkillboard.com/character/1/",
      "/kill/0/", "/kill/-5/", "/kill/abc/", "", null, undefined, 12345,
      "https://zkillboard.com/kill/99999999999999999999/", "kill/5", "https://zkillboard.com/kill/3/kill/4/",
    ];
    for (const input of inputs) expect(killIdFromInput(input), String(input)).toBe(parseKillId(input));
  });

  it("matches what the server's parseKillId accepts", () => {
    expect(killIdFromInput("https://zkillboard.com/kill/12345678/")).toBe(12345678);
    expect(killIdFromInput("zkillboard.com/kill/42")).toBe(42);
    expect(killIdFromInput("https://zkillboard.com/character/1/")).toBeNull();
    expect(killIdFromInput("")).toBeNull();
    expect(killIdFromInput("https://zkillboard.com/kill/99999999999999999999/")).toBeNull();
  });
});

describe("previewFromPicker", () => {
  const rows = [
    { killId: 7, shipName: "Vexor", fittedValue: 12_500_000, killTime: "2026-09-01T00:00:00Z" },
    { killId: 8, shipName: "Rifter", fittedValue: null, killTime: "2026-09-02T00:00:00Z" },
  ];

  it("previews a picked loss from the row it came from, value and all", () => {
    // The picker and the submit's fast path read the same store, so this is
    // the value that will be recorded — no request needed.
    expect(previewFromPicker(rows, 7)).toEqual({
      killId: 7, shipName: "Vexor", lossValue: 12_500_000, killTime: "2026-09-01T00:00:00Z",
    });
  });

  it("keeps an unknown value unknown rather than calling it zero", () => {
    expect(previewFromPicker(rows, 8).lossValue).toBeNull();
  });

  it("returns null for a kill the picker doesn't hold", () => {
    expect(previewFromPicker(rows, 9)).toBeNull();
    expect(previewFromPicker(null, 7)).toBeNull();
  });
});
