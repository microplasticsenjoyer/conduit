# Appraise (and the About screen's stats)

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Appraise** — paste a cargo scan / item list; resolves names to typeIDs via
  EVE ESI, fetches live buy/sell prices from Fuzzwork, saves the result under a
  6-char slug, and returns a shareable link.
- **Where the value is** (0.131.0): under the totals, `Summary.jsx`'s
  `ValueBar` splits the sell total across the five biggest lines plus "N other
  items" — one hue stepped by rank (an ordered share of one total, not
  categories), every segment named with its percentage. The math is the pure
  `appraiseLogic.js` `valueShares`: a line with no sell price (null, or the 0
  that means "no sell orders") is **unpriced** — left out of the bar and
  counted in a note, never drawn as zero — and there is no bar at all with
  fewer than two priced lines. `fmtShare` shows `<1%` for a real sliver.
- **Appraise is no longer a corp member's bare URL** (0.131.0): Home is. A
  member's Appraise is `?tab=appraise`; a guest's is still the bare path. See
  `home.md` → Landing rules.
- **Appraise needs a login** (0.159.0): creating an appraisal and opening a
  share link are both **corp+guest**, so every appraisal has an owner and a
  guessable 6-char slug no longer opens stored pastes to the internet. The
  link preview (`functions/_meta.js`) still unfurls without a login. Since
  0.167.0 it is a multi-line card (`appraisalPreview`): sell and buy totals,
  line count with the unpriced count, the market hub, and the
  `APPRAISAL_PREVIEW_ITEMS` (5) most valuable **priced** lines (name, qty,
  sell ISK), and since 0.174.0 the top priced line's type icon as the card's
  picture. Never the pasted text, the owner or an unmatched line (free text
  a member typed). Lines drop from the bottom to stay under Discord's ~350
  character description. App waits for the session before loading a
  `?a=` slug and sends the Bearer on both calls.
- **Repeat pastes reuse the earlier appraisal** (0.159.0): the same member
  pasting the same text for the same station inside
  `APPRAISAL_DEDUPE_WINDOW_MS` (10 min, under the 30-min price TTL) gets that
  appraisal back (`appraisal/_dedupe.js`, owner-scoped) instead of another
  stored copy — unless that one had unknown lines (maybe an ESI/Fuzzwork
  failure; re-running is the retry), and with `pricesUpdatedAt` no newer than
  its `createdAt`.
- **Limits**: 100k characters and `MAX_APPRAISE_ITEMS` (1000) distinct items
  per paste — the line items must come back in one PostgREST read
  (`appraisal/_load.js`'s `ITEM_READ_LIMIT`) and a cold cache must stay in the
  subrequest budget. Cache reads are chunked (`_in_chunks.js`'s
  `selectInChunks`: `MAX_IN_FILTER_IDS` for type IDs, `MAX_IN_FILTER_NAMES`
  for names) so a big paste never builds a URL Cloudflare rejects.
  Past 500 types, `volumeFetchCap` drops ESI volume fetches from 12 to 4 so
  the chunked reads still fit 50 subrequests (budget arithmetic in
  `appraise.js`).
- **Line items or nothing**: if the `appraisal_items` insert fails, the
  parent row is deleted and the request is a 500, so no share link ever shows
  totals without lines.
- `_parser.js` merges lines in a `Map` (and `resolveNames` returns one), so
  item names like `__proto__` or `constructor` are ordinary keys.
- **Abyssal modules** (0.165.0): an inner view (`?tab=appraise&view=abyssal`,
  the global `innerNav` row; Items is the default and stays out of the URL)
  that prices rolled modules through **MutaMarket's** public API instead of
  our own contract scraper — ESI can't filter public contracts by type, so a
  scraper would open every new Forge contract (thousands of calls a day, on
  cron slots that are all taken) and still see no sale prices. The member
  pastes copied chat item links (`showinfo:<type>//<item>`), MutaMarket URLs
  or bare item IDs (`_mutamarket.js`'s `parseAbyssalInput`, deduped, max
  `MAX_MODULES_PER_REQUEST` = 5). Only IDs of **13+ digits** count — a copied
  chat line also links the pilot, corp and system with `showinfo:`, and those
  IDs are all below 1e12. Per module the server GETs `/api/modules/{item_id}`
  and, only on a 404 **with** a type ID, POSTs `/api/modules` to import it —
  at most `MAX_IMPORTS_PER_REQUEST` (2) per request, sequentially, and an
  import MutaMarket **refuses** (400/404/422) is cached like a found module so
  the same bad link is never re-sent (MutaMarket asks that the import is
  never looped). Raw dogma values are shown the way the EVE client shows them
  (`displayValue`: milliseconds → s, inverse/absolute/modifier percents → %). Roll quality is `rollQuality`: where the
  rolled value sits between the type's worst (0) and best (1) roll from
  `/api/abyssal-type-statistics` (computed on the raw value, since those
  ranges are raw). The ROLL tile averages the rolled (non-derived) stats that
  have a range and says "(n of m stats)" when that isn't all of them.
  **Nothing is stored**: module answers share `_edgeCache.js` for 6 h and the
  type statistics for 24 h (MutaMarket's data is public, so one cached answer
  is fine for every authorized caller); a transient failure is never cached,
  and a failed stats fetch is skipped for 5 min per isolate. A null estimate
  (no trained model for that type) shows "No estimate", never 0; a bundled
  contract's price is labeled "(bundle)", and a contract past its expiry shows
  "Not listed". Requests carry `API_USER_AGENT` (MutaMarket asks for a UA with a
  contact). Server-side, so no CSP change.
- **Should I roll?** (0.166.0): a `segNav` inside the Abyssal view
  (`?mode=roll`, `?rollType=<abyssal type id>`; RollCalculator.jsx). For one
  abyssal type, `GET /api/abyssal/roll?type=` samples the modules MutaMarket
  added most recently (`/api/modules/type/{id}/sort/date-added/desc`, at most
  `MAX_PAGES` = 8 cursor pages since 0.171.0; the cache key carries the page count), groups them by base module × mutaplasmid
  (`summarizeRolls`; only modules with an estimate count, deduped by item ID),
  and prices each combination's cost — base module + mutaplasmid, Jita sell
  via `getPrices` — in `rollCombos`. A missing or 0 sell price makes the cost
  null, and then "Beat the cost" is "—", never a share; under
  `MIN_ROLLS_FOR_ODDS` (5) rolls it says "few rolls". The sample is shared
  through `_edgeCache.js` for 6 h; prices are per request. The UI says the
  sample leans optimistic (bad rolls are often trashed, never contracted).
  The type list is MutaMarket's type statistics (`typeListFromStats`), and a
  `?type` not on it is a 400 that never reaches MutaMarket.
  **Design (0.168.0):** each combo also carries `p10`, `p90` and `values`
  (every sampled estimate, ascending, whole ISK, so the chart agrees with
  `shareAboveCost`) so the client can
  draw it. The table (`RollResults`, keyed by type so filters reset on a new
  module) sorts on every figure (`rollLogic.js`'s `sortCombos`, nulls always
  last; `?rollSort=` / `?rollDir=`; the default column and each column's own
  default direction stay out of the URL) and filters by mutaplasmid grade (first word of its name), base module
  meta family and "5+ only" (`filterCombos`; filters are not in the URL). Its
  Spread column draws p10–p90, the middle half, the median and the cost on ONE
  log scale shared by the visible rows (`rangeDomain`). A row opens to
  `RollDetail`: StatTiles (cost split, beat the cost, doubled the cost via
  `shareAbove`, typical, best) and a log-binned histogram (`histogram`, with
  the cost inserted as a bin edge so no bar straddles it): aqua `#199e70` for
  "worth more than the cost", neutral `#6b5f52` for less, validated with
  `validate_palette.js` against `--bg-panel`. Phones (≤640px) turn each row
  into a card and show a sort picker in place of the header.
- **Roll simulator** (0.170.0): a mini-game, the third `segNav` mode
  (`?mode=sim`; `RollSimulator.jsx` + the pure `simLogic.js`). Pick an abyssal
  type, a mutaplasmid (weakest grade first, Glorified after its plain grade;
  defaults to Unstable) and a base module (defaults to Tech II), then **Roll**
  or **Roll ×10** (a batch shows its best roll). A roll is exactly the game's:
  each stat is the base value times a multiplier drawn uniformly between the
  mutaplasmid's min and max. The data is `src/lib/mutaData.js`, **generated**
  by `scripts/gen-muta-data.mjs` from the same `@eveshipfit/sde` `sde.dat`
  Fleet Comp ships (its own ~30 KB gzip lazy chunk, imported on first open),
  so regenerate it whenever that pinned package moves; `simLogic.test.js`
  checks its `SDE_BUILD` against the file. Each stat's quality is where its
  multiplier sits from worst (0) to best (1): for a positive base the SDE's
  `highIsGood` decides; **every negative base is a strength that grows more
  negative** (web velocity, cap battery neut resistance, siege repair
  duration), so a bigger multiplier is better whatever the flag says
  (`biggerIsBetter`). A zero base can't move and is unknown, out of the
  average. The overall roll is the mean quality, and "better than X% of
  rolls" is exact: each quality is uniform, so the share is the Irwin–Hall
  CDF (`shareAtOrBelow`). Verdicts band on that share into five rarity
  `TIERS` (`tierOf`/`verdict`: God roll top 5%, Great top 25%, Decent ≥40%,
  Meh ≥15%, else Brick); the share is uniform, so each tier's `odds` are
  exact, and a single stat's quality is graded on the same tiers. Cost and value
  reuse `GET /api/abyssal/roll?type=` (one call per type per visit, memoized;
  debounced 400 ms so arrowing through the list doesn't spend the shared
  rate-limit bucket; the Roll buttons wait for it). With no cost or ballpark
  the UI says why, truthfully (`priceStatus`): the read failed, MutaMarket
  doesn't track the type (its 400), it has no recent rolls of the combo, or
  Jita has no sell orders — and each roll keeps its own reason and sample
  size, so a history roll never borrows the current combo's. The game still
  plays without any of it: the roll's cost is the combo's Jita cost, and the **ballpark** value
  reads that combo's sampled `values` at the roll's percentile
  (`valueBallpark`; null, never 0, under `MIN_ROLLS_FOR_ODDS`), labeled as
  rough and optimistic. A run is a log of every roll (`appendRolls` keeps the
  last `RUN_CAP`, 500, in full for reopening and the dot strip, and slims older
  ones to `{ n, pct, cost, value }`, so the totals always cover the whole
  run) summed by `summarizeRun`: spend is null once any roll had no price,
  Net shows only when every roll was both costed and valued, and Luck is the
  mean share of rolls beaten (fair odds: 50%). Nothing is stored; a run lives
  in React state.
  **Design (0.172.0):** the roll card leads with a ring filled to the share
  of rolls beaten, in its tier's color, with the tier name and odds; each stat
  bar carries tier band ticks, the base-module tick and its grade, and says
  its % change from base and whether that is better or worse (`statChange`).
  The run panel: tiles (Rolls, ISK burned, Ballpark value, Net, Luck), a
  streak / "N rolls since a Great" callout (`streaks`), a **loot table**
  (`lootTable`: each tier's share as a bar with its exact odds as a tick, and
  count vs expected), a **dot strip** of every roll on the 0–100% axis over
  the tier bands (hover or focus for details, click to open), a **net ISK**
  line (`netSeries`, only when every roll is costed and valued; crosshair
  readout) and the recent-roll chips. Tier colors, weakest first: `#6f6357`,
  `#cfc6ba`, `#3f8fe0`, `#4fcf9a`, `#ff8b4a`, checked with
  `validate_palette.js` against `--bg-panel` (adjacent CVD worst ΔE 9.7,
  normal 23.7; the two neutrals sit outside the categorical bands on purpose,
  and every tier mark carries its name).
  **Rolling animation:** the roll is decided first, then `RollingCard` builds
  suspense for ~1.5–2.5 s (`rollTimeline`): every stat shows random values
  (`scrambleStat`, display only), they lock one by one, flavor lines cycle
  (`rollStage`), and the verdict lands; the tally and history only update at
  the reveal, so nothing spoils it. Clicking the card skips; the Roll buttons
  wait; `prefers-reduced-motion` skips the animation entirely.
- **Abyssal improvements (0.171.0):**
  - **Did the roll pay off?** Each priced module card asks
    `GET /api/abyssal/roll?type=` for its type (client-side, one call per
    distinct type, shared by the page for 10 min; a 400 means no sample and
    shows nothing to compare) and finds its base module × mutaplasmid combo
    (`normalizeModule` now carries `mutaplasmidId`; `abyssalLogic.js`'s
    `rollPayoff`). It shows the combo's Jita roll cost, estimate − cost
    (null, never 0, when either is unknown) and the share of the combo's
    sampled rolls worth less than this one, held back under
    `MIN_ROLLS_FOR_ODDS`. The module's own entry (one value equal to its
    rounded estimate; the sample has no item IDs) is left out, so it never
    ranks against itself. No combo in the sample → "No recent rolls…"; a 400
    (a type MutaMarket has no ranges for) → "no roll data for this module
    type", with no See all rolls. A failed or `partial` sample isn't kept in
    the 10-min page cache, and a partial one is labeled.
    **See all rolls** switches to Should I roll? on that type.
  - **vs base tone:** each attribute carries `better` ("up" / "down" / null)
    from `_mutamarket.js`'s `betterDirection`, judged on the **displayed**
    best and worst (an inverse percent flips the raw direction).
    `deltaTone` colors the change; no range or a change that rounds to 0
    stays neutral.
  - **Average profit:** combos carry `mean` (every sampled estimate
    averaged); `averageProfit` = mean − cost is the **Avg profit** column
    (`?rollSort=avg`) and the detail's **Average roll** tile. Like odds and
    profit it shows "—" and sorts as unknown under 5 rolls.
  - **Module picker** (`ModulePicker`): quick picks for Scram / Disruptor /
    Web (`quickPicks`, matched by exact type name, dropped if missing), a
    search box (every word must match, `groupTypes`), and a dropdown in
    `<optgroup>`s by family (`moduleFamily`: Tackle, Propulsion, Shield,
    Armor, Capacitor, Damage, Other). The picked type stays in the list
    while a search hides it. Option names drop the shared "Abyssal ".
- **Chat item links in an ordinary paste** (0.166.0): `_parser.js`'s
  `parseChatLinks` turns a copied chat line into one item per
  `<url=showinfo:…>Name</url>` link, skipping links whose instance ID is under
  13 digits (pilot, corp, system, station) and the rest of the line. When the
  paste holds a rolled-item link (`abyssalLogic.js`'s `hasAbyssalLinks`,
  mirror-tested against the server's `parseAbyssalInput`), App renders
  `AbyssalInPaste` under the results: the same `/api/abyssal/appraise` call
  on the raw paste, with a total of the known estimates. These are **not**
  folded into the stored appraisal's totals (no market price; one type can
  hold very different rolls). An unpriced `Abyssal …` line with no link gets a
  note pointing at the Abyssal view.
- **Module link previews** (0.166.0): `?tab=appraise&view=abyssal&item=<id>`
  unfurls with MutaMarket's data, the way MutaMarket's own links do — base
  module · mutaplasmid, each stat with its change from base (and its roll %
  when the type statistics answer within 150 ms), the estimate ("no estimate
  yet", never 0) and a live contract's price, with the type's icon as the
  image. `_metaAbyssal.js`'s pure `abyssalPreview` builds it; `abyssalMeta`
  only **reads** (a crawler must never trigger an import), shares the
  `mutamarket-module` edge-cache entry with `/api/abyssal/appraise`, checks the
  13-digit ID before any call, and a miss is one GET raced to 700 ms. All of
  it is public MutaMarket data, so it fits `_metaPages.js`'s "what a preview
  may say".
- The summary's SELL / SPLIT / BUY labels and the results table's ON MARKET /
  30D / NET SELL / NET BUY headers explain themselves through `InfoTip`.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `appraise` (default, no param) | inline in `App.jsx` | Trade menu | uses `PasteInput`, `ResultsTable`, `Summary`, `ShareBar`, `MultiStationCompare`, `StationPicker`, `AppraisalHistory`; `?view=abyssal` lazy-loads `AbyssalAppraise`; results whose paste links rolled modules lazy-load `AbyssalInPaste` (auto-priced for your own paste, on a click for a share link) |

## Frontend modules

- `history.js` — local appraisal history (localStorage only, max 25 entries).
  `AppraisalHistory.jsx` merges it with `/api/appraisal/mine` (the caller's
  server-side list, 0.97.0) via the exported, unit-tested `mergeHistory` —
  titles stay local, server rows make the list follow the member across
  devices. App sends the session Bearer on `/api/appraise` when logged in so
  the appraisal is stamped with `appraisals.character_id`.
- `AbyssalAppraise.jsx` (+ the pure `abyssalLogic.js`: stat formatting, roll
  bands, overall roll, roll verdicts, `hasAbyssalLinks`, `sumEstimates`, `deltaTone`, `rollPayoff`; the card's payoff block is `RollPayoff`, fed by `cardRoll`) — the
  Abyssal modules view; `RollCalculator.jsx` (+ the pure `rollLogic.js`: grades, filters, sorting (odds, profit and average profit sort as unknown under 5 rolls), `averageProfit`, the picker's `moduleFamily` / `groupTypes` / `shortTypeName` / `quickPicks`, the shared log scale, histogram bins) — its Should I roll? mode (`ModulePicker` is its module picker);
  `RollSimulator.jsx` (+ the pure `simLogic.js` and the generated `src/lib/mutaData.js`) — its Roll simulator mode;
  `AbyssalInPaste.jsx` — the panel under an ordinary appraisal's results.
  Server side: `functions/api/abyssal/_mutamarket.js` (pure: parse,
  normalize, roll quality, roll summaries), `_client.js` (MutaMarket fetch
  wrapper + the cached type statistics), `appraise.js` and `roll.js` (the
  endpoints).
- `stations.js` — supported trading-hub list (frontend mirror of
  `functions/api/_stations.js`).

## URL parameters

| Param | Values | Meaning |
|---|---|---|
| `a` | 6-char slug | Opens a saved appraisal (always the Items view). |
| `view` | `abyssal` | Appraise's Abyssal modules view. Items is the default and stays out of the URL; switching views uses `writeUrlParams` (`replaceState`). |
| `mode` | `roll` `sim` | Inside the Abyssal view: Should I roll? or the Roll simulator (pricing is the default). |
| `simType` / `simMuta` / `simBase` | type IDs | The Roll simulator's abyssal type, mutaplasmid and base module; written once picked (a default pick stays out), ignored when not valid for the type. |
| `rollType` | abyssal type ID | The module picked in Should I roll? |
| `rollSort` | `base` `muta` `cost` `typical` `odds` `profit` `avg` | Should I roll?'s sort column (default `rolls`). |
| `rollDir` | `asc` `desc` | Sort direction, only when it isn't the column's own default (names A→Z, figures biggest first). |
| `item` | rolled item ID (13+ digits) | Inside the Abyssal view: opens with that module priced. Written by the view when exactly one module was priced, and by **Copy link**. Its link preview is `functions/_metaAbyssal.js`. |

## API

### Appraisal & pricing
| Route | Methods | Purpose |
|---|---|---|
| `/api/appraise` | POST | **corp+guest**: parse a paste, price it, persist under a slug owned by the caller (or return the caller's identical appraisal from the last 10 min). Rate-limited (per IP, `appraise` bucket). |
| `/api/appraisal/:slug` | GET | **corp+guest**: load a saved appraisal (`appraisal/_load.js`). `Cache-Control: private`. Rate-limited (120 per IP per 5 min, `appraisal-read` bucket) so a logged-in guest can't walk the 6-char slug space. |
| `/api/appraisal/stats` | GET | **corp+guest** (not anon): cumulative appraisal stats for the About screen, from the `appraisal_stats()` SQL function — deduplicated count (identical item-sets re-run within 24h count once, via a per-appraisal md5 fingerprint of the sorted `(type_id, quantity)` line set), raw count, ISK/m³/line-item totals, biggest appraisal, top items, station split, monthly counts. Static route wins over the `[slug].js` sibling. |
| `/api/appraisal/mine` | GET | **corp+guest**: the caller's last 50 appraisals (`slug`, totals, station, `createdAt`) by `appraisals.character_id` — the server half of Appraise's recent list. `/api/appraise` stamps that column with the caller. Static route, like `stats`. |
| `/api/abyssal/appraise` | POST | **corp+guest**: `{ text }` → `{ modules: [module \| { itemId, error }], truncated }` — prices up to 5 rolled modules via MutaMarket (see Overview). Rate-limited (30 per IP per 5 min, `abyssal` bucket). Worst case 28 subrequests counting every Cache API call (arithmetic in the file header). |
| `/api/abyssal/roll` | GET | **corp+guest**: no `?type` → `{ types }` (abyssal types MutaMarket has ranges for); `?type=<id>` → `{ typeId, typeName, sampled, sampledAt, partial, combos }` (each combo with quartiles, `p10`/`p90`, `mean` and its `values`) for Should I roll?, the price view's roll payoff and the Roll simulator (its cost and ballpark; one debounced call per type opened, same bucket). Rate-limited (30 per IP per 5 min, `abyssal-roll` bucket). Worst case 21 subrequests. |
| `/api/compare` | POST | Multi-station price comparison. Rate-limited. |
| `/api/stations` | GET | Supported trading-hub list. |

## Schema

Appraisal: `appraisals` (slug, totals, and since 20260902 a nullable
`character_id` — the caller, stamped by `/api/appraise` (null only on rows
from before 0.159.0, when Appraise was anon), read back by `/api/appraisal/mine`; partial index on
`(character_id, created_at desc)`), `appraisal_items` (line items, FK
cascade to `appraisals`). Pruned past 1 year (`APPRAISAL_RETENTION_MS`), and
unowned rows past 90 days (`UNOWNED_APPRAISAL_RETENTION_MS`), by the warzone
cron in one delete (`appraisalPruneFilter`) — which also makes the
About-screen stats a rolling 12-month view. `raw_input` is kept: every new
appraisal is owned, and the unowned legacy pastes age out on the 90-day prune. The `appraisal_stats()`
SQL function (20260703 migration) computes those stats in one RPC, deduping
identical item-sets re-appraised within 24h via an md5 fingerprint and joining
`item_cache.volume` for m³.
