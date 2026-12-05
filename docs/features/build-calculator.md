# Build Calculator

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, caching, the subrequest budget) are in `CONTRIBUTING.md` and
> `docs/reference/`. **Update this file in the same commit as any change to the
> feature.**

## Overview

- **Build Calculator** (0.152.0, `?tab=build`, `BuildCalculator.jsx`, Trade
  menu, `your-site.example/build`) — what a blueprint manufacturing job costs and what
  it makes at Jita, after every cost and fee. It took Market Signals' place on
  the Trade menu (Market Signals, 0.117.0–0.149.0, was removed with its two
  tables — `20261117_drop_market_signals.sql`).
  **Who**: corp members, plus paid guests holding the **Industry add-on**
  (`GUEST_FEATURE_TABS.industry` opens `industry` and `build`). It reads only
  public data — no member-scoped table — so it is not under the member-data
  privacy rule, and the endpoint never reads a character.
- A member types a **blueprint or the item it builds** (`Caracal` or
  `Caracal Blueprint`; `_recipe.js`'s `blueprintNames`), and optionally a
  **build system** (any system in the bundled SDE map, by exact name; the
  popular set from `/api/industry/indices` is offered as suggestions).
  **Calculate** fetches once; every other input re-prices client-side.
- **Inputs**: runs (1–100,000), ME (0–10), structure (NPC station, Raitaru,
  Azbel, Sotiyo), material rig (none, T1, T2 — disabled at an NPC station),
  facility tax % (0.25 default, the NPC rate), SCC surcharge % (4 default),
  how materials are bought (sell orders, or buy orders + broker fee), how the
  product is sold (a sell order: broker fee + sales tax; into buy orders: sales
  tax only; a contract, 0.181.0: neither), broker fee % and sales tax %. The two trading fees start from the
  ones saved on Appraise (`conduit:appraise:*`, synced by `useSyncedPrefs`); the
  form is remembered per browser under `conduit:build:settings`, the last system
  under `conduit:build:system`, and the last eight items under `conduit:build:recent`
  (the name field's suggestions).
- **The math** (`buildCalcLogic.js`, pure, tested):
  - **Materials** per line: `max(runs, ceil(round(base × runs × (1 − ME) ×
    (1 − structure) × (1 − rig), 2)))` — EVE's own rounding and its
    one-unit-per-run floor. Structure: 1% for every Engineering Complex.
    Rig: 2% (T1) / 2.4% (T2) × the build system's **security multiplier**
    (`rigSecurityMultiplier`: ×1 at 0.5+, ×1.9 low-sec, ×2.1 null/wormhole;
    security rounded to one decimal as EVE shows it; unknown → ×1, the smallest
    bonus, so an unknown never flatters the cost).
  - **Job installation cost** (`jobInstallCost`): EIV = Σ ME0 base quantity ×
    runs × CCP's **adjusted price**; system cost = EIV × cost index ×
    (1 − structure job-cost bonus: Raitaru 3%, Azbel 4%, Sotiyo 5%); plus
    facility tax and the SCC surcharge, each a share of EIV. ME, structure and
    rigs **never** lower EIV.
  - **Revenue**: the sale price (`salePrice`, 0.181.0: the asking price, else
    Jita sell — or Jita buy into buy orders —, else CCP's EVE-wide average;
    see below) × product quantity per run × runs, less broker fee (sell order
    only) and sales tax (not on a contract). **Profit** = net revenue − (materials + material broker fee +
    job cost). **Margin** is profit / gross revenue; **return on cost** is
    profit / total cost; cost and profit **per unit** divide by units built.
- **Data rules** (CONTRIBUTING.md's "Unknown is null, never 0"):
  - Any material with no Jita price (on the side being bought from) makes the
    material cost, total cost and profit **null** — "not stated", with the
    partial sum shown as "41.2M + 2 unpriced". Never counted as free.
  - A product with no Jita price, no asking price and no EVE-wide average
    (or no Jita buy, selling into buy orders) makes revenue and profit null.
  - **A material with no CCP adjusted price** (faction parts such as Sansha NET
    Resonator — ESI's `/markets/prices/` gives some types an `average_price`
    only, or nothing) is valued for EIV at ESI's average price, else its Jita
    sell (`eivPrice`), and `jobInstallCost` returns it in `estimated`; the EIV
    row reads "EIV (estimated)" and a note names those materials (0.152.1 —
    before, one such material dropped the whole job cost, e.g. a Phantasm in
    Huola). `adjustedPriceMap` now maps each type to `{ adjusted, average }`.
    When the price table itself can't be read the job cost is still left out
    (no all-Jita estimate).
  - The job cost is **null** without a cost index, when either ESI table
    couldn't be read, or when any material lacks an adjusted price. It is then left out of
    the total and `buildNotes` says why ("Pick the system you build in…", "ESI's
    cost indices couldn't be read…", "No cost index for X…", "CCP's adjusted
    prices couldn't be read…") — the
    `industry/_build.js` precedent: no fee without a real index, and no
    substitute index. A real index of 0 is kept (cheap, not unknown).
  - Profit tone is green / red only for a real number; null has no tone.
- **Jita price history** (0.154.0, `PriceHistory.jsx` + `priceHistoryLogic.js`)
  under every result with a product type: the browser reads ESI's
  `/markets/10000002/history/?type_id=` (about 13 months, one row per day that
  traded) straight from ESI like the adjusted-price and cost-index tables — no
  endpoint, no table, no Worker CPU or subrequests. One read per type per page
  load, kept an hour; a failure is not kept and says the history couldn't be
  read; a 404 is "no market" (too little to chart).
  - Two charts on one calendar-time x axis — the daily average (accent line)
    with a dashed **volume-weighted 30-day average**, and units traded per day
    as bars underneath. Never one chart with two y-scales.
  - Ranges 30d / 90d / 6m / 1y (default 90d), remembered per browser under
    `conduit:build:historyRange`. Every window is **calendar days ending
    yesterday (UTC)** — ESI's newest possible row — or on the newest row if
    later, **never on the last trade alone** (an item that stopped trading in
    March would show March as "30d"). Too few trades in the window says so and
    names the last trade day. ESI omits no-trade days; the 30-day line is **null until
    the history reaches back a whole 30 days**, never a shorter mean under the
    same label.
  - Stats: latest average, change over the window (null under two traded
    days), low–high of the daily averages (ESI's per-day highest/lowest are
    left out — one stray order makes them useless), position in range (the
    latest average's percentile, null under three days), and average daily
    volume over **calendar** days (a no-trade day is a real zero in a count).
  - Pointing or arrow keys move one crosshair across both charts and fill the
    readout (date · average · 30d · volume).
  - The five figures are a compact strip, not `StatTile`s: they describe the
    market, not this build, and five more tiles would compete with the
    result's own four.
- **Build your own components** (0.180.0). Capital components come from the
  bundled SDE table (`build/_capitalData.js`'s
  `CAPITAL_COMPONENTS`, via `_recipe.js`'s `bundledComponentRecipes`, 0.180.1)
  with no lookup — a capital has 10–20, past the Fuzzwork cap, so an Archon
  used to show only 8 switches on a cold cache. For every other material,
  `/api/build` looks up "`<material name>` Blueprint"; each one with a
  manufacturing recipe comes back in `components` (keyed by the material's
  type id) with Jita prices and names for its own materials. The Materials
  card then shows "N components you can build yourself", **Buy all / Build
  all**, a **Component ME** field (`componentMe` in the saved settings, 0 by
  default like the main ME) and a **Buy · Build** switch (`segNav`) under each
  buildable material. The switches are page state only (reset by a new
  blueprint, kept by a re-Calculate of the same one) and in the link
  (`&make=`, below), never stored.
  - `computeBuild(data, inputs, built)` — `built` is the material type ids to
    build. `componentBuild` costs one job of `ceil(needed / per run)` runs at
    the component ME in the main job's structure, rig and system; its inputs
    are bought the same way as the rest (`buyFrom`, so the broker fee on buy
    orders applies to them) and count under "Materials bought". Its job
    install cost (`jobInstallCost` on the component recipe) is summed as
    **Component jobs**. Spare units from a whole run are **not** credited.
    The main job's EIV is unchanged (EVE values it on the main recipe).
  - Same data rules: an unpriced component input makes the material cost and
    profit null; a built component no longer needs a Jita price of its own. A
    component's job cost with no index or no price for an input is left out —
    `buildNotes` names it when the main job cost is known (else the main note
    already explains), and the row's saving says "before job cost".
  - **One level deep**: a component's own parts are always bought.
  - `componentsChecked` is true only when every material was named, the
    blueprint name lookup answered and every blueprint found has its recipe.
    Otherwise (ESI or Fuzzwork down, the step threw, or a cold recipe past
    `COMPONENT_RECIPE_FETCHES` (8), `resolveBlueprintRecipes`' `maxFetches`)
    the page says "Couldn't check every material you could build yourself —
    press Calculate again…" (in the notes and, 0.180.1, in the Materials card);
    a later Calculate fills the rest in.
  - A material ESI says has no "`<name>` Blueprint" is remembered per isolate
    (`NO_BLUEPRINT`, capped at 5,000) — `type_id_cache` keeps only hits, so
    otherwise every warm Calculate would re-ask ESI about minerals.
  - A component job cost valued on an average / Jita price (no adjusted
    price for one of its inputs) gets its own "an estimate" note.
  - Phones (≤ 560px) hide the Per run column and tighten the table so Unit
    and Total fit without a sideways scroll.
- **Sale price when Jita has none** (0.181.0, capitals). `salePrice` picks
  the per-unit price the product is valued at, in order: the member's
  **asking price** (typed into the sale price strip, `parseIskInput` takes
  `2.5b` / `2450m` / plain numbers; page state and `&ask=` in the link, reset
  by a new blueprint, never stored), the **Jita** price on the side being sold
  to, then **CCP's EVE-wide average** (`average_price` from ESI's
  `/markets/prices/`, already read by the browser for EIV — no new request,
  no table). `computeBuild(data, inputs, built, { askPrice })` returns
  `saleSource` (`ask` / `jita` / `average` / null), `jitaSale`,
  `referencePrice` and `breakEven`; the strip marks the one "in use", the
  Profit tile's sub and the Breakdown's "Sale at …" row name it, and a note
  says the average is a reference, not a quote.
  - **Selling into buy orders never falls back to the average** (an average is
    not an order anyone placed); no Jita buy → profit not stated.
  - Why the average and not killmail values: zKillboard's loss values include
    the fit and the cargo, so a median loss overstates a bare hull; CCP's
    average is hull-only and from real trades in every region.
  - **Break-even** (`breakEvenPrice`) = total cost ÷ (units × (1 − fee
    share)); `saleFeeShare` is broker + tax for a sell order, tax into buy
    orders, 0 on a contract. Null when the cost isn't stated or the fees take
    the whole sale. Shown always, as a marker on the sale price line (0.182.0; before, in the strip and under Cost per unit).
  - **Product sold: Contract (no fees)** (`sellTo: "contract"`) — priced like
    a sell order, no broker fee or sales tax (the Breakdown hides both rows).
- **Layout** (0.182.0). Answer first and nothing overwhelming: corp mates
  use this page, not only industry regulars.
  - **Form**: the lookup row, then **Runs · ME · Structure · Rig** (Runs and
    ME with − / + steppers), then the fees — facility tax, SCC, materials
    bought, product sold, broker fee, sales tax — folded in a `<details>`
    under a one-line `feeSummary`. It starts open for a browser that has
    never saved the form (no `conduit:build:settings`), folded after that; the
    fold is page state, not stored.
  - **Verdict card** (`Verdict`) replaced the item header and the four
    StatTiles: item + meta, the profit in large type with its sub-line, a
    **cost bar** (`costStack`: materials incl. any buy-order broker fee, job
    cost incl. component jobs, the sale's fees, then the profit — or the
    loss, hatched, past the sale line; null when cost or sale is unknown, so
    no bar), and Margin / Cost per unit (+ Profit per unit only when
    units > 1 — for one unit it repeated Profit). Segment colors
    (`#5b8ad6`, `#d9692e`, `#9a74c9`, profit `#3fae6a`, loss `#d6544a`) pass
    the dataviz skill's `validate_palette.js` on `--bg-panel` (dark); re-run
    it before changing one. The legend names each segment, so color never
    carries identity alone.
  - **Sale price line** (`SalePrice` + `priceLadder`): break-even, Jita (the
    side sold to), the EVE-wide average and the asking price as markers on
    one axis, red below break-even and green above; a price nobody has is
    left off and listed as missing in one line ("no Jita sell orders"). The
    line carries shapes only (break-even a diamond, average a square, your
    price a triangle, Jita a circle; the one in use filled); names and prices
    sit in a wrapping key under it, in price order (0.182.1: labels on the
    line overlapped whenever two prices were close). Tapping break-even, or a
    market price not in use, in the key fills the asking price with it;
    Clear empties it.
  - **Breakdown** (`Breakdown`): five lines — Materials, Job cost, Total cost,
    Sale at …, Sale fees — then Profit, with the cost bar's colored dots. Job
    cost's parts (EIV, system cost, facility tax, SCC, component jobs) and
    the sale fees' parts (broker, tax, what you receive) fold under their
    line. On desktop (> 760px) the card is `position: sticky` beside the
    Materials list.
  - **Same build elsewhere** (`CompareSystems` + `compareSystems`): the build
    re-costed (`computeBuild`) in **every system within 3 / 5 / 8 gate jumps**
    of the build system (`segNav`, default 5, per browser under
    `conduit:build:nearbyJumps`), **any security** — the corp builds in low-sec,
    so a curated high-sec list was the wrong default — plus the member's
    **pinned** systems at any distance (★, per browser under
    `conduit:build:pins`, at most 20; ESI can't say which systems have a public
    structure with manufacturing, so the member pins where they do). The
    gate graph and security come from the Jump Planner's bundled universe
    (`lib/jumpUniverse.js`, dynamic import, loaded once after a build with a
    system shows; `gateAdjacency` / `jumpsFrom` / `comparisonSystems`, BFS).
    Each system's index comes from the **ESI cost index table the page
    already read** (`indices` state) — no request of its own. Sorted by
    profit; a system ESI gives no index has a null profit, sorted last ("not
    stated", never the profit with the job left out). **Quiet** systems
    (index under `QUIET_INDEX`, 0.5%: EVE sets the index from the last 28
    days of jobs there, so near the floor means nobody builds there — usually
    no structure to use; ESI can't list public industry structures by system
    without a structure lookup per id) are hidden by default, with "N quiet
    systems hidden · Show them"; the build's own and pinned systems always
    show. The build's own system is the first row, highlighted, and stays
    put (sticky, under the sticky header) while the rest — profit order,
    `visibleComparison` — scroll in a box about five rows tall. Shown only when a build system is named and the index
    table was read. A row re-Calculates the item on screen there, keeping the
    Build choices and asking price.
- **My prices** (0.183.0, `BuildMyPrices.jsx` + `/api/build/prices`): a
  member's own price for a material, used instead of Jita — for the miner
  who builds from their own minerals, or anyone with a better source.
  - **Saved to the account**: one row per character and material in
    `build_my_prices`, keyed on the JWT's character (like
    `user_preferences`), so the list follows the member to any device and
    every later build. Read once per visit to the tab (`useMyPrices`).
  - **Setting one**: the Unit price in the Materials table is a button
    (dashed underline). It opens an editor under the row: **Save to my
    prices**, **Just this build** (page state, `session`, forgotten when
    another blueprint loads), **0 · I mined it**, **Use Jita again** and
    Cancel. A built component's own inputs (sub-lines) can be priced too;
    the built component itself can't — its price is its build. A price 10×
    Jita or more, or a tenth or less, gets a "check the number" line (a typo
    guard; it still saves). Logging in as another character clears the list
    and reloads it.
  - **Pasting a list**: Edit list opens a panel; `parsePriceList` reads
    "Name price" or "Name<TAB>price" lines (a trailing "ISK" is dropped; a
    tab line with more than two columns is refused, since an in-game
    inventory copy's last column is the stack's total, not a unit price) (`parsePastedPrice`: ISK
    shorthand, 0, a decimal comma; a comma before three digits is thousands)
    and shows what it read before saving. Names are resolved on the server;
    one EVE doesn't know comes back as "Not EVE items". The panel lists every
    saved price with its age; older than 30 days (`isOldPrice`) fades with an
    "old" tag. Clear all is a `ConfirmButton`.
  - **The switch**: `Jita · My prices (n)` above the table (per browser,
    `conduit:build:myPrices`, default on). Off, the build is priced at Jita alone.
  - **Data rules** (`materialUnit`): the member's 0 is a deliberate free; a
    Jita 0 is still "no orders" and unpriced. A material with neither is
    unpriced — never filled in. The member's price replaces the Jita price on
    the side being bought from; the **buy-order broker fee applies only to
    the market-priced part** (`marketCost`). The **job cost is unchanged**:
    CCP charges it on adjusted prices, not what the member paid. The system
    comparison uses the same prices.
  - **Shown**: rows at the member's price tint orange, with the Jita price
    struck through under it; the verdict says "4 of 10 materials at your
    prices, 1 free" (`myPricedTally`, distinct materials incl. built
    components' inputs); the Breakdown's Materials line says "4 of 10 at your
    prices"; the source line under it says orange rows use your prices.
  - Before the migration is applied the endpoint answers 503 "waiting on a
    database update": saving says so, Just this build still works.
- **Not covered**: invention, copying, reactions (Fuzzwork's manufacturing
  activity only — a T2 blueprint costs its manufacturing job, not the
  invention behind it), build time / ISK per hour, hauling, alpha clone tax,
  and components more than one level down.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `build` | `BuildCalculator.jsx` | Trade menu | Its title is App's shared page header (0.161.0); `InfoTip` for the build system, rig, facility tax, SCC, the sale price and the system comparison. `BuildResult` (exported) draws the verdict card, the notes, the sale price line, the Breakdown, the system comparison, the Materials table and `PriceHistory` (the Jita history card, its own browser ESI read, outside `apiCache`) (`dataTable` in an `overflow-x: auto` wrapper). One `GET /api/build` per Calculate (a sequence counter drops stale answers); not in `apiCache`. Pure logic in `buildCalcLogic.js`; `buildCalcRender.test.js` mounts the tab and `BuildResult`. |

## Frontend modules

`src/components/buildCalcLogic.js` — `STRUCTURES`, `RIGS`, `DEFAULTS`,
`SCC_SURCHARGE_PCT`, `NPC_FACILITY_TAX_PCT`, `rigSecurityMultiplier`,
`materialBonuses`, `materialQuantity`, `jobInstallCost`, `normalizeInputs`
(clamps every input; an explicit 0 fee is kept), `builtIds`, `componentBuild`,
`computeBuild`, `buildNotes`, `costStack`, `priceLadder`, `compareSystems`,
`gateAdjacency`, `jumpsFrom`, `comparisonSystems`, `visibleComparison`, `QUIET_INDEX`,
`readPins` / `togglePin`, `feeSummary`, `fmtPct`, `profitTone`, `readSettings` / `writeSettings`, `pushRecent`;
My prices (0.183.0): `materialUnit`, `myPriceOf`, `myPricedTally`,
`parsePriceList`, `parsePastedPrice`, `isOldPrice` (tested in
`buildMyPrices.test.js`).

`src/components/BuildMyPrices.jsx` (0.183.0) — `useMyPrices(auth)` (the
saved list, "just this build" prices, the switch, and save / once / remove /
importList / clearAll), `MyPricesBar`, `UnitCell`, `PriceEditorRow`,
`MyPricesPanel`. Styles in `BuildCalculator.module.css`.

`src/components/priceHistoryLogic.js` — `RANGES`, `DEFAULT_RANGE`, `MA_DAYS`,
`dayMs`, `normalizeHistory`, `movingAverage`, `windowEnd`, `windowDays`, `historyStats`,
`historyChart`, `pointIndexAt`, `dayLabel`, `fmtUnits`; tested in
`priceHistoryLogic.test.js`. `PriceHistory.jsx` (+ `.module.css`) draws it
and owns the ESI read.

## URL parameters

- `?tab=build&bp=<name>&sys=<system>` — written on Calculate (merge helpers),
  so a shared link opens on that build. `&runs=` and `&me=` are written when
  they differ from the defaults (1 and 0). The rest of the form is per-browser.
- `&make=` (0.180.0) — the Build choices: `all` when every buildable component
  is built, else a **base-36 bitmask** over the buildable materials in the
  recipe's order (`encodeMake` / `decodeMake`; a capital's mix is ~4
  characters; bits past the list are ignored), absent when everything is
  bought. The order is the cached blueprint's, so don't re-sort materials
  before encoding. `&cme=` carries the
  component ME alongside it when it isn't 0. A link's choices apply once to
  its own blueprint's first load; a new Calculate of another blueprint
  forgets them. Copy link (`/build?…`) carries both.
- `&ask=` (0.181.0) — the asking price per unit, as a plain number of ISK,
  written while the field parses and removed when it's empty. Applies to its
  own blueprint's first load; a Calculate of another blueprint clears it.

## API

| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/build` | GET | corp+industry-guest (`verifyEveAuth(…, { guestFeature: "industry" })`) | `?name=<blueprint or item>&system=<name or id>`. 400 without a name; 404 for an unknown system (exact name against `pvp/_systems.js`, never a nearest match), an unknown blueprint name (503 when ESI's name lookup is down — an outage is not a typo) or a blueprint with no manufacturing recipe. Gathers only: the recipe via `lp/_blueprints.js`'s `resolveBlueprintRecipes` (cache-first `blueprint_cache`), Jita prices via `getPrices` (cache-first `price_cache`), names via `resolveTypeNames`, and the system's id / name / security / region from the bundled map. Response built by `_recipe.js`'s `buildPayload` with named fields only: `{ blueprint, product: { typeId, name, quantityPerRun, sell, buy }, materials: [{ typeId, name, quantity, sell, buy }], components: { [materialTypeId]: { blueprintTypeId, quantityPerRun, materials: [same shape] } }, componentsChecked, system: { id, name, security, region } \| null, pricedAt }` — a Fuzzwork 0 ("no orders") is null, never a price. Rate-limited (`build-read`, 60 / 5 min). About 14 subrequests on a cold cache, plus about 18 for components (blueprint ids, ≤ 8 Fuzzwork recipe reads, their prices and names) — about 32 in all. |
| `/api/build/prices` | GET, PUT, DELETE | corp+industry-guest | My prices (0.183.0), the caller's own list only — the character comes from the JWT, never the request; no leader branch. GET → `{ prices: [{ typeId, name, price, updatedAt }] }` newest first. PUT `{ prices: [{ typeId \| name, price }] }` (≤ 200 a write; names via `resolveTypeIds`; price 0 to < 1e13, cents; a positive price that rounds to 0 is rejected, not made free) → the full list plus `saved` (materials written, after duplicates), `unknown` names, `unresolved` names (EVE's lookup was down: "couldn't check", never "not an item") and a `rejected` count (incl. entries past 200); 400 past `MAX_MY_PRICES` (500) per character. DELETE `{ typeIds }` or `{ all: true }` → the list. A missing table answers 503 "waiting on a database update". Writes rate-limited (`build-prices`, 60 / 5 min). Pure helpers in `build/_myPrices.js` (`cleanPrice`, `splitPriceEntries`, `priceRows`, `toApiRow`), tested in `_myPrices.test.js`. |

**ESI's adjusted prices and cost indices are read by the browser**, not this
endpoint: `/markets/prices/` (~1 MB) and `/industry/systems/` (~2 MB) are
whole-universe tables, and parsing one in a Worker on a cold isolate is past the
free plan's ~10 ms CPU budget (the 0.152.0 review). `esiTables.js`'s
`esiTable` (its own module since 0.177.0) fetches each straight from ESI (CSP's `connect-src` already allows
`esi.evetech.net`), one in-flight read per page load kept an hour, a failure
not kept; `buildCalcLogic.js`'s `adjustedPriceMap` / `manufacturingIndices`
reduce them and `withEsi` folds them into the payload (`adjustedAvailable`,
`indicesAvailable`, `system.costIndex`). The cost index table is only read when a
system is named.

Pure helpers in `functions/api/build/_recipe.js` (`blueprintNames`,
`findSystem`, `manufacturingIndices`, `adjustedPriceMap`, `packPrice`,
`buildPayload`, `componentBlueprintNames`, `bundledComponentRecipes`, `packComponents` — which drops a
recipe whose product isn't that material), tested in `_recipe.test.js`.

## Schema

`build_my_prices` (0.183.0, `20261130_build_my_prices.sql`): `character_id`,
`type_id`, `price` (numeric, 0 to < 1e13; 0 = free on purpose),
`updated_at`; primary key (`character_id`, `type_id`). RLS on, no policies.
At most 500 rows a character (the endpoint's cap), so it stays tiny. Not in
`BACKUP_TABLES` (a member can paste it again); `RETENTION_KNOBS` marks it
permanent.

Otherwise it reads/writes the shared `blueprint_cache`, `price_cache`,
`item_cache` and `type_id_cache`.

## Background jobs

None.
