import { describe, it, expect } from "vitest";
import { directorLine } from "./adminHealthLogic.js";

describe("directorLine", () => {
  it("says nothing for a server that does not report it", () => {
    expect(directorLine(undefined)).toBeNull();
    expect(directorLine(null)).toBeNull();
  });
  it("names what is missing when no authorization is stored", () => {
    const l = directorLine({ configured: false });
    expect(l.tone).toBe("dim");
    expect(l.text).toMatch(/not set up/);
  });
  it("shows the note, in the error tone, when one is stored", () => {
    const l = directorLine({ configured: true, characterName: "Dir Ector", lastError: "refresh: EVE token refresh failed (400)" });
    expect(l.tone).toBe("bad");
    expect(l.text).toContain("Dir Ector");
    expect(l.text).toContain("refresh failed (400)");
  });
  it("says it is working otherwise", () => {
    expect(directorLine({ configured: true, characterName: "Dir Ector", lastError: null }))
      .toEqual({ tone: "ok", text: "Director authorization: Dir Ector — working." });
  });
});
