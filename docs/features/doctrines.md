# Doctrines (`?tab=inventory`)

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Doctrines** — corp doctrine library (fittings, stock targets, per-doctrine
  bulletin notes), stock status against live corp contracts, and a sales
  history view that accumulates finished doctrine contracts over time. (The
  tab is labelled **Doctrines** in the UI — pulsing bright-green — but its
  `?tab=` value and component are still `inventory` / `Inventory.jsx`.)

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `inventory` | `Inventory.jsx` | Fleet menu | UI label **Doctrines** (green tone); sub-tabs `doctrines` (default, labeled **Fittings**) / `status` / `sales`. `Inventory.jsx` is only the shell: it calls `useDoctrineState` (`useDoctrineState.js` — the doctrine list, live contracts, resolved type IDs, prices, the derived stock rows, and the editor/filter UI state, which lives here so switching sub-tab doesn't lose an unsaved edit) and hands the whole object as `d` to `DoctrineFittings.jsx` and `DoctrineStock.jsx`. `InventorySales.jsx` keeps its own state. The split is for readability, not bundle size (`lazyTab` splits per *tab*, not sub-tab). `DoctrineRefreshBar.jsx` is the shared "updated X ago · next update in Ym · Refresh now" bar. Pure logic lives in `doctrineLogic.js`; `inventoryRender.test.js` mounts all three sub-tabs through `react-dom/server`. |

## Frontend modules

`src/components/doctrineLogic.js` is the Doctrines
tab's: `normalizeTitle` (+ `contractPattern`), `contractTitle` (the exact
title a member pastes — what every **Copy title** button copies),
`entryProblem` (refuses an empty tag/name, or a title that normalizes the
same as another entry's, since both would count the same contracts — checked
on add, edit and restore), `nextAutoRefreshAt`/`countdownLabel` (the hourly
contract refresh, below), `docColor`/`hexToRgba`,
`parseEftHeader`/`parseEftFitting`, `validateContract`, `fittingHash`,
`stockStatus`, `burnRates`/`burnLabel`, `sortStatusRows`/`sortRows`,
`priceDrift`, `buildCsv`/`restockRows`, `monthSeries` (the Sales sub-tab's
monthly chart axis — the `/api/inventory/sales` rollup carries only months that
had a sale, so a bare slice drew a bar per *observation* with the gaps closed
up; this zero-fills them and runs the axis to the current month, capped by the
history that actually exists so a 24M window on a 3-month-old corp isn't 21
empty bars), and the markup helpers
`applyMarkup`/`markupPct`/`markupFromPercent` (**the single place the corp's
markup is applied** — every price surface reads the one derived map, so a
markup change re-derives all of them with no refetch and none can drift). **`normalizeTitle` is a mirror of
the copy in `functions/api/inventory/sales.js`** — doctrine matching only
works while the client (which decides what to record) and the server (which
decides what a recorded sale belongs to) agree on what a title means, so
`sales.test.js` asserts the two produce identical output across NFKC folding,
seven Unicode dash variants, zero-width characters, the BOM and non-breaking
spaces. Change them together.

### Contract refresh

Outstanding corp contracts are read from ESI **in the member's browser**, with
their own token, and kept in localStorage. `useDoctrineState` fetches them on
its own once the doctrine list has loaded (the ship-sale pass reads it) when
this browser's copy is over an hour old, then hourly while the tab is open
(`AUTO_REFRESH_MS`). A failed or impossible fetch (no token, no contracts
scope) backs off `AUTO_RETRY_MS` (15 min) rather than looping. A hidden
browser tab skips its turn and catches up on `visibilitychange`, so a
forgotten background tab doesn't poll ESI. **Refresh now** fetches
immediately. The countdown component owns its own 30s tick so the whole
tree doesn't re-render to move it.

### Editing

Deleting a fit is in the editor's edit row (two clicks) and the bulk bar —
not on the Stock Status table, which is for reading stock. A save that changes
a fit's normalized title warns with the number of live contracts still under
the old title (contracts can't be retitled in game) and needs a second click
when that number is above zero. The fit detail's **Edit** opens the editor,
unfolds the group and scrolls the row into view. The corp-wide markup lives in
Stock Status's **Pricing** panel.

## URL parameters

- `?tab=inventory&doc=<TAG>` / `&q=<term>` / `&fit=<uuid>` (Fittings),
  `&q=` / `&st=needed,low` / `&sort=<col>&dir=<asc|desc>` (Stock Status),
  `&q=` / `&months=6|12|24` (Sales) — deep-link a Doctrines view. Managed
  inside `Inventory` / `InventorySales` via the shared `lib/urlParams.js`
  helpers (lifted out of `LpStore.jsx`), which **merge into** the query
  string rather than rebuilding it — `?tab=`/`?sub=` are owned by App.jsx,
  so a rebuild would race it. App's `handleInventorySubChange` uses the same
  merge form for that reason; the other sub-tab handlers still rebuild,
  since only this tab writes its own in-tab params. Defaults stay out of the
  URL, and switching sub-tab clears the params belonging to the one you
  left. A `&fit=` link force-expands the doctrine group containing it, since
  the library defaults to collapsed.

**Link preview:** A shared `&fit=` link unfurls as its doctrine's tag and fit count — never a fit name or hull. A `&doc=` link keeps the tab's static line, since a tag taken from the URL would let anyone check which doctrines exist (0.148.0, `functions/_metaPages.js`; see `docs/reference/worker.md`).

## API

### Inventory / doctrines
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/inventory/config` | GET | anon | Exposes `EVE_CLIENT_ID` + `EVE_CORP_ID` for SSO. |
| `/api/inventory/doctrines` | GET/PUT/PATCH | corp | GET = `rev` + `markup` + entries + changelog + notes. PUT = replace-all entries (diffs into changelog), guarded three ways: an optimistic-concurrency `rev` (409 `conflict` + the server's current list when stale), a bulk-delete threshold (409 `bulkDelete` when a save removes ≥10 entries **and** ≥50% of the library without `confirmBulkDelete`), and insert-before-delete so a failed insert can't leave the corp with an empty library. Stale rows are removed by explicit id in chunks, never `not in (every kept id)` — 500 UUIDs would build an ~18KB URL, past what Cloudflare accepts (`MAX_IN_FILTER_IDS`). Deletions are audited (`DOCTRINE_DELETE` / `DOCTRINE_BULK_DELETE`); ordinary edits are **not**, since `saveDoctrine` debounces at 600ms and would flood `admin_audit_log`, and the per-field changelog already covers them. PATCH takes two disjoint bodies: `{ doctrine, notes }` upserts one doctrine's bulletin note (Markdown; clearing one is audited `DOCTRINE_NOTE_CLEAR` **with its previous text**, because notes have no changelog and would otherwise vanish without trace), and `{ markup }` sets the corp-wide pricing multiplier (clamped 1.0–2.0, audited `DOCTRINE_MARKUP`). The markup write deliberately does **not** bump `rev` — a pricing tweak isn't a change to the doctrine list, and bumping it would 409 every member with the editor open. Writes are deliberately not leader-gated — see the header comment. |
| `/api/inventory/type-ids` | POST | corp | Shared name → type_id resolver, cache-first against `type_id_cache`. A thin wrapper over `resolveTypeIds` in `_typeIds.js`, which `price-fit` also uses. Returns `error: "esi_unavailable"` when ESI is down rather than when a name is unknown — the Doctrines tab depends on that distinction to avoid telling members their fittings have typos during someone else's outage. |
| `/api/inventory/price-fit` | POST | corp | `{ fits: [{ key, items: [{ name?, typeId?, qty }] }] }` (≤60 fits) → `{ fits: { [key]: { total, priced, missing } }, pricedAt }`. Batch fit pricing, cache-first through `_prices.js` `getPrices` against `price_cache`. Replaced per-fit ESI + Fuzzwork calls made **from the browser**, which was also the last cross-origin fetch outside the CSP allow-list. **Totals are raw** — the corp markup is applied at render (`applyMarkup`), so changing it never invalidates a cached price. No per-fit total is cached: `price_cache` underneath is the expensive part, and a fit-total cache would need invalidating on every fitting edit. |
| `/api/inventory/sales` | GET/POST | corp | POST = record finished contracts into `corp_doctrine_sales` (idempotent on `contract_id`): title-matched ones upsert as doctrine sales; non-doctrine contracts that the client tags with `item_type_ids` containing a ship hull insert-only as *ship sales* (null doctrine/`entry_name`, `ship_type_id` set) so Top Sellers survives doctrine renames. The Doctrines tab feeds it finished contracts on each refresh (and inspects off-doctrine contracts' items in a second pass, tracked in localStorage so only new ones hit ESI) so history accumulates past ESI's ~30-day window. The recorder itself lives in `inventory/_sales.js` and is shared with the background cron (`inventory/_cron.js`), which records **title-matched doctrine sales only** — the ship-sale pass is an unbounded per-contract ESI fan-out and stays on the interactive path. GET = rollups (totals, monthly, by-doctrine, by-fit, top-sellers, recent) for the Sales sub-tab — every rollup except `topSellers` is doctrine-only (filtered to non-null doctrine); `byFit` carries `avgPrice` + `recentAvgPrice` (90-day window; the UI highlights >10% drift), `topSellers` ranks issuers across **all** ship sales (top 10, names via one bulk ESI `/universe/names/` call). |

## Schema

Inventory: `corp_doctrine` (doctrine entries), `corp_doctrine_changelog` (audit
log of doctrine edits), `corp_doctrine_meta` (PK `corp_id`; one `rev` counter
per corp, bumped by the `corp_doctrine_next_rev` RPC under a row lock — a
counter and **not** `max(updated_at)` over `corp_doctrine`, because the case
that matters most is a save that deletes everything, and an empty table has no
max to compare against; also carries `markup`, the corp-wide pricing multiplier
applied to raw Jita totals — API-clamped 1.0–2.0 with a wider DB `CHECK` as a
corruption rail so widening policy needs no migration — and
`sales_ingested_at`, the 6h TTL marker for the doctrine-sales cron),
`corp_doctrine_notes` (per-doctrine bulletin text, PK
`(corp_id, doctrine)`), `corp_doctrine_sales` (accumulated finished contracts,
PK `(corp_id, contract_id)`; doctrine/entry name frozen as-of sale — and
**nullable**: non-doctrine ship sales store null doctrine/`entry_name` with the
`ship_type_id` set, counted only toward Top Sellers).
