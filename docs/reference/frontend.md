# Frontend layout, shared components, URL routing, styling

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## Frontend layout

`src/main.jsx` → `src/App.jsx`. `App.jsx` owns the top-level tab state, drives
the appraise flow inline, and dispatches every other tab to its component.
**Every tab component is code-split**: App.jsx wraps them in `React.lazy` (the
`lazyTab` helper, `src/lib/lazyTab.js` since 0.142.0 — Hunt lazy-loads its two
inner tabs with it too) inside one `<Suspense>` with a skeleton fallback, so the
initial bundle carries only the shell + appraise flow and each tab's chunk
(react-markdown, charts, the bundled changelog, …) loads on first open. A
failed chunk import (deploy rotated the hashed filenames under an open
session) triggers one automatic reload — timestamp-guarded against loops —
before surfacing to the ErrorBoundary. `vite.config.js` additionally pins
react/react-dom into their own long-cached `react` chunk (Rolldown
`advancedChunks` — Vite 8 bundles with Rolldown, which doesn't take the old
`manualChunks` object form). Its `esfSdePlugin` (0.112.0) serves
`virtual:esf-sde`: at build it emits a **gzipped** copy of `@eveshipfit/sde`'s
10 MB `sde.dat` (~2.3 MB) as a hashed asset — Cloudflare doesn't compress an
octet-stream `.dat` on the way out — and exports its URL; under `vite serve` it
points at the raw file. Keep new tab-level features inside their tab's
component tree so they stay out of the entry chunk.

**The top bar is five menus** (0.112.0): **Trade** (Appraise · LP Store ·
Build Calculator · Industry), **Fleet** (Doctrines · Fleet Comp · SRP), **PvP** (Hunt ·
Killboard · Warzone), **Navigation** (Map · Routes — Route Planner, Jump Planner, Pochven and Thera as inner tabs) and **Corp**
(Alliance Finances · Forum), defined once as `TAB_OPTIONS` in
`src/lib/navMenus.js` with a one-line description per page. It replaced ten
side-by-side tabs that wrapped onto three lines on a phone and gave the most-
and least-used pages the same slot. **Only the grouping changed**: every page
keeps its own `?tab=` value, so deep links, the ⌘K palette, link previews,
`VALID_TABS` (derived from `TAB_OPTIONS`) and guest gating
(`filterTabOptions` trims each menu, and drops an empty one) are untouched.
Each menu is a **split button** (`Tabs.jsx`'s `GroupDropdown`): clicking the
name of a menu you're not in opens the page you last used there
(`menuTarget` + `readLastUsed`, per browser in localStorage, falling back to
the first page — Trade → Appraise, which is also a guest's landing page; a
member's is Home); clicking the name of the
menu you're in, or its ▾, opens the list. **Since 0.123.0 the list opens on
hover with a mouse and on the first tap with a finger** (`nameAction` /
`caretAction` in `navMenus.js`, keyed on the `pointerType` of the press: a
touch's first tap opens rather than navigates, its second goes to the
last-used page — or closes, in the menu you're in; a mouse click on the name
still goes straight to the page; the keyboard keeps the split button). Which
list is open lives in `Tabs`, not per menu, so only one is ever open and
sliding the mouse along the bar swaps them; a closed bar waits
`HOVER_OPEN_MS` (90) before a list opens so a passing pointer doesn't flash
one, and a list stays `HOVER_CLOSE_MS` (180) after the mouse leaves. Hover is
filtered on `pointerType === "mouse"` — touch fires `pointerenter` too. Since
0.163.0 a phone draws no menu bar at all: the menus are the bottom tab bar
(`BottomNav.jsx`, see "The app bars" below). A new page is a child in one of the five menus — with a
`description`, which `navMenus.test.js` requires — not a sixth menu — **and an
entry in `CLASSIC_TAB_OPTIONS`**, which the same test fails without — **and a
name in `functions/_shortlinks.js`'s `PAGE_PATHS` with its two
`run_worker_first` entries** (`/<page>`, `/<page>/*`), which
`_shortlinks.test.js` and `worker/cron.test.js` fail without.

**Private pages** (0.153.0): a page only certain characters may open (Conduit
ships none) is `navMenus.js`'s `PRIVATE_PAGES`, never `TAB_OPTIONS`.
`withPrivatePages(options, allowed)` adds it to the bar (end of its menu, or
after its `after` page on the classic bar) and the palette only once the
server has confirmed access. Conduit ships no private page, so App has no
access hook for one: adding one means a hook that asks the server, passing its
allowed list to `withPrivatePages`, and bouncing anyone else off its `?tab=`.
It gets no `PAGE_PATHS` short link, `run_worker_first` pair or
link preview, so nothing advertises it. Its endpoints gate themselves (404).

**Inner pages** (0.142.0): a page can live *inside* a bar entry as one of its
inner tabs instead of having an entry of its own — PvP Discovery is Hunt's
**Fights** tab (`docs/features/hunt.md`), and since 0.151.0 the Jump Planner
and Thera (and since 0.176.0 Pochven, `docs/features/pochven.md`) are inner
tabs of **Routes**, after the Route Planner (`docs/features/route-planner.md`). It is an `INNER_PAGES` row in
`navMenus.js` (`value`, `parent`, `label`, `description`, `palette`); the
parent's inner tabs, its own page first, are `INNER_TABS[parent]`. The page
keeps its own `?tab=` value, component, link preview (`STATIC_META`),
`PAGE_PATHS` name and guest gating — only the bar changes: App passes
`barValue(tab)` to `Tabs` so the parent lights up, adds `innerPageValues()` to
`VALID_TABS`, and the ⌘K palette lists each inner tab by its `palette` name
(`paletteEntries`, which also drops one a guest may not open). Switching
between inner tabs is an in-page view switch, so it **replaces** the history
entry (`navigateTo(tab, params, { replace: true })`). `navMenus.test.js` holds
an inner page off the bar and its parent on it.

**The classic tabs are an opt-in** (0.112.0, after a member said they preferred
the old bar): **Tabs: Menus | Classic** in the footer (`NavLayoutToggle.jsx`)
redraws the bar as the old flat list — the pre-0.112.0 order, Navigation still
its one dropdown (Map · Warzone · Routes since 0.151.0), Fleet Comp beside Doctrines —
from `CLASSIC_TAB_OPTIONS` in `navMenus.js`. It is built from `TAB_OPTIONS`'
own page objects, so a label or description is written once, and
`navMenus.test.js` holds the two to the same set of pages. **Only the bar
follows the choice**: `VALID_TABS`, the ⌘K palette and guest gating keep
reading `TAB_OPTIONS` (guests get `filterTabOptions` over whichever bar is
drawn). The choice is per browser (`useNavLayout`, localStorage
`conduit:nav:layout`, followed across tabs by the `storage` event) and **phones
always get the menus** — `effectiveLayout` ignores the choice at
`NARROW_QUERY` (≤640px, the bar's own breakpoint), and the footer hides the
switch there, since the old bar ran onto three lines on a phone. The classic
bar draws with the `classic` variant's tighter padding (11px a side): eleven
tabs at the menus' padding wrapped even at 1440px, at 11px they held one row
from a 1280px window (1366px on a Navigation page, whose "· Warzone" suffix is
~85px). Hunter (0.115.0) made it **twelve**, which hold one row from a 1366px
window (1440px on a Navigation page) — measured, not estimated — and narrower
than that they wrap, as the old bar did. Hunter is its own classic tab rather
than a fifth child of Navigation because the members who asked for it asked
for it to be one click away. Market Signals (0.117.0) made it **thirteen**, after LP Store (the Build Calculator holds that slot since 0.152.0) — not measured;
expect the classic bar to wrap a little sooner. The Jump Planner (0.118.0) is
the last child of the classic Navigation dropdown rather than its own tab, so
the bar stays at thirteen. Hunt (0.142.0) folded PvP Discovery into the
Hunter's tab, so the bar is **twelve** again — one tab fewer, so it wraps no
sooner than at thirteen.

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|

| `home` | `Home.jsx` | Header logo · ⌘K · the bare URL for a corp member | The corp landing page (0.131.0): what needs you, then a digest of PvP, kills, doctrine stock, warzone and — last — the forum. No endpoint of its own. See `docs/features/home.md`, which also holds the landing rules (`lib/landing.js`). |
| `about` | `About.jsx` | Footer version number (clickable) | App version + a random corp quote (`quotes.js`) + cumulative appraisal stats (`/api/appraisal/stats`, deduped server-side) + the last 10 changelog entries (the **head** of CHANGELOG.md, cut after the 10th `### ` heading by the `changelog-head` virtual-module plugin in `vite.config.js` — `?raw` used to bundle the whole ~120 kB history into the About chunk — parsed by the pure `changelog.js` helper). Open to guests and non-corp logins (stats are aggregate + anonymous; a 403 on stats degrades to changelog-only). |

**The app bars (0.163.0).** Signed in, the header is **one 56px row**. On a
desktop it holds the logo, the five menus (App passes `<Tabs variant="bar">`
as Header's `nav`: they fill the row's height so the active underline sits on
its bottom edge, and drop the "· page" suffix because the page header says
the page), search, the EVE clock and the character chip. The classic tabs
don't fit one row, so with Classic chosen they stay a second row under the
header (`.navWrap`). On a **phone** (`useNavLayout().narrow`, ≤640px) the
header is the logo, the open page's name and its menu (`page`), a search
button and the portrait; the menus are **`BottomNav.jsx`**, a fixed tab bar
(Home, the first three menus, More — a guest gets four menus and no Home)
whose menu slots open a sheet listing that menu's pages with their
descriptions, and whose More sheet lists the menus that don't fit plus
Profile / Admin / About. The slots and sheets are the pure
`lib/bottomNav.js` (`bottomNavLayout`, `activeSlot`). With the bottom bar the
page header keeps only its page controls (`PageHeader compact`), and
`.app[data-bottomnav]` pads the page so the footer clears the bar. The corp
quote moved from the header to **About** (under the version) and the **loading
screen** (`LoadingScreen.jsx`, App's auth wait and tab-chunk `Suspense`
fallback); never the footer. Signed out, the header stays the big logo with the tagline. Narrower desktops shed extras before the menus could collide with the right side (the 1.25 zoom leaves ~1024 layout px at 1280): under 1500px the search label and your name go, under 1180px the clock, and under 1020px the menus take a second row of the header.

Shared components: `Header.jsx` (logo + character chip with the account
dropdown — Profile / Admin / Disconnect; a live **EVE time (UTC) clock**
(`EveClock.jsx`, ticking `HH:MM:SS`) sits next to the chip, hidden on phones,
beside a `⌕ ⌘K` button that opens the **command palette** —
`CommandPalette.jsx`, lazy-loaded on first open (through `lazyTab`, so a
chunk a deploy rotated away reloads the page instead of erroring), also bound to Ctrl/⌘+K in
App.jsx: tabs (filtered to what the member may see, matched by label **and**
by what each tab contains — `paletteLogic.js`'s `TAB_KEYWORDS`/`scoreTab`, so
"assets", "alts" or "fittings" find their tab; a label hit always outranks a
keyword hit), systems via
`/api/pvp/systems`, forum topics via `?q=`, SRP fleets filtered locally;
picking one calls App's `navigateTo(tab, params)`, which pushes the URL and
bumps `tabNonce` (the key on the tab `<Suspense>`) so a deep-link into the
already-open tab remounts it and it re-reads the query string),
`SetDestination.jsx` (the **⌖ Set destination / + waypoint** pair for a side
panel, and the `MapContextMenu` right-click menu the Warzone and Universe maps
open on a system — both call `lib/esiUi.js`; since 0.115.0 also
`runSetDestination(auth, id, mode, name, relogin)` for a one-button caller,
and a `relogin` (`{ tier, returnTab }`) prop/argument for the "Log in again"
offer when the session lacks the waypoint scope — the Hunter passes the
`hunter` tier for a paid guest, who must never be sent to the member consent
screen),
the corp quote from `src/lib/quotes.js` is on About and `LoadingScreen.jsx` since 0.163.0), `Tabs.jsx` (the
five-menu top bar and every sub-tab row: a menu is a split button — name +
▾ — whose list describes each page and opens on hover / first tap, and whose name appends the active page
(`Navigation · Thera`) on the classic row — the one-row header's `bar`
variant drops it, since the page header right under says the page; Left/Right move focus between menus, Up/Down walk an open list; a bar of
plain tabs is still an ARIA tablist, a bar of menus a `navigation` landmark —
including the classic bar, whose plain tabs then say `aria-current="page"`
instead of `role="tab"`), `NavLayoutToggle.jsx` (the footer's **Tabs: Menus |
Classic** radio group), `AuthGate.jsx`
(the login screen, own module.css — **two** buttons since 0.103.0: a member /
applicant login granting the full scope set, and a guest login granting
**none**. It has no corp-rejection branch despite years of this line claiming
one: a non-corp character logs in fine and is clamped to Profile by App.jsx.
Since 0.147.0 it shows nothing else — no page list, no paid-guest sentence —
so a non-member can't see what the tool holds before logging in; the render
test asserts no page name appears),
`Toast.jsx` (global toast outlet, driven by `lib/toast.js`; supports an
optional action button — e.g. the Income Statement's delete-Undo),
`ConfirmButton.jsx` (two-click arm-then-confirm destructive action — the
app-wide replacement for `window.confirm`; armed state styled globally via
`[data-confirm-armed]`), `SortTh.jsx` (sortable `<th>` with a real button +
`aria-sort` — use it for any new sortable column header),
`ErrorBoundary.jsx` (top-level React error catcher), `IncomeCharts.jsx` +
`Sparkline.jsx` (chart primitives), `MarkdownText.jsx` (renders user Markdown
via react-markdown + remark-gfm, raw HTML disabled — used by the Forum; also
parses the safe custom tokens `@[mention]`, `[c=NAME]…[/c]` color, `[u]…[/u]`
underline, `[spoiler]…[/spoiler]`, and the block-level `[details=Title]…
[/details]` dropdown, exports `COLOR_PALETTE`, and renders post images via a
fallback-on-error `<img>`).

Tab-local React-free modules (same split as `markdownTokens.js` — e.g.
`jumpLogic.js`, `hunterLogic.js`, `fleetCompLogic.js`) are documented with their
feature, under "Frontend modules" in `docs/features/<feature>.md`.

`src/lib/`:

- `apiCache.js` — `installApiCache()` wraps `window.fetch` **once** (installed
  right after `installPerfProbe` so the probe only ever times real network
  calls) and answers a repeat same-origin GET on an allow-listed `/api/*`
  prefix from memory for 60s. Tabs unmount on switch, so before this every
  switch back refetched everything the tab had thirty seconds ago. Not
  stale-while-revalidate (a component handed a cached body never hears about a
  fresher one, so instead the entry simply expires); **allow-list, not
  deny-list** (`CACHEABLE_PREFIXES`), so a polling route — the Fleet Comp
  sheet, Health, the beacon — can never be cached by accident; any non-GET to
  `/api/<feature>/…` evicts every cached GET under that feature; `?refresh=1`,
  `cache: "no-store"` and an `AbortSignal` bypass it; only 200s are kept;
  `invalidateApiCache()` is called on character change. `createCachedFetch` is
  the unit-tested core.
- `esiUi.js` — `setDestination(token, systemId, mode)` → ESI
  `POST /ui/autopilot/waypoint/` (`set` clears the route, `add` appends,
  `first` inserts at the front); `tokenHasScope` reads the JWT's `scp` (a
  string for one scope, an array for several) so the button can offer a
  re-login instead of a 403; `waypointUrl`/`describeWaypointFailure` are pure.
  Browser → ESI directly (esi.evetech.net is already in the CSP `connect-src`).
- `navMenus.js` (0.112.0) — the top bar: `TAB_OPTIONS` (the five menus, a
  description per page), `tabValues`/`tabEntries` (what `VALID_TABS` and the ⌘K
  palette derive from), the inner pages (0.142.0: `INNER_PAGES`, `INNER_TABS`,
  `barValue`, `innerPageValues`, `paletteEntries` — see "Inner pages" above), `groupOf`, `menuTarget` (last-used page, else the
  menu's first) and `readLastUsed`/`rememberLastUsed`; since 0.123.0
  `nameAction`/`caretAction` (what a press on a menu's name / ▾ does, by
  pointer type — hover on desktop, first tap on touch) and
  `HOVER_OPEN_MS`/`HOVER_CLOSE_MS`; plus the classic layout
  — `CLASSIC_TAB_OPTIONS`, `NAV_LAYOUTS`, `NARROW_QUERY`, `normalizeLayout`
  (anything but `"classic"` is the menus), `effectiveLayout` (always the menus
  on a phone), `optionsForLayout` and `readNavLayout`/`saveNavLayout`.
  React-free and tested.
- `useNavLayout.js` (0.112.0) — `useNavLayout()` → `{ pref, layout, narrow,
  choose }`: the member's choice, what is drawn (the menus on a phone, via a
  `matchMedia` listener), and the setter, which writes localStorage; a
  `storage` listener follows a change made in another tab.

- `singleFlight.js` — `singleFlight(fn)`: collapses concurrent calls of an async
  function into one shared in-flight run, resetting the slot once it settles.
  React-free + unit-tested. Used by `eveAuth.js` so parallel callers can't fire
  parallel token refreshes against a refresh token EVE rotates on every use.
- `usePanZoom.js` — `usePanZoom(world)`: the shared pan/zoom behind both SVG
  maps (Warzone + Universe Map). Wheel zoom about the cursor, drag to pan,
  two-finger pinch, plus `zoomBy`/`reset`/`focusOn`. Two workarounds in here
  are load-bearing and must not be re-derived: the wheel listener is attached
  natively with `{ passive: false }` because React's synthetic `onWheel` is
  passive, and pointer capture is deferred until the pointer moves >4px
  because capturing earlier makes Firefox dispatch the click to the `<svg>`
  instead of the node, silently breaking selection. Changing `world`
  re-frames the viewport — that's how a warzone/region switch resets it.
- `useUnitsPerPixel.js` — `useUnitsPerPixel(svgRef, vb)`: map units per CSS
  pixel under `preserveAspectRatio="meet"`, via a `ResizeObserver`. Anything an
  SVG should draw at a *constant on-screen size* divides by this — a font-size
  or stroke written in map units renders ~3px on a phone. Null until measured.
  Used by the Universe Map and the Jump Planner's route map (label sizing).
- `useLongPress.js` — `useLongPress((id, x, y) => …)` returns a per-node prop
  factory (`<g {...longPress(id)}>`) that fires after a touch/pen pointer has
  rested `LONG_PRESS_MS` (500) within `LONG_PRESS_SLOP_PX` (10). The touch
  stand-in for right-click on the Warzone and Universe maps — Android fires
  `contextmenu` on a long press, iOS Safari never does. Mouse pointers are
  ignored (they have right-click). Its move/up listeners are on `document`,
  not the node, because `usePanZoom` takes pointer capture past 4px and the
  node then never hears the pointer again; and `onPointerDown` does **not**
  stop propagation, so a drag that starts on a system still pans. The maps'
  `.map` rules set `-webkit-touch-callout: none; user-select: none` so iOS
  doesn't put its own callout over the menu, and `MapContextMenu` ignores
  outside presses for 400ms after opening — the finger lifting after the press
  still lands a `pointerup` on the map.

- `visiblePoll.js` (0.160.0) — `useVisibleInterval(callback, intervalMs)`:
  a silent refresh that skips its ticks while the browser tab is hidden and
  runs once straight away on return if one was missed (`pollDue`, pure). The
  caller's own first load counts as the first run. Used by Warzone (5 min) and
  the Map tab (15 min).
- `useNow.js` — `useNow(intervalMs = 30_000)`: a ticking clock for anything
  rendered from elapsed time, stopped while `document.hidden` and caught up on
  return (the discipline the pollers and `whTracking` already follow). Without
  this tick a countdown computed at render never counts down (Industry's job
  bars, the Hunter).
- `pollPacing.js` — the shared "in use / dozing / dormant" constants a polling
  tab paces itself by (`DOZE_MS`, `DOZE_AFTER_MS`, `DORMANT_AFTER_MS`,
  `MAX_BACKOFF_MS`, `ACTIVITY_EVENTS` — no `mousemove`). Fleet Comp's sheet
  (`fleetCompLogic.js`'s `pollDelay`) reads them.
- `whTracking.js` — `useLocationTracking(auth, { enabled, onJump, storageKey,
  tier, returnTab })`: the pilot's own ESI location, polled every 5s from the
  browser (it costs the Worker nothing) — the Hunter's "Track me". `storageKey`
  keeps each tab's on/off switch separate (Hunter's is `conduit:hunter:tracking`),
  `tier` picks the re-login (`hunter` for a non-corp pilot) and `returnTab`
  where it lands. A guest-door session is `needsScope` up front (its token has
  no `scp` to read). `enabled: false` pauses the poll without touching the
  stored switch (the Hunter's region view). Returns `lastSeenAt` and `failing`
  (three failed polls in a row, not 403s). `readLocationOnce(auth)` →
  `{ systemId } | { needsScope } | { error }` is the Jump Planner's one-shot
  **📍 Me**. `whTracking.test.js` pins its outcomes with `fetch` stubbed. The
  name is historical (it was written for the Chain tab).
- `perf.js` — the browser-side timing probe behind Admin → Health:
  `installPerfProbe()` (wraps `window.fetch` **once**, at App import time, to
  time same-origin `/api/*` calls — there is no shared authed fetch in this app
  to instrument, so the alternative was editing twenty components and
  remembering the twenty-first), `markTabOpen`/`markTabReady` (tab click →
  first render, stopped by the `<TabTimer>` inside App's Suspense boundary so it
  fires when the tab is actually on screen), `markPageOpen`/`markPageRendered`
  (0.164.0, "until its data shows": `markTabOpen` starts it, App's tab
  initializer starts the landing page at 0 = navigation start, `<TabTimer>`
  marks the paint, and the fetch wrapper counts that page's in-flight calls;
  the pure `pageSettledAt` decides when it is quiet), `recordLayout` (one
  anonymous count per session per menu layout — App's hook sits **before** the
  early returns), `setPerfAuth` and the batching
  flush (since 0.115.0 one beacon per **15 minutes** — `FLUSH_MS`, was 20s, which
  sent a request per few clicks and, on a roaming Hunter page, one per jump —
  or sooner at `FLUSH_AT` 60 samples, and always on hide/close). Strips query strings before recording, never touches bodies, and every
  path is inside a try/catch — telemetry must not break the page it measures.

- `userPrefs.js` — `useSyncedPrefs(auth)`: syncs trading prefs (default
  station, taxes, broker fee, LP price, mfg tax) and Home's recent pages
  (`recentPages.js`; App pushes them at most once a minute, only after
  hydration, and flushes a waiting one with `pushPrefs(partial, { now: true })`
  on the way out) between localStorage and
  `/api/prefs`. The debounced push is flushed on `visibilitychange`/`pagehide`
  with `keepalive: true`, so a change made right before closing the tab reaches
  the server.
- `format.js` — `timeAgo`, `fmtIsk` (compact ISK, k/M/B/T), `fmtDate` (full
  ledger/audit timestamp) and other formatters. Use these instead of redefining
  per-component copies — the old local `fmt`/`fmtDate` duplicates in Fund/
  IncomeStatement/Inventory/SrpTab were consolidated here (SRP keeps one
  `fmtDate` variant that appends a timezone suffix for kill timestamps, in
  `src/components/srpFormat.js`).

- `militias.js` — Faction Warfare militia ID → name table (shared by Admin
  panel + Profile).
- `shareLink.js` (0.174.0) — the header's Copy link: `currentShareLink()`,
  `shareLinkFor(href, idOf)`, `shortPageLink`, `compactQuery`, `TAB_PATHS`, the
  planners' `registerShareLookup`, and the route codec
  (`encodeJumpParams`/`encodeRouteParams`, `decodePageCode`). **Imported by the
  Worker** (`functions/_shortlinks.js`), so it stays React-free, import-free
  and touches `window` only inside functions. Codes are versioned by their
  first byte; never reorder `ROUTE_SIZES` / `ROUTE_HOURS`.
- `toast.js` — `showToast(message, { actionLabel?, onAction?, duration? })` +
  the store that `Toast.jsx` subscribes to; the optional action renders as a
  button in the toast (used for undo flows).
- `quotes.js` — the curated corp-quote list shown on About and the loading screen (static
  file; adding a quote is a one-edit change, no DB or admin UI).

### URL routing

SPA, no router library — query params drive state. **Top-level tab switches
`pushState`** one history entry each (App.jsx's `handleTabChange`), and a
`popstate` listener re-derives tab + sub-tab (+ `?a=` appraisal slug) from the
URL, so browser Back/Forward walk between top-level views. **Everything inside
a tab keeps using `replaceState`** (sub-tabs, SRP fleets, PvP scans …) —
in-tab clicks mutate the current entry instead of stacking history, and
components restore that deep state from the URL when they (re)mount. **The
Forum is the one exception (0.178.0):** opening another forum view (a board,
a topic, a search, a profile, Latest) pushes an entry and the Forum listens
for `popstate` itself, so Back walks forum → board → index like any forum
(`forumNav.js`'s `isNewForumView`; paging and post focus still replace).
App.jsx also keeps `document.title` in sync per tab (mirroring
`functions/_meta.js`'s `STATIC_META` lines). The params:
- `?a=<slug>` — loads a saved appraisal on mount.
- `?tab=<tab>` — opens a top-level tab.
- `?sub=<sub>` — selects the Finances / Doctrines (`?tab=inventory`) / Admin
  sub-tab.

- `/<page>` (0.114.0) — a name for every top-level page: `/srp`,
  `/killboard`, `/doctrines` (→ `inventory`), `/fleets`, …
  (`PAGE_PATHS` in `functions/_shortlinks.js`). The Worker 302s it to
  `/?tab=<page>` with the rest of the query string, so the SPA itself still
  never routes on a path (`/discord/callback` aside); the address bar shows the
  `?tab=` form once the page opens. Since 0.174.0 `/jump/<code>` and
  `/route/<code>` (`/routes/` too) carry a **packed route** the Worker unpacks
  into the planner's params (`lib/shareLink.js`; see `worker.md`), and since
  0.178.0 `/forum/<code>` a forum board, topic or post.

- `?tab=about` — the About screen (version + appraisal stats + changelog),
  normally reached by clicking the footer version number.
- Legacy `?tab=fund` / `?tab=projects` redirect into `?tab=finances`;
  `?tab=corpstats` redirects into `?tab=killboard` (Corp Stats is now the
  Killboard Overview).
- `/discord/callback` — Discord OAuth lands here. `App.jsx` opens the Profile
  tab and `useDiscordLink` finishes the link + cleans the URL.

### Styling

**Type scale (0.131.0).** `src/index.css` defines `--fs-2xs` 10px, `--fs-xs`
11px, `--fs-sm` 12px, `--fs-md` 13px, `--fs-base` 15px, `--fs-lg` 17px and
`--fs-xl` 22px. Component CSS uses a token for **any size of 13px or less**
(a review found ~40 distinct sizes, with 9–10px the most common). Desktop
paints everything ×1.25 (`--ui-zoom`), phones don't, so under 768px `--fs-2xs`
becomes 11px and `--fs-xs` 12px: nothing on a phone is drawn under 11px.
`Tabs.module.css` is the one deliberate exception — the classic bar's one-row
fit was measured at its literal sizes. Larger display sizes stay literal.

**Touch targets (0.162.0).** `--tap` is `0px` on desktop and `40px` at phone
width (≤640px). Every shared control carries `min-height: var(--tap)` (`segBtn`,
`innerNavBtn`/`innerNavOn`, the `uiBtn` family, Tabs' `.tab`), and so does each
page's own small button (range pickers, chart toggles, map and warzone
controls, Forum's icon buttons, Doctrines' filter pills). A new button on a
phone-reachable page gets the same line; `touchTargets.test.js` pins the
token and the shared set. Dense list rows, table sort headers and inline text
links are left at their size on purpose.

**Page width (0.145.0)** — the header (`Header.module.css` `.inner`) and the
classic tab row are both 1500px wide on every page. The classic row renders in App's
`.navWrap`, *outside* `<main>`, so it no longer moves when a page switches
between the narrow 1100px column and `.mainWide` (`WIDE_TABS`); only the page
body under it changes width.

**Shared pieces (0.131.0)** — reuse these rather than re-declaring them:

- `PageHeader.jsx` (0.161.0) — **every page but Home** opens with App's
  header: the title and one-line description from `navMenus.js`'s
  `pageMeta(barValue(tab))` (inner pages take their parent's, so Hunt and
  Routes keep one header across their inner tabs; a private page reads
  `privatePageMeta` and shows only for its owner). App's `NO_PAGE_HEADER` set
  lists the exceptions. A page component **never draws its own title** — at
  most a dim one-line note (`.pageNote`/`.sub`) under its inner tabs.
- **Copy link** (0.174.0) — `PageHeader` ends its right slot with a
  `🔗 Copy link` button on every page but a private one (`hasShareLink`); on
  a phone (`compact`) the header bar draws it as an icon beside search
  instead (`Header`'s `onShare`). It copies `lib/shareLink.js`'s
  `currentShareLink()`: `?tab=x&…` becomes `/<page>?…` (`shortPageLink`,
  `TAB_PATHS` — mirror-tested against `PAGE_PATHS`), and a planner that has
  called `registerShareLookup(systemIdOf(u))` while mounted (Jump, Route) gets
  its params **packed** into `/<page>/<code>` (`shareLinkFor`). The Forum's
  code is its own IDs, so it packs with no lookup (`SELF_CONTAINED`); its 🔗
  post button copies the same packed form. The address
  bar keeps the readable URL; `writeUrlParams` leaves `:` and `,` unescaped.
- `PageActions` (exported from `PageHeader.jsx`) — a page's page-wide buttons
  (New fleet, Refresh, a view switch, a picker) go in `<PageActions>…</PageActions>`
  and portal into the header's right slot through `PageActionsContext`, which
  App provides around the tab `<Suspense>`. With no host (render tests, which
  run `react-dom/server`) it renders inline, so tests still see the buttons.
- `.pageTitle` (global) — the class the header's title composes, in the Trust
  Fund header's accent mono caps; `.pageSubtitle` is the dim mono line under it.
- `.innerNav` / `.innerNavBtn` / `.innerNavOn` (global, 0.161.0) — the one
  underline row for a page's **inner views** (Hunt, Routes, Killboard, Admin,
  Industry compose it; `Tabs.jsx`'s `variant="sub"` draws the
  same look for Alliance Finances, Doctrines, SRP and Forum). It scrolls
  sideways on a phone instead of wrapping.
- `.segNav` / `.segBtn` / `.segOn` (global, 0.145.0) — the segmented pill, now
  only for **filters and toggles inside a view** (Thera's Connections / My
  Alerts, a time window, Open / Closed). A page's views are `innerNav`.
- `.sectionTitle` (global) — the small accent caps line that opens a panel.
- `.emptyState` (global) — page-level "nothing here"; compact inline empties
  keep their own rule.
- `StatTile.jsx` — label over a figure with optional sub-line; `tone` is
  `sell` / `buy` / `loss` / `warn` (`kill` aliases `sell`) and colors the value
  — and since 0.145.0 the tile's top rule and a faint wash (the Trust Fund
  tiles' family colors; a toneless tile keeps a neutral rule). Its custom
  properties are `--tile-fam` / `--tile-wash`, deliberately not `--fam`:
  `FundTiles` sets `--fam` on a wrapper, and a same-named property on the tile
  would shadow it; `big` marks a row's headline tile. It replaced eight local `Tile` /
  `Stat` components. **Not** used by the Jump Planner's `Tile` or Fleet Comp's
  `Kpi`, whose family colors and fixed line heights were validated as a set.
- `InfoTip.jsx` — an ⓘ that explains a figure on hover, keyboard focus **and
  tap** (a `title=` is invisible on a phone). A real button tied to its popover
  with `aria-describedby`; Escape or an outside press closes a pinned one. The
  popover is `position: fixed`, placed by the pure `infoTipLogic.js`
  `placeTip` (clamped to the viewport, flips above when there is no room
  below, converts for the desktop zoom) — an absolutely-positioned popover
  would be clipped by a table's `overflow-x: auto` wrapper. `SortTh` takes
  `info` / `infoAlign` and renders the tip as a **sibling** of the sort button
  (a button inside a button is invalid, and opening the tip must not sort).

**Wormhole-class colors.** Thera's class swatches (`.cls_*` in
`Thera.module.css`, one per key in `whClasses.js`'s `CLASS_ORDER`) carry
meaning — C1 a calm blue running to a hot C6 red — so they stay fixed hues
rather than theme variables.

Each component has a co-located `*.module.css` (CSS Modules, scoped classes).
Global theme + CSS variables live in `src/index.css` (`--accent`, `--bg-panel`,
`--sell`, `--buy`, `--danger`, `--warning`, `--insurgency`, `--text-dim`,
mono/UI font vars, etc.). Match the
existing dark, mono-font, terminal-ish aesthetic when adding UI.

**The logo** is a plain placeholder mark in the theme's orange. It ships at
four sizes in `public/`: `logo.png` (512 — the 512 icon link, the manifest and
every `og:image`, via `functions/_meta.js`'s `LOGO`), `apple-touch-icon.png`
(180), `logo-128.png` (128 — the header, drawn 72px tall, 44px on a phone) and
`favicon-64.png` (64). Replace all four with your corp's art at the same sizes.
If you change the art later, give the two logo files new names (and update
`index.html`, `manifest.webmanifest`, `Header.jsx` and `_meta.js`) so Discord's
preview cache picks the new image up.

**Buttons & error banners** — `src/index.css` defines the shared vocabulary:
`.uiBtn` (accent glow-outline, the default action), `.uiBtnSolid` (solid
accent + `--on-accent`, primary CTA), `.uiBtnGhost`, `.uiBtnDanger`, and
`.errorBanner` (the one inline-error strip). Component modules pick these up
with `composes: uiBtn from global;` under their existing local class names
(see `Admin.module.css` / `Profile.module.css`) — don't hand-roll new button
styles. Destructive actions use `ConfirmButton` (never `window.confirm`);
sortable headers use `SortTh` (global `.thSortBtn` makes the inner button
inherit the header's typography).

**Tables** — new data tables should center their `th`/`td` by default. Add the
global `dataTable` class (defined in `src/index.css`) to the `<table>` to get
that for free, or center in the component's own module. Existing tables keep
their bespoke alignment — the helper is opt-in so it never reflows them.
**Since 0.145.0 both `dataTable` and `uiTable` also carry the shared table
look**: mono caps header (`table.x thead th`, so it outranks a module's
`.table th` whatever the load order), a faint rule between rows, tabular
numerals and an accent-soft row hover. `uiTable` is that look **without** the
centering, for the older left-aligned tables (Admin, SRP, LP Store, Appraise
results, Profile, Hunter, PvP Discovery, Jump Planner, Income Statement, About,
CorpProjects, Multi-station). Header color, row rules and `border-collapse` sit
at zero specificity (`:where`) so a module's active-sort or accent header still
wins. A new table carries one of the two. Never put `display: flex` on a
`<td>` — it drops out of the row box and its row rule draws short (Thera's
Statics and the old Market Signals item cell had it); wrap the content in a `<div>`. For
long tables, cap the wrapper height with `overflow-y: auto` and pin the header
with `position: sticky; top: 0` (see `CorpProjects`/`PvpContentDiscovery`).

**Wide tables on phones** — `.app` sets `overflow-x: clip`, so a table wider
than the viewport is **silently truncated**: no scrollbar, no way to reach the
columns past the edge. Two fixes exist and a table needs exactly one. Either
wrap it in an `overflow-x: auto` container (what Thera / PvP Discovery /
CorpProjects do — required if the header is `position: sticky`), **or** add the
global `scrollTable` class to the `<table>` itself (`src/index.css`), which at
≤700px — and in the 768–875px **zoom band**, where the desktop ×1.25 zoom
leaves under 700 CSS px of layout (an iPad in portrait) — makes it a block with `width: max-content; max-width: 100%; overflow-x:
auto` — the GitHub-markdown idiom, which keeps column alignment because
`thead`/`tbody` stay row-groups in one anonymous table box. **Never both**: a
scroller inside a scroller makes a sticky header stick to the table's own box
instead of the wrapper, i.e. stop sticking. It is written `table.scrollTable`
deliberately — `index.css` is the entry stylesheet and every tab's CSS Module
arrives in a lazily-loaded chunk *after* it, so a module's own
`.table { width: 100% }` would otherwise win the cascade at equal specificity.
A viewport rule can't see a **half-width card**: a table in a two-column grid
can overflow at laptop widths no media query catches. Make an element around
the table a size container (`container-type: inline-size`) and tighten the
table with `@container` rules, with an `overflow-x: auto` wrapper as the
fallback — Killboard's hull performance (`.hullFit` in `CorpPvpStats`) is the
model. **Never put the container above an `InfoTip`**: a size container is the
containing block of its fixed descendants, so the popover lands off its
button. A table that spans the page can use a plain media query instead. Checking a table: render it at 390, 820, 1024, 1180 and 1280px and
compare its right edge with its card's.

**Loading states** — prefer a stack of shimmering `.skeletonRow` bars (global
class in `src/index.css`) sized roughly like the content they stand in for,
over bare "LOADING..." text (the shared `SkeletonRows.jsx` component wraps the
`.skeletonRow` bars — imported by the `Srp*.jsx` views, `Fund`, `CorpProjects`, and others).
Keyboard
focus rings (`:focus-visible`) and a `prefers-reduced-motion` override are
global in `index.css` — don't disable outlines in component CSS.
