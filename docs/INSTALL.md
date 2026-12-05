# Running your own copy of Conduit

Conduit runs entirely on free tiers: a Cloudflare Worker serves the app and
its API, Supabase holds the data, and EVE SSO handles login. This guide takes
you from a fresh clone to a deployed site.

Deeper detail lives in the reference docs: every setting in
[`reference/architecture.md`](reference/architecture.md), login and scopes in
[`reference/auth.md`](reference/auth.md), Discord in
[`reference/discord.md`](reference/discord.md), and the background jobs in
[`reference/crons.md`](reference/crons.md).

## Contents

1. [What you need](#what-you-need)
2. [Pick your site address](#1-pick-your-site-address)
3. [Make it yours](#2-make-it-yours-placeholders-to-replace)
4. [Create the EVE app](#3-create-the-eve-developer-app)
5. [Create the Supabase project](#4-create-the-supabase-project)
6. [Create the Discord app and bot](#5-create-the-discord-app-and-bot-optional)
7. [Fill in `wrangler.jsonc`](#6-fill-in-wranglerjsonc)
8. [Run it locally](#7-run-it-locally)
9. [Deploy to Cloudflare](#8-deploy-to-cloudflare)
10. [After the first login](#9-after-the-first-login)
11. [Troubleshooting](#troubleshooting)

## What you need

- **Node.js 20.19 or newer** (CI uses 22).
- A free **Cloudflare** account (Workers).
- A free **Supabase** project (Postgres).
- An **EVE Online developer app** at <https://developers.eveonline.com/>.
- Optional: a **Discord** application and bot, for role sync and alerts.
- Optional: a domain. A `*.workers.dev` address works too.

## 1. Pick your site address

EVE and Discord only send logins back to an exact, pre-registered URL, so
decide the address first: a custom domain such as `corp.example.com`, or the
`https://<worker-name>.<your-account>.workers.dev` address Cloudflare gives
you (the Worker is named `conduit` in `wrangler.jsonc`).

## 2. Make it yours: placeholders to replace

The code ships with `https://your-site.example` wherever the live address is
needed. Replace it with your address in these files (the tests use it as a
sample domain and can stay as they are):

| File | What it is |
|---|---|
| `src/lib/eveAuth.js` | `SSO_CALLBACK_URL`, where EVE sends a login back |
| `src/lib/discordLink.js` | `REDIRECT_URI`, where Discord sends a link back |
| `functions/api/_discord.js` | `DISCORD_REDIRECT_URI`, the same URL on the server |
| `functions/api/_srp_notify.js` | `SITE`, the link in SRP Discord posts |
| `functions/api/killboard/_feed.js` | `SITE`, the link in kill feed posts |
| `functions/api/_constants.js` | `API_USER_AGENT`: also put a real contact email in place of `REPLACE_ME@example.com`, as CCP asks of every ESI client |
| `scripts/gen-jump-data.mjs` | The generator's User-Agent (only if you run it) |

A quick way to find them all:

```bash
git grep -n "your-site.example\|REPLACE_ME" -- src functions scripts wrangler.jsonc ':!*.test.js'
```

**Branding** (optional, but nice):

- **Name:** the app calls itself Conduit in `index.html` (title and link
  preview tags), `public/manifest.webmanifest`, `functions/_meta.js` and
  `_metaAbyssal.js` (`SITE`), `src/components/Header.jsx` (the logo text),
  `src/components/AuthGate.jsx` (the login screen) and the footer in
  `src/App.jsx`.
- **Logo:** replace the four placeholder PNGs in `public/` at the same sizes:
  `logo.png` (512), `apple-touch-icon.png` (180), `logo-128.png` (128) and
  `favicon-64.png` (64).
- **Colors:** the theme variables (`--accent`, `--bg`, …) are at the top of
  `src/index.css`.
- **Quotes:** the About page and loading screen show a random line from
  `src/lib/quotes.js`. Put your corp's own in.

## 3. Create the EVE developer app

1. At <https://developers.eveonline.com/> create an application with
   **Authentication & API Access**.
2. **Callback URL:** exactly the `SSO_CALLBACK_URL` from step 2, for example
   `https://corp.example.com/?tab=inventory&sso=callback`. For local testing
   add a second app, or temporarily point it at
   `http://localhost:8787/?tab=inventory&sso=callback` (and change
   `SSO_CALLBACK_URL` to match).
3. **Scopes:** enable every scope the site can ask for. A member is only ever
   asked for the ones they need, but EVE refuses a login that asks for a scope
   the app doesn't have:

   ```
   publicData
   esi-assets.read_assets.v1
   esi-assets.read_corporation_assets.v1
   esi-characters.read_blueprints.v1
   esi-characters.read_titles.v1
   esi-contracts.read_corporation_contracts.v1
   esi-corporations.read_container_logs.v1
   esi-corporations.read_corporation_membership.v1
   esi-corporations.read_projects.v1
   esi-corporations.read_titles.v1
   esi-industry.read_character_jobs.v1
   esi-killmails.read_corporation_killmails.v1
   esi-location.read_location.v1
   esi-markets.read_character_orders.v1
   esi-ui.write_waypoint.v1
   esi-universe.read_structures.v1
   esi-wallet.read_character_wallet.v1
   esi-wallet.read_corporation_wallets.v1
   ```

   The source of truth is `src/lib/ssoScopes.js`; check it if a login fails
   with an "invalid scope" error.
4. Copy the app's **Client ID**. The site uses PKCE, so there is no client
   secret to store.

## 4. Create the Supabase project

1. At <https://supabase.com/dashboard> create a project.
2. From **Project Settings → API** copy the **Project URL**, the
   **publishable (anon) key** and the **service_role secret**. The service key
   bypasses row-level security: it only ever goes into a Worker secret and
   your local `.dev.vars`, never the browser or the repo.
3. **Apply the migrations** in `supabase/migrations/`, in filename order. They
   are not applied automatically. With the connection string from **Project
   Settings → Database**:

   ```bash
   export DATABASE_URL="postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres"
   for f in supabase/migrations/*.sql; do
     echo "== $f"; psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f" || break
   done
   ```

   They are the history of a live database, so a few create a table that a
   later one drops. Run them all, in order, and stop at the first error.
4. Check that no table is open to the browser. This should return no rows:

   ```sql
   select * from pg_policies where schemaname = 'public' and roles::text like '%anon%';
   ```

## 5. Create the Discord app and bot (optional)

Skip this if you don't want Discord roles, nicknames or alerts; the rest of
the site works without it.

1. At <https://discord.com/developers/applications> create an application.
2. **OAuth2:** add the redirect `https://<your-site>/discord/callback`, and
   copy the **Client ID** and **Client Secret**.
3. **Bot:** create a bot, copy its **token**, and invite it to your server with
   **Manage Roles** and **Manage Nicknames**. Drag its role above every role
   it should manage.
4. For any alert channel, give the bot **View Channel**, **Send Messages** and
   **Embed Links** on that channel. Without Embed Links every alert fails.
5. Turn on Developer Mode in Discord, then right-click to copy your
   **server ID** and any alert **channel IDs**.

Full walkthrough: [`reference/discord.md`](reference/discord.md#bot-setup).

## 6. Fill in `wrangler.jsonc`

Every `REPLACE_ME` under `vars` needs a value. These are not secrets: they end
up in public API answers.

| Setting | Value |
|---|---|
| `SUPABASE_URL` | Your Supabase Project URL |
| `SUPABASE_ANON_KEY` | Your Supabase publishable key |
| `EVE_CLIENT_ID` | The EVE app's Client ID |
| `EVE_CORP_ID` | Your corporation's ID (from its zKillboard or EVE Who URL) |
| `EVE_LEADERSHIP_IDS` | Comma-separated character IDs that get Admin. Empty means nobody |
| `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` | The Discord app and your server (leave as is to skip Discord) |
| `EVE_SCOUT_CHANNEL_ID` | Optional: channel for Thera / Turnur alerts |
| `SRP_CHANNEL_ID` | Optional: channel for SRP decisions |
| `KILLBOARD_CHANNEL_ID` | Optional: channel for the kill feed |
| `CLOUDFLARE_ACCOUNT_ID` | Optional: lets Admin → Usage show Worker stats |

Also set `name` (the Worker's name) if you don't want `conduit`.

Leave the five cron schedules under `triggers` exactly as they are: the
free plan allows five per account, and their timing keeps jobs that share a
login token from colliding (see [`reference/crons.md`](reference/crons.md)).

## 7. Run it locally

```bash
npm install
cp .dev.vars.example .dev.vars   # then fill in SUPABASE_SERVICE_KEY
npm run preview                  # build, then serve at http://localhost:8787
npm test                         # unit tests
npm run lint
```

For the Discord paths, also put `DISCORD_CLIENT_SECRET` and
`DISCORD_BOT_TOKEN` in `.dev.vars`. To run a cron by hand:

```bash
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=*%2F5+*+*+*+*"
```

## 8. Deploy to Cloudflare

1. **Connect the repo:** in the Cloudflare dashboard, **Workers & Pages →
   Create → Import a repository**, pick your fork, and set the build command
   to `npm run build`. Every push to `main` then deploys. Or deploy by hand
   with `npm run deploy`.
2. **Secrets** (`npx wrangler secret put <NAME>`):

   | Secret | For |
   |---|---|
   | `SUPABASE_SERVICE_KEY` | Database access (required) |
   | `DISCORD_CLIENT_SECRET` | Discord linking |
   | `DISCORD_BOT_TOKEN` | Roles, nicknames and alerts |
   | `CLOUDFLARE_API_TOKEN` | Optional: Admin → Usage (Account Analytics: Read only) |

3. **Custom domain:** in the Worker's **Settings → Domains & Routes**. Make
   sure the address matches what you registered with EVE and Discord.

## 9. After the first login

- Log in with a character listed in `EVE_LEADERSHIP_IDS`. Admin appears under
  your portrait. More admins can be added from **Admin → Admins**.
- **Background jobs need a Director:** in Admin, a character with the in-game
  Director role clicks **Enable** on the background sync panel. That stored
  grant lets the crons read titles, ingest the corp's killmails and archive
  corp data unattended. Admin → Health shows what it can and can't do.
- **Discord roles:** map in-game titles to Discord roles in **Admin → Role
  Map**. Only roles listed there are ever touched.
- **Guests:** paid guest access is granted per character in **Admin →
  Guests**.

## Troubleshooting

- **"Waiting on a database update"** on a page: a migration hasn't been
  applied. Run the missing file from `supabase/migrations/`.
- **EVE login fails straight away:** the callback URL or a scope doesn't match
  the EVE app exactly (step 3).
- **Discord alerts never arrive:** the bot is missing Embed Links (or View
  Channel) on that channel.
- **A cron does nothing:** check **Admin → Health**. Most jobs need the stored
  Director grant, and the schedules in `wrangler.jsonc` must match the
  `*_CRON` constants in `worker/index.js`.
- **The site shows an old version after a push:** promote the newest version
  from the Worker's **Deployments** list in the Cloudflare dashboard.
