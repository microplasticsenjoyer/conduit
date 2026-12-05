import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  corpCheckDue, applyCorpCheck, adoptStoredSession,
  CORP_RECHECK_MEMBER_MS, CORP_RECHECK_NONMEMBER_MS,
} from "./eveAuth.js";

// Source-level, like worker/cron.test.js and the character sweep's shouldStamp
// guard: the claim is about what the hook RETURNS across renders, and plain
// Node (no jsdom) cannot render a hook twice to compare identities.
//
// Why it matters (0.108.1): two dozen components key a fetch on `[auth]`. When
// this hook returned a fresh object literal, every unrelated App re-render —
// opening the command palette, prefs hydrating, the admin check resolving —
// re-ran all of them; on Profile that was a new /api/profile each time, which
// is an ESI read, a DB write and a Discord API call.
const src = readFileSync(new URL("./eveAuth.js", import.meta.url), "utf8");
const hook = src.slice(src.indexOf("export function useEveAuth"));

describe("useEveAuth", () => {
  it("returns a memoised object, not a fresh literal per render", () => {
    expect(hook).toMatch(/return useMemo\(\(\) => \(\{/);
    expect(hook).not.toMatch(/\n {2}return \{\n/);
  });

  it("lists every returned field as a memo dependency", () => {
    // A field missing from the deps would be served stale — the opposite bug.
    const body = hook.slice(hook.indexOf("return useMemo"));
    const fields = [...body.slice(0, body.indexOf("}), [")).matchAll(/^\s{4}(\w+),?$/gm)].map((m) => m[1]);
    const deps = body.slice(body.indexOf("}), [") + 5, body.indexOf("]);"));
    expect(fields.length).toBeGreaterThan(10);
    for (const f of fields) expect(deps).toMatch(new RegExp(`\\b${f}\\b`));
  });
});

describe("corpCheckDue", () => {
  const now = 1_800_000_000_000;
  it("is due with no stamp, a malformed stamp or another character's stamp", () => {
    expect(corpCheckDue(null, "1", true, now)).toBe(true);
    expect(corpCheckDue({ characterId: "1" }, "1", true, now)).toBe(true);
    expect(corpCheckDue({ characterId: "2", at: now }, "1", true, now)).toBe(true);
  });
  it("is never due without a session", () => {
    expect(corpCheckDue(null, null, false, now)).toBe(false);
  });
  it("throttles a member to the long interval", () => {
    const at = now - CORP_RECHECK_MEMBER_MS + 1;
    expect(corpCheckDue({ characterId: 1, at }, "1", true, now)).toBe(false);
    expect(corpCheckDue({ characterId: 1, at: at - 1 }, "1", true, now)).toBe(true);
  });
  it("re-checks a non-member sooner — they are the one waiting to be let in", () => {
    const at = now - CORP_RECHECK_NONMEMBER_MS;
    expect(corpCheckDue({ characterId: "1", at }, "1", false, now)).toBe(true);
    expect(corpCheckDue({ characterId: "1", at }, "1", true, now)).toBe(false);
    expect(corpCheckDue({ characterId: "1", at: at + 1 }, "1", false, now)).toBe(false);
  });
  it("ignores a stamp from the future", () => {
    expect(corpCheckDue({ characterId: "1", at: now + 5000 }, "1", true, now)).toBe(true);
  });
});

describe("applyCorpCheck", () => {
  const auth = { characterId: "1", corporationId: 100, refreshToken: "r", scopeTier: "member" };
  it("returns null when the corp is unchanged, so auth keeps its identity", () => {
    expect(applyCorpCheck(auth, "1", 100)).toBeNull();
  });
  it("applies a changed corp and keeps the rest of the session", () => {
    expect(applyCorpCheck(auth, 1, 200)).toEqual({ ...auth, corporationId: 200 });
  });
  it("never touches a missing session or another character's", () => {
    expect(applyCorpCheck(null, "1", 200)).toBeNull();
    expect(applyCorpCheck(auth, "2", 200)).toBeNull();
  });
  it("ignores an unusable reading rather than storing it", () => {
    for (const bad of [undefined, null, 0, "200", NaN]) {
      expect(applyCorpCheck(auth, "1", bad)).toBeNull();
    }
  });
});

describe("adoptStoredSession — another tab changed the stored session", () => {
  const a = { characterId: "1", corporationId: 100, scopeTier: "member", accessToken: "t1", refreshToken: "r1" };
  it("keeps this tab's object when only the tokens rotated", () => {
    const rotated = { ...a, accessToken: "t2", refreshToken: "r2" };
    expect(adoptStoredSession(a, rotated)).toBe(a);
  });
  it("follows a logout", () => {
    expect(adoptStoredSession(a, null)).toBeNull();
  });
  it("stays null — same value, no re-render — when both are logged out", () => {
    expect(adoptStoredSession(null, null)).toBeNull();
  });
  it("follows a login made in another tab", () => {
    expect(adoptStoredSession(null, a)).toBe(a);
  });
  it("follows a switch to another character, a corp change and a tier change", () => {
    for (const change of [{ characterId: "2" }, { corporationId: 200 }, { scopeTier: "hunter" }]) {
      const stored = { ...a, ...change };
      expect(adoptStoredSession(a, stored)).toBe(stored);
    }
  });
  it("compares ids as text, so 1 and \"1\" are the same character", () => {
    expect(adoptStoredSession(a, { ...a, characterId: 1 })).toBe(a);
  });
});

describe("corp re-check wiring", () => {
  const fn = src.slice(src.indexOf("async function recheckCorp"), src.indexOf("// A valid access token for the *logged-in session*"));
  const start = hook.indexOf("const sessionCharacterId");
  const effect = hook.slice(start, hook.indexOf("// Other tabs."));
  it("reads ESI directly — never this site's API", () => {
    expect(fn).toMatch(/fetch\(`\$\{ESI_BASE\}\/characters\//);
    expect(fn).not.toMatch(/\/api\//);
    expect(fn).toMatch(/corpCheckDue\(/);
  });
  it("only sets state on a change, on load and on tab return", () => {
    expect(start).toBeGreaterThan(-1);
    expect(effect).toMatch(/if \(!next\) return;/);
    expect(effect).toMatch(/visibilitychange/);
    expect(effect).toMatch(/\[sessionCharacterId, corpId\]/);
  });
  it("a token refresh keeps a corp updated while it was in flight", () => {
    expect(src).toMatch(/const refreshed = \{\n\s+\.\.\.current,/);
  });
});

describe("cross-tab session handling", () => {
  it("listens for another tab's write and adopts it identity-safely", () => {
    const listener = hook.slice(hook.indexOf("// Other tabs."), hook.indexOf("// Coming back to a tab"));
    expect(listener).toMatch(/addEventListener\("storage"/);
    expect(listener).toMatch(/adoptStoredSession\(prev, read\("eveAuth"\)\)/);
  });
  it("a refresh another tab already won is not treated as the session ending", () => {
    const refresh = src.slice(src.indexOf("async function performRefresh"), src.indexOf("const refreshSession"));
    expect(refresh).toMatch(/latest\.refreshToken !== auth\.refreshToken/);
    expect(refresh).toMatch(/return latest;/);
    // ...including when the winner has not finished writing yet.
    expect(refresh).toMatch(/for \(const waitMs of \[0, REFRESH_RACE_WAIT_MS\]\)/);
  });
  it("a session EVE ended explains itself on the login screen", () => {
    expect(hook).toMatch(/if \(err\.sessionEnded\) \{\s+setSsoError\(/);
  });
});
