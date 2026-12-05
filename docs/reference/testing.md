# Commands and tests

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## Commands

```bash
npm install            # install dependencies

npm run build          # vite build + wrangler pages functions build + copy .assetsignore
npm run dev            # wrangler dev — serves dist/ + functions at localhost:8787
npm run preview        # build then dev (use this if dist/ is stale or missing)
npm run deploy         # build then wrangler deploy to Cloudflare

npm test               # vitest run — unit tests for pure-logic modules
npm run test:watch     # vitest in watch mode
npm run lint           # eslint . (flat config, eslint.config.js)
```

`npm run dev` runs `wrangler dev` against the compiled `dist/` bundle, so a
`npm run build` must have run at least once first (or use `npm run preview`).

**Local secrets** — copy `.dev.vars.example` to `.dev.vars` (git-ignored) and
fill in `SUPABASE_SERVICE_KEY` (and the Discord secrets, if you're touching the
Discord/Profile/Admin paths) before running dev or build.

Tests + lint run via **Vitest** (`npm test`) and **ESLint** (`npm run lint`);
both also run on every PR/push through `.github/workflows/ci.yml` (report-only,
doesn't block merges). Unit tests target pure-logic modules and live as
co-located `*.test.js` files (parser, `.in()` chunking, appraisal dedupe
and prune filter, formatters, forum/fund/Discord/PvP
helpers, warzone registry/faction helpers, slug, chart geometry such as
`incomeChartLogic.js`, and
`src/components/markdownTokens.js` — the forum inline-token
parser extracted from `MarkdownText.jsx` precisely so it's testable without
React). The deliberate exceptions to "pure logic only", all still running in
plain Node with no jsdom: `functions/api/inventory/sales.test.js` asserts the
two copies of `normalizeTitle` agree (a **mirror test** — the comment saying
"keep these in sync" is otherwise unenforceable),
`src/components/inventoryRender.test.js` mounts the Doctrines tab (and its
`DoctrineRefreshBar` countdown on its own) through `react-dom/server`, which catches what helper tests structurally cannot — a
hook-ordering slip or a component that throws on first paint (it earned its
place immediately by catching an effect whose dependency array referenced a
state variable declared further down the component) — and
`src/components/killboardRender.test.js` (the Killboard's charts — activity
bars, heatmap, butterfly, region map, trend tiles, the leaderboard — plus feed
rows and day headers, the fitting wheel, the kill-mail location panel, the
detail sidebars, the folded fit list and the scrolling attacker list, mounted the same way — the file exists because the Highlights showcase once shipped unable to
render at all with its pure tests green), `src/components/incomeChartsRender.test.js` (the Income Statement's bars and balance chart with data, one point and none), `src/components/fundHeroRender.test.js` (the Trust Fund headline with a full history, one month and none), `src/components/fundRender.test.js` (the Trust Fund tab, its investors section and share donut, the interest tiles, its payout checklist and record
form, plus its schedule panel and two charts — which are exported from `Fund.jsx` precisely so
they can be rendered directly: they live inside a component whose data arrives
by effect, so under `renderToString` the tab only ever shows its skeleton and a
chart that threw on first paint would ship green, exactly how the Killboard's
Highlights showcase once did), `src/components/industryRender.test.js` (the
Industry tab, `NetWorthChart`, the Net worth panel's `CorpWallets` and `PlexVaults`
(exported for exactly this, 0.111.0) and the Profile `MyCharacters` card — which also
asserts things no pure test can: that the "leadership cannot see this" line is
present **on first paint**, before any data has loaded, and that it appears
**before** the add-a-character button rather than merely somewhere on the page), `src/components/abyssalAppraiseRender.test.js` (Appraise → Abyssal modules: the empty form, a priced card, "No estimate" instead of 0, Should I roll?'s picker and `?mode=roll`, its table with filters and a "No price" row, an opened row's tiles and chart, the in-paste panel, and since 0.171.0 the roll-payoff block, the toned vs-base column and the grouped module picker), `src/components/rollSimulatorRender.test.js` (the Roll simulator's loading state, its default Unstable scram on a Warp Scrambler II, a rolled card with no ballpark, the rolling state, and the run panel with and without costs), `src/components/lpPlannerRender.test.js` (0.175.0 — the LP Store's Spend my LP panel: a plan with totals, the enter-LP state and the waiting-for-history state), `src/components/lpStoreRender.test.js`
and `src/components/srpRender.test.js` (0.110.0 — the LP Store tab, and the SRP
fleet list, a fleet, My SRP and, since 0.127.0, the Roundup — each under the
shell's sub-tabs), `src/components/outflowRender.test.js` (Admin →
Outflow), `src/components/pageHeaderRender.test.js` (0.161.0 — every page App
can open resolves to a header title and description, inner pages take their
parent's, and `PageActions` draws inline with no host),
`src/components/theraRender.test.js` (the Thera tab plus its
`theraLogic.js` helpers), `src/components/pochvenRender.test.js` (0.176.0 — the Pochven tab for Jita with a start, a Pochven destination's message, the no-start tile, the risk note and the Route Planner's Via Pochven line), `src/components/fleetCompRender.test.js` (0.112.0 —
Fleet Comp's card, form, stat strip, coverage, Firepower & tank panel, roster
and slot panel, plus the theory card, row and the whole `TheoryDetail` on first
paint, all exported for exactly this), `src/components/routeRender.test.js`
(0.151.0: the Routes shell suspending for each inner tab, and the Route
Planner's sections with the real universe; the search is `gateRoute.test.js`,
the switch `routeTabs.test.js`), `src/components/huntRender.test.js`
(0.142.0 — Hunt's shell: `HuntNav` names Ratters and Fights and marks the one
on screen, and the page suspends to the enclosing boundary while either lazy
inner tab is loading; the switch logic itself is `huntTabs.test.js`), `src/components/hunterRender.test.js`
(0.115.0 — the Hunter page with nothing chosen, for a member and a guest, and
each of its sections mounted with real D-Q04X numbers and their titles pinned: Quick look and Closer look
carry the Thera line, a page with no kills hour yet says "no reading" rather
than "nobody died", Falling is collapsed, a missing hour reads "no
change can be worked out"; since 0.116.0 also every
section in the **region view** — the status bar's Region + Systems cells and
grouped picker, Quick look / Hunting grounds / Fights naming
constellations where Near me names jumps, `RegionMap` drawing one line per
gate, Closer look with no route and a waypoint for every system, and the page
opening on the region picker when that view was used last — it strips React's `<!-- -->`
text separators so assertions read the text a pilot reads),
`src/components/homeRender.test.js` (0.131.0 — Home's first paint: every panel present, the Forum after the Warzone, no "nothing is waiting" before anything was read, and no Appraise shortcut in Action items; since 0.161.0 also the status strip first and never "0 pilots" before the read or when ESI didn't answer, `JumpBackIn` and `PvpChips`), plus `src/lib/recentPages.test.js`, `functions/api/_server_status.test.js` and `functions/api/prefs.test.js` (0.161.0), `src/components/homeAnnouncementsRender.test.js` (0.133.0 — the Announcements panel's loading state, which doesn't claim "no announcements"; an announcement's title, author, pin, "New", end date and body; Edit / Remove only for leaders; the composer empty and pre-filled), `src/components/sharedUiRender.test.js` (0.131.0 — `StatTile` and its tone mapping, `PageHeader`, `InfoTip` closed by default and a sibling of `SortTh`'s button rather than nested in it, the Appraise value bar incl. the unpriced note, and the login screen showing both doors but no page names (0.147.0)),
`src/components/jumpRender.test.js` (0.118.0 — the Jump Planner's first paint before its data chunk lands, the planner with nothing chosen (and, since 0.119.0, a round trip from the link), and each section on a real plan from `buildPlan` / `buildTrip`: the risk edge per row and its key ("unknown", never "quiet", without a reading), the two gauge rings and a cap bar per figure, "at the 5h cap" as a warning, the gate rows into Jita and the Where to land tab, both ways' totals and the → There / ← Back switch (no avoid buttons on the way back, a disabled Back saying why), 04's tabs (spots alone with no route, the ● on a quieter route, the callout under the totals), the quote's lines, "not priced", unreadable boxes and the minimum, and the phone's folded ship & options line; the route with fuel against the bay and "not priced", the Route tiles' and columns' colour families in their validated order (0.118.1), high-sec stations "not listed", the quieter-routes ladder (since 0.120.0 — each option's stops, landing and gates, "+N jumps" / "same jumps" against the route on screen, and its "can't judge" / "nothing … quieter" lines), alternatives, cyno spots, and the route map: a label per stop, a range circle per launch point, region names, the first quieter route dashed only when shown (its legend "same jumps", never "+0"), ◆ spots, kills only with a reading and "no kill reading" without, the ⚔ ring, the two stargate paths and every jump as a `Q` arc, "9 gates" per leg and "28 by stargate", and its place as section 03 after 01 Route and 02 Hauling quote, the dotted gate stretch with "by stargate into Jita", high-sec kill dots only from a `covers` payload — and, on a pinned clock, the activity line saying a reading is hours behind; since 0.120.0 also ✕ avoid on the landing and every gate row (never the destination) and in Where to land, the gates in "all high-sec", a refused landing pick saying low-sec is a reason, the Avoid box's chips, and Lancer sightings — the ⚠ Lancer chip, the route alert with its one-click avoid (never for the pilot's own start), no "every Lancer sighting" claim when the Lancer is on a fixed point, the map's ▲ and legend, and `LancerLine` reading / never run / no marker / behind), `src/components/adminFleetEditorsRender.test.js` (0.125.0 — Admin → Admins → Fleet Comp editors: the list, "Not admins", and the waiting-on-a-database-update line), `src/components/buildCalcRender.test.js` (0.152.0 — the Build Calculator's form on first paint, a priced build's tiles, breakdown and materials, "not stated" / "no price" (never 0) when a material has no Jita price, and "not included" with no build system; since 0.154.0 the Jita price history under a result — loading, too little trading, and the legend, volume strip, range stats and end date with data; since 0.180.0 build-your-own components — the Buy · Build switches, Build all and Component ME on a buildable material, a built component's own materials, its job line and saving, and no switches without the controls; since 0.181.0 the sale price strip — a hull with no Jita price priced at the EVE-wide average (marked in use, "no orders in Jita", the Breakdown's "Sale at EVE-wide average") with a break-even, and an asking price it can't read; since 0.183.0 My prices — the switch with its count, a row at the member's price, the verdict's "N of M materials at your prices", and no editing without My prices), `src/components/buildMyPrices.test.js` (0.183.0 — `materialUnit` (the member's 0 is free, Jita's 0 is unpriced), `computeBuild` with My prices (a Jita-less material priced, broker only on the market part, job cost unchanged, a built component's inputs), `parsePriceList` / `parsePastedPrice` and `isOldPrice`), `functions/api/build/_myPrices.test.js` (0.183.0 — price and id cleaning, last entry wins, the per-write cap, rows sorted by type id), `functions/api/build/prices.test.js` (0.183.0, endpoint-level — reads, writes and deletes keyed on the JWT's character whatever the body says, ESI-outage names "unresolved" not unknown, the 503 when nothing resolved, a name-lookup throw handled, the 500-price cap, the missing-table 503, auth before the database), `src/components/priceHistoryLogic.test.js` (0.154.0 — ESI history normalized and deduped, the 30-day line null until a whole window exists and windowed on calendar days with volume weighting, range stats with volume per calendar day, chart x on calendar time), `src/components/profileRender.test.js` (0.126.0 — `ProfileView` with data: the header chips, My Characters before the Discord card, titles in the header and Discord chips only when actionable (0.156.0), in-sync roles as chips with the table folded (and foldable again) and a quiet Re-sync, the table back when asked or out of sync, Discord as one card with its folded Recent changes, a Discord outage never read as "join the server", a guest without Industry; and `CharacterRow` compact, opened, with a problem kept on the row, and with no sharing for a guest), `src/components/tabsRender.test.js`
(0.112.0 — the five-menu bar: split buttons, which menu is current and the
`navigation` landmark; the classic bar's page links, which carry
`aria-current` rather than a `tab` role outside a tablist; and the footer
switch), the **real-engine** block of
`src/components/fitStatsLogic.test.js` — it loads the actual dogma-engine WASM
and `sde.dat` in Node and calculates real fits, and it is the only thing that
pins the engine's attribute IDs, so an engine or SDE upgrade that renumbers
them fails CI instead of shipping a stats panel full of zeros — and
`src/lib/sdeSkills.test.js` (reads the real `sde.dat`),
`src/components/forumNav.test.js` (0.178.0 — which forum moves push browser history, board renumbering when boards tie, and the author-delete rule mirrored against the server's; 0.184.0 — board section grouping and in-section / whole-section moves), `functions/api/forum/_helpers.test.js` (`cleanText`, reactions, search snippets, view counting; 0.184.0 — `cleanSection`, `boardStats`' newest topic per board), `functions/api/forum/_membership.test.js` (0.185.0 — who has left the corp: unknown stays null, only unseen authors are asked for, a failed lookup tags nobody, backs off a minute and isn't kept), `src/lib/shareLink.test.js` (0.174.0, forum codes 0.178.0 — packed route links round-trip every planner field, refuse what they can't say exactly, read nothing from a bad code, cover every planner system incl. Zarzakh's range, and mirror `gateRoute.js`'s choices and `PAGE_PATHS`; the server side is `functions/_shortlinks.test.js`),
and
`src/lib/bottomNav.test.js` (0.163.0, the phone tab bar's slots — Home + three menus + More for a member, no Home for a guest, account pages last in More — and which slot lights up), `src/components/appBarsRender.test.js` (0.163.0, the one-row Header, the phone page name, the signed-out tagline, BottomNav, and the corp quote on LoadingScreen), `src/components/adminHealthPagesRender.test.js` (0.164.0, Admin → Health's Pages card: page names, the layout split, a week's trend, `>8s` for the open bucket, and the empty and failed-read lines; the summaries themselves are `functions/api/health/_pages.test.js`, the settle rule `src/lib/perfPage.test.js`, and the timer end to end on a fake clock — a guest clamped from Home credited to Appraise, a layout once per session — `src/lib/perfPageFlow.test.js`), `src/components/aboutRender.test.js` (0.163.0, About's corp quote under the version and the changelog, with the virtual changelog module mocked), `src/components/touchTargets.test.js` (0.162.0, which pins the `--tap` token — 0 on desktop, 40px on phones — and the controls that carry it), `src/components/tableFit.test.js` (0.183.1, the tablet table-overflow fix: `scrollTable` in the 768–875px zoom band, only the hull table's wrapper as a size container (never a panel, which holds InfoTips), one `.tableScroll` wrapper per Overview table and no `scrollTable`, and Fights nearby's tighter cells), and `src/components/cssModuleClasses.test.js`, which reads every `*.jsx` next to
its `*.module.css` and asserts each literal `styles.<class>` reference resolves
to a rule that exists. A CSS Modules miss is `undefined`, so the element simply
renders with no class: no error, no warning, and on a dark theme usually
nothing visible either — which is how the Sales by Month chart shipped drawing
black bars on a black panel. Its `KNOWN_GAPS` map listed the four pre-existing
misses it found on introduction; the last three were defined in 0.107.0 and the
map is now **empty** — define the class rather than adding an entry. ESLint's flat config keeps
correctness rules as errors and stylistic ones as warnings, so a red lint means
a real problem.

**Killboard** — pure logic is tested beside each module:
`functions/api/pvp/_corpstats.test.js` (the Overview aggregation, bucketers,
`slimToItem`, `prevFromAggregate`), `functions/api/killboard/_rows.test.js`
(`pageSweep` — short page, cap, error, dedupe — and `readSlimRows`' function /
fallback paths against a stand-in builder), `_records.test.js` (records,
streaks, search ranking), `_pilot.test.js` (pilot summary, leaderboard rank,
rank freshness) and `src/components/killboardLogic.test.js`, which includes
the **mirror test** holding the client's `KB_WINDOWS` to the server's
`CORPSTATS_WINDOWS`, the sub-view bar order (`KB_VIEWS`), and `efficiencyReading` (green/red around break-even, gray with no reading — shared with Home, 0.155.0). `homeLogic.test.js` covers Home's `topPilotsSummary` and `weekHighlights` (0.155.0), and the 0.161.0 status strip and warzone helpers: `occupationChange`, `greetingFor`, `msUntilDowntime`, `fmtCountdown`, `fmtPlayers`, `sparkline`, `historySpanLabel` and `needsCount`. `_server_status.test.js` also stubs `fetch` to pin that `readServerStatus` reads `esiJson`'s `body`. The Lookup (0.135.0): `killboard/_sources.test.js`
(normalizers, `mergeNewest`, the fallback order with injected sources),
`_lookup.test.js` (`sideOf`, the summary for a pilot and for a corp, null ISK,
every tag, fits — module vs. charge, drones, pods — the gang hulls, the recent
area and `weeklyActivity`'s cut oldest week), `killLookupLogic.test.js` (with **mirror tests** for `mailUrl` and
the kinds), `killLookupRender.test.js` (a **render test** fed by the real
server summary: normal, no-ISK, stale, own-data, degraded, empty — plus
"Where they fight"'s security colors via `systemRow`) and
`killboard/lookup.test.js` — a deliberate **endpoint-level test** with `fetch`
routed by host, since "zKillboard first, EVE-Kill only on failure, a failed
fetch never cached, a fresh row makes no upstream call" are claims about calls.

**Stored-token reuse** (`functions/api/_access_token_cache.test.js`, 0.161.1)
drives `getStoredDirectorToken` and `getStoredCharacterToken` against an
in-memory token row with `fetch` stubbed for EVE's login server: one refresh
then reuse with no lock or write, a refresh near expiry, no reuse across a new
grant, no reuse for a revoked grant, and, with the columns missing, a refresh
every time that still stores the rotated refresh token and probes the columns
once per isolate.

**Shared answers** (0.160.0): `functions/api/_edgeCache.test.js` (key
sorting, memory then colo tiers, a new version is a new key, TTL expiry, a
declined or failed build never cached, no colo at all) and
`warzone/map.test.js` — an **endpoint-level test** with `_auth.js`,
`_supabase.js` and `warzone/_data.js` mocked, since "built once per status
version, never shared without one, summary mode makes no history reads" are
claims about calls. `warzone/_dataLayout.test.js` pins the per-isolate layout
memo; `src/lib/visiblePoll.test.js` the pure `pollDue`.

**The shared ESI helper** (`functions/api/_esi.test.js`, 0.158.0) stubs
`fetch` to pin the User-Agent, the error-limit floor and its reset, the 420
block and 429 retry, and the anonymous-GET cache (Expires replay, ETag 304,
never an authenticated answer). `_esi.js` keeps that state per isolate, so a
test file whose stubbed ESI answers carry an `Expires` calls `_resetEsiState()`
in `afterEach` (`map/_traffic.test.js`, `pvp/_kills.test.js`); otherwise one
test's answer is replayed to the next. `worker/cron.test.js` asserts an
unrecognized schedule runs no job and is reported.

**Abyssal modules (0.165.0–0.171.0).** `functions/api/abyssal/_mutamarket.test.js`
(parsing — pilot and system links on a chat line are not modules —, unit
conversion, roll quality, normalization, roll summaries and costs, the distribution, each combo's `mean`, `mutaplasmidId`, and `betterDirection` including the inverse-percent flip); `src/components/simLogic.test.js` (the Roll simulator: grade order, stat direction incl. negative bases, unit display, a roll's quality, the Irwin–Hall share checked against a simulation, verdicts, rarity tiers and their odds, stat change, the ballpark, the run summary, loot table, streaks and net series, and the generated `mutaData.js` against `sde.dat`'s build number); `src/components/rollLogic.test.js` (Should I roll?'s filters, null-last sorting with odds held back under 5 rolls, each column's default direction, the shared log scale, and histogram bins split at the cost that still count every roll when the cost sits at either end; `averageProfit` with thin samples sorted last; the module picker's families, word search, kept selection and quick picks);
endpoint-level `appraise.test.js` and `roll.test.js` with `fetch` stubbed, for
calls that must not happen (more than two imports, a refused import re-sent, a
bare ID imported, an unknown or unlistable type sent upstream, more than
`MAX_PAGES` pages, a partial sweep cached); `src/components/abyssalLogic.test.js`
(`deltaTone`, `rollPayoff` with the module's own entry left out and null profit never 0, `fmtDelta` keeping sub-1 changes),
including a **mirror** block holding `hasAbyssalLinks`, the server's
`parseAbyssalInput` and `_parser.js`'s `parseChatLinks` to one 13-digit rule;
`functions/_metaAbyssal.test.js` (the module link preview's lines, "no
estimate" never 0, an expired contract left out, no POST and no call for a
non-item ID).


The LP Store's pure modules each have a co-located suite: `lpMath.test.js` (fees, null-aware ranking, calendar-day windows), `lpFactionWorth.test.js` (0.175.0 — the price guide's liquidity rules, median, held-back and failed reads) and `lpPlanner.test.js` (0.175.0 — Spend my LP's market caps, one offer per product, why LP is left over).

0.185.1 adds to `functions/api/_auth.test.js` the strict claim checks (`issuerIsEve` exact against look-alikes, `tokenIsForClient` failing closed with no client ID and refusing an `azp`/`aud` that disagree, `characterIdFromSub`, `checkEveClaims` naming each failing claim as a 401, `AUTH_HEADERS` carrying no CORS), and `functions/corsPolicy.test.js`, a source sweep that fails on any `Access-Control-Allow-Origin` in `functions/`, `worker/` or `public/_headers`.
