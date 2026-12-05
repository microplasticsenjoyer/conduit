# LP Store

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **LP Store** — loyalty-point store profitability for supported Faction
  Warfare militia corps (ISK/LP ratios, profit margins).
- **Trend and comparison bar** (0.131.0): each row has a **30D** sparkline of
  the product's average price (from the `history` the tab already fetches —
  windowed to the 30 **calendar** days ending on the newest history day by `lpMath.js` `priceWindow`, since the server keeps the last 30 *rows* and ESI omits no-trade days; `—` until it loads or with fewer than two traded days) and a thin bar under **ISK/LP (SELL)**
  scaled to the best profitable offer on screen (`lpMath.js` `bestIskPerLp` /
  `iskPerLpShare`). An offer that couldn't be priced or loses money gets **no
  bar** — a bar is a length, and unknown or negative is not a short length.
  ON MARKET and both ISK/LP headers carry an `InfoTip`.
- **Faction LP worth — price guide** (0.175.0, `LpFactionWorth.jsx` +
  `lpFactionWorth.js`): a card per enabled store above the table with what a
  point of that faction's LP is worth at Jita. Per store: price every offer
  under the member's taxes with **LP free** (`lpPrice: 0` — the gross worth),
  keep the best offer per product and the **40 best** by ISK/LP (sell) that are
  profitable and listed (`worthCandidates`), fetch only their history, and
  count an offer only if it is **liquid** over the last 30 **calendar** days
  (`liquidity`): traded on **≥ 20** of them, **≥ 7 units/day** (`slow` below it, RARE tagged in `--buy` blue, 0.175.1 — a 160M implant selling once a day cleared the ISK bar alone), **≥ 50M ISK/day** turnover
  (units/day × volume-weighted avg price), and today's sell **≤ 1.5×** that
  average (a listing nobody fills isn't a price). The worth is the **median
  of the 10 best liquid offers** — sell and buy ranked separately; fewer than
  3 liquid is **null** ("too thin to call"), never 0, and an offer without
  history yet is *unchecked*, not illiquid. The applied LP PRICE gives each
  card a margin and verdict (`lpVerdict`: ≥ 10% return "worth it", above
  break-even "under 10%", below "loses ISK"); `maxLpPrice` is the most you can
  pay for 10%. `lpPerDay` = Σ (units/day ÷ units per offer × LP) over the
  offers the median is drawn from. Stores load through the compare popup's
  `corpCacheRef`; history goes in the server's rounds of 40 and is never
  re-asked unless a round failed. The figure is **held back** (`waiting`) while a candidate that could still rank among the ten has no history yet — a median of the 21st–30th best is not "the 10 best". A failed history read (non-OK, no progress, or a type the server left out of both `history` and `pending`) marks those types **failed**: left out, counted as "couldn't be checked", never as illiquid, with a retry on the card. The table's own store is fed from the table's fetch (`currentData`), never fetched twice, and `corpCacheRef` is keyed by the payload's own `corpId` — keying it by the picker filed the previous store's offers under the new one for a render. `history.js` sorts its upsert by `type_id` so the table's and the guide's overlapping writes lock rows in one order. Cards are a fixed grid (0.175.1): 3 × 2 on a desktop (the page max width makes 6 across too cramped), 2 across at 641–1000px, a swipe strip on phones — never `auto-fill`, which wrapped them 4 + 2. Each card shows the militia corp's logo (`images.evetech.net/corporations/<id>/logo`). HIDE persists (`conduit:lpStore:worthOpen`)
  and a hidden panel fetches nothing. No server storage (no table), no cron.

- **Liquidity per row, Liquid only, Spend my LP, phone cards** (0.175.0):
  each row carries `activity` (`tradeActivity`) and `liquidity` (`liquidity`,
  the price guide's rules) and shows a LIQUID / SLOW (`slow`) / THIN (`small`) / RARE
  (`rarely`) / SPIKED tag — `unchecked` gets none, unknown is not thin. A
  **SELLS/DAY** column shows `avgDailyVol` (30 calendar days). **LIQUID ONLY**
  (default on, `conduit:lpStore:liquidOnly`) hides `rarely`/`slow`/`small`/`spiked` rows
  but never a searched-for one. **Spend my LP** (`LpPlanner.jsx` +
  `lpPlanner.js` `planLpSpend`) splits the LP held across liquid offers by
  `iskPerLpGross` (ISK/LP with LP free), one offer per product, each capped at
  `MARKET_SHARE` (25%) × units/day × days **and** at the units listed at Jita now (`sellVolume`; unknown → sales cap only, `cappedBy` says which bound); leftover LP is reported, never
  forced into an illiquid item. Type chips (EVE category, plus "Built from BPC" for `built` offers) limit the plan; none picked = all. Inputs and chips are kept in `conduit:lpStore:plan`. The plan table scrolls inside a ~10-row box (`plannerScroll`, sticky header). At
  ≤640px (`useIsPhone`, `matchMedia`) the table is replaced by a card list
  with a sort picker; the price guide becomes a scroll-snap strip.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `lp` | `LpStore.jsx` | Trade menu | Profit maths is React-free in `lpMath.js` (0.110.0) — one copy shared by the table and the cross-corp compare popup, which used to carry duplicate formulas with the same three fee mistakes. `adjustOffer` charges **sales tax on both sides** (selling into a buy order is still a sale), the **broker fee on the sell side only** (only listing an order pays it), and the **MFG tax on a built offer's build materials only** (`buildCost` from the server — never on the tags/items the store itself asks for). Every figure that depends on a price we don't have is **null**, shown "—" in a muted tone, sorted last and never allowed to win "group by item" or Top Movers (`isBetterOffer`/`byIskPerLpDesc`). Volume windows are **calendar days** (`dailyVolume`, anchored on `latestHistoryDate`): ESI omits no-trade days, so "the last 7 entries" was the last 7 days that had trades. Since 0.110.1 a type's window also never runs past the day before its own `updatedAt` — days after a stale copy was fetched are unknown, not zero, and counting them as zero dropped daily sellers out of Top Movers. The history is fetched in rounds — the server answers ≤40 types a call and names the rest in `pending` — merged in as each lands. Banners say when offers or prices are a fallback copy (`offersStale`/`pricesStale`). `lpStoreRender.test.js` mounts the tab through `react-dom/server`. |

## Frontend modules

`src/components/lpMath.js` (0.110.0) is
the LP Store's: `adjustOffer` (the fee model — see the `lp` row in the tab
table), `isBetterOffer`/`byIskPerLpDesc`/`bestOfferByType` (null-aware ranking:
an offer we couldn't price never wins), `profitTone` (null gets its own tone,
never green), `latestHistoryDate` and `dailyVolume` (calendar-day windows —
`null` for "no history loaded" and `0` for "loaded, nothing traded" must not
read alike). 

- `lpCategories.js` (0.175.1) — `CATEGORY_LABELS` / `categoryLabel`: EVE category id → chip name, "Other" for an unlisted one (never a raw id).
- `lpPlanner.js` (0.175.0) — `planLpSpend` / `planMultibuy`, the Spend my LP maths; `LpPlanner.jsx` renders it.
- `lpFactionWorth.js` (0.175.0) — the price guide's pure maths: `tradeActivity`, `liquidity`, `median`, `worthCandidates`, `factionWorth`, `lpVerdict`, `maxLpPrice`; `LpFactionWorth.jsx` renders it and does the fetching.
- `corps.js` — `useCorpGroups()` / `fetchCorpGroups()`: fetches `/api/lp/corps`.

## URL parameters

- `?tab=lp&corp=<militia corp id>` / `&q=` / `&cat=` — the picked LP store, search and category, through the merge helpers. Nothing is written until the corp is resolved (0.175.0): writing a null `corp` on first paint deleted a shared link's `&corp=` before the corp list arrived to read it.

**Link preview:** a shared `&corp=` link unfurls with that militia corp and its logo (0.148.0, `functions/_metaPages.js`).

## API

### LP Store (anon)
| Route | Methods | Purpose |
|---|---|---|
| `/api/lp/corps` | GET | Supported LP corps, grouped for the UI dropdown. |
| `/api/lp/:corpId` | GET | Priced LP offers for a corp (24h cache). Rate-limited. Pricing is `priceOffer` in `lp/_offers.js` (0.110.0, pure + tested): a price of **0 is unknown, never free** — Fuzzwork answers for every type it's asked about and reports "no orders" as 0, which the old `if (!p)` check could never see, so an input with no Jita sell orders was costed at nothing and the offer floated to the top of the ISK/LP sort. Such an offer now carries `inputCost`/profit/ISK/LP of **null** and `unknown: true`, with the unpriced inputs marked (`sellEach: null`). Blueprint offers are swapped for their product by `toBuiltOffer`, which tags the build materials `build: true`; `buildCost` is their sum, so the client applies the MFG tax to them alone. When ESI or Fuzzwork fails the endpoint serves the copy it already has — expired offers (`offersStale`), prices past their TTL (`pricesStale`), expired blueprint recipes (`_blueprints.js`) — instead of a 500 or a table of unknowns; a fallback response is `Cache-Control: no-store`. `pricesUpdatedAt` is null, not "now", when there are no prices at all. |
| `/api/lp/history` | POST | `{ typeIds }` → `{ history: { [id]: { dates, volume, avg, updatedAt } }, pending }` — 30 days of Jita history per type (24h cache in `market_history`), behind the LP Store's Top Movers strip. **Budgeted** (0.110.0): at most `MAX_ESI_FETCHES` (40) ESI calls per invocation, missing types before stale ones and stale ones **oldest first** (0.110.1 — request order meant the same first 40 refreshed every visit and the rest never did), with the missing remainder named in `pending` for the client to re-ask. It used to fan out one call per type for all ~400 offers in a store, past the free plan's ~50-subrequest cap — every fetch after ~45 threw, and so did the cache write, so on a cold cache it saved **nothing** and every visit re-fetched the same first ~45 types. A stale row is served while it waits for a refresh. A failed fetch (timeout, 5xx, error-limiting) is **never** cached as an empty history — only a 200, or a 404 (no market). `dates` are served because ESI omits no-trade days. A `23503` on the write (the `item_cache` FK, dropped by `20260927_market_history_drop_item_fk.sql`) is retried with only the rows `item_cache` knows. Pure planner `planHistoryFetch` + `packHistory`/`historyOutcome`, tested. Rate-limited (`lp-history`, 45/5min). |
