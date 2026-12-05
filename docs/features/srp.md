# SRP (Ship Replacement Program)

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **SRP** — Ship Replacement Program: fleets, loss claims (parsed from
  zKillboard), leadership approval/payout tracking, and a Monthly Roundup
  analytics view (per-month stats, all-time top pilots by ISK — alts folded
  into their main via the shared `projects/_alts.js` map — and a per-director
  decision tally).

## Scheduled ops (0.128.0)

Scheduling a fleet in **Fleet Comp** creates an SRP fleet for that op,
linked by `srp_fleets.fleet_comp_id`. Rules in `functions/api/srp/_op.js`
(pure, tested); I/O in `_opStore.js`.

- **Lifecycle.** Created in `POST /api/fleetcomp` for a scheduled sheet (never
  a theory comp): named like the sheet, dated by its form-up (its creation
  when it has none), FC = the sheet's creator, a ping that says what it is.
  `PATCH /api/fleetcomp/:id` keeps the name and date in step — **only while the
  op fleet is open and still a single op** (a closed fleet's claims must not
  change Roundup month, and leadership's "whole month" wins). `DELETE` notes
  the op fleet's id, deletes the sheet (the FK `on delete set null` unlinks
  it), and only then removes the op fleet **if no loss was filed into it** —
  atomically, via the `srp_delete_fleet_if_empty(uuid)` RPC, which locks the
  fleet row before checking so a claim filed at that moment is never cascaded
  away. One holding claims stays. All three are **best-effort**:
  a sheet write never fails because of its SRP fleet. The sheet's full read
  carries `srp: { slug, status }` (never the cheap rev poll) for its **⛨ SRP**
  button.
- **Where losses go.** Losses during the op are filed in the op fleet; the
  monthly entry covers everything else. `/api/srp/mylosses` tags each loss
  with the open op whose window holds it and whose pilots include the victim
  (`opForLoss`, later-starting op wins on overlap) — reading only the sign-ups
  among the caller's own cluster, newest 200 open op fleets; the picker shows the tag,
  and on any other fleet offers **File it there →**, which opens the op's
  fleet with the link prefilled (`prefill` in SrpTab's nav state, not the URL).
- **The window** (`opWindow`): from form-up (or the sheet's creation) for at
  most `OP_WINDOW_CAP_MS` (6h), cut short by **End op** (`op_ended_at`,
  `POST /api/srp/:fleetId/op`, the op's FC or leadership; `ended: false`
  undoes it), and never past now. State is upcoming / live / ended. Fleet
  Comp's "Close sign-ups" is **not** the end — it usually happens before
  undock.
- **ISK efficiency** (`opTally`): the pilots are the sheet's sign-ups plus
  every character sharing their main (`expandSignups` over `loadMainMap`). A
  kill counts when one of them is an attacker and the victim isn't one of
  them; a loss when the victim is (friendly fire is a loss only). Value is the
  killmail's `total_value`. Read live from `killmails` (permanent) — two
  bounded `.range()` sweeps per ≤`MAX_IN_FILTER_IDS` chunk (victim `IN`,
  attacker array `overlaps`), deduped; running past the page cap is an error
  (`tallyError`), never a partial tally shown as complete. Efficiency = killed ÷ (killed + lost),
  **null** when both are 0; `tally` is null while upcoming or when the read
  failed (`tallyError`). Shown by `SrpOpPanel.jsx` (bar split by
  `opEfficiencyParts`).
- **Roundup**: an op scheduled ahead creates a fleet dated in a future month.
  `roundupMonths` (`_period.js`) leaves an empty future month out of the
  summary's `months`, so it never becomes the headline; its fleet still counts
  all-time.
- **Before the migration** (`20261108_srp_fleet_comp_link.sql`) every read
  naming the new columns falls back (`selectWithFallback` / `isMissingColumn`,
  `isMissingFunction` for the RPC) and no op fleet is created — the feature
  switches on when it's applied.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `srp` | `SrpTab.jsx` (shell) | Fleet menu | Since 0.127.0 a shell with three sub-tabs — **Fleets · My SRP · Roundup** — that stay visible in every view (a fleet and the create form sit under Fleets with a breadcrumb back), plus a **+ New fleet** button. See *Frontend modules* for the view files. |

### Views

- **Fleets** (`SrpFleetList.jsx`): a **status strip** first — the viewer's claims in review and ISK awaiting payout (from `/api/srp/mine`; a failed read shows no line rather than a false "nothing pending") and the review queue across open fleets (`reviewQueue`, from the fleet list's `pendingCount`, linking the busiest fleet). Then an **Open / Closed** segmented control, a name/FC search, and the fleet table. The fleet name is a real button (keyboard), the row click is the mouse shortcut.
- **Fleet** (`SrpFleetDetail.jsx`), top to bottom:
  1. Header card: name, status, period (`month` tag on a month fleet), FC, ping. Leadership gets **Close / Re-open** plus a **⋯** menu (`MoreMenu`) holding *cover the whole month / make it a single op* and a two-click **Delete** — Delete is deliberately not beside Close.
  2. **File a loss** card (open fleets only) — expanded for members, collapsed for leadership; its header still counts the viewer's unfiled recent losses. Recent-loss chips, then link + notes + submit on one row, the kill preview, and the "filing for another character" box (the old "Alt account"). The preview adds an **estimated payout** under the default policy (`expectedPayout`; null — no estimate — when the fitted value is unknown, never "0 ISK"). The kill preview goes through `/api/srp/preview` (debounced; a loss picked from the list is previewed from that row with no request).
  3. **Stat tiles that are the status filter** (All / Pending / Approved / Rejected, plus ship value and approved payout). They replaced the separate status pills.
  4. Loss table: search, CSV (what's on screen), sortable columns, bulk select for leadership. Text columns left-aligned, ISK right-aligned with tabular figures. Notes sit **under the pilot name** and the ship name links to zKillboard — both to keep the review buttons on screen at the app's 1.25 UI zoom. Approve / reject / edit pay / edit notes open **inline, in a row under the loss** (`ActionForm`); bulk approve opens under the bulk bar. The **off-month / off-date** tag is `lossOffFleet` — judged against the **fleet's** period via `killOffFleet` (before 0.127.0 it compared with *today's* month, flagging every loss on last month's fleet).
  5. **Ready to Pay** (`SrpReadyToPay.jsx`), fed by the pure `groupReadyToPay`.
- **My SRP** (`SrpMyClaims.jsx`): summary tiles and every claim with a **Filed → Approved/Rejected → Paid** tracker (`ClaimProgress` over `claimSteps`); a step's date is shown only when recorded (`decidedAt` is null on rows decided before `decided_at` existed).
- **Roundup** (`SrpRoundup.jsx`): five headline tiles for the latest month, a **12-month grouped bar chart** (ship value lost vs ISK paid back — inline SVG, legend, per-month hover/focus tooltip; the month table is its table view), the month-by-month table with an all-time row, top 10 pilots with show-all, and the decision tally. The chart's axis is `roundupSeries` — **zero-filled** calendar months (a month with no SRP is a real zero, not a gap to compress). Series colors `#8a63d2` / `#3a9c63` were validated with the dataviz skill's `validate_palette.js` against the panel surface (deutan ΔE 19.8); re-run it before changing either.
- **New fleet** (`SrpCreateFleet.jsx`): a fleet covers **a single op or a whole month** (`coversMonth`): the form swaps its date input for a month picker, a month fleet's date renders as "September 2026" with a `month` tag, and leadership converts an existing one from the fleet's ⋯ menu. The period drives the recent-losses window and the "wrong fleet?" warning — both in `src/components/srpPicker.js`.
- **Phone**: the loss, Ready-to-Pay, My SRP and fleet tables carry `.cardTable` and each `<td>` a `data-label`; at ≤640px each row becomes a stacked card (label · value lines). `hideOnCard` drops cells that are empty in card form. The page never scrolls sideways.

`srpRender.test.js` mounts the list, a fleet, My SRP and the Roundup through `react-dom/server`.

## Frontend modules

| File | What it holds |
|---|---|
| `SrpTab.jsx` | The shell: sub-tabs, New fleet, view switch. |
| `SrpFleetList.jsx`, `SrpFleetDetail.jsx`, `SrpCreateFleet.jsx`, `SrpMyClaims.jsx`, `SrpRoundup.jsx`, `SrpReadyToPay.jsx` | One view each. All share `SrpTab.module.css`. |
| `SrpOpPanel.jsx` | The scheduled-op block on an op fleet: window, End op, ISK efficiency (0.128.0). |
| `srpUi.jsx` | `StatusBadge`, `StatCard` (a toggle button when given `onClick`), `MoreMenu`, `ClaimProgress`. |
| `srpNav.js` | `readSrpNav` / `srpNavParams` / `srpSection` — the in-tab routing (tested). |
| `srpStatus.js` | `reviewQueue`, `lossOffFleet` + `KILL_FLEET_GAP_MS`, `claimSteps`, `roundupSeries`, `niceMax` (tested). |
| `srpPayout.js` | The payout policy (`SRP_DEFAULT_PCT` 0.7, `SRP_PAYOUT_CAP` 200M), `computePayout`, `expectedPayout`, `groupReadyToPay` (tested). |
| `srpFormat.js` | Date/period formatters (`fmtDate` with timezone, `fmtMonth`, `fmtFleetWhen`, `fmtKillDate`, …). |
| `srpLosses.js` | Loss CSV, search and sort helpers. |
| `srpPicker.js` | The picker's date maths, `killOffFleet`, `killIdFromInput` (the client mirror of `srp/_kill.js`'s `parseKillId`, mirror-tested since 0.110.1) and `previewFromPicker`. |

## URL parameters

- `?tab=srp` — Fleets. `?tab=srp&fleet=<slug>` — a fleet. `?tab=srp&view=mine`
  — My SRP. `?tab=srp&view=roundup` — Roundup (0.127.0). The create form is
  not linkable. Managed inside `SrpTab` with `lib/urlParams.js`'s
  `writeUrlParams` (merge + `replaceState`; before 0.127.0 the tab rebuilt the
  query string). `srpNavParams` names both keys on every move so the previous
  view's param is cleared.

**Link preview:** A shared `&fleet=` link unfurls with the fleet name, date and FC, what its ping said — never open/closed, the loss count, ISK, pilots or ships (0.148.0, `functions/_metaPages.js`; see `docs/reference/worker.md`).

## API

### SRP
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/srp/fleets` | GET/POST | corp | List / create fleets. Each listed fleet carries `fromOp` (0.128.0) when it was scheduled in Fleet Comp. POST takes `coversMonth` alongside `fleetDate`: a **month fleet** stands for a whole calendar month (the corp's general monthly entry) rather than one op, so `fleetDate` may be the `YYYY-MM` an `<input type="month">` submits and is stored as 00:00 UTC on the 1st (`normalizeFleetDate`, `srp/_period.js`, pure + tested). Every fleet payload echoes `coversMonth`. |
| `/api/srp/:fleetId` | GET/PATCH/DELETE | corp / leader | Fleet detail; PATCH + delete are leader-gated. An op fleet's GET adds `fleetCompId` and an `op` block (window, sign-ups, pilots, `tally`, `canEnd`) — see *Scheduled ops*. GET labels each loss with `mainCharacterId`/`mainCharacterName` when its pilot is an alt filed under someone's main (`mainOf` over `loadMainMap`, 0.107.0) — rendered as an **"alt of X"** chip on the loss row and the ready-to-pay row, matched by the loss search, and exported as the CSV's `Main` column. Shown to every member on purpose — `/api/srp/summary`'s Monthly Roundup already names each SRP pilot's alts corp-wide, and these are the same pilots. `mainOf` deliberately does not reuse `foldToMain`, which falls back to the alt's own name and would print "alt of <itself>". The PATCH/pay endpoints don't carry the label, so the client **merges** their responses into the existing row rather than replacing it. PATCH takes `status` / `fleetDate` / `coversMonth`, all optional, writing only what's present — so closing a fleet never restates its date. Sending either half of the period re-runs `normalizeFleetDate`, which is what lets leadership convert an existing entry ("September SRP" created Aug 31 22:07 local) into September rather than recreating it. |
| `/api/srp/:fleetId/op` | POST | corp (op FC or leader) | `{ ended: boolean }` → `{ opEndedAt }`. Ends a scheduled op's window now, or undoes that (0.128.0). 400 on a fleet that isn't an op; 403 unless the caller is the op fleet's `fc_character_id` or leadership. |
| `/api/srp/:fleetId/losses` | POST | corp | Submit a loss from a zKillboard URL. The kill lookup is `resolveKill` in `srp/_kill.js` (0.110.0), shared with `/api/srp/preview` so the fitted value a pilot is shown before submitting is the one stored. **Only the kill ID is taken from the paste**: the stored `zkill_url` is rebuilt as `https://zkillboard.com/kill/<id>/` (`zkillUrl`), and every SRP serializer (and the Discord embed) rebuilds it from `kill_id` on the way out too, so a row filed before 0.110.0 — when anything containing `/kill/<n>` was stored verbatim and shown to leadership as "zKill ↗" — still serves the canonical link. **Fast path (0.97.0):** if the kill is already in the in-house `killmails` store, its hash / victim / ship / time / `fitted_value` are read from there and the zKill + ESI round trips are skipped — true for every loss filed from the recent-losses picker and most pasted URLs after the 5-minute ingest; a miss falls through to the upstream lookups exactly as before. Ownership is `resolveLossOwner` (`srp/_owner.js`, pure + tested, 0.107.0): the caller's own loss; a victim in the caller's `characterCluster` — accepted **without** the box, since the recent-losses picker lists the whole cluster and picking an alt's loss used to 403 unless "Alt account" was also ticked; or, with `altAccount` set, any victim they vouch for — including out-of-corp alts. The submitting corp member is always stamped (`submitted_by_*`). Captures the in-game `kill_time`. Rejects a kill already claimed (non-rejected) in another fleet — anti-double-payout — and a duplicate in the *same* fleet 409s unless the existing claim was rejected, in which case it's re-filed in place as a fresh pending submission (a decided row is never silently overwritten). |
| `/api/srp/preview` | GET | corp | `?killId=<id>` → `{ preview: { killId, zkillUrl, shipTypeId, shipName, lossValue, killTime, fromStore } }` — what submitting that kill would record, via the **same** `resolveKill` + `resolveShipName` the submit runs (0.110.0). Replaced a preview that called zKillboard + ESI from the browser on every keystroke and showed zKill's `fittedValue` while the submit stored our own `killmails.fitted_value` — one number to the pilot, another to leadership. It was also the only reason the CSP allowed `zkillboard.com`. Static route, so it wins over `[fleetId].js` (slugs are six characters). Rate-limited (`srp-preview`, 60/5min) because a store miss goes upstream. A kill zKillboard doesn't know (or returns without a hash) is a **404**, not a 502 (0.110.1) — every `/api` 5xx becomes an `ERROR` row in Admin → Audit, and the debounced preview turned each mistyped ID into one; 502 is kept for real upstream failures. |
| `/api/srp/:fleetId/losses/:lossId` | PATCH/DELETE | corp / leader | Owner edits notes (and withdraws a pending loss) — "owner" is `canManageLoss` (`srp/_owner.js`, 0.107.0): the pilot, the **submitter**, or anyone in the pilot's `characterCluster` (read only when the cheap checks fail; fails closed). It used to be the pilot alone, so a main that filed an alt's loss was shown Edit/Withdraw and then 403'd; leader approves/rejects (stamps `decided_by`/`decided_at`). A decision also posts a Discord ping via `notifySrpDecision` (`_srp_notify.js`) when `SRP_CHANNEL_ID` is set — handed to `waitUntil`, best-effort, after the audit row. |
| `/api/srp/:fleetId/pay` | POST | leader | Mark approved losses paid — whole pilot (`characterName`) or a single loss (`lossId`). A real payout (not an un-mark) pings the pilot the same way; a whole-pilot payout collapses into one message with the total. |
| `/api/srp/mylosses` | GET | corp | `?since=<ISO>` (default 14d back, capped at 75d). The caller's own losses from `killmails` — for the caller plus every character sharing their main per `projects/_alts.js` (`characterCluster`, pure + tested) — newest first, ≤60 rows, each with ship/system names, `victimName` (from `discord_links`, so the picker can name which of your characters lost it, 0.107.0), `fittedValue`, and `claimed` (`{ fleetName, fleetSlug, status }` when a non-rejected `srp_losses` row already holds the kill — the picker drops those rows entirely (`filableLosses`), so the list is what the pilot can still claim and the submit can't 409). Powers the "file from my recent losses" picker on an open fleet. Since 0.128.0 each row also carries `op: { slug, fleetName } | null` — the scheduled op it happened on (see *Scheduled ops*). The caps are sized for the corp's real SRP shape — **one fleet entry per calendar month** — and the client asks from the earliest of the fleet's month start, fleet date − 2d (op fleets only — a `coversMonth` fleet starts exactly at its month), and **a flat 14 days back** (`src/components/srpPicker.js`: `pickerSince`). That last floor is not padding: anchoring on the fleet date alone meant a monthly entry created at the turn of a month (September's, dated Aug 31) asked for two days and listed nothing, while re-opening an older fleet listed plenty. `killOffFleet` makes the "wrong fleet?" warning period-aware for the same reason — exact month bounds on a month fleet, the 48h gap on an op. |
| `/api/srp/summary` | GET | corp | Monthly SRP rollup (bucketed by `fleet_date`) plus analytics: `pilots` (all-time per-pilot losses/approval rate/ISK, by ISK requested — top 200; alts folded into their main via `projects/_alts.js`, with `altCount`/`altNames` for the UI's "+N" badge; the UI shows the top 10 with a show-all toggle), `latency` (median filed→decided and decided→paid hours, per month + all-time — still returned but no longer surfaced in the UI), and `deciders` (per-director decision tally). Powers the Monthly Roundup view. |
| `/api/srp/mine` | GET | corp | The caller's claims across all fleets + status/ISK rollup (powers the "My SRP" view, and the Fleets status strip). Each row carries `decidedAt` (0.127.0) for the progress tracker. Since 0.107.0 keyed to the caller's whole `characterCluster` as pilot **or** submitter (`character_id.in.(…)` OR `submitted_by_id.in.(…)`, ids numeric-only), not the logged-in character alone — the picker beside it already listed the whole cluster. Rows carry `characterId`/`characterName`; the UI adds a Pilot column only when more than one pilot appears. |

## Schema

SRP: `srp_fleets` (`fleet_comp_id` — 0.128.0 — links an op fleet to its Fleet Comp sheet, unique, `on delete set null`; `op_ended_at` is when End op was pressed; `covers_month` says whether `fleet_date` is a moment or a
**period**: when true the date is pinned to 00:00 UTC on the 1st and the fleet
owns every loss in that calendar month — the corp's general monthly entry. No
end column: the end is the next month's start, and a stored copy is one more
thing that can disagree), `srp_losses` (FK cascade to fleet; unique `(fleet_id,
kill_id)`; tracks `submitted_by_*` for alt-filed losses, `decided_by`/
`decided_at` for the approval decision, and `kill_time` for the in-game
destruction timestamp).
