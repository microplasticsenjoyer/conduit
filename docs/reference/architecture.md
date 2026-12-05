# Architecture, config and env vars

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## Architecture

- **`src/`** — React 18 + Vite frontend (single-page app, no router library).
- **`functions/api/`** — Cloudflare Pages Functions; the file tree maps
  directly to API routes. Wrangler compiles them into `dist/_worker.js/`.

- **`supabase/migrations/`** — timestamped Postgres migration files applied to
  Supabase project `<your-project-ref>` (`YYYYMMDD_description.sql`).

- **`public/_headers`** — security response headers, copied into `dist/` by the
  Vite build and consumed by Cloudflare's static-asset layer (it is configuration,
  never served as an asset). Covers every response path: the worker-first `/`
  document, the SPA fallback routes like `/discord/callback`, and the JS/CSS
  assets. Sets `nosniff` / `Referrer-Policy` / `X-Frame-Options` /
  `Permissions-Policy`, plus an **enforcing `Content-Security-Policy`** (0.97.0
  — it shipped report-only in 0.90 so violations could be confirmed clean
  against Forum images, Killboard ship renders and the SSO redirect first). The
  allow-list is annotated in the file; the short version is that `connect-src` only
  needs `login.eveonline.com` and `esi.evetech.net` (everything else is proxied
  through `/api/*`; the maps' Set-destination POST is ESI, already listed —
  `zkillboard.com` was listed until 0.110.0 for the SRP kill preview alone, which
  now goes through `/api/srp/preview`), `font-src` is `'self'` because the two typefaces are self-hosted from
  `public/fonts/` (declared in `src/index.css`, preloaded from `index.html` — no
  Google Fonts origins anywhere), `img-src` is deliberately wide because the
  Forum embeds member-supplied URLs, and `style-src` needs `'unsafe-inline'` for
  the charts' computed inline styles. `script-src` carries
  `'wasm-unsafe-eval'` since 0.112.0, for Fleet Comp's dogma engine: it permits
  compiling WebAssembly and nothing else — JS `eval`/`new Function` stay
  blocked. Never widen it to `'unsafe-eval'`. Without it the Firepower & tank
  panel shows the browser's refusal and the rest of the page works. A new tab that needs a new origin should
  proxy through `/api/*` rather than widen the list. Verify changes with `curl -I`
  against all three response paths — headers on `/` come through
  `env.ASSETS.fetch()` + `HTMLRewriter`, so they're worth re-checking after any
  change to `worker/index.js`. The file also sets **browser cache lifetimes**
  (0.133.1): `/assets/*` (Vite's content-hashed output) is
  `public, max-age=31536000, immutable`, and `/fonts/*` (not hashed) is
  `max-age=2592000` with no `immutable`. Everything else — the document, icons,
  manifest — keeps Cloudflare's default `max-age=0, must-revalidate`, so a
  deploy is picked up on the next load. **Those two rules are only safe with
  the Worker in front of them.** `_headers` matches on the request path and
  `not_found_handling` is the SPA fallback, so the asset layer answers a
  *missing* `/assets/x.js` with `index.html`, 200, stamped `immutable` — the
  browser would keep the app's HTML as that script for a year, and a deploy
  still rolling out is enough to request a file a location doesn't have yet.
  So both prefixes are in `run_worker_first`, and `worker/index.js` serves
  them through `functions/_assets.js`'s `serveLongCachedAsset` first thing:
  the real file straight from `env.ASSETS` (headers, ETag and 304s intact), a
  `no-store` 404 when the asset layer answers with HTML, a `no-store` 503 if
  it throws. The import then fails as it always did and `lazyTab`'s one-shot
  reload recovers. `functions/_assets.test.js` holds the three together
  (`LONG_CACHED_PREFIXES` = the `_headers` patterns with a cache lifetime =
  entries in `run_worker_first`); add a path to all three or none. The cost is
  one Worker invocation per static file a browser doesn't already hold.
  `public/manifest.webmanifest` (linked from
  `index.html`) is the PWA manifest behind "Add to Home Screen"; the icons it
  names already lived in `public/`.

**Preview URLs are off** (`"preview_urls": false`, 0.185.1). Workers Builds
still builds each non-main branch and uploads it as a version, which stays
promotable from Cloudflare → Deployments (the fix for a missed main push), but
no URL serves it. A Worker version has no secrets of its own: it runs with the
production Supabase service key, Discord bot token and stored Director token,
so an unmerged branch must not be reachable on the web. The key is in the file
on purpose: a dashboard-only toggle reverts at the next deploy.

**No CORS.** The API is same-origin only; no endpoint sends
`Access-Control-Allow-*` (see `auth.md`'s `AUTH_HEADERS`).

`wrangler.jsonc` configures the Worker: static assets from `dist/` with SPA
fallback, `worker/index.js` as `main` (which imports the compiled function
bundle — so a build must exist before dev/deploy), and the five cron triggers
(`triggers.crons` — see `docs/reference/crons.md`; Cloudflare allows 5
cron triggers per **account** on the free plan, and as of 0.104.0 **all five
are used**. A sixth always-on job must share a tick — and if it uses the stored
Director token it must be sequenced *after* an existing token job inside one
invocation, never run concurrently with one: the refresh lock releases before
`getStoredDirectorToken` returns, so sequential is safe and parallel is a
permanent silent no-op). The split is not only about the subrequest budget: every job
that uses the stored Director token goes through `getStoredDirectorToken`,
which claims a refresh lock and returns `null` to the loser (EVE rotates
refresh tokens on use, so two concurrent refreshes would kill the grant) — so
two token users in **one** invocation means one silently no-ops every tick.
The killboard ingest, the Discord sweep and the doctrine-sales ingest are on
three different schedules for that reason. Most calls reuse the last
refresh's access token without the lock (`_access_token_cache.js`), but a
call that does refresh still takes it, so the rule stands. To exercise the cron locally:
`npx wrangler dev --test-scheduled`, then
`curl "http://localhost:8787/__scheduled?cron=*%2F5+*+*+*+*"`. Plain
(non-secret) vars there:

- `SUPABASE_URL`, `SUPABASE_ANON_KEY` — Supabase project + publishable key.
- `EVE_CLIENT_ID`, `EVE_CORP_ID` — EVE SSO app and the corp the site is gated
  to.
- `EVE_LEADERSHIP_IDS` — comma-separated character IDs that bootstrap admin
  access (fail-secure: empty/unset = no env-listed admins).
- `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` — Discord OAuth app and the guild
  whose roles the app manages.
- `EVE_SCOUT_CHANNEL_ID` — **optional**, the channel the Thera tab's watch
  alerts post into. Empty/unset means the tab and its rules still work and
  simply never ping (the endpoints echo `notificationsEnabled: false` so the UI
  says so rather than letting someone wait for an alert that can't arrive).
- `SRP_CHANNEL_ID` — **optional**, the channel SRP decisions post into
  (`_srp_notify.js`: approve / reject / pay, @mentioning the pilot via their
  `discord_links` row). Empty/unset = SRP behaves exactly as before.
- `KILLBOARD_CHANNEL_ID` — **optional**, the channel the killboard ingest
  cron posts new kills + losses into (`killboard/_feed.js`). Empty/unset = no
  feed. All three channels need the same three bot permissions.
- `CLOUDFLARE_ACCOUNT_ID` — **optional**, for Admin → Usage's Cloudflare half.
  Empty/unset means the Usage panel serves the Supabase half only (which is the
  ceiling this app hits first) and renders a how-to instead of an error.

Secrets, all set via `npx wrangler secret put <NAME>`:

- `SUPABASE_SERVICE_KEY` — service-role DB access.
- `DISCORD_CLIENT_SECRET` — Discord OAuth client secret (used by
  `/api/discord/link` to exchange the OAuth code).
- `DISCORD_BOT_TOKEN` — bot token used to read/grant/revoke guild roles.
- `CLOUDFLARE_API_TOKEN` — **optional**, read by Admin → Usage to query the
  GraphQL Analytics API. Needs exactly one permission: **Account → Account
  Analytics → Read**. Deliberately *not* a Supabase management token: that API's
  only auth is an account-wide PAT with no read-only scope, so the credential
  that reads a disk figure could also delete the project.

Every Pages Function exports `onRequestGet`/`onRequestPost`/`onRequestPut`/
`onRequestPatch`/`onRequestDelete`/`onRequestOptions` and receives
`{ request, env, params }`.
