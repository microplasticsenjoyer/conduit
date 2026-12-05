import { describe, it, expect } from "vitest";
import {
  characterFilterOptions,
  visibleRoleRows, roleKindLabel, joinLabels, historyLine, nicknameLine,
  needsAttention, characterSummary, sortCharacters, filterCharacters, CHARACTER_FILTER_MIN,
} from "./profileLogic.js";

const row = (roleId, desired, onDiscord) => ({ roleId, desired, onDiscord });

describe("visibleRoleRows", () => {
  const roles = [
    row("base", true, true),        // should have, has
    row("director", false, true),   // stale — the sync will remove it
    row("fc", false, false),        // nothing to do with this member
    row("militia", true, false),    // should have, missing
    row("unknown", false, null),    // Discord could not be read
  ];

  it("folds away only the roles that neither apply nor are held", () => {
    const { rows, hidden } = visibleRoleRows(roles);
    expect(rows.map((r) => r.roleId)).toEqual(["base", "director", "militia", "unknown"]);
    expect(hidden).toBe(1);
  });

  it("never folds a held role the member should not have — it explains 'out of sync'", () => {
    expect(visibleRoleRows(roles).rows.some((r) => r.roleId === "director")).toBe(true);
  });

  it("shows everything on request and still reports what a re-fold would hide", () => {
    const { rows, hidden } = visibleRoleRows(roles, { showAll: true });
    expect(rows).toHaveLength(5);
    expect(hidden).toBe(1);
  });

  it("survives an absent list", () => {
    expect(visibleRoleRows(null)).toEqual({ rows: [], hidden: 0 });
  });
});

describe("roleKindLabel", () => {
  it("labels every kind the server sends, including guest and manual", () => {
    // The old inline ternary printed "title" for the guest role.
    expect(roleKindLabel("guest")).toBe("guest");
    expect(roleKindLabel("manual")).toBe("manual");
    expect(roleKindLabel("base")).toBe("base");
    expect(roleKindLabel("militia")).toBe("militia");
    expect(roleKindLabel("title")).toBe("title");
  });

  it("never mislabels an unknown kind as a title", () => {
    expect(roleKindLabel("something-new")).toBe("role");
  });
});

describe("joinLabels", () => {
  it("reads like a sentence and names an unmapped role for what it is", () => {
    expect(joinLabels(["Director"])).toBe("Director");
    expect(joinLabels(["Director", "FC"])).toBe("Director and FC");
    expect(joinLabels(["Director", "FC", "Logi"])).toBe("Director, FC and Logi");
    expect(joinLabels([null])).toBe("a role that's no longer managed");
    expect(joinLabels([])).toBe("");
  });
});

describe("historyLine", () => {
  it("says what changed and what triggered it", () => {
    expect(historyLine({ kind: "roles", source: "sweep", added: ["Director"], removed: [], failed: 0 }))
      .toEqual({ text: "The daily sync added Director.", tone: "ok" });
  });

  it("colours any loss as a warning, so a demotion doesn't read like a promotion", () => {
    expect(historyLine({ kind: "roles", source: "profile", added: [], removed: ["FC"], failed: 0 }))
      .toEqual({ text: "Your re-sync removed FC.", tone: "warn" });
  });

  it("mentions refused changes", () => {
    expect(historyLine({ kind: "roles", source: "sweep", added: ["A"], removed: [], failed: 1 }).text)
      .toBe("The daily sync added A — 1 change couldn't be applied.");
  });

  it("is honest that an older entry never recorded which roles", () => {
    expect(historyLine({ kind: "roles", source: null, added: [], removed: [], failed: 0, counts: { added: 2, removed: 0 } }).text)
      .toBe("A sync added 2 roles (older entry — which roles wasn't recorded).");
  });

  it("attributes overrides to leadership, never to a named leader", () => {
    expect(historyLine({ kind: "leadership", added: ["Event Staff"], removed: [] }).text)
      .toBe("Leadership granted Event Staff.");
  });

  it("covers the remaining kinds and ignores unknown ones", () => {
    expect(historyLine({ kind: "unlinked", removed: ["Verified member"], count: 1 }).tone).toBe("warn");
    expect(historyLine({ kind: "notInServer" }).text).toMatch(/couldn't find you/);
    expect(historyLine({ kind: "nickname" }).text).toMatch(/nickname/);
    expect(historyLine({ kind: "corp", joined: true }).tone).toBe("ok");
    expect(historyLine({ kind: "corp", joined: false }).tone).toBe("warn");
    expect(historyLine({ kind: "mystery" })).toBe(null);
  });
});

describe("nicknameLine", () => {
  it("confirms a nickname that already matches", () => {
    expect(nicknameLine({ planned: "[CORP] P", current: "[CORP] P", known: true, matches: true }))
      .toEqual({ text: "✓ Nickname: [CORP] P", tone: "ok" });
  });

  it("names the current nickname and what Re-sync will set", () => {
    expect(nicknameLine({ planned: "[CORP] P", current: "pdude", known: true, matches: false }).text)
      .toBe('⚠ Your nickname is "pdude" — Re-sync sets it to [CORP] P');
    expect(nicknameLine({ planned: "[CORP] P", current: null, known: true, matches: false }).text)
      .toMatch(/not set, so you show under your Discord name/);
  });

  it("just states the planned nickname when Discord couldn't be read", () => {
    expect(nicknameLine({ planned: "[CORP] P", current: null, known: false, matches: null }).tone).toBe("muted");
    expect(nicknameLine(null)).toBe(null);
  });
});

describe("My Characters list helpers (0.126.0)", () => {
  const ch = (o) => ({ characterId: 1, characterName: "A", status: "tracked", capabilities: [], lastError: null, ...o });

  it("needsAttention: revoked and suspended always; tracked only with a gap or a failing feed", () => {
    expect(needsAttention(ch({ status: "revoked" }))).toBe(true);
    expect(needsAttention(ch({ status: "suspended" }))).toBe(true);
    expect(needsAttention(ch({ status: "paused" }))).toBe(false);
    expect(needsAttention(ch({ status: "untracked" }))).toBe(false);
    expect(needsAttention(ch({}))).toBe(false);
    expect(needsAttention(ch({ capabilities: ["assets"] }))).toBe(true); // wallet etc. missing
    expect(needsAttention(null)).toBe(false);
  });

  it("characterSummary counts tracked, off and attention", () => {
    const s = characterSummary([ch({}), ch({ status: "paused" }), ch({ status: "revoked" })]);
    expect(s).toEqual({ total: 3, tracked: 1, off: 2, attention: 1 });
    expect(characterSummary(undefined)).toEqual({ total: 0, tracked: 0, off: 0, attention: 0 });
  });

  it("sortCharacters: main, then attention, then you, then by name — without mutating", () => {
    const list = [
      ch({ characterId: 1, characterName: "Zed" }),
      ch({ characterId: 2, characterName: "Bob", status: "revoked" }),
      ch({ characterId: 3, characterName: "Main", isMain: true }),
      ch({ characterId: 4, characterName: "Me", isSelf: true }),
      ch({ characterId: 5, characterName: "Abe" }),
    ];
    const copy = [...list];
    expect(sortCharacters(list).map((c) => c.characterName)).toEqual(["Main", "Bob", "Me", "Abe", "Zed"]);
    expect(list).toEqual(copy);
  });

  it("filterCharacters by name and by view", () => {
    const list = [ch({ characterName: "Alpha" }), ch({ characterName: "Beta", status: "paused" }), ch({ characterName: "Gamma", status: "revoked" })];
    expect(filterCharacters(list, { q: "  al " }).map((c) => c.characterName)).toEqual(["Alpha"]);
    expect(filterCharacters(list, { view: "tracked" })).toHaveLength(1);
    expect(filterCharacters(list, { view: "off" }).map((c) => c.characterName)).toEqual(["Beta", "Gamma"]);
    expect(filterCharacters(list, { view: "attention" }).map((c) => c.characterName)).toEqual(["Gamma"]);
    expect(filterCharacters(list)).toHaveLength(3);
    expect(CHARACTER_FILTER_MIN).toBeGreaterThan(0);
  });
});

describe("characterFilterOptions", () => {
  it("carries the counts, and Attention only while something needs it", () => {
    expect(characterFilterOptions({ total: 7, tracked: 4, off: 3, attention: 2 }).map((o) => `${o.key}:${o.count}`))
      .toEqual(["all:7", "tracked:4", "off:3", "attention:2"]);
    expect(characterFilterOptions({ total: 3, tracked: 3, off: 0, attention: 0 }).map((o) => o.key))
      .toEqual(["all", "tracked", "off"]);
    expect(characterFilterOptions(null).map((o) => o.count)).toEqual([0, 0, 0]);
  });
});
