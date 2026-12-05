# Changelog

All notable changes to **Conduit**, newest first.

Conduit is the public, scrubbed copy of a private corp site that keeps moving
ahead of it. Each Conduit release is a snapshot of that site at a stable point,
with the deployment's own IDs, names and private pages taken out. The version
number matches the upstream release the snapshot was taken from.

The About screen shows the newest entries here, so keep the format:
`### <version> — <title> *(<date>)*` and a short list under it.

### 0.185.1 — Stricter login checks *(2026-12-05)*
- **Stricter EVE login checks.** A login token must come from EVE's own login
  server exactly, be made for this site's EVE app, and name a character. A
  look-alike issuer could slip past the old check.
- **Other websites can't read the site's data.** The API no longer sends CORS
  headers, so only your own pages can read its public answers (LP offers,
  stations, industry indices).
- **Test builds can't be opened on the web.** `preview_urls` is off in
  `wrangler.jsonc`, so an unmerged branch never runs with your production keys
  where anyone can reach it.

### 0.185.0 — Conduit catches up *(2026-12-05)*
The first Conduit update since 0.18.0. Highlights of everything in between:

- **Home** for corp members: Tranquility's player count with a 7-day trend,
  leadership announcements, things waiting on you, the pages you used last,
  the corp's PvP week and both warzones.
- **New menus**: one top bar with Trade, Fleet, PvP, Navigation and Corp
  menus on a desktop, a tab bar on a phone, and ⌘K to jump anywhere.
- **Appraise**: abyssal module prices through MutaMarket, "Should I roll?",
  and a roll simulator.
- **LP Store**: a price guide for what each faction's LP is worth, a
  liquid-only filter and an LP spend planner.
- **Build Calculator**: profit on any blueprint job, building components
  yourself, capitals, nearby-system comparisons and your own material prices.
- **Industry**: your own characters' net worth, assets, blueprints and jobs
  (members only ever see their own).
- **Doctrines**, **Fleet Comp** (sign-up sheets and theory comps with fit
  stats) and a reworked **SRP**.
- **Hunt** (ratters and fights near you), the corp's own **Killboard** with a
  lookup on anyone, and live **Warzone** maps.
- **Map** with kill, traffic, sov and FW overlays, and **Routes**: Route
  Planner with Thera short cuts, Jump Planner, Pochven and Thera alerts.
- **Forum** with sections, polls, reactions, search and short links.
- **Paid guest access** with per-guest add-ons, **Admin** (members, role map,
  guests, intel, health, usage, audit log, backups) and short links with
  Discord previews for every page.
- Five cron jobs keep warzones, kills, map activity, Discord roles, doctrine
  sales and member characters current on the Workers free plan.
- 4,400+ unit tests, lint and a CI workflow.

### 0.18.0 — First public snapshot *(2026-06-05)*
- Appraiser, LP Store, SRP, doctrine inventory, alliance finances and Discord
  role sync.
