# Alliance Finances (income, projects, trust fund)

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Alliance Finances** — three sub-tabs: Income Statement (corp inflows/
  outflows), Corp Projects (LP/ISK leaderboard from the ESI projects API), and
  Trust Fund (investor deposit/withdrawal/interest ledger). The fund's money
  math is **not** in the endpoints: it lives in the pure, unit-tested
  `functions/api/fund/_rollup.js`, and `/api/fund/summary` reads the ledger with
  a **bounded page sweep** rather than one unlimited select — PostgREST caps a
  result set at ~1000 rows and truncates *silently*, so the old unlimited read
  would have started serving quietly-short balances the moment the fund outgrew
  the cap. Same bug, same fix as the sibling Income Statement
  (`finances/income/list.js`). The summary also returns `interestStatus[]`,
  which classifies every month since inception as `done` / `mismatch` (paid at a
  rate other than the one declared) / `missing` (nobody ran it) / `due` (the
  current month — deliberately distinct from `missing`, so the banner that
  matters isn't drowned by a daily nag) / `none` (nothing was owed).

### Interest rules

- **Two models, chosen per month** by `interestRuleFor` (`_rollup.js`). A month
  at or after a `RATE_SCHEDULES` entry's `since` (`_helpers.js`, first one
  `2026-11` — announced for December, brought forward before November was
  paid) is **tiered**; a month before it is **flat** — the `fund_rates`
  override, else `DEFAULT_RATE_PCT`. May–Oct 2026 are therefore still judged by
  the rule they were paid under.
- **Tiered = marginal brackets** (`bracketInterest`): 4% on the first 2B, 2% to
  10B, 1.4% to 15B, 0.6% to 30B, nothing above (a 400M-a-month ceiling at 30B). Each slice earns its own rate, so
  a deposit never lowers what the ISK already in earns. The schedule is code,
  not a table: **to change rates, append a schedule with a later `since`**
  (announced a month ahead); never edit one whose `since` has passed, or months
  already paid start reading as `mismatch`. `_helpers.test.js` asserts the
  ordering, the bracket shape and that rates never rise slice to slice.
- **What a tiered month earns on** (`interestBases`): the **lower of last
  month's and this month's balance**, so ISK that arrives in a month starts
  earning the month after, and ISK that leaves earns nothing in the month it
  leaves. `effective_month` is therefore **the month the ISK changed hands**.
  A flat month earns on the month-end balance, so before the switch a row's
  month meant **the first month it earns**. Both meanings live in the ledger:
  `changedHandsRows` reads a principal row **recorded before
  `rule.switchedAt`** (the first schedule's `datingSince`, `2026-12`, else its
  `since`) and dated after its recorded month as having changed hands the
  month before its date, so an October deposit dated November earns in
  November and a November deposit dated December earns in December. The
  cutoff is December, not the schedule's November start, because the form
  kept dating November entries the old way until the start was moved. The
  entry form (`defaultEntryMonth`) offers next month while the current month
  is flat, this month once it is tiered. Never rewrite those rows' dates.
- **No investor tiers.** Don't reintroduce a balance-derived label: the
  schedule is the only thing a balance size changes.
- **Earning cap, not deposit cap.** `EARNING_CAP` (30B) is how much of a balance
  earns; deposits past it are accepted, and `capCheck` returns a `warning` the
  ledger endpoints pass back. It applies to flat months too (`interestFor`) —
  harmless for history, since the old 30B *deposit* cap meant no past balance
  exceeded it. Only a negative balance is rejected.
- `computeInterestRun` returns `totals` (still to post) and `owed` (everything
  the month owes, posted or not — what `interestMonthStatus` judges against).
  Each row carries `balance`, `base`, `amount`, `ratePct` (flat: the declared
  rate; tiered: the payout as a % of the balance, null with no balance) and
  `entryIds` (its posted interest rows, for a per-investor undo).
- **A deliberate wrong amount is acknowledged, never "corrected".** A fully
  paid `mismatch` month that leadership marks as intended reads
  `acknowledged` ("paid as intended") and leaves the banner, while the ledger
  keeps what was really paid. The mark holds only while the month's paid and
  owed totals match its snapshot (`ackHolds`). Don't let it hide an unpaid
  investor (`ackRefusal`), and don't "fix" a mismatch by editing the ledger.
- `interestMonthStatus` judges per investor: `partial` = some owed investors
  marked paid and the rest not yet (normal mid-checklist; banner-worthy only
  for a past month), `mismatch` = a posted payout differs from what's owed. A
  0 ISK row is skipped, never posted (`starts next month` / `nothing earned`).
- A tiered month's headline rate is the **blended** effective rate over the
  balances that earn — null, not 0, when none do (the rate chart skips it).

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `finances` | `AllianceFinances.jsx` | Corp menu | sub-tabs (the shared underline row since 0.161.0) `income` (default) → `IncomeStatement.jsx` (its two charts are `IncomeCharts.jsx`'s `MonthlyStackedBars` — one full-width band per month, inflow up and outflow down on one shared scale, the net as a dot — and `CumulativeBalanceLine`, an area chart whose scale reaches below zero when the balance did; both in the Trust Fund chart's pattern: a stretched SVG with HTML labels, dots and a readout naming the month under the pointer or ←/→, geometry in the pure `incomeChartLogic.js`. The ledger's per-month tables use fixed column widths so they line up, and the inflow/outflow edge is on the first cell only), `projects` → `CorpProjects.jsx`, `trustfund` → `Fund.jsx`. Trust Fund is laid out for its two users. Everyone first sees `FundHero.jsx`, the headline: the fund's size, its change over the last three months (`growthDelta`, null under two months), chips for the best rate (`topRatePct`, from the API's schedule — one that hasn't started yet is labeled "from <month>", never shown as this month's rate), interest paid out to date and the investor count, and the **fund-size area chart** from `summary.growth` (`growthChart` — the y axis always starts at 0; hover or arrow keys read a month; the hovered month is held as an index, since the points rebuild every render). The eyebrow's "Paying interest for N months" shows only once the fund holds or has paid something. **Viewers**, top down: *Your investment* (`YourInvestment`, when `summary.viewerCharacterId` is a funded investor), `FundTiles.jsx` — three `StatTile`s in family colors (this month's interest + its status and a paid-of-owed meter, orange · next month's estimate + its change, blue · paid this year + a bar per month from `monthlyInterestPaid`, green), the interest schedule, `FundInvestors.jsx` — the investors table (balance with a share bar, this month, next month, paid so far, the money columns in the tiles' colors) beside the **Share of the fund** donut (`investorShares` + `donutArcs`; the dataviz reference palette's eight dark slots in slice order (validated for neighbors only), the smallest past eight folded into "N others"), the activity feed (date, investor, what, amount, note — interest carries no "+", since it's paid *out*), then the monthly activity chart. Past months still owed show as a banner — for viewers only; leadership sees them as chips on the checklist. **Leadership** gets two panels, open by default (**Hide tools** collapses them): `FundPayouts.jsx`, the **payout checklist** — month chips (`MONTH_STATUS_LABEL`), a wrong-amount month that is fully paid offers **Mark as intended** with a note (`/api/fund/acknowledge`; the chip then reads "paid as intended" and the banner drops it), one row per investor owed with **Copy amount** (`iskForClipboard`, for EVE's Give ISK box) and **Mark paid**, which posts just that investor (`characterIds`), plus **Undo** (soft-deletes that investor's interest entries) and **Mark all paid**; it opens on `defaultPayoutMonth` — the oldest month still owed. And `FundRecord.jsx`: Deposit / Withdraw / Correction, an investor box that suggests existing investors and shows their balance, an amount box that takes `5b` / `500m` / `250k` (`parseIskInput` — null, never 0, for junk), one `ConfirmButton`, and the month tucked behind "different month?" (it defaults to the current month). Each investor row's **Deposit** / **Withdraw** prefills that form. The legacy flat-rate form sits in a `<details>`. Months and days read as "Dec 2026" / "Dec 30, 2026" (`monthLabel`, `dayLabel`, UTC). Pure logic in `fundLogic.js`; `fundRender.test.js` mounts the tab, both leadership panels, `YourInvestment`, the schedule and the charts through `react-dom/server`. |

## Frontend modules

`src/components/fundLogic.js` — the Trust Fund tab's: `KINDS` (the **one** copy
of the ledger-kind vocabulary, which previously existed in four places in
`Fund.jsx` — a label map, a class map and two hand-written `<option>` lists;
`fundLogic.test.js` mirror-tests it against the server's `ALL_KINDS`),
a guarded `nextMonth`, `activityChartRows` (the
inception-month rule, lifted out of the chart component so it can be tested),
`toIncomeChartData`, `actionableMonths`/`interestBannerText` (which deliberately
treat `due` as *not* actionable — the current month hasn't been run yet, and
nagging daily trains people to ignore the banner), `sortRows`, the CSV builders
and `ledgerQuery`; plus the leadership panels' helpers — `parseIskInput`
(`5b` / `500m` / `250k`, null never 0 for junk or a sub-cent amount),
`iskForClipboard`, `defaultEntryMonth`, `defaultPayoutMonth`,
`MONTH_STATUS_LABEL` — and the display helpers `monthLabel`, `dayLabel`,
`bracketRows` (each slice with its running total `totalAtTop` / `effectivePctAtTop`, so a big middle slice isn't read as a whole balance's rate), `scheduleCeiling` (the most any balance earns, shown above the schedule), `rateLabel`, `pctLabel`, `shortIsk`; and the share donut's
`SHARE_COLORS` / `SHARE_OTHER_COLOR` (the dataviz reference palette's eight
validated dark slots — don't extend it with a generated ninth hue),
`investorShares` (colored in slice order, because the palette is validated
for neighbors only and a ring decides who neighbors whom; violet is skipped
with exactly seven slices so the closing pair isn't violet beside blue; past
eight, the smallest fold into "N others"), `donutArcs`, and `monthlyInterestPaid` (the
year's per-month payouts from the cumulative `growth`).

`src/components/FundHero.jsx` — the headline panel and its `GrowthChart`;
its geometry is `fundLogic.js`'s `niceCeil`, `growthChart`, `nearestPoint`,
`growthDelta`, `topRatePct` and `monthsRunning`.
`src/components/FundPayouts.jsx` — the payout checklist (per-investor
**Copy amount** / **Mark paid** / **Undo**, **Mark all paid**).
`src/components/FundRecord.jsx` — the one-line Deposit / Withdraw /
Correction form.
`src/components/FundTiles.jsx` — the three color-coded interest tiles.
`src/components/FundInvestors.jsx` — the investors table and `ShareDonut`.

## API

### Alliance Finances
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/finances/income/list` | GET | corp | Income statement entries (paginated, month filter). |
| `/api/finances/income/entry` | POST/PATCH/DELETE | leader | Add / edit / soft-delete an income entry. |
| `/api/fund/summary` | GET | corp | Trust fund investor totals, monthly activity, rate history + `interestStatus[]`. Reads the ledger via a bounded `SWEEP_PAGE` loop and aggregates through `_rollup.js`; also echoes `earningCap`, `schedule` (in force) and `upcomingSchedule` (starting next month, if different) so the client needn't hardcode a second copy of the thresholds or brackets. `growth[]` is `{ month, principal, interestPaid }` per month since the first activity (at most 36), from `growthSeries` — the fund's total balance at each month's end and the running interest paid, for the headline chart. Per investor it serves this month's payout and next month's estimate (`monthlyReturn`/`effectivePct`, `nextMonthReturn`/`nextEffectivePct`), both from the same `computeInterestRun` the interest run posts with; `currentModel`/`nextModel` say which rule each month uses. `investorCount` (positive balances) now agrees with `investors[]` — a fully-withdrawn investor stays listed, flagged `dormant`, rather than vanishing from the table while still being counted. Rate-limited (`fund-read`). |
| `/api/fund/ledger` | GET/POST | corp / leader | GET lists entries with `limit`/`offset` (+`hasMore`) and optional `characterId` / `kind` / `month` filters — every filter **fails closed** with a 400, since one that silently drops itself returns the whole table instead of one pilot's rows. POST appends; the balance check runs **before** the investor upsert (the old cap check ran after, so a rejected deposit stranded an investor row that the `on delete restrict` FK then made undeletable). A balance past `EARNING_CAP` is accepted and the response carries a `warning`; PATCH on `:id` does the same. Rate-limited (`fund-write`). |
| `/api/fund/ledger/:id` | PATCH/DELETE | leader | Edit / delete a fund ledger entry. `:id` is a **uuid** — both handlers `parseInt`'d it until 0.102.0, which is why edit and delete never worked once: a uuid starting with a letter 400'd, one starting with a digit parsed to a small integer and Postgres's uuid cast error surfaced as a misleading "Entry not found". PATCH audits `before` **and** `after`; DELETE reads a full before-image into the audit `details`, since the row itself is gone afterwards. |
| `/api/fund/acknowledge` | POST/DELETE | leader | Marks a fully paid `mismatch` month as **paid as intended** (`{ month, note }`), or removes the mark (`?month=`). Refuses (409, `ackRefusal`) a month that isn't a wrong-amount month or still has unpaid investors. Snapshots the month's `paid`/`expected` into `fund_month_acks`; the rollup honors it only while both still match (`ackHolds`), so a later ledger change brings the warning back. Never edits the ledger. Audited `FUND_MONTH_ACK` / `FUND_MONTH_UNACK`; 503 until `20261117_fund_month_acks.sql` is applied. |
| `/api/fund/rates` | GET/POST | corp / leader | Monthly flat-rate overrides. POST is refused (400) for a month a tiered schedule covers — the run would ignore it, and a declared-but-ignored rate is worse than none. |
| `/api/fund/interest-run` | GET/POST | corp / leader | GET previews a month's payout — `model`, `brackets`, per investor `{ balance, base, ratePct, amount, existing, skipReason }`, `totals`/`owed`, plus `months[]` (the same `interestStatus` the summary serves). POST posts it as one batch — or, with `characterIds`, just those investors (the checklist's **Mark paid**; `selectPayable` 409s an id that's no longer owed rather than skipping it, and the `expected*` token then covers only the chosen rows). Rate limit 30/min so a pass down the checklist fits. **Three things here are load-bearing.** The rule is resolved **server-side and never from the body** (`RATE_SCHEDULES` for a tiered month, `fund_rates` for a flat one) — a client that can name the rate can pay any number, which is exactly how June 2026 came to be paid at 2.00% against a declared 1.50%. The amounts are recomputed on POST and checked against the preview the caller confirmed (`expectedInvestors`/`expectedTotal`, an optimistic-concurrency token — **not** an input, nothing client-sent is ever used as an amount); a deposit landing in between gives a 409 + the fresh preview rather than a silent stale payout. And idempotency is the **DB's** job: `fund_ledger_interest_once_idx` is a unique partial index, because an application-level "already posted?" check is a read-then-write that two directors clicking Run seconds apart both pass. A `23505` is an expected outcome to translate into a 409, not a bug. The insert is one multi-row statement, so Postgres makes a half-posted month impossible. Zero-balance investors get no row (a 0 ISK payout isn't one, and the sign CHECK rejects it). Audited `FUND_INTEREST_RUN`; rate-limited (`fund-interest`). |
| `/api/fund/interest-run/:batchId` | DELETE | leader | Undo one run — soft-deletes every row it wrote in one statement. This is what `fund_ledger.batch_id` is for: a run is created as a unit and must be reversible as one. Since the unique index is scoped `where … and deleted_at is null`, the month can then be re-run — undo-then-rerun is the repair path for a month posted at the wrong rate. Audited `FUND_INTEREST_UNDO`. |
| `/api/projects/:corpId` | GET/POST | corp | Cached LP/ISK leaderboard; refresh + archive need ESI Director scope. |

## Schema

Trust fund: `fund_investors`, `fund_ledger`, `fund_rates` (monthly rate
overrides), `fund_month_acks` (`20261117_fund_month_acks.sql`: one row per
month leadership marked "paid as intended", with the paid/owed totals it was
made against; `loadFundState` reads it fail-open, so unapplied it only means
the warning stays). `fund_ledger` is **soft-deleted** (`deleted_at`, like
`income_entries`) — every read filters `deleted_at is null`, so a misclick is
recoverable and the record survives; `batch_id` groups the rows one interest run
wrote, `edited_at`/`edited_by_*` carry edit provenance.
`20260909_fund_hardening.sql` added the CHECK constraints the original schema
shipped without — `kind` in the four real kinds, `effective_month` a real month,
and the **sign invariant** (withdrawal < 0, deposit/interest > 0, `adjustment`
either way, since a correction may legitimately reduce a balance and the API's
old `Math.abs` made that unrepresentable). Every invariant used to live only in
JS, so one bad row broke every balance sum. The unique partial index
`fund_ledger_interest_once_idx (character_id, effective_month) where kind='interest' and deleted_at is null`
is what makes double-paying a month impossible rather than merely unlikely.

Corp projects: `corp_project_snapshot` (cached ESI snapshot JSONB per corp),
`corp_lp_project_archive` (frozen finished LP projects).

Finances: `income_entries` (inflow/outflow, soft-deleted via `deleted_at`).
