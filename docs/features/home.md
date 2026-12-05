# Home

> Feature reference. The cross-cutting rules it relies on (auth tiers,
> caching, "unknown is null") are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Home** (0.131.0) — the page a **corp member lands on**: leadership's
  announcements, what is waiting on them, then a digest of what the corp has been doing, each panel a link into
  the page that owns it. Before it, the landing page was the Appraise paste
  box and nothing on the site summarized anything.
- **Its own reads are few.** Apart from Announcements (0.133.0, its own
  endpoint and tables — `announcements.md`) and the status strip
  (`/api/home/status`, 0.161.0), every panel reads a GET another tab already
  uses (all on `apiCache`'s allow-list, so opening that tab next costs
  nothing). Each loads and fails **independently**. The status strip's player
  history is recorded by the map cron (see "Background jobs").
- **Unknown is null, never zero.** A panel whose read failed shows
  "Unavailable right now — <reason>"; "Nothing is waiting on you" is shown only
  when **both personal sources answered** (`needsYou().unread` is empty) — if
  your claims or the review queue could not be read the strip says which,
  alongside whatever lines it does have. The
  unavailable tone is its own (`.unavailable`), never the loss red.
- **No page header** (0.132.0): Home is App's one `NO_PAGE_HEADER` page (0.161.0); it
  opens straight on Announcements. `EXTRA_PAGES` still names it (⌘K, tests).
- **Layout (0.161.0)**: the **status strip** across the top, then **two
  columns** — the wide one (`.main`) is Announcements → Action items → Corp
  PvP; the rail (`.rail`) is Jump back in → Latest kills → Warzones (stacked)
  → Doctrine stock → **Forum last**. Two flex columns rather than one grid, so
  a tall panel never leaves a hole beside it. Under 900px the columns
  dissolve (`display: contents`) and each panel's `slot*` class gives it an
  `order`, so on a phone Jump back in comes right after Action items rather
  than under the whole PvP card. The forum sees little use; leadership asked
  for it to stay visible but below everything else. `homeRender.test.js`
  asserts the order.
- **Status strip** (0.161.0, `StatusStrip`): a greeting by local hour
  (`greetingFor`) with the character's full name (EVE names aren't first/last, so it is never cut at a space) and the action-item count
  ("3 things need you", `needsCount`; "you're all caught up" only once both
  personal sources answered — a failed read with nothing found shows no count), Tranquility up or not, the live player count with a
  **7-day sparkline** of hourly peaks (`sparkline`: a gap for an hour nobody
  read, never a dip to zero; the daily downtime hour, 11:00 UTC, is always a
  gap and never the peak or low, and a stored 0 low is unknown, not the low
  (0.168.1, `summarizePlayerHistory` / `isDowntimeHour`); green dot at the peak, red at the low, both
  labeled; the peak/low label names the span the readings cover,
  `historySpanLabel` — "2h" right after the migration, "7d" once full), and the **countdown to downtime** (11:00 UTC, `msUntilDowntime`,
  ticked by `useNow`). A server that didn't answer says so — never "0
  pilots".
- **Jump back in** (0.161.0, `JumpBackIn`, `lib/recentPages.js`): the last 4
  pages the member opened, newest first, each chip naming its menu. App
  records every page switch (Home, About and Profile
  excluded) in `localStorage` at once and **per character** on the server via
  `/api/prefs`' `recentPages` at most once a minute; login hydrates the
  server copy (server wins), so the chips follow the member to any device.
  Nothing remembered → the panel isn't drawn.
- **Announcements** (0.133.0) are leadership's own posts, read **in full**
  on Home, and leaders post, edit, pin and remove them from the panel itself
  (`HomeAnnouncements.jsx`). Everything about them is in `announcements.md`.
  From 0.132.0 to 0.133.0 the panel listed forum topics marked 📢 instead.
  Home no longer reads those; the 📢 toggle still works inside the Forum.
- **"Action items" (named "Needs you" before 0.132.0) is a strip, not a list.** Each source contributes **at most
  one summary line** — a count, never a line per item (37 fits off contract is
  one line) — and `needsYou()` returns at most `NEEDS_MAX` (4), personal lines
  first (your claims, your payout, the review queue) and corp-wide ones
  (doctrine stock) last, so a corp-wide line can never push a personal one
  out. Anything past the cap is a "+N more" note (`more`). A new source must
  keep to one line. Doctrine stock speaks here only while its contract
  snapshot is under `STOCK_FRESH_HOURS` (24) old (`freshStock`); the panel
  below still shows an older one, with its age.
- **Corp members only.** App renders it behind `auth.isCorpMember` and every
  endpoint it reads is corp-gated server-side. Guests never see it.

### Panels and their sources

| Panel | Source | Notes |
|---|---|---|
| Announcements | `/api/announcements` (+ POST `/api/announcements/seen`) | `HomeAnnouncements.jsx`: pinned first, then newest; 3 shown, the rest behind "Show all"; full markdown body; "New" until seen. See `announcements.md` |
| Action items | `/api/srp/mine`, `/api/srp/fleets`, doctrine stock (below) | `needsYou()`: my claims in review, ISK awaiting payout, the review queue (`srpStatus.js` `reviewQueue`), fits with nothing on contract. Action items only — no Appraise shortcut (the Trade menu and ⌘K cover it) |
| Status strip | `/api/home/status` (0.161.0) | `{ live: { players, startTime, vip } \| null, error, history: { points, peak, low, readings } \| null }` — ESI `/status/` (esiRequest keeps it until Expires) plus ≤192 rows of `server_status_history`. `history` is null until the migration is applied; the strip then shows the live count alone |
| Jump back in | `localStorage` `conduit:home:recent` + `/api/prefs` `recentPages` | see above |
| Corp PvP · last 7 days | `/api/pvp/corpstats?window=604800` | `TrendTile` ×4 (change vs `prev`, the previous week, via `periodDelta`; mini bars of `activity`), `RingGauge` efficiency graded by `efficiencyReading` (green ≥ 50%, red below, gray with no reading, break-even tick), `ActivityHeatmap compact` (the payload's 7×24 `heatmap` — when the corp fights; `compact` draws cells 2.2× wider than tall above 800px, square on phones; it opens on local time, like every heatmap. Not the `ActivityChart`: seven daily bars across the panel read as empty space, and the tiles' mini bars already draw the week's shape), then **four colored chips** (`PvpChips`, 0.161.0 — replacing the Top pilots table and Highlights cards, which stay on the Killboard's Overview): **Pilots out** (`pilotsTotal`, orange), **Top pilot** (`topPilotsSummary`'s first, purple, portrait; opens `?tab=killboard&pilot=`, plus `&alts=1` when it folded alts), **Biggest kill** (green) and **Worst loss** (red) (`weekHighlights`; open `&km=`). Each has its own hue, icon/image and label, so color is never the only cue; a chip with nothing to show isn't drawn. On phones the heat map turns on its side (days across, hours down — `ActivityHeatmap`'s `gridTall`) so all 24 hours fit. All from the one corpstats read |
| Latest kills | `/api/killboard/list?filter=all&page=0` | first 5; a row deep-links `?tab=killboard&km=`. The value is `--sell` for a kill, `--danger` for a loss (the "Kill"/"Loss" word and side rule still say it); an unpriced value stays plain |
| Doctrine stock | `/api/inventory/doctrines` + the Doctrines tab's saved contract snapshot | see below |
| Warzones | `/api/warzone/map?wz=<key>&summary=1`, once per entry of `HOME_WARZONES` (summary mode: holders, plus each system's `occupier24h` and `baseline24h`) | both warzones, stacked, each read and failing on its own; holdings split bar, with **"+N systems · 24h"** on the side that gained ground, in its color (`occupationChange`: systems taken minus systems lost; an even trade or no change is a gray line under the bar; **no baseline → no note**, never "nothing changed hands"), then contested and insurgency counts on one line (`.zoneStats`; contested in the warning tone when > 0); a block's name links to `?tab=warzone&wz=<key>`. `HOME_WARZONES` is mirror-tested against `warzone/_warzones.js` |
| Forum | `/api/forum/topics?recent=1` | first 3 as rows: unread dot, title, reply count and last activity |

**Doctrine stock does not read ESI.** Corp contracts are a multi-page ESI read
with the member's own token, which the Doctrines tab performs and saves in
`localStorage` (`conduit:inventory:contracts`, `conduit:inventory:lastRefreshed`).
Home reads that snapshot (`readDoctrineSnapshot`) and counts stock **by
contract title** (`doctrineStockSummary`, using `doctrineLogic.js`'s
`contractPattern` / `normalizeTitle` / `stockStatus`). The Status sub-tab goes
further and validates each contract's contents, so the two can differ; the
panel says "Contracts read <age> in Doctrines", and turns that line to the
warning tone past 24 hours. With no snapshot the panel is one line linking to
Doctrines → Status (0.161.0 — it was half a row of empty panel) — it does not
claim nothing is short.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `home` (the bare URL for a member) | `Home.jsx` | header logo · ⌘K · `your-site.example/home` | Not on the five-menu bar (like About). Lazy-loaded. |

### Landing rules (`src/lib/landing.js`, tested in `landing.test.js`)

- A URL with **no `?tab=`** opens the landing page: **Home** for a corp
  member, Appraise for a paid guest. The tab state is resolved before auth is
  known, so a bare URL resolves to `home` for everyone (`tabFromParams`) and
  App's guest-gating effect moves a non-member on to Appraise or Profile.
- **Appraise is always named for a member** (`?tab=appraise`) and stays the
  bare path for a guest (`appraiseUrl`). A shared appraisal (`?a=`) opens
  Appraise for anyone and keeps its short URL.
- `your-site.example/appraise` redirects to `/?tab=appraise` and `your-site.example/home` to
  `/` (`functions/_shortlinks.js` `pageLinkTarget`).
- **A plain SSO login lands on Home.** Every login returns through the one
  registered callback URL, which says `?tab=inventory`; `initialTab` starts
  that load on the landing page and App cleans the leftover `?tab=inventory`
  off the URL. Logins that asked for a tab (`loginReturn`) and dedicated
  grants (`grantPending`) still route as before.
- The header logo is a real link (`href="/"`) whose plain click calls
  `onNavigate("home")` in place; a non-member asking for Home gets Appraise
  (`resolveTabRequest`).
- `navigateTo(tab, { sub })` now also sets App's sub-tab state for Doctrines /
  Finances / Admin, so Home's "Status →" opens Doctrines on Status.

## Frontend modules

- `Home.jsx` — the page; `useApi` (one GET with the caller's token; `data`
  stays `undefined` until it lands and on failure), `Panel`, `Body`,
  `StockBar`, `HoldingsBar`, and (exported for `homeRender.test.js`)
  `StatusStrip`, `JumpBackIn`, `PvpChips`. Shared pieces it borrows from the
  Killboard: `TrendTile.jsx` (its own module since 0.155.0, so Home doesn't
  pull `CorpPvpStats` into its chunk), `ActivityHeatmap.jsx`, and
  `killboardLogic.js`'s `periodDelta` / `efficiencyReading`. The Announcements panel is its own component,
  `HomeAnnouncements.jsx` (see `announcements.md`).
- `homeLogic.js` — pure: `readDoctrineSnapshot`, `doctrineStockSummary`,
  `needsYou`, `warzoneSummary`, `latestKills`, `latestTopics`,
  `snapshotAgeHours`, `topPilotsSummary`, `weekHighlights`, and (0.161.0)
  `occupationChange`, `greetingFor`, `msUntilDowntime`, `fmtCountdown`,
  `fmtPlayers`, `sparkline`. Tested in `homeLogic.test.js`.
- `lib/recentPages.js` — pure + storage: `pushRecent`, `normalizeRecent`,
  `recentChips`, `readRecent`/`writeRecent` (fires `conduit:recent-pages` so an
  open Home re-reads). Tested in `recentPages.test.js`.
- Colors: the stock bar uses the status colors (`--sell` / `--warning` /
  `--danger`) and names every segment with its count; the holdings bar is two
  halves in **faction colors** (0.132.0, leadership's request): `--fac-ama`
  gold, `--fac-min` burnt orange, `--fac-cal` light blue, `--fac-gal` green,
  defined on `.wrap` in `Home.module.css` and keyed by `warzoneSummary`'s
  `held[].fac` (`facKey`). They are brighter than the Warzone map's own
  `--amarr`/`--minmatar`/… tints. Each side's name and count are drawn in its
  color, and position still carries identity, so color is never the only cue.

## URL parameters

None of its own. `?tab=home` is accepted but never written — Home is the bare
URL.

## API

- `GET /api/home/status` (corp, 0.161.0) — the status strip; shape in the
  table above. `functions/api/_server_status.js` holds the pure
  `liveFromStatus` / `summarizePlayerHistory` (tested) and the reads.
- `/api/prefs` gained `recentPages` (0.161.0): GET returns it (via
  `selectWithFallback`, so an unapplied column costs only the chips' sync),
  PUT accepts ≤6 distinct `?tab=`-shaped strings (`parseRecentPages`).
- Announcements' own (`/api/announcements*`, in `announcements.md`). Every
  other panel's source is in the table above.

## Schema

- `server_status_history` (0.161.0, `20261123_home_status.sql`): one row per
  UTC hour — `hour` (PK), `peak`, `low`, `samples`, `updated_at`. Written only
  by the `record_server_players(p_players)` RPC, which widens the hour's
  peak/low and prunes rows older than 8 days in the same call (~192 rows at
  most). RLS on, no policies.
- `user_preferences.recent_pages jsonb` (0.161.0, same migration).
- Announcements' (`announcements`, `announcement_seen`, in
  `announcements.md`).

## Background jobs

- **Player count reading** (0.161.0): on the map cron's tick
  (`3-59/5 * * * *`), **after** the activity snapshot, in sequence —
  `runServerPlayersReading` (`map/_cron.js`) reads ESI `/status/` and calls
  `record_server_players`: two subrequests per tick. A reading with 0
  players or in VIP mode (the server just back from downtime) is not recorded
  (`isRecordableReading`, 0.168.1). A downtime 503 is skipped
  quietly (`isDowntimeBlip`); any other failure is an `ERROR` row
  (`cron:players`). An unapplied migration is a quiet no-op.
