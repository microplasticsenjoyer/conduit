import { useState, useEffect, useCallback, useMemo } from "react";
import { singleFlight } from "./singleFlight.js";
import { joinedCorp, syncAfterJoin } from "./joinSync.js";
import { scopeForTier, normalizeTier, normalizeLoginTier, DEFAULT_TIER } from "./ssoScopes.js";

const STORAGE_PREFIX = "conduit:auth:";
const ESI_BASE = "https://esi.evetech.net/latest";
const EVE_SSO_AUTH = "https://login.eveonline.com/v2/oauth/authorize";
const EVE_SSO_TOKEN = "https://login.eveonline.com/v2/oauth/token";

// Pure: build the EVE SSO authorize URL. An empty scope omits the parameter
// entirely rather than sending `scope=` — a blank value is not the same request
// as no value, and only one of them reliably means "no permissions".
export function buildAuthorizeUrl({ clientId, scope, state, challenge, redirectUri = SSO_CALLBACK_URL }) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  if (scope) params.set("scope", scope);
  return `${EVE_SSO_AUTH}?${params}`;
}

// Pre-refresh window: when the tab comes back into view with less than this
// left on the access token, refresh now rather than making the member's first
// click pay the round trip to login.eveonline.com.
const PREREFRESH_MS = 2 * 60 * 1000;

// How long a rejected refresh waits for another tab to finish storing the
// pair it just won, before the session is declared over. See performRefresh.
const REFRESH_RACE_WAIT_MS = 750;

// Corp re-check. The session's corporationId is captured at login and tokens
// refresh forever, so a pilot who logged in BEFORE joining the corp stayed
// "non-corp" (every tab bouncing to Profile) until they logged out and in
// again. On page load we re-read it — straight from ESI's public character
// endpoint, browser to ESI, so it costs this site's Worker nothing — at most
// once per interval per browser. A session already seen as non-corp re-checks
// sooner: that is the direction someone is waiting on.
export const CORP_RECHECK_MEMBER_MS = 60 * 60 * 1000;
export const CORP_RECHECK_NONMEMBER_MS = 5 * 60 * 1000;

// Pure: is a re-check due? `stamp` is the stored { characterId, at } of the
// last successful read (login counts). A stamp for another character, a
// malformed one, or one from the future (clock change) never suppresses it.
export function corpCheckDue(stamp, characterId, isMember, now) {
  if (!characterId) return false;
  if (!stamp || String(stamp.characterId) !== String(characterId)) return true;
  const age = now - stamp.at;
  if (!Number.isFinite(age) || age < 0) return true;
  return age >= (isMember ? CORP_RECHECK_MEMBER_MS : CORP_RECHECK_NONMEMBER_MS);
}

// Pure: the session with a freshly read corporation applied, or null when
// there is nothing to change — no session, a session for a DIFFERENT character
// than the one that was looked up (they re-logged mid-fetch), an unusable
// reading, or the same corp. Null means "don't touch state", which keeps the
// hook's memoised return value stable.
export function applyCorpCheck(auth, characterId, corporationId) {
  if (!auth || String(auth.characterId) !== String(characterId)) return null;
  if (!Number.isInteger(corporationId) || corporationId <= 0) return null;
  if (String(auth.corporationId) === String(corporationId)) return null;
  return { ...auth, corporationId };
}

// Pure: what this tab's session state should be after ANOTHER tab wrote (or
// cleared) the stored session. Returns `prev` itself — same identity, so no
// re-render and no new `auth` — unless something a consumer can read changed:
// logged out, logged in, a different character, a different corp, a different
// login tier. A token rotation alone is not such a change (getAccessToken
// always reads storage), and adopting it would re-run every `[auth]` effect
// in every open tab on each refresh.
export function adoptStoredSession(prev, stored) {
  if (!stored) return prev ? null : prev;
  if (!prev) return stored;
  const same =
    String(prev.characterId) === String(stored.characterId) &&
    String(prev.corporationId) === String(stored.corporationId) &&
    (prev.scopeTier ?? null) === (stored.scopeTier ?? null);
  return same ? prev : stored;
}

// A tab a login may ask to come back to. Only a bare lowercase name — it ends
// up in a ?tab= query string, and App checks it against VALID_TABS as well.
// Anything else (an event object, junk from storage) means "no preference".
export function normalizeReturnTab(value) {
  return typeof value === "string" && /^[a-z]{1,24}$/.test(value) ? value : null;
}
// Must match exactly the Callback URL registered for this client on
// developers.eveonline.com. EVE SSO does exact-string matching, so we
// always send users to your-site.example regardless of which origin they started
// from (e.g. preview deployments redirect to prod for the callback).
const SSO_CALLBACK_URL = "https://your-site.example/?tab=inventory&sso=callback";

function read(key, fallback = null) {
  try {
    const v = localStorage.getItem(STORAGE_PREFIX + key);
    return v !== null ? JSON.parse(v) : fallback;
  } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); } catch {}
}
function clear(key) {
  try { localStorage.removeItem(STORAGE_PREFIX + key); } catch {}
}

function generateVerifier() {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function deriveChallenge(verifier) {
  const data = new TextEncoder().encode(verifier);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function parseJwt(token) {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch { return null; }
}

// Exchange an authorization code for tokens (PKCE, no secret). Shared by the
// normal login callback and the dedicated Director-token grant.
async function exchangeCode(code, clientId, verifier) {
  const res = await fetch(EVE_SSO_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status})`);
  return res.json();
}

// Exchange the stored refresh token for a fresh access token and persist the
// rotated pair. Never call this directly — go through refreshSession below, so
// concurrent callers share one run.
//
// Failure handling distinguishes two cases. A 400/401 is EVE rejecting the
// grant itself (invalid_grant): the session really is over and the caller
// should discard it. Anything else — a 5xx, a gateway blip — is transient, so
// we throw *without* marking it fatal and keep the refresh token, letting the
// next attempt recover instead of logging the member out over a hiccup.
async function performRefresh() {
  // Read the session here rather than taking it from the caller: whichever call
  // opens the single-flight slot supplies the arguments, so a caller holding an
  // older snapshot must not be the one that decides which refresh token gets
  // spent. Storage is the single source of truth.
  const auth = read("eveAuth");
  if (!auth) {
    const err = new Error("Not logged in.");
    err.fatal = true;
    throw err;
  }

  const res = await fetch(EVE_SSO_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken,
      client_id: read("clientId"),
    }),
  });
  if (!res.ok) {
    const rejected = res.status === 400 || res.status === 401;
    if (rejected) {
      // singleFlight only covers THIS tab. If another tab spent the same
      // refresh token first, EVE rejects ours — but that tab has already
      // stored the rotated pair, and the session is fine. Use theirs rather
      // than declaring the session over (which cleared it for every tab).
      //
      // Looked for twice: the winning tab's response and ours can land within
      // milliseconds of each other, and ours may be handled before the winner
      // has written. A short wait before giving up costs nothing on a session
      // that really is over.
      for (const waitMs of [0, REFRESH_RACE_WAIT_MS]) {
        if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
        const latest = read("eveAuth");
        if (latest && latest.refreshToken !== auth.refreshToken &&
            String(latest.characterId) === String(auth.characterId)) {
          return latest;
        }
      }
    }
    const err = new Error(
      rejected
        ? "EVE session expired — please log in again."
        : `EVE token refresh failed (${res.status})`
    );
    err.fatal = rejected;
    // EVE itself ended the grant (as opposed to a logout racing the refresh):
    // the one fatal case the login screen should explain.
    err.sessionEnded = rejected;
    throw err;
  }
  const tokens = await res.json();

  // The stored session can change while a refresh is in flight (the member
  // logged out, or logged back in as someone else). Don't resurrect the old
  // one over the top of that.
  const current = read("eveAuth");
  if (!current) {
    const err = new Error("Logged out during refresh.");
    err.fatal = true;
    throw err;
  }
  if (current.refreshToken !== auth.refreshToken) return current;

  // Spread `current`, not the pre-fetch snapshot: same refresh token, but the
  // corp re-check may have updated corporationId while this was in flight.
  const refreshed = {
    ...current,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + (tokens.expires_in - 30) * 1000,
  };
  write("eveAuth", refreshed);
  return refreshed;
}

// Single-flight wrapper. EVE rotates the refresh token on every use, so the
// parallel refreshes that used to fire on page load (useSyncedPrefs +
// useIsAdmin/useGuestAccess + the open tab's own fetches all call
// getAccessToken from their mount effects) meant one succeeded and the rest got
// invalid_grant — which cleared the session and dumped the member on the login
// screen roughly every time they came back after 20 minutes. Now they wait on
// the same refresh. Takes no arguments (performRefresh reads storage itself) and
// returns the refreshed auth object.
const refreshSession = singleFlight(performRefresh);

// Re-read the stored session's corporation from ESI's public character
// endpoint, if a check is due (see corpCheckDue). Resolves to the updated
// session when the corp CHANGED, else null — null means "leave state alone".
// A failed read leaves the stamp alone, so the next trigger retries. One at a
// time per tab: page load and a tab-return can land together.
let corpCheckInFlight = false;
async function recheckCorp(corpId) {
  if (corpCheckInFlight || !corpId) return null;
  const stored = read("eveAuth");
  const characterId = stored?.characterId;
  if (!characterId) return null;
  const isMember = String(stored.corporationId) === String(corpId);
  if (!corpCheckDue(read("corpCheck"), characterId, isMember, Date.now())) return null;
  corpCheckInFlight = true;
  try {
    const r = await fetch(`${ESI_BASE}/characters/${characterId}/`);
    const charData = r.ok ? await r.json() : null;
    const corporationId = charData?.corporation_id;
    if (!Number.isInteger(corporationId)) return null;
    write("corpCheck", { characterId, at: Date.now() });
    // Re-read storage: a token refresh may have rotated the pair meanwhile.
    const next = applyCorpCheck(read("eveAuth"), characterId, corporationId);
    if (!next) return null;
    write("eveAuth", next);
    return next;
  } catch {
    return null;
  } finally {
    corpCheckInFlight = false;
  }
}

// A valid access token for the *logged-in session*, refreshing if expired.
// Returns null on failure instead of throwing — used to authorize the POST that
// hands the Director-token grant to the server. Shares the refresh path with
// getAccessToken, but without touching React state (it runs outside the hook,
// from the SSO callback effect).
async function sessionBearer() {
  const auth = read("eveAuth");
  if (!auth) return null;
  if (Date.now() < auth.expiresAt) return auth.accessToken;
  try {
    const refreshed = await refreshSession();
    return refreshed.accessToken;
  } catch { return null; }
}

// The grants that hand their refresh token to the SERVER rather than becoming
// a session. Both run a full EVE OAuth round trip from a logged-in page, so
// each needs its own pkce key pair — the callback tells them apart by which
// stored `state` the redirect came back with.
//
// Fixed key names, not per-attempt ones: only one grant can be in flight per
// browser (it is a full-page redirect), and `state` is already per-attempt via
// crypto.randomUUID(). Per-attempt key NAMES would have to be indexed
// somewhere for no gain over the randomness already there.
const GRANT_KINDS = {
  director:  { tier: "director",  verifierKey: "pkce_verifier_dir",  stateKey: "pkce_state_dir",
               endpoint: "/api/admin/director-token" },
  character: { tier: "character", verifierKey: "pkce_verifier_char", stateKey: "pkce_state_char",
               endpoint: "/api/characters/link" },
};

// Migrate legacy keys from the old "conduit:inventory:" prefix where Inventory
// stored its own auth state. Runs once on first hook mount per session.
let migrated = false;
function migrateLegacyAuth() {
  if (migrated) return;
  migrated = true;
  const keys = ["eveAuth", "clientId", "corpId"];
  for (const k of keys) {
    const oldKey = "conduit:inventory:" + k;
    const newKey = STORAGE_PREFIX + k;
    try {
      if (localStorage.getItem(newKey) === null) {
        const v = localStorage.getItem(oldKey);
        if (v !== null) localStorage.setItem(newKey, v);
      }
      localStorage.removeItem(oldKey);
    } catch {}
  }
}

export function useEveAuth() {
  if (typeof window !== "undefined") migrateLegacyAuth();

  const [eveAuth, setEveAuth] = useState(() => read("eveAuth"));
  const [clientId, setClientId] = useState(() => read("clientId"));
  const [corpId, setCorpId] = useState(() => read("corpId"));
  const [ssoError, setSsoError] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  // Result of the dedicated Director-token grant (Admin → Members). App.jsx
  // watches this to toast + return the user to Admin. null when idle.
  const [directorTokenResult, setDirectorTokenResult] = useState(null);
  // Result of a Profile → Add a character grant. null when idle.
  const [characterLinkResult, setCharacterLinkResult] = useState(null);
  // Which dedicated grant is mid-return, or null. Set the MOMENT the callback
  // is recognised — before the token exchange and the POST that follow — and
  // cleared when that settles.
  //
  // WHY IT EXISTS: every grant comes back through the ONE callback URL EVE has
  // registered, which is matched byte-for-byte on their side and therefore
  // cannot carry a per-grant return tab. It says `?tab=inventory`, so a member
  // who approves five ESI scopes from Profile would land on Doctrines (on the
  // landing page since 0.131.0 — still not Profile). App.jsx
  // routes them home off this, and it is the *pending* flag rather than the
  // result because the exchange is two round trips — routing on the result
  // means staring at the wrong tab until they finish.
  const [grantPending, setGrantPending] = useState(null);
  // The tab a LOGIN asked to come back to (login(tier, { returnTab })). Every
  // login returns through the one registered callback URL, which says
  // ?tab=inventory, so without this a pilot who pressed "Track me" on the
  // Hunter tab landed on Doctrines. Set when the callback is RECOGNISED — the
  // grantPending reasoning — so App routes before the token exchange finishes.
  const [loginReturn, setLoginReturn] = useState(null);
  const clearLoginReturn = useCallback(() => setLoginReturn(null), []);

  // Fetch SSO config (clientId + corpId) if missing
  useEffect(() => {
    if (clientId && corpId) { setIsAuthReady(true); return; }
    fetch("/api/inventory/config")
      .then((r) => r.json())
      .then((cfg) => {
        if (cfg.eveClientId) { write("clientId", cfg.eveClientId); setClientId(cfg.eveClientId); }
        if (cfg.corpId)      { write("corpId", cfg.corpId);         setCorpId(cfg.corpId); }
      })
      .catch(() => {})
      .finally(() => setIsAuthReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle SSO callback once on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("sso") !== "callback") return;

    const code = params.get("code");
    const returnedState = params.get("state");

    params.delete("sso");
    params.delete("code");
    params.delete("state");
    const cleanQuery = params.toString();
    window.history.replaceState({}, "", cleanQuery ? `?${cleanQuery}` : window.location.pathname);

    const cId = read("clientId");

    // A server-token grant (Admin → Members, or Profile → Add a character).
    // Its tokens are handed to the server and must NOT touch the logged-in
    // session — EVE rotates refresh tokens, so sharing the session token would
    // log the member out. Detected by which stored state came back; handled
    // entirely separately from login.
    for (const [kind, g] of Object.entries(GRANT_KINDS)) {
      const gState = read(g.stateKey);
      if (!returnedState || !gState || returnedState !== gState) continue;

      clear(g.stateKey);
      const gVerifier = read(g.verifierKey);
      clear(g.verifierKey);

      // Announce the return trip now, not when it finishes — see grantPending.
      setGrantPending(kind);
      const report = kind === "director" ? setDirectorTokenResult : setCharacterLinkResult;
      const settle = (r) => { setGrantPending(null); report(r); };

      if (!code || !gVerifier || !cId) {
        settle({ ok: false, error: "Authorization failed. Please try again." });
        return;
      }
      (async () => {
        try {
          const tokens = await exchangeCode(code, cId, gVerifier);
          // The session bearer is what proves WHO is claiming. Nothing about
          // the claimer is ever sent in the body.
          const bearer = await sessionBearer();
          if (!bearer) throw new Error("Your session expired — log in again, then retry.");
          const res = await fetch(g.endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
            body: JSON.stringify({ refreshToken: tokens.refresh_token }),
          });
          const j = await res.json().catch(() => ({}));
          if (!res.ok || j.error) throw new Error(j.error || `Failed (${res.status})`);
          settle({ ok: true, characterName: j.characterName ?? null, ...j });
        } catch (err) {
          settle({ ok: false, error: err.message });
        }
      })();
      return;
    }

    // Normal login callback.
    const storedState = read("pkce_state");
    const verifier = read("pkce_verifier");
    if (!code || returnedState !== storedState || !verifier) {
      clear("pkce_tier"); // an abandoned attempt leaves nothing behind
      clear("pkce_return");
      setSsoError("SSO callback error: state mismatch. Please try again.");
      return;
    }

    // Which login button started this. Read before the clear, and defaulted the
    // same way a session predating tiers is (see normalizeTier).
    const tier = normalizeTier(read("pkce_tier"));
    const returnTab = normalizeReturnTab(read("pkce_return"));

    clear("pkce_state");
    clear("pkce_verifier");
    clear("pkce_tier");
    clear("pkce_return");
    if (returnTab) setLoginReturn(returnTab);

    if (!cId) { setSsoError("EVE client ID not configured."); return; }

    (async () => {
      try {
        const tokens = await exchangeCode(code, cId, verifier);

        const jwt = parseJwt(tokens.access_token);
        const characterId = jwt?.sub?.split(":")?.[2];
        const characterName = jwt?.name;
        if (!characterId) throw new Error("Could not parse character from token");

        const charRes = await fetch(`${ESI_BASE}/characters/${characterId}/`);
        if (!charRes.ok) throw new Error("Could not fetch character info from ESI");
        const charData = await charRes.json();

        const auth = {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: Date.now() + (tokens.expires_in - 30) * 1000,
          characterId,
          characterName,
          corporationId: charData.corporation_id,
          scopeTier: tier,
        };
        write("eveAuth", auth);
        write("corpCheck", { characterId, at: Date.now() });
        setEveAuth(auth);
      } catch (err) {
        setSsoError(`EVE login failed: ${err.message}`);
      }
    })();
  }, []);

  const isCorpMember = !!eveAuth && !!corpId &&
    String(eveAuth.corporationId) === String(corpId);

  // Re-check the session's corporation (see recheckCorp / corpCheckDue): on
  // page load, and again whenever the tab comes back into view — a tab left
  // open for days never remounts, so load alone missed exactly the pilot who
  // keeps the site open. Throttled per browser either way. State is only set
  // when the corp actually changed — an unchanged reading must not give `auth`
  // a new identity. Adopted through adoptStoredSession so a logout that landed
  // while ESI was answering is not undone.
  const sessionCharacterId = eveAuth?.characterId ?? null;
  useEffect(() => {
    if (!sessionCharacterId || !corpId) return;
    let cancelled = false;
    const run = () => recheckCorp(corpId).then((next) => {
      if (!next) return;
      if (!cancelled) setEveAuth((prev) => adoptStoredSession(prev, read("eveAuth")));
      // Just joined: push their Discord roles now rather than leaving them to
      // the daily sweep (see joinSync.js). Not gated on `cancelled` — the
      // check already happened and this tab is the only one that saw it.
      if (joinedCorp(next, corpId)) syncAfterJoin(sessionBearer);
    });
    run();
    if (typeof document === "undefined") return () => { cancelled = true; };
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sessionCharacterId, corpId]);

  // Other tabs. localStorage is shared, React state is not: a logout, a login
  // as someone else or a corp change in one tab used to leave every other tab
  // showing the old session — one character's name on screen, another's token
  // on the wire. The `storage` event fires only in the tabs that did NOT make
  // the write. adoptStoredSession keeps identity unless something changed.
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onStorage(e) {
      // key === null is localStorage.clear().
      if (e.key !== null && e.key !== STORAGE_PREFIX + "eveAuth") return;
      setEveAuth((prev) => adoptStoredSession(prev, read("eveAuth")));
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Coming back to a tab after ~20 minutes used to mean the first click stalled
  // on a token refresh. Refresh on return instead, while nobody is waiting on
  // it. Single-flight, so a mount effect racing this shares the same run; a
  // failure here is ignored — the next real call surfaces it the normal way.
  useEffect(() => {
    if (typeof document === "undefined") return;
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      const auth = read("eveAuth");
      if (!auth) return;
      if (auth.expiresAt - Date.now() > PREREFRESH_MS) return;
      refreshSession().then((refreshed) => setEveAuth(refreshed)).catch(() => {});
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const getAccessToken = useCallback(async () => {
    const auth = read("eveAuth");
    if (!auth) return null;

    if (Date.now() < auth.expiresAt) return auth.accessToken;

    try {
      const refreshed = await refreshSession();
      setEveAuth(refreshed);
      return refreshed.accessToken;
    } catch (err) {
      // Only a rejected grant ends the session. A transient failure propagates
      // to the caller (which surfaces it as a normal request error) but leaves
      // the stored session intact so the next attempt can recover.
      if (err?.fatal) {
        clear("eveAuth");
        setEveAuth(null);
        // Say why. This used to drop the member on the login screen with no
        // explanation — indistinguishable from the site having broken.
        if (err.sessionEnded) {
          setSsoError("Your EVE session ended — log in again. (EVE stops a session when the app is removed under third-party applications, or after a long time away.)");
        }
      }
      throw err;
    }
  }, []);

  // Kick off an EVE SSO PKCE grant. Shared by member/guest login and by the
  // Director-token grant, which differ only in the scope set they ask for and
  // the storage keys they park the pkce pair under — the two used to be
  // byte-identical copies of this block.
  const startAuthorize = useCallback(async (tier, { verifierKey, stateKey }) => {
    const cId = clientId ?? read("clientId");
    if (!cId) return false;

    const verifier = generateVerifier();
    const challenge = await deriveChallenge(verifier);
    const state = crypto.randomUUID();

    write(verifierKey, verifier);
    write(stateKey, state);

    window.location.href = buildAuthorizeUrl({
      clientId: cId, scope: scopeForTier(tier), state, challenge,
    });
    return true;
  }, [clientId]);

  // `tier` is "member" (the default — everything the app needs) or "guest"
  // (no ESI permissions whatsoever; see SCOPE_TIERS). The chosen tier is parked
  // alongside the pkce pair so the callback can record what was actually
  // granted, which is the only way the UI can later tell a scopeless session
  // apart from a full one without a token to inspect.
  // `opts.returnTab` (0.115.0) names the tab to land on afterwards — see
  // loginReturn. Optional; without it a login lands where it always did.
  const login = useCallback(async (tierArg = DEFAULT_TIER, opts) => {
    // normalizeLoginTier, not the raw argument: an `onClick={auth.login}` site
    // hands React's SyntheticEvent in here as the tier, and a grant-only tier
    // (director/character) must not mint a session either.
    const tier = normalizeLoginTier(tierArg);
    setSsoError(null);
    write("pkce_tier", tier);
    const returnTab = normalizeReturnTab(opts?.returnTab);
    if (returnTab) write("pkce_return", returnTab);
    else clear("pkce_return");
    const ok = await startAuthorize(tier, {
      verifierKey: "pkce_verifier", stateKey: "pkce_state",
    });
    if (!ok) setSsoError("EVE app not configured — contact the site admin.");
  }, [startAuthorize]);

  const logout = useCallback(() => {
    clear("eveAuth");
    clear("pkce_tier");
    setEveAuth(null);
  }, []);

  // Start the dedicated Director-token authorization (Admin → Members). Runs a
  // fresh EVE OAuth grant with the DIRECTOR scope set and a DISTINCT state +
  // pkce key pair, so its callback (handled above) produces an independent
  // refresh token for the server without disturbing the logged-in session.
  const authorizeDirectorToken = useCallback(async () => {
    const ok = await startAuthorize(GRANT_KINDS.director.tier, {
      verifierKey: GRANT_KINDS.director.verifierKey,
      stateKey: GRANT_KINDS.director.stateKey,
    });
    if (!ok) setDirectorTokenResult({ ok: false, error: "EVE app not configured." });
  }, [startAuthorize]);

  // Start the dedicated per-character grant (Profile → My Characters → Add a
  // character). One flow does two jobs: completing it proves the person holding
  // THIS session controls that character, and it yields the refresh token the
  // background sweep polls with.
  //
  // `{ corpWallet: true }` (0.111.0) asks for the opt-in `character_corp` tier
  // instead — the same grant plus the corp wallet scope. Same GRANT_KIND and
  // endpoint: link.js stores whatever the token's `scp` says it covers. Strict
  // `=== true` because `onClick={auth.authorizeCharacterToken}` hands an event
  // in here, and an event must not widen what EVE is asked for.
  const authorizeCharacterToken = useCallback(async (opts) => {
    const tier = opts?.corpWallet === true ? "character_corp" : GRANT_KINDS.character.tier;
    const ok = await startAuthorize(tier, {
      verifierKey: GRANT_KINDS.character.verifierKey,
      stateKey: GRANT_KINDS.character.stateKey,
    });
    if (!ok) setCharacterLinkResult({ ok: false, error: "EVE app not configured." });
  }, [startAuthorize]);

  const clearDirectorTokenResult = useCallback(() => setDirectorTokenResult(null), []);
  const clearCharacterLinkResult = useCallback(() => setCharacterLinkResult(null), []);

  // MEMOISED, and that is load-bearing (0.108.1). Two dozen components key a
  // fetch on `[auth]` — Profile, My Characters, Industry, most of Admin — and a
  // fresh object literal here gave `auth` a new identity on EVERY App render.
  // So opening the command palette, a prefs hydrate or the admin check
  // resolving re-ran every one of those effects: on Profile that was a fresh
  // /api/profile (an ESI titles read, a DB upsert and a Discord member lookup)
  // per unrelated re-render. Every callback below is already a stable
  // useCallback, so identity now changes exactly when something a consumer
  // could read has changed.
  const scopeTier = eveAuth ? normalizeTier(eveAuth.scopeTier) : null;
  return useMemo(() => ({
    eveAuth,
    corpId,
    isCorpMember,
    isAuthReady,
    ssoError,
    // Which login variant issued this session. Absent on sessions predating
    // 0.103.0, which were all granted the full member set — hence the default.
    scopeTier,
    login,
    logout,
    getAccessToken,
    authorizeDirectorToken,
    directorTokenResult,
    clearDirectorTokenResult,
    authorizeCharacterToken,
    characterLinkResult,
    clearCharacterLinkResult,
    grantPending,
    loginReturn,
    clearLoginReturn,
  }), [
    eveAuth, corpId, isCorpMember, isAuthReady, ssoError, scopeTier,
    login, logout, getAccessToken,
    authorizeDirectorToken, directorTokenResult, clearDirectorTokenResult,
    authorizeCharacterToken, characterLinkResult, clearCharacterLinkResult,
    grantPending, loginReturn, clearLoginReturn,
  ]);
}
