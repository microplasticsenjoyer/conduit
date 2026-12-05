// Pure-logic tests for the SSO scope tiers. The hook itself needs a browser
// (localStorage, crypto.subtle, window.location) and isn't covered here — what
// is covered is the part a mistake in would be invisible until a member hit a
// consent screen asking for the wrong things.

import { describe, it, expect } from "vitest";
import { SCOPE_TIERS, DEFAULT_TIER, MEMBER_SCOPES, HUNTER_SCOPES, scopeForTier, normalizeTier, normalizeLoginTier } from "./ssoScopes.js";
import { buildAuthorizeUrl, normalizeReturnTab } from "./eveAuth.js";

const scopeSet = (s) => new Set(s.split(/\s+/).filter(Boolean));

describe("SCOPE_TIERS", () => {
  it("asks guests for no permissions at all", () => {
    expect(SCOPE_TIERS.guest).toBe("");
  });

  it("keeps the member set to exactly the seven scopes it has always been", () => {
    // Pinned deliberately. Adding a scope here changes what EVERY member is
    // asked to consent to on their next login, which should never happen as a
    // side effect of a change aimed at something else.
    expect([...scopeSet(SCOPE_TIERS.member)].sort()).toEqual([
      "esi-characters.read_titles.v1",
      "esi-contracts.read_corporation_contracts.v1",
      "esi-corporations.read_projects.v1",
      "esi-corporations.read_titles.v1",
      "esi-killmails.read_corporation_killmails.v1",
      "esi-location.read_location.v1",
      "esi-ui.write_waypoint.v1",
    ]);
  });

  it("gives the director tier everything the member tier has", () => {
    const member = scopeSet(SCOPE_TIERS.member);
    const director = scopeSet(SCOPE_TIERS.director);
    for (const s of member) expect(director.has(s)).toBe(true);
  });

  it("keeps the corp-audit scopes OUT of the member tier", () => {
    // The whole point of the split: these must never reach a member's consent
    // screen. If this fails, the Outflow scopes have leaked into login.
    const member = scopeSet(SCOPE_TIERS.member);
    for (const s of [
      "esi-wallet.read_corporation_wallets.v1",
      "esi-assets.read_corporation_assets.v1",
      "esi-corporations.read_container_logs.v1",
      "esi-corporations.read_corporation_membership.v1",
    ]) {
      expect(member.has(s)).toBe(false);
      expect(scopeSet(SCOPE_TIERS.director).has(s)).toBe(true);
    }
  });

  it("has no duplicate scopes in the director tier", () => {
    const list = SCOPE_TIERS.director.split(/\s+/).filter(Boolean);
    expect(list.length).toBe(new Set(list).size);
  });
});

describe("scopeForTier / normalizeTier", () => {
  it("resolves each known tier", () => {
    expect(scopeForTier("guest")).toBe(SCOPE_TIERS.guest);
    expect(scopeForTier("member")).toBe(SCOPE_TIERS.member);
    expect(scopeForTier("director")).toBe(SCOPE_TIERS.director);
  });

  it("defaults an unknown or absent tier to member, not guest", () => {
    // Sessions issued before tiers existed carry no tier and WERE granted the
    // full set. Defaulting to guest would make the entire existing membership
    // look scopeless overnight.
    expect(scopeForTier(undefined)).toBe(SCOPE_TIERS.member);
    expect(scopeForTier(null)).toBe(SCOPE_TIERS.member);
    expect(scopeForTier("nonsense")).toBe(SCOPE_TIERS.member);
    expect(DEFAULT_TIER).toBe("member");
  });

  it("is not fooled by inherited Object properties", () => {
    // "constructor" and "toString" are on every object's prototype chain; a
    // naive `tier in SCOPE_TIERS` would resolve them to a function.
    expect(scopeForTier("constructor")).toBe(SCOPE_TIERS.member);
    expect(scopeForTier("toString")).toBe(SCOPE_TIERS.member);
  });

  it("survives being handed a React SyntheticEvent", () => {
    // `onClick={auth.login}` passes the event as the first argument. Without
    // normalizeTier that becomes a request for tier "[object Object]".
    const fakeEvent = { type: "click", target: {}, preventDefault() {} };
    expect(normalizeTier(fakeEvent)).toBe("member");
    expect(scopeForTier(fakeEvent)).toBe(SCOPE_TIERS.member);
  });

  it("normalizes known tiers to themselves", () => {
    expect(normalizeTier("guest")).toBe("guest");
    expect(normalizeTier("member")).toBe("member");
    expect(normalizeTier("director")).toBe("director");
  });

  it("does not treat a differently-cased tier as known", () => {
    expect(normalizeTier("GUEST")).toBe("member");
  });
});

describe("scope string hygiene", () => {
  it("builds the member string from MEMBER_SCOPES in order", () => {
    expect(SCOPE_TIERS.member).toBe(MEMBER_SCOPES.join(" "));
  });

  it("has no stray whitespace in any tier", () => {
    for (const tier of Object.keys(SCOPE_TIERS)) {
      const s = SCOPE_TIERS[tier];
      expect(s).toBe(s.trim());
      expect(s).not.toMatch(/\s{2,}/);
    }
  });
});

describe("buildAuthorizeUrl", () => {
  const base = { clientId: "abc123", state: "st-1", challenge: "ch-1" };

  it("omits the scope parameter entirely when there are no scopes", () => {
    // Not `scope=`. A blank value is a different request from no value, and
    // only one of them reliably means "no permissions".
    const url = new URL(buildAuthorizeUrl({ ...base, scope: "" }));
    expect(url.searchParams.has("scope")).toBe(false);
  });

  it("includes the scope parameter when there are scopes", () => {
    const url = new URL(buildAuthorizeUrl({ ...base, scope: SCOPE_TIERS.member }));
    expect(url.searchParams.get("scope")).toBe(SCOPE_TIERS.member);
  });

  it("carries the PKCE and identity parameters", () => {
    const url = new URL(buildAuthorizeUrl({ ...base, scope: "" }));
    expect(url.origin + url.pathname).toBe("https://login.eveonline.com/v2/oauth/authorize");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("abc123");
    expect(url.searchParams.get("state")).toBe("st-1");
    expect(url.searchParams.get("code_challenge")).toBe("ch-1");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toContain("your-site.example");
  });
});

describe("the character tier", () => {
  it("asks for exactly the six member-data scopes", () => {
    expect([...scopeSet(SCOPE_TIERS.character)].sort()).toEqual([
      "esi-assets.read_assets.v1",
      "esi-characters.read_blueprints.v1",
      "esi-industry.read_character_jobs.v1",
      "esi-markets.read_character_orders.v1",
      "esi-universe.read_structures.v1",
      "esi-wallet.read_character_wallet.v1",
    ]);
  });

  it("does NOT inherit the member set", () => {
    // Deliberately minimal: this token is stored and polled unattended, so it
    // carries only what justifies storing it.
    const character = scopeSet(SCOPE_TIERS.character);
    for (const s of MEMBER_SCOPES) expect(character.has(s)).toBe(false);
  });

  it("shares no scope with the corp-audit set", () => {
    // The corp and character grants read different things — corp wallets vs a
    // personal wallet — and must never be confused for one another.
    const character = scopeSet(SCOPE_TIERS.character);
    for (const s of ["esi-wallet.read_corporation_wallets.v1",
                     "esi-assets.read_corporation_assets.v1"]) {
      expect(character.has(s)).toBe(false);
    }
  });
});

describe("the character_corp tier (0.111.0)", () => {
  it("is the character tier plus the corp wallet scope, and nothing else", () => {
    const corp = scopeSet(SCOPE_TIERS.character_corp);
    const character = scopeSet(SCOPE_TIERS.character);
    for (const s of character) expect(corp.has(s)).toBe(true);
    expect([...corp].filter((s) => !character.has(s)))
      .toEqual(["esi-wallet.read_corporation_wallets.v1"]);
  });

  it("is never what an ordinary add-a-character grant asks for", () => {
    // Opt-in: most characters are not an Accountant of anything.
    expect(scopeSet(SCOPE_TIERS.character).has("esi-wallet.read_corporation_wallets.v1")).toBe(false);
  });

  it("asks for none of the other corp-audit scopes", () => {
    // Corp assets, container logs and role history are Admin → Outflow's
    // business, read through the Director grant — never a member's alt.
    const corp = scopeSet(SCOPE_TIERS.character_corp);
    for (const s of ["esi-assets.read_corporation_assets.v1",
                     "esi-corporations.read_container_logs.v1",
                     "esi-corporations.read_corporation_membership.v1"]) {
      expect(corp.has(s)).toBe(false);
    }
  });

  it("cannot issue a session", () => {
    expect(normalizeLoginTier("character_corp")).toBe("member");
    expect(normalizeTier("character_corp")).toBe("character_corp");
  });
});

describe("normalizeLoginTier", () => {
  it("allows the three tiers that issue a session", () => {
    expect(normalizeLoginTier("guest")).toBe("guest");
    expect(normalizeLoginTier("member")).toBe("member");
    expect(normalizeLoginTier("hunter")).toBe("hunter");
  });

  it("refuses the grant-only tiers, falling back to member", () => {
    // login("character") would otherwise mint a session carrying none of the
    // scopes the tabs read — a login that half-works.
    expect(normalizeLoginTier("director")).toBe("member");
    expect(normalizeLoginTier("character")).toBe("member");
  });

  it("refuses junk the same way", () => {
    expect(normalizeLoginTier(undefined)).toBe("member");
    expect(normalizeLoginTier({ type: "click" })).toBe("member");
  });
});

describe("hunter tier (0.115.0)", () => {
  it("asks for exactly the two permissions tracking and set-destination use", () => {
    expect(scopeSet(SCOPE_TIERS.hunter)).toEqual(new Set([
      "esi-location.read_location.v1",
      "esi-ui.write_waypoint.v1",
    ]));
    expect(HUNTER_SCOPES).toHaveLength(2);
  });

  it("is a subset of the member set, so a corp member never needs it", () => {
    const member = new Set(MEMBER_SCOPES);
    for (const s of HUNTER_SCOPES) expect(member.has(s)).toBe(true);
  });
});

describe("normalizeReturnTab", () => {
  it("keeps a bare tab name and drops anything else", () => {
    expect(normalizeReturnTab("hunter")).toBe("hunter");
    expect(normalizeReturnTab("jump")).toBe("jump");
    expect(normalizeReturnTab({ type: "click" })).toBeNull();
    expect(normalizeReturnTab("hunter&sub=x")).toBeNull();
    expect(normalizeReturnTab("")).toBeNull();
    expect(normalizeReturnTab(undefined)).toBeNull();
  });
});
