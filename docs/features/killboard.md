# Killboard

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

**Killboard** is the corp's in-house killboard (a zKillboard replacement) and
single PvP hub, reading the permanent `killmails` store (ingested from ESI + a
zKill backfill, valued with our own prices — see "Killboard (in-house killmail
store)" under API). Corp-internal (no guest access); empty until a director
enables background sync and runs the zKill backfill. The old standalone Corp
Stats tab was folded in as the Overview; `?tab=corpstats` redirects.

The sub-view bar runs **Overview · Lookup · Feed · Records** (`KB_VIEWS` in
`killboardLogic.js`, owner's call 2026-11-16; the order is tested). Kill-mail
Detail and Pilot pages are reached from inside the views, not from the bar.

Six views — five over our own data, and the **Lookup**, which is the one view
that is not (see "Lookup" below):

- **Overview** (`CorpPvpStats.jsx`, reads `/api/pvp/corpstats`) — the corp PvP
  dashboard over a window picked from a segmented row: **1h · 24h · 7d · 30d ·
  90d · 1y · All** (`KB_WINDOWS` in `killboardLogic.js`, mirror-tested against
  the server's `CORPSTATS_WINDOWS`). Top to bottom:
  - **Headline tiles** (`TrendTile`, in `TrendTile.jsx` since 0.155.0 — Home uses it too; `CorpPvpStats` re-exports it) — kills, losses, ISK destroyed, ISK lost,
    each with its **change against the previous period** (`periodDelta`; arrow
    + figure + %, graded by what the figure means — more losses is bad) and a
    mini bar strip of its shape over the window. No delta on All time, or when
    the board's history doesn't reach back to the start of the previous period
    (`covered` — a span we only partly recorded is not something to compare
    against, however many rows it holds).
  - **Gauge row** — five tiles. **ISK efficiency** ring (`efficiencyReading` in `killboardLogic.js`, shared with Home), green at or above the
    **50% break-even tick** (`RingGauge`'s `marker`) and red below it;
    **average gang size** (`GangCompare.jsx`: two labeled bars + the ratio in
    words, deliberately not a ring and not graded — being outnumbered and
    winning is a good outcome); **Solo kills** ring (clickable → solo Feed);
    and the two pod rings, **Pods caught** / **Got podded** (`PodGauges`,
    capsules excluded from the denominators). A ring is only used for a share
    of one whole.
  - **Highlights** (`KillShowcase.jsx`) — the six biggest kills and the
    **three worst losses** as ship-render cards, each naming the pilot, the
    system and how long ago, linking to the kill mail. A row wider than the
    panel fades at the edge that has more and shows a "›" button that scrolls
    it (`useScrollEdges`, 0.162.0).
  - **Activity chart** (`ActivityChart.jsx`) — one band per bucket, **kills as
    bars above the center line, losses below**, on one shared scale. Bars
    rather than lines because the series is mostly zeros with spikes. Views:
    **Count · ISK · Efficiency** (ISK efficiency per bucket as a line against
    the 50% mark, with a gap — not 0% — where a bucket had no ISK either way).
    Never two y-scales on one plot. Buckets: 5 min (1h), hour (24h), day
    (7d/30d), **Monday-started week** (90d), **calendar month** (1y / All).
    The axis starts at the **first whole bucket** in the window — the window
    opens mid-bucket, and half a month drawn beside whole ones reads as a
    slump. The bucket in progress at the right-hand end stays.
  - **When we fight** (`ActivityHeatmap.jsx`) — weekday × hour, sequential
    accent ramp, with an **EVE / Local** toggle (`shiftHeatmap`; opens on **Local**) and the
    busiest hour stated in words and ringed on the grid (`heatPeak`).
  - **Top pilots** (`PilotBoard`) — alts folded; **sortable** (`SortTh`,
    `sortPilots` — nulls last both ways), portraits, every column **centered**
    under its header (the app's `dataTable` convention) and an **efficiency
    bar** against the 50% tick (`EffBar`; a pilot with no ISK either way shows
    a dash). Columns: Kills · Losses · ISK destroyed · ISK lost · Efficiency.
    The list is the **top 25 by kills**; when that is a cut the heading says
    "top 25 of N by kills" (`pilotsTotal`), since re-sorting those rows by
    losses is not the corp's most-lost pilots.
    **Final blows are deliberately not a column** — nobody ranks by them; the
    kill mail marks who landed the last hit, and the pilot page still counts
    them. On a phone ISK lost drops out.
  - **Hulls killed vs. lost** and **What we fly vs. what kills us**
    (`Butterfly.jsx`) — butterfly charts, one row per hull class, both sides
    on **one shared scale** (`butterflyRows`). They replaced four separate bar
    lists that were each scaled to their own maximum. Kill/loss bars open the
    Feed filtered to that class.
  - **Where we fight** — the high/low/null/W-space split as a stacked bar, then
    the **region map** (`RegionMap.jsx`): every k-space region faint on the
    region jump graph, each region we fought in a bubble **sized by
    engagements** (area) and **colored by outcome** — green mostly kills, red
    mostly losses, through a neutral gray midpoint (`shareColor`). Framed on
    the regions fought in (`regionViewBox`); click opens the region in the Map
    tab. W-space is listed under the map, not dropped.
  - **Top systems** — kills over losses on one scale; a row opens the Feed
    filtered to that system.
  - **Hull performance** — what each hull class destroys against what it
    costs, with an efficiency bar. Capsules are reported under the table, not
    as a row. It sits in a half-width card from 900px up, so it tightens to
    the **card**: its wrapper (`.hullFit`, which holds no InfoTip) is a size
    container, and under 520px of card the bar drops, headers shorten
    (**Eff.**) and wrap, and cells lose a font step, which fits it down to
    ~330px. Top pilots spans the page, so a viewport query (≤1100px) gives it
    the phone's compact pilot cell. Both sit in an `overflow-x: auto`
    `.tableScroll` wrapper as a fallback (0.183.1 — the hull table ran into
    Matchups on an iPad in landscape).
  - **Matchups** — who we kill most and who kills us most, **by alliance**; a
    corporation gets its own row only when it isn't in an alliance (tagged
    "corp"). Hostiles are deduped per killmail, so a 50-pilot blob — or six
    corps of one alliance — counts once. Our own corp and our own alliance
    (read off the mails) are never listed as hostile. Logos and full names;
    each row opens that alliance or corp in the **Lookup** (0.135.0 — it used
    to leave for zKillboard).
- **Feed** — kills and losses newest first under **day headers** carrying the
  day's kills, losses and ISK (`groupFeedByDay`; while more pages remain the
  oldest day on screen says "so far" instead of showing a partial total).
  Filters: All/Kills/Losses, **⚔ Solo**, a **search box** (system, ship or corp
  pilot → a removable chip; `/api/killboard/search`), plus chips set by clicking
  a row's system or ship name or by arriving from the Overview. Rows are drawn
  louder by ISK (`iskTier`: ≥250M bigger render and figure, ≥1B bigger still
  with a tinted panel and a `1B+` badge).
- **Records** (`KillRecords.jsx`, `/api/killboard/records`) — the all-time hall
  of fame, independent of the window: board totals, the longest and current
  **kill streak**, busiest / richest / costliest day, best month, and the top
  five **biggest kills**, **best solo kills** and **worst losses** as cards.
- **Kill-mail Detail** — two columns of cards (one column below ~1100px of
  viewport, where the side cards tile two-up). Left, the **Fit** card: an
  **in-game-style fitting wheel** (`FitWheel.jsx`; geometry under Frontend
  modules) and the itemized per-slot list (`FitBreakdown`) with **per-item ISK
  from our own prices** — side by side once the card is ≥40rem wide (a
  container query), stacked otherwise. The list folds repeats of a type into one
  row (`collapseFitItems` in `killboardFit.js`: "×8", and "▼4" when only some of
  them dropped); the wheel and Copy fit still read the raw per-slot items.
  Right, a stack: **Attackers** (`AttackerList` — final-blow + top-damage
  highlighted, a per-attacker **damage share** bar; past
  `ATTACKERS_VISIBLE` (5) the list scrolls inside the card, five rows tall,
  with a "Scroll for N more" hint; the scroll box is focusable for keyboards), `KillFacts` (exact UTC time, damage taken,
  pilots-vs-NPCs, and the ISK split **destroyed / dropped** — derived from the
  fit's dropped total against the ingest's `total_value` so the two can't
  disagree), `Involved` (alliances/corps/hull classes, counted **once per
  pilot** and players only) and `KillLocation.jsx` (constellation/region/
  security plus a **one-jump stargate map**, bundled SDE, cross-links through
  App's `navigateTo`). Every card opens with the same orange `sectionTitle`.
- **Pilot pages** — an efficiency ring, six tiles (kills, losses, final blows,
  solo kills, ISK destroyed/lost), a **corp rank chip**, the same **activity
  chart** and **heatmap** as the Overview, a **hulls flown vs. lost** butterfly
  and top ships flown/lost as bar lists, then recent activity. Same window set,
  inherited from the Overview via `&window=`.

- **Lookup** (`KillLookup.jsx`, `/api/killboard/lookup`, 0.135.0) — intel on
  **any** pilot, corporation or alliance, from their **200 most recent
  killmails** (kills and losses together, whatever the split). Reached by
  typing an **exact name** (ESI has no public partial search; a name carried by
  more than one kind offers chips), from a pilot page's **Look up everywhere**
  link, or from an Overview Matchups row; every pilot, corp and alliance named
  inside a lookup opens its own. Top to bottom: header (portrait/logo, ticker,
  corp · alliance, members / sec status, the **Last seen** line, a link to the
  full history on zKillboard), the **sample line** ("Last 200 killmails (167 kills, 33 losses),
  back to 1 Nov 2026. From zKillboard, read 5m ago."), the **tags** with the
  evidence written under each (never hover-only), **History with us**, eight
  tiles (kills, losses, solo kills, typical gang = the **median** players on a
  kill, ISK each way, ISK efficiency, last seen), hulls flown vs. lost, ships flown / lost, **Flies with** (pilots —
  a pilot lookup) or **Most active pilots** (a corp or alliance lookup),
  **Friends** (other groups on their kills, own group left out), **Dies to**,
  the weekday × hour heatmap, top systems with the space split, and the recent
  killmails, each linking to the mail on the source that served it.
  Rules that are load-bearing:
  - **History with us** (0.179.0, `WithUs`, `withUsLines`) — their record
    against our corp, from **our own `killmails` table**: `theyKilled` = our
    losses with them among the attackers, `weKilled` = our kills with them as
    victim. The endpoint reads it on **every** answer (cached, stale, own-data
    and degraded too) and attaches it as `withUs`; it is **never written into
    the cache row** — our board moves on its own clock. Each side is
    `withUsSide` → `{ count, isk, lastAt, lastKillmailId }` from one bounded
    read (`WITH_US_ROWS` = 200, `count: "exact"`); ISK is null unless every
    row was read, and a failed read is a **null side** ("Couldn't check our
    killboard"), never a clean record. A pilot uses the `attacker_character_ids`
    GIN / `victim_character_id`; a corp or alliance on the attacker side lives
    only in `detail`, so that side is a jsonb containment on
    `detail->attackers`, indexed by `killmails_attackers_detail_gin`
    (`jsonb_path_ops`) and `killmails_victim_alliance_idx`
    (`20261126_killmails_with_us_indexes.sql`; without it the reads still
    answer, as sequential scans). The reads start only once an answer is
    coming — never for a 429 or 404.
    Left off for **our own side** (0.179.1): `ourRelation` (`_lookup.js`)
    names it — our corp (`EVE_CORP_ID`), our alliance, one of our members, or
    a pilot / corp elsewhere in our alliance — and the endpoint sends that as
    `us` in place of `withUs`. Our alliance is read from our corp's public
    ESI record (`ourAllianceId`, kept per isolate by `esiRequest`), asked only
    when the entity could be in an alliance; a failed read costs only the
    alliance matches. The page shows an **Us** tag beside the kind tag and one
    line (`oursText`) where History with us would be.
    "Open it" opens the newest such mail on our board (`onKill` → `&km=`).
  - **Last seen** (0.179.0, `RightNow`, `rightNow`) — the newest killmail as
    one line under the name: the system with its security badge (in-game
    color, as in "Where they fight"; an unknown security gets no badge), what
    they flew and what died, the gang size on a kill, and how long ago.
    `recent` rows carry `system.security` for it. On an own-data-only answer
    it is labeled **Last fought us** — the newest mail is only the newest
    fight with us.
  - **ISK efficiency** tile — `efficiencyText` never rounds the other side
    away (">99%", "<1%"); `efficiencyNote` says why there's no figure (an
    unvalued side vs. no ISK either way).
  - **Nothing stranded on its own row** (0.179.0). The grids have a fixed
    column count per width (container queries on `.entity`), never
    `auto-fit`: the eight tiles go 2 → 4 → 8 columns; a row of three panels
    (`.grid`) goes 1 → 2 → 3, and in the two-column range a leftover last
    panel spans the row and lays its list out in two columns
    (`--rank-rows`); a pair (`.pair`, when/where) goes 1 → 2; the fit cards
    go 1 → 2 (leftover spans) → one column per card. On phones the tags are a
    two-column grid of compact chips, an odd last one spanning the row.
  - **It is a sample and says so.** Every figure is about the killmails read;
    the sample line states how many and how far back. Lifetime stats are
    deliberately out of scope (owner's call, 2026-11-16).
  - **ISK is null, never 0, when the source doesn't value mails** (EVE-Kill):
    a side's total is null if *any* mail on it is unvalued, and efficiency
    with it. The tiles show a dash and "not valued by this source".
  - **"Couldn't look" never reads as "no kills"**: `degraded`, `stale` and
    `ownDataOnly` each get a notice in words (`lookupNotice`); an entity that
    genuinely has no killmails says "No killmails on record".
  - Gang size counts **players** (`character_id` present), as everywhere else
    on the board, so gate guns don't spoil a solo kill.
  - **Tags** (`intelFlags`) are `{ key, label, tone, detail }`, in a fixed
    order, and each wears the color of its **family** (`tone`): **threat**
    (rose) — Cyno, Capitals / Supercapitals, Dangerous (≥80% of ≥20 mails are
    kills); **role** (amber) — Bubbles, Logistics, Bombers; **style** (cyan) —
    Mostly solo / Small gang / Mid-size gangs / Large fleets; **space**
    (green); **time** (violet) — the timezone; **active** (blue) — Very active
    (≥50 mails inside 7 days, the newest within 3); **quiet** (gray, on
    purpose) — Dormant, Mostly dying. The evidence under a label is a few
    words: a hull tag lists the hulls flown, most-flown first, four at most
    then "+N" (`TAG_HULLS`); the rest a short figure ("median 5 pilots",
    "199 of 200"). Gang-size and space tags want at least 5 mails; the
    timezone tag wants `analyzeTimezone`'s medium confidence.
  - The hull tags read ESI group members bundled in `_lookup.js` —
    `CYNO_HULLS` (Force Recon + Black Ops, 833 / 898), `BUBBLE_HULLS`
    (Interdictors + HICs, 541 / 894), `LOGI_HULLS` (832 / 1527 / 1538),
    `BOMBER_HULLS` (834) — and capitals come from `classifyShip`. After an
    expansion adds a hull to one of those groups, add its type id.
  - The six tag hues were validated with the dataviz skill's
    `validate_palette.js` (dark, on `#1b1510`, `--pairs all` — any two tags can
    sit side by side): all checks pass, worst pair ΔE 10.7 under color-vision
    deficiency. A draft from the site's own red / green / amber failed
    (ΔE 3.7), so re-run it before changing a hue or adding a seventh family.
    Color is the bar, tint and dot only; the words stay in text colors.
  - **Each ranked list has its own color** (`RankList`'s `tone` → the panel's
    `data-tone`, painting the bars and a 3px top edge), so the six lists don't
    blend into one wall of blue: Ships flown **kill green**, Ships lost and
    Dies to **loss red**, Flies with / Most active pilots **ally cyan**
    (`#22a2bd`), Friends **friend violet** (`#9079fe`). The charts with no
    single tone (hulls, heatmap, systems) get a neutral gray edge. Cyan and
    violet were validated with `validate_palette.js` against the site's green
    and red (dark, on `#1b1510`, `--pairs all`): normal-vision floor passes
    (worst ΔE 18.5); the one CVD WARN is the site's own green↔red pair, carried
    with words as everywhere on the tab. Rows are split by a hairline.
  - **How they fit it** (`FitPanel`, full width under the lists) — a card per
    **most-lost hull** (`FIT_HULLS` = 3, pods left out), listing what was in
    each rack on those losses: the module, how many they usually ran (the
    **median** count across the fits that carried it, "2×") and the share of
    fits read that carried it ("5/7"); a module on half the fits or more is
    drawn bright, a one-off dim. Drones the same way. Read from **loss mails
    only** — it is what they died in, and says so. The source's item list is
    kept per mail in memory (`normalizeMail` → `victim.items`, slimmed to
    type / flag / quantity) and never cached; `fitSamples` → `buildFits` in
    `_lookup.js`. **A charge shares its module's flag**, so within a slot the
    module is the one item with **quantity 1** when the rest are stacks (eight
    faction probes outprice a T1 launcher, so price can't go first); only when
    quantity can't tell (a crystal or script is quantity 1 too) is it the
    dearer of those (the endpoint prices those types), else the first. A hull's `losses` and
    `fitsRead` are separate: a source with no item list (EVE-Kill, our own
    board) is "this source doesn't include the fits", never an empty rack.
  - **Flown alongside them** (under the hulls chart, filling its panel) — the
    hulls on their kills, once a killmail per hull, with the share of kills:
    every **other** pilot's for a character, every pilot's (theirs included)
    for a corp or alliance. Pods and NPCs left out (`gangHulls`).
  - **Per week** (under the heatmap) — kills above, losses below, one bar
    pair per 7-day bucket counted back from now (`weeklyActivity`),
    zero-filled, at most `TREND_WEEKS` (26). The week holding the oldest mail
    is **cut** unless the sample is everything the source holds (the source
    sent under 200 mails — counted before matching each to a side — and never for our own board — `sampleComplete`): older mails exist
    and aren't in the sample, and a half-read week would read as a slump. A
    sentence under it compares the last 4 weeks to the 4 before
    (`trendSentence`: busier ≥ 1.5×, quieter ≤ ⅔, steady, quiet) with both
    figures, and only when there are 8 weeks to compare. Each bar has a
    `<title>` with its week and counts.
  - **Recent area** (under the space split) — the last 7 days' regions
    (`recentArea`, counted from now, so a quiet week says "Nothing in the last
    7 days." rather than passing off old fights), with a **Moved** chip when
    at least 3 recent mails put a region on top that isn't the sample's top
    region (`recentAreaText`). On a **stale** copy the line names the date it
    was read ("7 days before 1 Nov 2026") instead of saying "last".
  - **Where they fight** is colored by **security status** with the in-game
    colors PvP Discovery uses (`hunterLogic.js`'s `secColor`, keyed on the
    rounded value; ≤ 0.0 and wormholes are deep red): the sec value sits in a
    colored badge where other lists have an image, and the bar wears the same
    color (`systemRow`). An unknown security is a neutral "?" badge with a
    gray bar, never a guessed color.

Color vocabulary across the tab: **green = kills, red = our losses, orange =
us, blue = them**. Values that carry meaning keep a label or arrow as well —
never color alone.

"← Back" on a kill mail or pilot page returns to the view it was opened from
and says so ("← Back to overview"). Returning to the Feed restores the filters
that were **on screen** when you left (`feedNow`), not the ones it was opened
with — the Feed changes its filters without touching route state.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `killboard` | `Killboard.jsx` | PvP menu | Corp killboard hub (corp-only, not guest). Sub-views round-trip through the URL via `replaceState` (like SRP): `&view=overview` (default) / `&view=lookup` (+ `&ent=<kind>:<id>`) / `&view=feed` / `&view=records` / `&km=<id>` (kill-mail detail) / `&pilot=<id>` (pilot page). Reads `/api/killboard/*` + `/api/pvp/corpstats`. Uses the EVE image server for ship renders/icons, portraits and corp logos. Legacy `?tab=corpstats` redirects here. |

## Frontend modules

React-free logic, each with a co-located test:

- `killboardLogic.js` — the sub-view bar (`KB_VIEWS`), the window set (`KB_WINDOWS`, `clampKbWindow`),
  `periodDelta`, `iskEfficiency`, `sortPilots`, `iskTier`, `groupFeedByDay`,
  `dayLabel`/`monthLabel` and **`feedQuery`**, the one builder every feed
  request goes through. ("Load more" once called a four-argument loader with
  three, sending the page number in the solo slot; with one object and one
  builder that can't recur.)
- `activityChart.js` — axis ticks and labels, `bandLayout` (bar bands),
  `efficiencySeries` (null for a bucket with no ISK), `gapPath` (lifts the pen
  across nulls), `bucketNoun`.
- `chartGeom.js` — `ringDash`, `heatIntensity`, `gangCompare`, `shiftHeatmap`,
  `heatPeak`, `butterflyRows`, `bubbleRadius`, `regionViewBox`, `killShare`.

- `killLookupLogic.js` — the Lookup's: `parseEnt`/`entParam`/`sameEnt` (the
  `&ent=` param), `sampleLine`, `daysAgoText`, `gangText`, `lookupNotice` (one
  notice at most, worst first), `spaceSplit`, `entityImage`/`entityName`,
  `trendSentence` + `TREND_SPAN`, `recentAreaText`, `fitShare` + `RACK_LABEL`,
  `rightNow`, `withUsLines`, `efficiencyText`, and
  `mailUrl` — **mirror-tested** against the server's (`killboard/_sources.js`),
  as is the list of kinds. `KillLookup.jsx` exports `LookupPage` (presentational
  — `killLookupRender.test.js` mounts it with a payload built by the real server
  summary), `LookupSearch`, `RankList`, `systemRow`, `FitPanel` and `WeeklyTrend`.

`src/components/killboardFit.js` is the Killboard's:
`buildEft` turns a kill mail's slot-grouped fit into EFT text for the detail
page's **⧉ Copy fit (EFT)** button (Pyfa / the in-game fitting window). It is a
translation, not a serialisation — EFT reads racks positionally in low → mid →
high → rig → subsystem order and counts *lines* to count slots, so modules are
repeated per unit while drones and cargo collapse to `xN`. Items the slot
grouping couldn't place ("other") are left out rather than guessed into a rack:
a killmail records what was *aboard*, not what was fitted, and a fit that fails
to import beats one that imports wrong. It also holds `collapseFitItems` (folds a slot
group's repeats of one type into one row for the detail page's item list,
summing quantities and ISK; an unknown value stays null and sorts last) and
`ATTACKERS_VISIBLE` (how many attacker rows the detail page shows before the
list scrolls; `.attScroll`'s max-height is sized to it, so change both). `Killboard.jsx` exports the two lists that
use them, `FitBreakdown` and `AttackerList`, for the render tests. The same file carries the **fitting
wheel** geometry — `WHEEL` + `FIT_RACKS` (the rings, slot sizes and label radii),
`slotAngle`/`rackBox`, `polar` (0° at 12 o'clock, clockwise), `layoutWheel` and
`buildFitWheel`, which seats each module on the slot its `slotIndex` names and
draws a rack only as far as the mail actually used. Four things there are
load-bearing. Slots are **circles**: two axis-aligned squares a chord apart still
cross at their corners wherever the chord runs diagonally, which is what drew
eight high slots as an overlapping staircase, and a circle's clearance is its
diameter in every direction. Slots keep a **constant on-screen pitch** rather
than dividing each rack's arc among however many modules the mail carried — the
latter drew eight highs shoulder-to-shoulder beside two mids a slot and a half
apart. The three module racks are **packed against each other** one `rackGap`
apart with High anchored at 12 o'clock, because a rack given a fixed
quarter-circle of its own sat marooned in the middle of it, far enough from its
neighbors to read as a different rack. And **charges share their module's
flag** — that is how EVE records "loaded in this slot" — so a rack of two lasers
with crystals arrives as four items across two slot indices; seating each
separately drew a 3-slot frigate with five highs, so within a slot the dearest
item is taken as the module and the rest are hung off it as charges on their own
inner ring. Every length is sized against the others, and
`killboardFit.test.js`'s `wheel geometry` block sweeps rack counts asserting
nothing overlaps — no helper test can catch a collision, since each one would
still return a number and the page would still render. `src/components/killboardMap.js` is the kill mail's
one-jump map: `layoutNeighbours` keeps a same-region gate's **true** bearing
from its region-local `dx`/`dy` and fills the widest free arc with a
cross-region one (two regions' coordinate boxes don't compose, so a computed
cross-region direction would be fiction), then relaxes overlapping nodes apart —
capped at `360/n` so a hub with many gates spaces evenly instead of failing to
converge — plus `widestGapMidpoint`, `secBand` and `fmtSec` (which guards `null`
explicitly, since `Number(null)` is 0 and would print an unknown system as
`0.0`, i.e. null-sec). 

## URL parameters

Managed inside `Killboard` (its own `replaceState` routing, like `SrpTab`).
Defaults stay out of the URL.

- `?tab=killboard` (Overview) + `&window=<sec>` — the Overview's window, so a
  30-day view reloads and shares; omitted at the 7-day default. The Overview
  takes the window as a prop and reports changes through `onWindow`.
- `&view=feed` + `&filter=kills|losses` / `&solo=1` / `&shipClass=<class>` /
  `&system=<id>` / `&ship=<typeId>` / `&fpilot=<characterId>` — a filtered
  feed. The URL carries ids only; chip names come back with the first page
  (`labels`). `fpilot` rather than `pilot` because `&pilot=` is the pilot page.
  The Feed owns its filter state and is **keyed on it**, so filter changes
  rewrite the URL through a URL-only sync (`syncFeedUrl`) rather than
  `navigate` — a route change would remount the Feed and discard everything it
  had paged in.
- `&view=records` — the Records view.
- `&view=lookup` (the search box) + `&ent=character:<id>` /
  `corporation:<id>` / `alliance:<id>` — a looked-up entity; anything else in
  `ent` is ignored (`parseEnt`).
- `&km=<id>` — a kill mail. `&pilot=<id>` (+ `&window=<sec>`, `&alts=1`) — a
  pilot page.

**Link preview:** A shared `&km=` link unfurls like the corp's zKillboard Discord bot (0.167.0): a `<victim>'s <ship> · Kill/Loss` title, a sentence (victim [corp] <alliance> lost their ship in system (sec, region); final blow by pilot [corp] in their hull along with N others, or a solo kill), then total and fitted value, involved count, top damage, the biggest attacker groups and the time; the ship render as a thumbnail and a green (kill) or red (loss) accent; `&pilot=` and `&view=lookup&ent=` as the name and portrait — never alts or the fit (0.148.0, `functions/_metaPages.js`; see `docs/reference/worker.md`).

## API

### Killboard (in-house killmail store)

The corp runs its **own killboard** — a zKillboard replacement built on data we
ingest and value ourselves, stored permanently in the `killmails` table.

- **Ingestion:** the corp's kills + losses come from ESI's
  `/corporations/{id}/killmails/recent/` (scope
  `esi-killmails.read_corporation_killmails.v1`, Director) via the **stored
  Director token** (`eve_service_token`, the same one background title sync uses —
  the scope is in the member set, and therefore the director set, so
  re-authorizing grants both). The 5-minute
  cron dispatches `runKillboardIngest` (`killboard/_cron.js`): `getStoredDirectorToken`
  → `fetchCorpKillmails` → `ingestKillmails`. No token / a token lacking the scope
  (403) is a quiet no-op.
- **Valuation:** `ingestKillmails` (`killboard/_ingest.js`) fetches each new
  killmail's ESI detail, collects every referenced typeID, does **one**
  `getPrices` call (our own Fuzzwork Jita prices, shared `_prices.js`), and
  `valueKillmail`s it into a `total_value` (all items) + `fitted_value` (hull +
  fitted-slot modules). Idempotent (immutable kills, `onConflict do nothing`);
  `maxFetch` caps ESI fan-out per call for the backfill's budget.
- **Discord kill feed (optional, `KILLBOARD_CHANNEL_ID`):** after each cron
  ingest, `postKillFeed` (`killboard/_feed.js`) posts one embed per new row
  (ship render thumbnail, victim, system + sec, value, attacker count, final
  blow, killboard + zKill links; loss red / kill green), oldest first, using
  the `rows` `ingestKillmails` now returns. More than `KILLFEED_MAX_PER_TICK`
  (5) in one tick collapses into a single summary — the ingest shares an
  invocation with the warzone refresh under the 50-subrequest cap. Name
  resolution is one cache-first `resolveTypeNames` + one bulk
  `resolveUniverseNames`. **Only the cron calls it**; the backfill never does.
  `formatKillEmbed`/`formatKillSummary` are pure + tested.
- **Backfill:** `/api/admin/killboard/backfill?page=<n>` (leader) seeds history
  from zKillboard's corp feeds (`/kills|losses/corporationID/{id}/page/{n}/`,
  public — no scope needed), running the same `ingestKillmails`. Bounded per call;
  the Admin button follows `nextPage` until `done` (Backup-style client fan).
  Audited (`KILLBOARD_BACKFILL`).
- **Solo** means exactly one **player** on the mail — `isSoloKillmail`
  (`pvp/_killmails.js`) over `attacker_character_ids`, which the ingest builds
  only from attackers that have a `character_id`, so gate guns, rats and
  structures fall out. The board used to read `attacker_count === 1`, which is
  the raw attackers-array length: in lowsec, where most solo kills involve gate
  guns, that called them gang kills. The generated `killmails.solo` column
  (`20260908_killmails_solo.sql`) mirrors it for the feed's `&solo=1` filter,
  because a cardinality test can't be written as a PostgREST filter and
  filtering after the page is read would return short pages. Everything that
  already has the row (feed rows, kill detail, corpstats) derives it in JS
  instead, so a badge is right whether or not that migration has been applied.
- **Scope:** the `killmails` table is **our-corp-only** — PvP Discovery + vetting
  keep using zKill for arbitrary systems/characters and the ephemeral
  `killmail_cache`, untouched, and the Lookup view reads outsiders on demand
  without storing a killmail (see "Lookup" below). Valuation is best-effort Jita sell, snapshotted at
  ingest. Read by `/api/pvp/corpstats` (and the Killboard tab endpoints below).

**`/api/pvp/corpstats`** (corp; `?window=<sec>&refresh=1`) — the Overview's
payload, aggregated in the Worker by the pure `summarizeCorpPvp`
(`pvp/_corpstats.js`) and cached per `(corp, window)` in `corp_pvp_stats`:
20 min for windows up to 30 days, **3h for 90d / 1y / All**
(`CORP_PVP_STATS_LONG_TTL_MS`). Rules:

- **The read is a bounded page sweep of slim rows** (`killboard/_rows.js`:
  `pageSweep`, `readSlimRows`, 15 pages × 1000; rows are **deduped on
  `killmail_id`**, because a mail ingested between two pages shifts every row
  down one). It used to be one
  `.limit(5000)` select of the whole `detail` jsonb — which PostgREST silently
  cut at ~1000 rows, and which at ~3 KB a row could never have served a year.
  Slim rows come from the **`killboard_slim(p_since, p_limit, p_offset)`** SQL
  function — the page bound is an argument applied *inside* it, because a
  function with a `SET` clause is never inlined and an outside LIMIT would run
  after every row in the window had been aggregated — (victim
  from the table's columns, attackers as `[corporation_id, character_id,
  ship_type_id, final_blow, alliance_id]` tuples — ~450 bytes a row, 2.7 MB for the whole
  board against 18 MB) and are adapted by `slimToItem`. If the function is
  missing (migration unapplied) the read **falls back** to the same columns
  plus `detail->attackers` — correct, about three times the bytes. `truncated`
  is reported when the page cap, not the data, ended the sweep.
- **A failed read is a 503 and is never cached.** It used to fall through,
  summarize zero rows and cache "no kills" for the whole TTL.
- `prev` — the headline totals for the same span immediately before the window,
  from **one** `killboard_period_totals(p_from, p_to)` call (`prevFromAggregate`).
  Null on All time, when the window itself was truncated, when the call fails
  or the function isn't there yet, and when the row's `covered` is false — the
  board's history doesn't reach back to the start of that span. A covered span
  in which nothing died is real zeros.
- `totals.efficiency` is **null**, not 0, with no ISK on either side (as Records
  and the pilot page report it); the ring then shows a dash in a neutral tone.
- A victim or attacker with no character (a structure, a rat, a gate gun)
  arrives in a slim row as an explicit `null`, and `Number(null)` is 0 — every
  character test in the aggregation goes through `isChar` (non-null and > 0).
- `?refresh=1` here and on `/api/killboard/records` shares the
  `killboard-refresh` rate-limit bucket (6 a minute): a forced recompute is a
  multi-page sweep.
- `killedGroups` / `hostileGroups` — the Matchups lists: `{ kind: "alliance" |
  "corporation", id, count, isk, name }`. The group is the alliance, or the
  corporation when `alliance_id` is absent (`groupOf`); maps are keyed
  `a:<id>` / `c:<id>` so the two id spaces can't collide. Slim attacker tuples
  carry `alliance_id` as their fifth element for this.
- `regions` (every region fought in, placed with bundled-SDE overview coords)
  and `regionBase` (all k-space regions + the region jump graph, appended at
  response time rather than stored in each cached payload) feed the region map.
- `activityBucket` names the bucket (`time`/`day`/`week`/`month`); buckets come
  from `bucketerForWindow` — a `{ start, next }` pair rather than a millisecond
  width, because a calendar month isn't one.
- The cached payload carries a version (`v`); a row written by an older release
  is recomputed rather than served without the new fields.

The Killboard tab's read endpoints (all **corp**-gated, all read the `killmails`
table with only cache-first name/price resolution — no live external feeds; pure
helpers in `killboard/_helpers.js` — `slotOf`/`slotIndexOf`/`groupFit`/
`systemDetail`/`summarizeAttackers`, unit-tested):
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/killboard/list` | GET | corp | `?filter=all\|kills\|losses&pilot=&ship=&shipClass=&system=&solo=1&page=` — newest-first feed page, ordered by time then `killmail_id` so paging is stable; echoes `labels` (`system`/`ship`/`pilot` names for the id filters, so a reloaded link can name its chips) (`FEED_PAGE_SIZE`, one-extra-row `hasMore`); `pilot` matches victim **or** attacker (`attacker_character_ids @> [id]`); `ship` matches one exact hull typeID; `shipClass` matches a whole class bucket (Cruiser, Frigate, … via `typeIdsForClass` from `pvp/_shipClasses.js` → `victim_ship_type_id in (…)`, or `not in (all mapped)` for "Other") — powers the Overview's clickable ship-class rows; `solo=1` reads the generated `solo` column (one player on the mail) and powers the feed's ⚔ Solo toggle + the Overview's clickable Solo tile. Rows carry resolved victim/ship names. |
| `/api/killboard/kill/:killId` | GET | corp | Full kill mail: victim + `fit` (`groupFit` — items grouped by slot with per-item ISK from `getPrices`, each carrying `slotIndex` (its position in the rack, from the inventory flag — what lets the client's fitting wheel seat it) and a `valueDestroyed`/`valueDropped` split), attacker list (final-blow + top-damage flagged, each with `weaponName` and a `damageShare`, sorted by damage), `attackerSummary` (`summarizeAttackers` — ranked corps/alliances/hull classes, counted once per **player**, plus the pilot/NPC split), the ISK split `hullValue`/`destroyedValue`/`droppedValue` (destroyed derived as `total_value − dropped`, so it can't disagree with the ingest's own valuation), `totalDamage`, and `system` from `systemDetail` (security, secClass, constellation, region + the one-jump stargate neighbourhood with region-local `dx`/`dy` bearings — bundled SDE, no upstream call). |
| `/api/killboard/pilot/:charId` | GET | corp | `?window=<sec>` (clamped to `CORPSTATS_WINDOWS` via `clampCorpWindow`, default 7d). A pilot's page, aggregated by the pure `summarizePilot` (`killboard/_pilot.js`): kill / final-blow / **solo** / loss tallies + ISK efficiency (null with no ISK either way), an `activity` series and `heatmap` built by the same `makeActivity` the Overview uses, `classesFlown`/`classesLost`, top ships flown + lost (each with its class), a recent-activity feed and `rank` — the pilot's position on the corp leaderboard for that window, read from the Overview's cached `topPilots` (`leaderboardRank`). Null when the pilot has nothing on the board this window, is outside the capped board (never "last"), or the cache is older than `rankMaxAgeMs(window)` — a quarter of the window, at least the Overview's 20-minute TTL and at most a day, so a day-old board can't rank "the last hour". Kills and losses are each a **bounded page sweep** (up to 3,000 rows; `capped` when the cap ended it); kill rows select `detail->attackers` only, never the whole `detail`. A failed read is a 503, not a pilot with no kills. `&alts=1` (0.107.0) covers the main plus every character filed under it (`pilotCharacterIds` in `killboard/_helpers.js`, via `loadMainMap`, capped at `PILOT_MAX_CHARACTERS`) — kills by `.overlaps("attacker_character_ids", ids)`, losses by `.in("victim_character_id", ids)`, one mail counting once — and echoes `withAlts` plus `alts[]`, which names **only the alts that appear in the returned kills and losses**, never the whole filing (that would hand any member a corpmate's out-of-corp trading alts, which the leaderboard's "+N" tooltip never shows); the page is named after the main. The Overview passes it when a leaderboard row has `altCount > 0`, so the page agrees with the folded row it was opened from. Not a privacy change: the killboard is corp-visible and the leaderboard already folds. |
| `/api/killboard/records` | GET | corp | `?refresh=1`. The all-time Records view: a column-only page sweep of the whole table (no `detail`) through the pure `computeRecords` (`killboard/_records.js`) — board totals, top five biggest kills / best solo kills / worst losses, busiest / richest / costliest day, best month, and `killStreaks` (longest run of consecutive UTC days with a kill, and the run still alive today or yesterday). Cached 1h (`KILLBOARD_RECORDS_TTL_MS`) in `corp_pvp_stats` under the reserved key `past_seconds = -1`, which no real window can take. A failed read is a 503 and is never cached. |
| `/api/killboard/search` | GET | corp | `?q=<text>` (≥2 chars). The Feed's search box: `{ systems, ships, pilots }`, ranked exact → prefix → substring (`rankMatches`). Answered entirely from data we hold — bundled SDE systems, `item_cache` hull names (prefix match, filtered to real hulls by `SHIP_CLASS`), (a prefix match restricted to hull type ids in the query, in `MAX_IN_FILTER_IDS` chunks — not "the first 200 items, then filter", which dropped hulls behind every "Medium …" module) and **corp members only** from `discord_links` (`in_corp`; a hostile pilot is reached by clicking their name on a kill, and listing every linked account would show members the names of linked guests). No upstream call. `failed` lists any lookup that errored (`ships` / `pilots`) so "couldn't look" never reads as "no such ship". The query is stripped to name characters before it reaches a `LIKE`. Rate-limited (`killboard-search` bucket). |

### Lookup (0.135.0)

| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/killboard/lookup` | GET | corp | `?q=<exact name>` → `{ matches: [{ kind, id, name }] }` from one ESI `POST /universe/ids/` (`resolveEntityIds` in `pvp/_zkill.js`, shared with Recruitment Vetting; null from it = ESI couldn't be asked → 503, never "no such name"); names under 3 characters aren't asked. `?kind=character\|corporation\|alliance&id=<n>` → the entity payload: identity (`name`, `ticker`, `memberCount`, `securityStatus`, `corporation`, `alliance` — from the entity's public ESI record, falling back to what the mails say), `source` / `sourceLabel` / `fetchedAt` / `refreshAfter` (+ `cachedAt` when served from cache), `sample`, `totals`, `flags`, `heatmap`, `timezone`, `shipsFlown` / `shipsLost`, `classesFlown` / `classesLost`, `fliesWithPilots`, `fliesWith`, `diesTo`, `topPilots`, `systems`, `regions`, `space`, `gangHulls` + `gangKills`, `recentArea`, `weekly`, `fits`, `recent` (40 rows), `withUs` (read fresh from our own `killmails` on every answer, never cached; absent for our own corp and members), and at most one of `stale` / `ownDataOnly` / `degraded`. The only other upstream read is `getPrices` (cache-first) on the types sharing a fitted slot, at most 300, to tell a module from its loaded charge; a failed read keeps the quantity heuristic. ESI saying no such entity of that kind → 404. Rate-limited only when it goes upstream (`killboard-lookup`, 20/min — a limited caller with a cached row gets the row; the name search has its own `killboard-lookup-name`, 30/min). |

**Why a third party at all.** CCP hands a killmail only to the people on it, or
to someone who already knows its id + hash; there is no public "killmails for
pilot X". A stranger's history can only come from a site that collects them —
so the Lookup depends on **no single** site, and on none when it has a copy:

1. a `killboard_lookup_cache` row younger than `KILLBOARD_LOOKUP_TTL_MS` (1h —
   zKillboard's feed is `max-age=3600`);
2. **zKillboard**, else **EVE-Kill** (`killboard/_sources.js`,
   `fetchWithFallback`; `SOURCE_ORDER` is the one line that picks the primary);
3. neither answered → the **stale** cache row, flagged `stale`;
4. nothing cached → **our own `killmails` table**, for a character only (kills
   by `attacker_character_ids @> [id]`, losses by `victim_character_id`, each a
   bounded `.limit(200)`), flagged `ownDataOnly` and **not cached**;
5. otherwise a 200 `{ kind, id, name, degraded: true }`.

Source rules (`_sources.test.js`, and `lookup.test.js` — endpoint-level with
`fetch` routed by host, because these are claims about which calls happen):

- **A failed fetch is never cached**, and only a failure moves down the ladder.
  A source that *answers* with an empty list is a real "no killmails" and is
  cached as one. zKillboard answering 200 with a JSON object instead of an
  array is a failure, and so is a feed whose rows carry no readable killmail
  (`readRows` — its feed used to be ids and hashes only; if it reverts, that
  must not become "this pilot has no killmails", cached for an hour).
- **Both sources go through one normalized mail** (`normalizeMail` → `{
  killmail_id, hash, killmail_time, solar_system_id, victim, attackers, value
  }`), so nothing downstream knows which answered. Both carry the full
  ESI-shaped mail inline (probed 2026-11-16) — **no per-mail ESI fetch**.
- zKillboard: `/api/{characterID|corporationID|allianceID}/{id}/` — 200 mails,
  kills and losses mixed, newest first, with `zkb.totalValue` → **one call**.
- EVE-Kill: `/api/{characters|corporations|alliances}/{id}/kills` and
  `/losses` — 100 a call, **oldest first unless `before=` is passed**, cursor in
  `pagination.cursor`, no ISK value. The adapter reads two pages of each side
  and `mergeNewest`s them: 200 of *each* is what guarantees the merged 200
  really are the newest (one page a side returned 100 + 100 reaching back
  months, when checked against a live pilot). If either side fails, the whole
  source has failed — half a feed would misreport the kill/loss balance.
- **Nothing forces a re-fetch inside the hour** — not the Refresh button, not
  `refresh=1` (which the server ignores; it only steps past the client's 60s
  `apiCache`). The sources serve the same bytes for that long, so a forced
  refresh costs them a request and shows the member nothing new. The payload
  carries `refreshAfter`; the button is disabled until then and says "Refresh
  in 42m" with the reason in an `InfoTip` (`refreshWaitMs`). A copy we only
  hold because the sources failed (`stale`, `ownDataOnly`, `degraded`) can be
  retried at once.
- **Only the summary is stored — never a killmail.** A payload is ~25 KB;
  storage follows how many *different* entities are looked up in 30 days.
- Subrequests for a cold lookup: about 11 on zKillboard, about 14 on EVE-Kill (each includes the two `withUs` reads; a cached answer is those two plus the cache read).

The summary is `killboard/_lookup.js` (pure): `sideOf` (victim → loss, else
attacker → kill; a mail naming the entity on both sides is a loss only),
`summarizeEntity`, `intelFlags`, `withUsSide` + `WITH_US_ROWS` (one side of History with us), and `namesNeeded` / `namedSummary` (the
endpoint resolves names in one `resolveUniverseNames` + one `resolveTypeNames`).

## Schema

Killboard: `killmails` (the in-house killboard's **permanent** store of the
corp's own kills + losses, PK `killmail_id`; ingested from ESI/zKill and valued
with our own prices at ingest — `total_value`/`fitted_value`; denormalized
victim/system/ship columns + an `attacker_character_ids` bigint[] GIN index for
pilot pages, `is_loss` flag, full `detail` jsonb incl. the fit. NOT a cache —
never pruned; distinct from the ephemeral `killmail_cache`). Read by
`/api/pvp/corpstats` and the `/api/killboard/*` endpoints.

`20261115_killboard_slim.sql` adds two read-only, `stable` SQL functions,
execute granted to `service_role` only, and no table:
`killboard_slim(p_since, p_limit, p_offset)` (slim killmail rows for the
Overview's page sweep) and `killboard_period_totals(p_from, p_to)` (one
span's headline totals plus `covered`). Like every migration it is not
auto-applied; the endpoint degrades without it (a larger fallback read, no
previous-period delta) rather than failing.

`corp_pvp_stats` — the Overview's payload cache, one row per `(corp_id,
past_seconds)`; `past_seconds = -1` is the Records view's row.

`killboard_lookup_cache` (0.135.0, `20261116_killboard_lookup_cache.sql`) — the
Lookup's summaries, PK `(kind, entity_id)`, `payload` jsonb + `source` +
`updated_at` (indexed for the prune). A pure cache: RLS on, no policies, not in
`BACKUP_TABLES`. Fresh for an hour, kept `KILLBOARD_LOOKUP_RETENTION_MS` (30
days — the stale rung needs something to serve) and pruned once a day by the
warzone cron (`pruneKillboardLookups`). Without the migration the endpoint
still answers, uncached (`isMissingTable`).
