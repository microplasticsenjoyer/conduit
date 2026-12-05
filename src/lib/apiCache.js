// Short-lived, in-memory response cache for same-origin GET /api/* calls.
//
// Why: every tab component unmounts when you switch away and refetches
// everything when you come back, so Forum → Appraise → Forum re-downloads the
// categories, the topic list and the unread state it had thirty seconds ago.
// The perceived cost is a blank skeleton on every switch. This wraps
// window.fetch once (the same trick lib/perf.js uses) and answers a repeat GET
// from memory while the previous answer is younger than CACHE_TTL_MS, so a
// switch back paints instantly from the last response.
//
// What it deliberately is NOT:
//   - not stale-while-revalidate. A component that gets a cached body never
//     hears about a fresher one, so instead of pretending, the cache simply
//     expires: after CACHE_TTL_MS the next call is a real fetch. Data on a
//     tab you switched back to is therefore at most a minute old, which is
//     the freshness a member already expects from a page they left open.
//   - not for polls. Anything whose answer changes with the same URL (the
//     Fleet Comp sheet, the health screen, the perf beacon) is
//     excluded by the allow-list below: a poll served from cache is a poll
//     that never notices anything.
//   - not persistent. It lives in the tab's JS heap; a reload starts empty.
//
// Invalidation is by feature: any non-GET to /api/<feature>/… drops every
// cached GET under /api/<feature>/. That is coarser than tracking which read
// a write affects, and correct by construction — a forum post evicts the
// whole forum, an SRP decision evicts every SRP view, and nothing a member
// just changed can be shown to them stale. `?refresh=1` and an explicit
// `cache: "no-store"` / `"reload"` on the init bypass the cache entirely, so
// every existing ⟳ button keeps meaning what it says.

const CACHE_TTL_MS = 60_000;
const MAX_ENTRIES = 200;

// Route prefixes (after /api/) whose GET responses are safe to memoize for a
// minute. Allow-list rather than deny-list so a new polling endpoint added
// tomorrow is never cached by accident.
export const CACHEABLE_PREFIXES = [
  "appraisal/",
  "lp/",
  "stations",
  "inventory/doctrines",
  "inventory/sales",
  "srp/",
  "pvp/corpstats",
  "pvp/systems",
  "killboard/",
  "warzone/map",
  "home/",
  "warzone/history",
  "map/",
  // NOTE: no "hunter/" either (0.115.0). Its one read is abortable, so this
  // cache would decline it anyway, and a 60s-old answer could hide the EVE hour
  // that landed a minute ago — the one thing the Hunter page is for.
  // NOTE: no "fund/" here. Every Trust Fund GET passes an AbortSignal, and
  // `cacheableKey` declines abortable requests — so the entry could never fire.
  // A dead allow-list entry is worse than none, because the next reader trusts
  // it. A tab whose reads are abortable by design doesn't belong on this list.
  "finances/",
  "projects/",
  "forum/",
  "thera/watches",
  "thera/signatures",
  "industry/",
  // NOTE: no "jump/" (0.118.0). The activity read is memoised on the server
  // for five minutes already, and a cyno-spot write would evict it with every
  // other jump/ GET — the spot list has to show a write at once, and caching
  // the pair buys nothing but that eviction.
];

const entries = new Map(); // key → { at, response }
let installed = false;

/** Pure: is this same-origin pathname (+search) one we may memoize? */
export function cacheableKey(url, init) {
  try {
    if (init && init.method && String(init.method).toUpperCase() !== "GET") return null;
    if (init && (init.cache === "no-store" || init.cache === "reload")) return null;
    if (init && init.signal) return null; // an abortable request is a request that expects to be superseded
    const u = typeof url === "string" ? new URL(url, globalThis.location?.origin ?? "http://localhost") : url;
    if (globalThis.location && u.origin !== globalThis.location.origin) return null;
    if (!u.pathname.startsWith("/api/")) return null;
    if (u.searchParams.get("refresh") === "1") return null;
    const rest = u.pathname.slice("/api/".length);
    if (!CACHEABLE_PREFIXES.some((p) => rest.startsWith(p))) return null;
    return u.pathname + u.search;
  } catch {
    return null;
  }
}

/** Pure: the feature segment a pathname belongs to ("/api/forum/topics" → "forum"). */
export function featureOf(pathname) {
  const m = /^\/api\/([^/?]+)/.exec(pathname || "");
  return m ? m[1] : null;
}

/** Drop every cached GET under one feature (or everything when feature is null). */
export function invalidateApiCache(feature = null) {
  if (feature == null) { entries.clear(); return; }
  for (const key of [...entries.keys()]) {
    if (featureOf(key) === feature) entries.delete(key);
  }
}

// Test seam: the cache logic without touching window.fetch.
export function createCachedFetch(original, { ttlMs = CACHE_TTL_MS, now = () => Date.now() } = {}) {
  return async function cachedFetch(input, init) {
    const raw = typeof input === "string" ? input : (input instanceof Request ? input.url : input?.url);
    const method = String(init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const pathname = (() => { try { return new URL(raw, globalThis.location?.origin ?? "http://localhost").pathname; } catch { return ""; } })();

    if (method !== "GET") {
      // A write is the one moment we know a cached read under this feature is
      // wrong. Evict before the request so a fast follow-up read can't win.
      const feature = featureOf(pathname);
      if (feature) invalidateApiCache(feature);
      return original(input, init);
    }

    const key = raw ? cacheableKey(raw, init) : null;
    if (!key) return original(input, init);

    const hit = entries.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.response.clone();

    const res = await original(input, init);
    // Only a good answer is worth remembering; an error should be retried.
    if (res && res.ok && res.status === 200) {
      if (entries.size >= MAX_ENTRIES) {
        const oldest = entries.keys().next().value;
        entries.delete(oldest);
      }
      entries.set(key, { at: now(), response: res.clone() });
    }
    return res;
  };
}

/** Wrap window.fetch once. Install AFTER installPerfProbe so the probe only
 *  ever times real network calls — a cache hit at 0ms would skew Admin → Health. */
export function installApiCache() {
  try {
    if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
    installed = true;
    window.fetch = createCachedFetch(window.fetch.bind(window));
  } catch {
    /* an uncached app is entirely fine */
  }
}
