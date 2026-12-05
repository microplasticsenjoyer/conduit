// Browser-side timing, batched and shipped to /api/health/beacon for
// Admin → Health.
//
// WHY MEASURE HERE. Cloudflare already reports what the Worker spent, and that
// number stays healthy while a member watches a spinner: it cannot see the
// network, a cold chunk download, or three sequential fetches a tab makes
// before it can paint. "How slow is the site for people" is only answerable
// where the people are.
//
// WHY A FETCH WRAPPER. Every tab defines its own authed fetch — there is no
// shared client to instrument. Wrapping window.fetch once, in one place, is
// the alternative to editing twenty components and remembering to edit the
// twenty-first. It is installed exactly once, records nothing but the duration
// and outcome of same-origin /api/ calls, and hands the original response
// through untouched: if this module throws, the app breaks, so every path in
// here is inside a try/catch.
//
// WHAT IS SENT: a route key with its query string already stripped (a `?sys=`
// or a search term is nobody's business here), a duration, and whether it
// failed. No bodies, no parameters, no character IDs — the server aggregates
// by route and day, and stores no per-person row.

const BEACON_PATH = "/api/health/beacon";

// Flush cadence. Fifteen minutes, so a page left open — the Hunter on a
// second screen reads every few minutes — sends one beacon for several reads
// rather than one per read (at 20s each read flushed alone, doubling the
// page's Worker requests). Nothing is lost by waiting: the rollup is per day,
// a busy session still ships at FLUSH_AT, and hiding or closing the page
// flushes at once.
const FLUSH_MS = 15 * 60_000;
// Ship early if a session is unusually busy rather than letting the buffer grow.
const FLUSH_AT = 60;
// Hard ceiling. If nothing can be sent (logged out, offline), old samples are
// dropped rather than accumulating for the lifetime of the tab.
const MAX_BUFFER = 200;

let samples = [];
let getToken = null;
let flushTimer = null;
let installed = false;
const tabStarts = new Map();

// "Until its data shows" (0.164.0): from opening a page to the moment its
// /api/ calls have all come back and nothing new has started for QUIET_MS.
// That needs no hook in twenty components — the fetch wrapper already sees
// every call — and it is what a member actually waits for. A page with no
// calls settles at its first paint. Abandoned, never recorded, if the member
// leaves first or hides the browser tab (throttled timers would inflate it).
export const PAGE_QUIET_MS = 600;
export const PAGE_GIVE_UP_MS = 30_000;
let page = null; // { tab, start, renderedAt, lastEnd, inflight, timer }

/**
 * Give the probe a way to authenticate. Called once auth resolves; until then
 * samples are buffered and the first flush after login carries them.
 */
export function setPerfAuth(tokenFn) {
  getToken = typeof tokenFn === "function" ? tokenFn : null;
}

export function recordSample(scope, key, ms, error = false) {
  try {
    if (!key || !Number.isFinite(ms)) return;
    samples.push({ scope, key, ms: Math.round(ms), error: !!error });
    if (samples.length > MAX_BUFFER) samples = samples.slice(-MAX_BUFFER);
    if (samples.length >= FLUSH_AT) flush();
    else scheduleFlush();
  } catch {
    /* telemetry must never break the page it is measuring */
  }
}

/** Start the clock for a tab the user just selected. */
export function markTabOpen(tab) {
  try {
    if (tab) tabStarts.set(tab, now());
    markPageOpen(tab);
  } catch { /* ignore */ }
}

/**
 * Stop it once that tab has rendered.
 *
 * No-ops without a matching open, which is deliberate: the tab showing on the
 * first page load was never "opened" by anyone, and recording ~0ms for it would
 * quietly drag every average down.
 */
export function markTabReady(tab) {
  try {
    const start = tabStarts.get(tab);
    if (start == null) return;
    tabStarts.delete(tab);
    recordSample("tab", tab, now() - start);
  } catch { /* ignore */ }
}

/**
 * Start timing a page. `start` defaults to now; the page a browser lands on
 * passes 0 — performance.now()'s origin is the navigation — so the first load
 * counts from the address bar, sign-in wait included.
 */
export function markPageOpen(tab, start) {
  try {
    abandonPage();
    if (!tab) return;
    page = { tab, start: Number.isFinite(start) ? start : now(), renderedAt: null, lastEnd: null, inflight: 0, timer: null };
  } catch { /* ignore */ }
}

/**
 * The page's component has painted; from here, wait for its calls to settle.
 * A different page painting while one is being timed means App moved there
 * on its own (a guest's landing is clamped from Home to Appraise, a login
 * return, a Back): the wait so far was for this page, so the timing follows
 * it rather than crediting a page nobody saw.
 */
export function markPageRendered(tab) {
  try {
    if (!page || !tab) return;
    if (page.tab !== tab) { page.tab = tab; page.renderedAt = null; }
    if (page.renderedAt != null) return;
    page.renderedAt = now();
    if (page.timer != null) return;
    page.timer = setInterval(checkPageSettled, 200);
  } catch { /* ignore */ }
}

/**
 * Pure. When a page counts as showing its data, or null while it doesn't yet.
 * Exported for the tests; checkPageSettled is the only caller.
 */
export function pageSettledAt(p, t, quietMs = PAGE_QUIET_MS) {
  if (!p || p.renderedAt == null || p.inflight > 0) return null;
  const last = Math.max(p.renderedAt, p.lastEnd ?? 0);
  return t - last >= quietMs ? last : null;
}

function checkPageSettled() {
  try {
    if (!page) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") { abandonPage(); return; }
    const t = now();
    if (t - page.start > PAGE_GIVE_UP_MS) { abandonPage(); return; }
    const at = pageSettledAt(page, t);
    if (at == null) return;
    const { tab, start } = page;
    abandonPage();
    recordSample("page", tab, at - start);
  } catch { abandonPage(); }
}

function abandonPage() {
  if (page?.timer != null) clearInterval(page.timer);
  page = null;
}

const layoutsSeen = new Set();
const LAYOUT_SEEN_KEY = "conduit:perf:layouts";
/**
 * Count this browser session once per menu layout it shows (0.164.0), so
 * leadership can see how many people use the classic tabs. Anonymous: the
 * server keeps one counter per layout per day, nothing per person. "Session"
 * is sessionStorage's: a reload or the SSO round trip is not a new one (a new
 * browser tab is). Without storage it falls back to once per page load.
 */
export function recordLayout(key) {
  try {
    if (!key || layoutsSeen.has(key)) return;
    layoutsSeen.add(key);
    let stored = [];
    try { stored = JSON.parse(sessionStorage.getItem(LAYOUT_SEEN_KEY) || "[]"); } catch { stored = []; }
    if (Array.isArray(stored) && stored.includes(key)) return;
    try { sessionStorage.setItem(LAYOUT_SEEN_KEY, JSON.stringify([...(Array.isArray(stored) ? stored : []), key])); } catch { /* private mode */ }
    recordSample("layout", key, 0);
  } catch { /* ignore */ }
}

/** Wrap window.fetch once to time same-origin API calls. */
export function installPerfProbe() {
  try {
    if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
    installed = true;

    const original = window.fetch.bind(window);

    window.fetch = async function perfFetch(input, init) {
      const key = apiKey(input);
      if (!key) return original(input, init);

      const start = now();
      // Only calls started while a page is being timed count toward it; one
      // left over from the page before is not this page's wait.
      const owner = page;
      if (owner) owner.inflight += 1;
      const done = () => {
        if (owner && owner === page) { owner.inflight -= 1; owner.lastEnd = now(); }
      };
      try {
        const res = await original(input, init);
        recordSample("api", key, now() - start, !res.ok);
        done();
        return res;
      } catch (err) {
        // A thrown fetch is a network failure — the slowest kind of slow, and
        // the one a server-side metric never sees at all.
        recordSample("api", key, now() - start, true);
        done();
        throw err;
      }
    };

    // Both, because they fire in different situations across browsers: mobile
    // Safari backgrounding a tab may never fire pagehide, and a desktop close
    // may never fire visibilitychange first.
    window.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
    window.addEventListener("pagehide", () => flush());
  } catch {
    /* an uninstrumented app is entirely fine */
  }
}

/** Route key for a request, or null for anything not worth timing. */
function apiKey(input) {
  try {
    const raw = typeof input === "string"
      ? input
      : (input instanceof Request ? input.url : input?.url ?? String(input ?? ""));
    if (!raw) return null;

    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null; // ESI, zKill, Discord CDN
    if (!url.pathname.startsWith("/api/")) return null;
    // Never time the beacon with the beacon.
    if (url.pathname === BEACON_PATH) return null;

    return url.pathname;
  } catch {
    return null;
  }
}

function scheduleFlush() {
  if (flushTimer != null) return;
  flushTimer = setTimeout(() => { flushTimer = null; flush(); }, FLUSH_MS);
}

async function flush() {
  if (flushTimer != null) { clearTimeout(flushTimer); flushTimer = null; }
  if (!samples.length || !getToken) return;

  // Taken before the await so samples arriving mid-flight aren't lost with the
  // batch if the POST fails.
  const batch = samples;
  samples = [];

  try {
    const token = await getToken();
    if (!token) return;
    await fetch(BEACON_PATH, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ samples: batch }),
      // Lets the request outlive the page on a close/navigate flush.
      keepalive: true,
    });
  } catch {
    // Dropped on purpose. Retrying telemetry through a failure means a browser
    // that is already having a bad time sending more requests.
  }
}

function now() {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}
