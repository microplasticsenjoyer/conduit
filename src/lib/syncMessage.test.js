import { describe, it, expect } from "vitest";
import { formatSyncResult, formatLinkResult } from "./syncMessage.js";

describe("formatSyncResult", () => {
  it("falls back to a generic success for a missing/odd result", () => {
    expect(formatSyncResult(null)).toEqual({ text: "Roles synced.", tone: "ok" });
    expect(formatSyncResult("nope").tone).toBe("ok");
  });

  it("reports a clean apply with add/remove counts", () => {
    const r = formatSyncResult({ skipped: false, added: ["a", "b"], removed: ["c"], errors: [] });
    expect(r.tone).toBe("ok");
    expect(r.text).toContain("+2 / -1");
  });

  it("treats a no-op apply as up to date", () => {
    const r = formatSyncResult({ skipped: false, added: [], removed: [], errors: [] });
    expect(r).toEqual({ text: "Already up to date — no role changes.", tone: "ok" });
  });

  it("warns (not success) when some role changes failed", () => {
    const r = formatSyncResult({ skipped: false, added: ["a"], removed: [], errors: ["403"] });
    expect(r.tone).toBe("warn");
    expect(r.text).toContain("1 issue");
    expect(r.text).toContain("+1 / -0");
  });

  it("pluralizes multiple issues", () => {
    const r = formatSyncResult({ skipped: false, added: [], removed: [], errors: ["a", "b"] });
    expect(r.text).toContain("2 issues");
  });

  it("explains the 'not in guild' skip", () => {
    const r = formatSyncResult({ skipped: true, reason: "not in guild" });
    expect(r.tone).toBe("warn");
    expect(r.text).toMatch(/can't find you/i);
  });

  it("maps the other skip reasons to warn", () => {
    expect(formatSyncResult({ skipped: true, reason: "discord lookup failed" }).tone).toBe("warn");
    expect(formatSyncResult({ skipped: true, reason: "no linked characters" }).text).toMatch(/Link your Discord/i);
  });

  it("treats 'already in sync' skip as an ok no-op", () => {
    const r = formatSyncResult({ skipped: true, reason: "already in sync" });
    expect(r.tone).toBe("ok");
  });

  it("handles an unknown skip reason gracefully", () => {
    const r = formatSyncResult({ skipped: true, reason: "mystery" });
    expect(r.tone).toBe("warn");
    expect(r.text).toContain("mystery");
  });

  // 0.108.1: the sync no longer aborts when titles can't be refreshed.
  it("appends a titles caveat and warns when the login lacks the titles scope", () => {
    const r = formatSyncResult({ skipped: false, added: ["a"], removed: [] }, { titlesWarning: "reauth" });
    expect(r.tone).toBe("warn");
    expect(r.text).toMatch(/Roles synced: \+1/);
    expect(r.text).toMatch(/titles permission/i);
  });

  it("says EVE didn't answer rather than blaming the login on an ESI failure", () => {
    const r = formatSyncResult({ skipped: true, reason: "already in sync" }, { titlesWarning: "esi" });
    expect(r.tone).toBe("warn");
    expect(r.text).toMatch(/EVE didn't answer/);
    expect(r.text).not.toMatch(/permission/);
  });

  it("is unchanged when there is no warning", () => {
    expect(formatSyncResult({ skipped: true, reason: "already in sync" }, {}))
      .toEqual(formatSyncResult({ skipped: true, reason: "already in sync" }));
  });
});

describe("nickname + link results (0.109.0)", () => {
  it("says the nickname a sync set", () => {
    const r = formatSyncResult({ skipped: false, added: [], removed: [], errors: [], nickname: "[CORP] Pilot" });
    expect(r.text).toMatch(/Nickname: \[CORP\] Pilot\./);
    expect(r.tone).toBe("ok");
  });

  it("warns, with the usual reasons, when Discord refused the nickname", () => {
    const r = formatSyncResult({ skipped: false, added: ["a"], removed: [], errors: [], nickname: "[CORP] P", nicknameError: "403" });
    expect(r.tone).toBe("warn");
    expect(r.text).toMatch(/wouldn't change your nickname/);
    expect(r.text).not.toMatch(/Nickname: \[CORP\]/);
  });

  it("does not report a nickname for a sync that never reached Discord", () => {
    expect(formatSyncResult({ skipped: true, reason: "not in guild", nickname: "x" }).text).not.toMatch(/Nickname/);
  });

  it("reports a sync that threw instead of calling it up to date", () => {
    // The link endpoint wraps a thrown sync as { error }. It used to read as
    // "Already up to date — no role changes".
    const r = formatSyncResult({ error: "boom" });
    expect(r.tone).toBe("warn");
    expect(r.text).toMatch(/didn't run: boom/);
    expect(r.text).not.toMatch(/up to date/);
  });

  it("leads the link message with who was linked, then what the first sync did", () => {
    const r = formatLinkResult({
      username: "pilotdude",
      sync: { skipped: false, added: ["a", "b"], removed: [], errors: [], nickname: "[CORP] Pilot" },
    });
    expect(r.text).toBe("Linked to pilotdude. Roles synced: +2 / -0. Nickname: [CORP] Pilot.");
    expect(r.tone).toBe("ok");
  });

  it("carries a warning through when the first sync couldn't find the member", () => {
    const r = formatLinkResult({ username: "p", sync: { skipped: true, reason: "not in guild" } });
    expect(r.tone).toBe("warn");
    expect(r.text).toMatch(/^Linked to p\. Couldn't sync/);
  });
});
