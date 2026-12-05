# Worker fetch wrapper: errors, short links, link previews

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

  The wrapper's `fetch` also captures
  **server errors** — any
  uncaught exception or `/api/*` 5xx response is recorded (inside
  `ctx.waitUntil`, throttled, best-effort) into `admin_audit_log` as an
  `ERROR` row via `functions/api/_error_log.js` (`recordServerError`), so
  production failures surface in Admin → Audit. It also
  injects **content-aware link-preview meta** for the SPA document request:
  `wrangler.jsonc`'s `assets.run_worker_first` runs the worker first for `/`
  (every shareable link is query-param based on `/`), for every API route
  (`/api/*`), for the long-cached static files (`/assets/*`, `/fonts/*` —
  0.133.1; `functions/_assets.js`'s `serveLongCachedAsset` runs **first** in
  `fetch`, serves the file from `env.ASSETS` untouched and turns a missing one
  into a `no-store` 404 instead of the SPA fallback's `index.html`, which
  `public/_headers` would otherwise mark cacheable for a year — see
  `architecture.md`) and for the short links — `/f/*`, plus `/<page>` and `/<page>/*`
  for every name in `functions/_shortlinks.js`'s `PAGE_PATHS` (53 entries of
  Cloudflare's 100, all told). Unlisted paths go assets-first with the SPA fallback,
  which would otherwise swallow `/api/*` and return `index.html` (and answer a
  short link with the landing page, which is why `worker/cron.test.js` holds
  the list to exactly `/`, `/api/*`, `/f/*`, `/assets/*`, `/fonts/*` and `PAGE_PATHS`' pairs). **Short
  links** (0.114.0) are resolved first thing in `fetch` by `resolveShortLink`.
  **Page names** (`your-site.example/srp`, `/doctrines` → `inventory`;
  since 0.131.0 `/home` → the bare root and `/appraise` → `/?tab=appraise`,
  because the bare root is Home for a member — a shared `?a=` link still
  redirects to the bare `/?a=…`)
  are a fixed table and no I/O: a `302` (cached an hour) to `/?tab=<page>`,
  carrying the request's own query string minus any `tab` (Home, and an
  Appraise link carrying `?a=`, go to the bare `/`). Lowercase only (the routing table is case-sensitive, so `/SRP`
  gets the SPA fallback); anything deeper than the name (`/srp/x`) lands on the
  page — except a **packed route** (0.174.0): `/jump/<code>` and
  `/route/<code>` (`/routes/` too), and since 0.178.0 a **packed forum link**
  `/forum/<code>` (a board, or a topic with an optional post and page, each
  UUID as its 16 raw bytes — `encodeForumParams`), are decoded by `packedPageParams`
  (`src/lib/shareLink.js`'s `decodePageCode`, names from the bundled
  `pvp/_systems.js`) into the planner's classic params, which win over the
  same names in the query; a code that doesn't read cleanly opens the bare
  page. No I/O, no storage: a code is the route's own settings with each
  system as two bytes of its ID (`systemSlot`: 30000000 + n below 0xC000,
  30100000 + n above, for Zarzakh and later systems), base64url'd behind a
  version byte. The preview is the classic URL's, as for any page name. A **fleet code** (`/f/<code>`) is one corp-scoped
  `fleet_comps.short_code` read and a `302` (`no-store`) to
  `/?tab=fleets&fleet=<uuid>`; a malformed code is refused **before** any query,
  and with no `EVE_CORP_ID` nothing resolves (the read is unauthenticated, so
  it is scoped or it doesn't run). A code that opens nothing lands on the Fleet
  Comp list **saying why** (`shortLinkTarget`): `&link=missing` when no sheet
  has it, `&link=failed&linkCode=<code>` when the lookup erred or passed 2.5s —
  "couldn't look" must not read as "it's gone", and only one is worth a retry.
  The list reads those once (`shortLinkNotice` → `ShortLinkNotice`, with a
  **↻ Try again** to `/f/<code>` for a failure), and the root's URL write drops
  them so a reload doesn't repeat the notice. Never a fall-through to the SPA
  fallback. It is a redirect rather than
  a page at `/f/` so the SPA's routing, deep links and the preview below stay
  exactly as they were — Discord follows the hop and unfurls the target while
  the message keeps showing the short link. For `/` it fetches
  `index.html` via `env.ASSETS` and `HTMLRewriter`-rewrites the `<title>` +
  og/twitter meta using `functions/_meta.js`. `buildMeta(url, env)` resolves a
  per-tab line, or deep content for `?a=<slug>` appraisals / `?tab=forum&topic=`
  / `&cat=` / `?tab=fleets&fleet=<uuid>` (0.114.0) (timeout-bounded, try/catch →
  static fallback so the page never stalls); `pickStaticMeta` and
  `fleetPreview` are the pure, unit-tested cores. The card's picture is the
  site logo unless the preview names a better one (`image`): a kill's ship, a
  pilot's portrait, an LP corp's logo, and since 0.174.0 a jump route's hull,
  a warzone system's holder, an appraisal's top item and a forum topic's
  author. Only from a checked ID, never a URL taken from the link. **A deep preview is a public
  read** — it renders unauthenticated for anyone the URL reaches, a corp-only
  tab included — so it says only what the corp already posts in Discord. The
  fleet preview is pinned to the **Ping text**: name, knobs, form-up (absolute
  EVE time, never a countdown — Discord caches the card), FC, doctrine tag and
  per-role counts vs targets, with the FC's portrait as `og:image`; never a
  pilot, ship, fit or the notes. Its read names its columns
  (`FLEET_PREVIEW_COLS` — slots embedded as `fleet_comp_slots(role)` only, a
  theory comp's `line_counts` rather than `lines`), checks `UUID_RE` before
  querying and is scoped to `EVE_CORP_ID` — with none configured there is no
  fleet preview; `_meta.test.js` asserts all of that,
  plus a mirror of the client's labels, `fmtEveTime` and `LIVE_WINDOW_MS`.
  `setAttribute` escapes `"` (verified against workerd), so member-typed names
  can't break out of a meta tag. A deep preview may also set `card` (the
  `twitter:card`; `summary_large_image` puts the image full-width under the
  text) and `color` (`theme-color`, which Discord uses as the embed's accent
  bar). `buildMeta` defaults both to index.html's values, and `src/main.jsx`
  resets `theme-color` on boot so a member's browser chrome doesn't keep a
  kill's green. Discord shows about 350 characters of description, so the
  multi-line cards drop optional lines to stay under 340.

  **Every other page's deep links** (0.148.0) are `functions/_metaPages.js`'s
  `resolvePagePreview`, dispatched on `?tab=` after the three above. Same rule:
  public EVE data, or what the link itself names, plus a corp-only page's
  *name* for the thing linked, never its contents. Pure builders
  (`*Preview`) are unit-tested in `_metaPages.test.js`, including what each
  must leave out. Appraise's abyssal module links (`view=abyssal&item=`,
  0.166.0) are `functions/_metaAbyssal.js`, dispatched from there: public
  MutaMarket data only, read-only (never an import).

  | Tab | Params | Shows | Never |
  |---|---|---|---|
  | `map` | `reg` (+ `msys` in it) | region, or the system when it sits in `reg` (the map ignores it otherwise) | — |
  | `hunter` | `sys` + `r`, or `reg` | the system and radius (`clampHunterRadius`), or region — region wins, as `initialView` decides | — |
  | `pvp` | `sys` | the home system | — |
  | `jump` | `from`, `to`, `via`, `rt` | path, round trip | the ship (unchecked text), cargo, collateral |
  | `lp` | `corp` | the `LP_CORPS` militia + logo | — |
  | `warzone` | `wz` / `wsys` | zone, or system + owner/occupier, contested %, insurgency while a campaign holds it (one `warzone_system_status` read; numbers dropped past 2× `WARZONE_STATUS_TTL_MS`) | — |
  | `killboard` | `km` | a zKillboard-bot-style card (0.167.0): a sentence (victim [corp] <alliance> lost their ship in system (sec, region); final blow by pilot [corp] in their hull along with N others), then total + fitted ISK (a stored 0 is unpriced → left out), involved (with NPCs), top damage, top 3 attacker groups, time; ship render thumbnail, kill/loss accent color. `KILL_PREVIEW_COLS` reads `detail->attackers` by path, never the victim's items; names are looked up only for what the card prints, and at most `ATTACKER_SCAN_MAX` (300) attackers are walked | the fit |
  | `killboard` | `pilot` / `view=lookup&ent=` | name + portrait/logo | alts, figures |
  | `srp` | `fleet` (slug/uuid) | name, date (month for `covers_month`), FC — what the fleet's ping said; corp-scoped | open/closed, loss count, ISK, pilots, ships |
  | `inventory` | `fit` only | its doctrine's tag (read from the row) + fit count — corp-scoped | fit names, hulls; a `doc=` link stays static so a guessed tag can't be checked |

  Every system/region/militia/LP corp is validated against the bundled data
  before it is printed, so a crafted link can't put words in the card. Names
  (ESI `/universe/names`, `item_cache`) are raced against `NAME_TIMEOUT_MS`
  (450ms) inside the 800ms deep budget: a slow ESI costs the name, not the
  preview. A corp-scoped read with no `EVE_CORP_ID` doesn't run, and a failed
  Warzone read falls back to static copy rather than claiming "no status". Static assets and
  client-side routes like `/discord/callback` bypass the rewrite.
