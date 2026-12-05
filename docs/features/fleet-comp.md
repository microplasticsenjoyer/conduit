# Fleet Comp

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Fleet Comp** (0.112.0, `?tab=fleets`, `FleetComp.jsx`) — a pre-op sign-up
  sheet, listed under the bar's **Fleet** menu beside Doctrines and SRP. (It
  started as a Doctrines sub-tab because the old ten-tab bar was crowded; the
  five-menu bar made room for it without adding anything to the bar.) An FC — **any**
  corp member — posts a fleet with three coarse knobs (tank armor/shield, a
  max hull size, a flying style brawl/nano/kite) plus optional per-role
  targets; members slot themselves, **or one of their own alts** (the
  `characterCluster` SRP uses), into DPS / Tackle / EWAR / Logi with one
  click, and a ship or a full EFT fit is optional. Coarse on purpose — the
  member who asked for it said the less granular, the more it gets used. The
  sheet live-updates by `rev` polling, **paced by attention** — `pollDelay` in
  `fleetCompLogic.js` reuses `lib/pollPacing.js`'s thresholds: 10s while in use, 60s once untouched for 3
  minutes, nothing after 30 minutes untouched or once the fleet is closed /
  past (any interaction wakes it, never faster than 10s), exponential backoff on
  failure. A flat 10s poll measured ~13k Worker requests a day per sheet left
  visible, against the free plan's 100k. Two layers of stats, each saying what it is based on: **Estimated
  coverage** (a pilot covers a capability when they signed up for that role
  *or* their pasted fit carries it — a brawler's scram counts toward tackle —
  from module-name evidence, never extrapolated to pilots who pasted nothing;
  the Damage card names the **hulls** doing damage rather than a gun count,
  which measured nothing — 8 large artillery vs 3 small autocannons, drones
  uncounted)
  and **Firepower & tank**: real DPS (drones included — the engine's ship DPS
  carries them, while coverage never counts a drone boat as a Damage ship unless
  it signed up as DPS or has guns) / volley / EHP per layer / self-reps (active
  local repairers and boosters **only** — passive shield regen is counted
  nowhere, since every shield ship has some and it made a fleet with no local
  reps look repped; the tile says how many ships the figure comes from) /
  logi reps / speed (the **most-flown hull's**, `mainBodySpeed`, counted over
  **every** sign-up — a fit is optional, and ten Moas without one are still the
  main body — with the speed read only from that hull's calculated fits, and no
  number at all when it has none; the slowest ship beside it — **prop on**) /
  **Fleet align** (0.122.0 — replaced the Capacitor tile, at a member's ask:
  the slowest ship's align with prop mods **off**, the way a fleet aligns to
  warp, plus the median; the table's Align column and the hover card use the
  same prop-off figure, the card also showing `alignProp`) / **links**
  (0.122.0 — the table's Links column, which replaced Cap: each ship's
  command bursts by kind, `commandBursts`; cap time stays on the hover card,
  `capLine`, which since the same release times a logi fit's cap with its
  local rep off (`localRepsOffFit`), names a cap booster pasted with no
  charges (`unloadedCapBoosters` — a loaded one the engine always counted),
  and implants and drugs count whenever the pasted fit lists them, which the
  panel note now says instead of "no implants")
  from **EVEShip.fit's dogma engine**
  (`@eveshipfit/dogma-engine`, Rust→WebAssembly, MIT) run **in the browser**
  against `@eveshipfit/sde`'s data, with every skill at V (or IV) — loaded only
  when a sheet has a fit on it. A pasted fit is also checked against the
  doctrine library (`✓ <DOCTRINE> fit`), the size cap and the fleet's tank.
  Every Firepower number is **colour-coded by stat family** (`data-fam` →
  `--fam-*` in `FleetComp.module.css`): damage red, tank blue, logi green,
  mobility violet, command teal (the Links column; the teal the Capacitor tile
  wore until 0.122.0) — on the KPI tiles (top edge, wash and a dot
  by the label), the table headers, the two share-bar blocks and the inline
  per-pilot / per-row numbers. Identity only: values and labels stay in text
  ink, and a tile's `tone` keeps its own bottom edge, so status never borrows a
  family colour (amber is left out of the families because it is the warn
  tone). The hues come from the same reference palette as the role colours and
  were validated (the dataviz skill's `validate_palette.js`, dark, on the tile
  surface) **for the pairs that touch in the tile order** damage · tank · tank ·
  logi · mobility · mobility (Fleet speed, Fleet align — one family, one
  colour; the table's Links header follows Align, the mobility | command pair
  the validator passed when that teal was the cap tile) — tank and mobility (blue / violet) fail as a pair and
  must never be neighbours. `fleetCompRender.test.js` pins the order; changing
  it means re-running the validator, not just the test. The tiles sit **6, 3
  or 2 to a row** (a container query on the panel — `.firepower` — never the
  viewport, which the desktop UI zoom makes a poor guide): counts that divide
  six, so no tile is orphaned, and splitting the validated order into rows only
  removes side-by-side pairs, never makes one. It does stack tiles: at 3 a row
  Total EHP sits above Fleet speed and Self-reps above Fleet align, at 2 a row
  Self-reps sits above Fleet speed — a tank tile over a mobility one, a pair the
  validator was **not** run on. Accepted rather
  than re-ordered: their colour marks are a tile's height apart (a 2px top edge
  and a wash that fades out by 75%), not touching, and each tile names itself.
  Any other order breaks a validated side-by-side pair. The same panel-width rule
  (`container-type: inline-size` on `.coveragePanel` / `.rosterPanel`) sets the
  coverage cards (4 / 2 / 1) and the roster's role columns (4 only at ≥1040px of
  panel, then 2, then 1 — four columns at a 1024px window left pilot names
  ~25px), and puts the chart beside the share bars only at ≥900px of panel (and
  never in Table view). In the per-ship chart each **number sits in its own
  fixed column before its bar** — a number trailing its bar ran into the next
  column's — and the share bars' percent and amount are fixed-width columns so
  every track in a block is the same length.
  **Ammo & range** (0.124.0): the calculator also returns `ammo`
  (`fitCalculator.js`'s `ammoModel`) — the fit's damage regrouped by weapon
  type, each with an option per **cargo** charge it accepts, worked out by one
  extra engine run per (weapon type, cargo charge) with `{ validate: true }`
  (a charge-group / charge-size violation drops it, so does one dealing no
  damage; a weapon with no `chargeGroup1` — a smartbomb — is tried with none,
  since the engine doesn't flag a charge handed to a module that takes none;
  a weapon pasted with **no charge in it** gets an empty loaded option (0 DPS,
  `name: "no charge"`, 0.124.1) so every group has exactly one `loaded` —
  without it the ammo model threw and the fit read as "couldn't read";
  at most `MAX_AMMO_CANDIDATES` 12 charges × `MAX_AMMO_GROUPS` 4 weapon
  types). Each option carries its DPS, the volley it adds, its damage split
  and its **reach** (`rangeProfile`: a missile from its charge's velocity ×
  flight time, a turret's optimal + falloff, a smartbomb's field); drones are
  one group out to the character's control range, at the **ship's**
  `droneDps` (a launched flight is one item whose own figure is per drone);
  anything left over is an `other` group of unknown reach, so the loaded
  options always sum to the ship's DPS (and `applyAmmo` keeps any remainder
in full). Names come from the engine's own `save_eft`. The view —
`{ meters, mode: loaded|best, ranges, modeSet }` — lives in `useAmmoView` and
is **never saved**. `ranges` is a range **per ship**, keyed as `byChar` is (a
pilot's character id, a theory row's id, so a row's ships share it); a ship
with its own range always fires the best charge for it (`shipView`), and the
rest follow the fleet range and mode. Picking a fleet range turns "Auto for
range" on until someone presses the switch (`withFleetRange` / `modeSet`).
Ranges come from `RANGE_PRESETS_KM`, trimmed to the fleet's reach
(`rangeOptions` over `useAmmoView`'s `axisMax`); a chart click snaps to the
nearest (`nearestPreset`). **No range change runs the engine** — every
charge's DPS and reach were computed once with the fit — so a range per ship
costs nothing. `applyAmmoToMap` hands back the **same Map** for the default
view, so a sheet nobody touched reads and renders exactly as before; every
panel (tiles, chart, table, roster, rows) reads `ammo.fit`. Range rules
(`rangeFactor`): a turret is 1 to optimal, then EVE's chance-to-hit curve
weighed with wrecking hits (`turretDamageShare`, Pyfa's); missiles,
smartbombs and drones are 1 to their reach and 0 past it; an unknown reach
counts in full; under `IN_REACH_SHARE` (5%) a weapon reads "out of reach".
**Tracking, explosion radius and target sig/speed are not modelled**, and
`RangeBar` says so every time. The loaded charge wins a tie. UI: `RangeBar`
(the fleet dropdown + switch) above the tiles and `RangeChart` atop the share
bars — range across, DPS up the side on round gridlines (`dpsTicks`: three to
six, the tightest top), a hover/drag readout (`dpsAt`) and the falloff line
(`falloffMarks`: point blank, half by, runs out under 5% — null, shown as
"—" / "past N km", when it never gets there inside the chart); its dots and
labels are HTML over the stretched SVG so they stay round and legible (only when some fit reaches anywhere — `fleetReach`; ships with their
own range are held there across the chart), and `AmmoLine` — a ship's own
Range dropdown and the charge it fires — under a ship's numbers only when its
damage has a known reach (`hasRangedDamage`), all damage-family red,
identity only.
  **Corp-only**, no guest add-on: who is flying what tonight is the intel a
  hostile wants (the Thera reasoning). Since 0.114.0 a sheet is shared
  as a **short link**, `your-site.example/f/<code>` (`fleet_comps.short_code`, random,
  8 characters; `functions/_shortlinks.js` 302s it to the full `&fleet=` link),
  and that link **unfurls** in Discord (`functions/_meta.js`'s `fleetPreview`,
  titled `<name> · Fleet Comp` / `· Theory comp` — no site suffix since
  0.121.0, which members found redundant under the embed),
  saying exactly what the Ping text does and nothing more, never a pilot, ship,
  fit or the notes. See the link-preview note under `worker/index.js`.
  **Theory comps** (the list's Scheduled | Theory switch, `&kind=theory`) are
  the same table and the same three knobs with **rows** — role × count × hull
  or EFT fit, `fleet_comps.lines` — instead of pilots: a comp on paper, for
  what-ifs. Every stat is reused by turning each row into `count` stand-in
  pilots (`expandRows`), so no stat has a "weighted" twin; the engine still
  runs once per **row** (the copies share its id). Theory adds a **Fleet cost**
  tile (Jita sell through `/api/inventory/price-fit`, unpriced ships counted,
  never assumed free). The rows **autosave** (`useCompEditor`): every save
  carries `baseRev`, the revision the draft was last in step with, and the
  PATCH lands only `where rev = baseRev` — a stale one is a **409 with the
  current sheet** and the editor asks "use theirs / keep mine", so nobody's
  work is silently overwritten. Polls never advance `baseRev`; only our own
  saves do (and our own knob edit, when its rev is exactly `baseRev + 1`), and
  a clean draft follows other people's saves. **▶ Schedule this** posts a real
  fleet with the counts as targets; **⎘ Save as theory** groups a real sheet's
  pilots into rows (`linesFromSlots`); **⎘ Duplicate** copies anyone's comp.
  Rows **reorder** by the **⠿** handle (0.113.0) — drag, or ↑ / ↓ on the
  focused handle — previewed live and committed as **one** edit on drop
  (`moveRow`, through the same autosave; the server stores rows in the order
  sent). `useRowDrag` listens on `window`, not the handle: a moved row's DOM node
  is re-inserted, and a node that leaves the document loses pointer capture, so
  a handle-bound drag died the first time its row moved down.
  Author or leadership edit; theory comps take no sign-ups (the slot endpoint
  409s) and are kept until a year after their last edit.
  **Fleet Comp editors** (0.125.0, `fleet_comp_editors`) are members — **not
  admins** — leadership lets change the **fittings** on any of the corp's
  comps, granted from Admin → Admins (`FleetEditorsPanel`,
  `/api/admin/fleet-editors`). The sheet's GET says `canEditFits` (creator,
  leadership or an editor — `_store.js`'s `canEditFits`; `isFitEditor` fails
  **closed**, so a missing table means nobody). An editor who isn't the
  author may PATCH a theory comp with `lines` (+ `rev`) and **nothing else**
  (`rowsOnlyPatch`), and may change another pilot's **ship/fit** on a
  scheduled fleet through the slot POST — an `update` of the ship columns on
  an existing slot, never the upsert, so no role change, no new pilot and
  `added_by_*` (which grants removal) untouched; allowed on a closed fleet. Such
  a write stamps `fit_edited_by_*`/`fit_edited_at`, shown on the card as **fit
  set by X** (`PilotRow`, the **✎ fit** button via `canEditSlotFit`) and
  cleared when the pilot's own cluster saves the ship again; a write naming
  the stamp before the migration is retried without it (`isMissingColumn`).
  In `TheoryDetail`, `canEditRows` (rows, add, drag) is `canManage ||
  canEditFits`, while `canEdit` (✎ Edit knobs, Delete) stays `canManage`.
  **A fleet scheduled from a comp carries its rows as a plan** (0.121.0):
  **▶ Schedule this** POSTs the draft's `lines` with the fleet, the sheet's GET
  serves them as `lines` on a scheduled fleet too, and `JoinPanel` lists them
  under **From the comp** — one click slots the chosen character in the row's
  role with its fit (else hull) in the ship box (`planShipText`; a shipless row
  keeps the box). `planFill` counts each pilot toward at most **one** row of
  their role: exact fit, else hull, else a row naming no ship, never past a
  row's count — so "2 / 3" never counts one pilot twice. The plan is set at
  creation; a scheduled fleet's PATCH still refuses `lines` (editing it would
  move pilots who signed up for its rows). No migration: `lines` was already a
  column on every row, and no CHECK ties it to `kind`. Both list reads name
  their columns (`LIST_COLS`) rather than `*`, so a list of forty plans never
  reads their fits.
  **Times** (0.121.0): beside EVE time the page shows the viewer's own
  (`fmtLocalTime` — browser zone and locale, omitted when that zone reads EVE's
  clock, `same`), on the hero, a card's tooltip and under the form's form-up
  box. The **Ping text** puts Discord's `<t:UNIX:f>` / `<t:UNIX:R>` after the
  EVE time (`discordTime`): Discord renders those per reader, in their zone,
  with a live countdown — so the static "(forms up in 1h)" is gone. The link
  preview can't do this (one cached card for everyone) and keeps EVE time.
  **The Your slot column stretches** to the coverage + firepower column's height
  (`.layout` `align-items: stretch`, no longer sticky), the extra going to the
  ship box's textarea.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `fleets` | `FleetComp.jsx` | Fleet menu | **Fleet Comp** (0.112.0, corp-only). List of fleets → one sheet, via `&fleet=<id>` (its own `writeUrlParams` merge; ⧉ Link and the Ping-text button copy the short `/f/<code>` form, `fleetShareUrl`). Reads the doctrine library itself (`useDoctrineLibrary` → `/api/inventory/doctrines`, the GET the Doctrines tab makes, so the API cache usually answers it) — that is what makes "Use a doctrine fit" one click and the doctrine-fit check free; a failed read just leaves both off. `onOpenDoctrine` (from App) opens Doctrines → Fittings filtered to a tag. Its dogma engine is a **second** lazy step inside the tab's chunk (`import("../lib/fitEngine.js")`), so the engine and its ~2.3 MB data load only when a sheet with a pasted fit is open. Theory comps are the same page: `&kind=theory` picks the list (left out of the URL for Scheduled), and a theory comp opens through the same `&fleet=` link — `FleetDetail` hands it to `TheoryDetail` once the sheet says `kind: "theory"`. Pure logic in `fleetCompLogic.js` / `fitStatsLogic.js`; `fleetCompRender.test.js` mounts its pieces with data, `TheoryDetail` included (its first paint, editable and read-only). |

## Frontend modules

`src/components/fleetCompLogic.js` (0.112.0) is Fleet Comp's: the
`TANK_META`/`SIZE_META`/`STYLE_META`/`ROLE_META` vocabularies (a **mirror** of
`fleetcomp/_fleet.js`'s, held together by `fleetCompLogic.test.js`),
`fleetPhase` (upcoming / live / past / closed), `sortPastFleets` (0.123.2 —
the Past fleets section, most recently flown first: form-up, else posting
time), the EVE-time form-up helpers
(`eveInputToIso` reads `<input type="datetime-local">` as **UTC**, the clock
pilots coordinate on), `roleStatus`/`compHints` (a "need N more" only when the
FC set a target; "no logi yet" only once a gang has formed), `canRemoveSlot`
(mirrors the server), `fitSignature`/`matchDoctrineFit` (hull + sorted fitted
modules — ammo, drones and cargo don't vote, so "same fit, different ammo" still
matches; exact or nothing), `fitCapabilities`/`fleetCoverage`/`coverageDetail`
(module-name evidence; a pilot covers a capability by role **or** fit, and
module totals are never extrapolated to pilots without a fit) and `hullDetail`
(0.113.0 — the Damage card's line: `fleetCoverage`'s `damage.hulls`/`unnamed`,
hull from `shipName` else the fit's header, grouped case-insensitively so an
unsaved "thorax" draft and a saved "Thorax" are one hull; damage has no module
total, since a weapon count is not a damage figure), `fleetStats`
(the readiness strip — `null` means "nothing to measure", never a zero; size
and tank are judged only over pilots who named a hull / whose fit reads as a
tank, so six bare sign-ups are a dash, not "0 over the cap" in green),
`pollDelay` (the sheet poll's pacing — see the Fleet Comp bullet),
`canEditSlotFit` (0.125.0 — whether a roster card gets **✎ fit**: fit rights
and not one of the viewer's own characters),
`buildPingText` (the Discord paste — since 0.121.0 its form-up is EVE time
then Discord timestamps, `discordTime`), `fmtLocalTime` (the viewer's own
zone, `{ text, same }`, null on a zone it can't format), `planFill`/
`planShipText` (a scheduled fleet's plan rows and who is flying each), `fleetShareUrl` (0.114.0 — the `/f/<code>`
short link when the sheet has a code, else the full `&fleet=` link;
`SHORT_CODE_RE` is mirror-tested against `functions/_shortlinks.js`'s),
`shortLinkNotice` (0.114.0 — what the list says when a short link opened
nothing: `missing` vs `failed`, the latter with a retry link, and never a
retry link built from something that isn't a code) and
`formFromFleet`/`bodyFromForm`/
`changedFields` (an edit PATCHes only what changed, so re-saving yesterday's
fleet never trips the create-only form-up bound). Theory comps: the bounds
`MAX_LINES`/`MAX_LINE_COUNT`/`MAX_THEORY_SHIPS` (mirror-tested against the
server), `readShipBox` (the server's `parseShipInput` read without validating —
mirror-tested on the shared cases), `draftFromLines`/`linesBody`/`draftCounts`,
`rowSlots` (a row as a slot-shaped stand-in; its hull verdicts come from the
saved row **only while it says the same thing as the draft** — a verdict about
the hull typed before the last keystroke is about a different ship — else
`pending`), `expandRows`, `targetsFromCounts`, `linesFromSlots` (splits a row past
50, drops rows past 30 smallest-first and **counts what it dropped**),
`guessRole` (reps → logi; tackle only on a frigate-sized gun rack, so a brawling
Thorax's scram doesn't make it tackle), `costRequest`/`costKey`/`compCost`
(`total` is **null** when nothing priced; unpriced and part-priced ships are
counted, never folded in as 0, and so are `hullOnly` ships — priced as the bare
hull, modules not included; a module line's loaded charge is cut off before
pricing (`"Heavy Neutron Blaster II, Void M"` matches no type), and a
`not_ship` row is never priced as a ship), `textHash` (the fit calculator's effect key,
so a typed fit recalculates and a poll doesn't) and `moveRow`/`dropIndex` (0.113.0 —
the row reorder: `moveRow` hands back the same array for a no-op, and
`useCompEditor`'s `edit` saves nothing when an edit returns the rows it was
given, so a drop that moved nothing never bumps the rev; `dropIndex` counts the
**other** rows whose midpoint is above the pointer, the dragged row left out —
counted with it in, a short row crossing a tall one flipped slot on every pixel
and a 1px twitch on the handle's lower half moved a row). `fleetCoverage`'s hull
names skip a theory row whose `shipCheck` is `not_ship`/`unknown` (counted as
"no known hull"), the `compCost` rule. There is deliberately **no
stacked role bar**: the dataviz palette check showed no four role hues stay
distinguishable once a zero role drops out and makes two non-neighbours
adjacent, so roles are read from position and label everywhere and colour only
reinforces. `src/components/fitStatsLogic.js` (0.112.0) shapes the dogma engine's
output: `A` (the attribute IDs — negative ones are EVEShip.fit's derived
attributes, named in `sde.dat`), `summarizeCalculation` (one fit → DPS / volley /
EHP by layer / self-reps / remote reps / damage split / speed / align / cap;
`align` is read from an optional second calculation, `{ propOff }` — the same
fit with its prop modules put online by `propOffFit` (an item with thrust,
`speedBoostFactor` 567, running; a web has none) — and `alignProp` keeps the
engine's prop-on figure, while speed stays prop on; the cap figures likewise
from `{ capPass }`, a logi fit (one projecting remote reps) with its own local
repairers online (`localRepsOffFit`), flagged `capLocalRepsOff`;
self-reps are the engine's active repair rates only — the passive-regen attribute
is deliberately not read;
**remote** reps are modules whose type appears in the calculation's `outgoing`
projections, so a local repairer with the same amount attribute can't be counted
as logi), `fleetFitStats` (sums only the pilots it could calculate and says how
many, names failures, and estimates `logiHolds` — on-tank reps over the fleet's
mean resonance on that layer, an average-ship estimate and labelled as one, and
`selfRepShips` — how many ships the self-rep figure comes from; the tile's
"none" line names how many fits it read, and says nothing with none read),
`mainBodySpeed` (0.113.0 — the Fleet speed headline over **all** pilots: the
hull named by the most of them (an unresolved theory row's text doesn't count),
at the median of its **calculated** speeds, with `calculated` saying how many;
a tie goes to a hull with a known speed, then the slower. `basis: "unread"` —
velocity **null** — when that hull has no calculated fit, rather than another
hull's speed passed off as the main body's; `basis: "median"` when no hull is
flown twice, since there is then no main body to name — except a lone ship,
which is its own), `speedBasisLine` (the tile's line saying which of those it
is and how much was read),
(0.124.0) the ammo & range half — `RANGE_ATTR`, `rangeProfile`,
`turretDamageShare`/`rangeFactor`, `profileReach`/`fmtReach`, `chooseOption`,
`hasAmmoChoice`/`hasRangedDamage`, `applyAmmo`/`applyAmmoToMap`,
`DEFAULT_AMMO_VIEW`/`shipView`/`isDefaultAmmoView`/`withRange`/
`withFleetRange`/`rangedCount`, `fleetReach`/`rangeAxisMax`,
`RANGE_PRESETS_KM`/`rangeOptions`/`nearestPreset`, `dpsByRange`,
`dpsTicks`/`dpsAt`/`falloffMarks` and `fmtKm` —
`pilotBars` (DPS and EHP each on its **own** scale — different units never share
an axis), (0.122.0) `propOffFit` (the fit with its running prop modules put
online, or null when none runs), `commandBursts` (the links in an EFT text —
fitted "… Command Burst" / "… Foreman Burst" modules by kind, never a cargo
line or an `/OFFLINE` one; `{ count: 0 }` for a fit read with none, which is a
reading, not an unknown) and `burstsText`, `localRepsOffFit`,
`unloadedCapBoosters` (a fitted "… Capacitor Booster" line with no charge —
never a hold stack or an offline one) and `capLine` (the hover card's cap
sentence, saying what it was timed with), and `fmtStat`/`fmtSeconds`.
`fleetFitStats` also returns `slowestAlign` (with its hull), `medianAlign` and
`bursts`/`burstShips` (over calculated fits only). 

- `fitEngine.js` (0.112.0) — `loadFitEngine()`: dynamically imports
  `@eveshipfit/dogma-engine`, instantiates its WASM (the `?url` asset), fetches
  the SDE through `virtual:esf-sde` (see `vite.config.js`'s `esfSdePlugin`),
  unpacks it with `DecompressionStream` **by its magic bytes, not its file
  name** (a layer that transparently decodes a `.gz` would otherwise hand it
  non-gzip bytes), and resolves to the calculator. Loads once; a failed load
  is forgotten so the next call retries. Browser-only — tests use
  `fitCalculator.js` directly.
- `fitCalculator.js` — `createCalculator(engine, skillIds)` →
  `calculateFit(eft, level)`: `load_eft` → `post_load` (EVE's states for an
  imported fit, **including drones**: it launches them up to the hull's
  bandwidth and the five-drone limit, best flight first, and leaves spare
  flights in the bay) → `calculate` → (0.122.0) a second `calculate` of
  `propOffFit`'s fit when a prop module is running, for align only → a third
  of `localRepsOffFit`'s for a logi fit with a local rep running, for cap
  only → `summarizeCalculation`, plus `bursts: commandBursts(eft)` and
  `unloadedCapBoosters(eft)`, plus (0.124.0) `ammo: ammoModel(…)` — the extra
engine runs for each weapon's cargo charges (see the Fleet Comp bullet).
Implants and drugs in the EFT text are applied
  by the engine as loaded (verified: a Mindflood raises capacitor). Never force bay
  drones active on top of that — the engine does not cap what it is handed, so
  an Ishtar's two spare flights read as 861 DPS instead of 475 (the real-engine
  test pins it). Memoised on
  (level, fit text), so a poll that changed nothing recalculates nothing; an
  unreadable fit (a renamed module, say) returns `{ error }` rather than
  throwing. Split from `fitEngine.js` so it has no asset imports.
- `sdeSkills.js` — `skillTypeIds(bytes)`: every published skill (category 16)
  read straight out of `sde.dat` with a ~30-line FlatBuffers reader (the schema
  is `@eveshipfit/sde`'s `specs/eve.fbs`), so "all skills V" can never drift
  from the data the engine loaded; `allSkillsAt(ids, level)`.

## URL parameters

- `?tab=fleets&fleet=<uuid>` — deep-link a Fleet Comp sheet or theory comp;
  `&kind=theory` opens the Theory list. Managed inside `FleetComp` via the merge
  helpers. What the sheet's **Ping text** and ⧉ Link carry is the short form,
  `/f/<code>` (0.114.0), which the Worker 302s to this one and which never
  reaches the SPA.

## API

### Fleet Comp (Fleet → Fleet Comp)

All **corp** tier — `verifyEveAuth(request, env)` with **no** `allowGuest` and
no add-on, scoped by `.eq("corp_id", auth.corporationId)` through
`fleetcomp/_store.js`'s `readFleet`; another corp's fleet is a 404. Under
`/api/fleetcomp/*`, not `/api/fleets`, so it can never be read as SRP's fleets.

**Scheduled ops → SRP (0.128.0).** Creating a scheduled sheet also creates its
SRP fleet (the response carries `srp: { slug, status } | null`); editing the
name or form-up keeps that fleet in step; deleting the sheet removes it only
if nobody filed a loss in it (`deleted` responses carry `srpKept`). The full
sheet read (`fullPayload`, never the rev poll) carries `srp` for the header's
**⛨ SRP** button. All best-effort — see `docs/features/srp.md` → *Scheduled
ops*.

| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/fleetcomp` | GET/POST | corp | (Both lists select `LIST_COLS`, never `lines`.) GET = the corp's **scheduled** fleets created **or** forming up in the last 30 days (≤40 — so one planned weeks ahead stays listed while upcoming), each with live `counts`, the caller's own `myRoles` and `canManage`; slot rows are read with a bounded `.range()` sweep (the PostgREST truncation rule). `?kind=theory` → the corp's theory comps instead (≤60, most recently edited first, plus `hasMore` so the list can say it stops there), with `counts` from the stored `line_counts` — **never selecting `lines`**, which can carry thirty fits each. POST = create (`{ name, tank, maxSize, style, formUpAt?, doctrine?, notes?, targets? }`, `validateFleet`); `kind: "theory"` creates a comp on paper, optionally with its `lines` (one request for Duplicate and Save as theory); a **scheduled** fleet may carry `lines` too (0.121.0, "Schedule this" — its plan, validated and resolved the same way). **Any member** may create — whoever is FCing. Rate-limited (`fleetcomp-create`). |
| `/api/fleetcomp/:fleetId` | GET/PATCH/DELETE | corp / creator-or-leader | GET `?rev=<n>` → `{ rev, unchanged: true }` from **one tiny `(id, rev)` read** when nothing moved, else the whole sheet in **one embedded select** (`*, fleet_comp_slots(*)`), so the `rev` it carries can't disagree with the slots beside it. Clients compare revs for **equality**. Deliberately not rate-limited: it is corp-JWT gated and a limiter would double the cost of the cheap unchanged path. PATCH (creator or leader) takes any create field plus `status` (open/closed), partial; a sheet never changes `kind`, and a theory comp **refuses** (400) a form-up, targets or status rather than dropping them. A theory comp's PATCH also takes `lines` (all rows, replaced whole — `validateLines`, which also refuses rows past `MAX_LINES_BYTES` of JSON so the column's byte CHECK is never what says no, then every hull in **one** `resolveHulls` batch; a hull that doesn't resolve is **kept and flagged** `ship_check` rather than refused, since a comp is typed a few letters at a time) and an optional `rev`: with it the update is `.eq("rev", rev)` — check and write in one statement — and no row updated is a **409 `conflict`** carrying the current sheet. A scheduled fleet's PATCH refuses `lines` (its plan is set at creation). A Fleet Comp editor who isn't the creator (0.125.0) may PATCH a theory comp with `lines`/`rev` only (`rowsOnlyPatch`); anything else is the same 403. The sheet payload carries `canEditFits` beside `canManage`. A `lines` save is rate-limited (`fleetcomp-lines`, it autosaves). DELETE (creator or leader) deletes the **slots first, then the fleet** — never the FK cascade alone, whose fleet-then-slot lock order is the reverse of every slot write's (slot, then the fleet row via the trigger) and deadlocked against one in Postgres 16; `fleetDelete.test.js` pins the order. Leadership deleting someone else's fleet is audited `FLEET_COMP_DELETE`. Writes return the whole sheet. |
| `/api/fleetcomp/:fleetId/slots` | POST | corp | `{ role, characterId?, ship? }` — upsert one slot per `(fleet, character)`, so switching role moves a pilot rather than counting them twice. `characterId` defaults to the caller; any other must be in the caller's `characterCluster` (403 before anything is written — `slots.test.js` is endpoint-level) — **or**, since 0.125.0, the caller may edit fits on this sheet (`canEditFits`: creator, leadership, Fleet Comp editor), in which case only `ship` is taken: an update of that existing slot's ship columns plus the `fit_edited_by_*` stamp (404 when the pilot isn't on the sheet, 400 without `ship`, allowed on a closed fleet). The pilot's own save clears the stamp. `ship` is the "ship or fit" box (`parseShipInput`): a bare hull name or a whole EFT block; **omitted leaves the slot's ship alone**, `""`/null clears it. The hull resolves through `fleetcomp/_ships.js`'s `resolveHulls` (refused if unknown or not a ship hull; **stored as typed with no verdict when ESI is down** — an outage is not the member's typo). A theory comp takes no sign-ups: 409 before anything is written. 409 on a closed fleet or a full one (`MAX_SLOTS_PER_FLEET`, new pilots only); 404 when the fleet is deleted between the read and the write (the upsert's FK `23503`). Rate-limited (`fleetcomp-slot`). |
| `/api/fleetcomp/:fleetId/slots/:characterId` | DELETE | pilot / slotter / cluster / creator / leader | Take a pilot off the sheet; cheapest checks first (`slotCheapAccess`), then the cluster, then `isLeader`. Allowed on a closed fleet. |
| `/api/fleetcomp/characters` | GET | corp | The caller's cluster with names — the **Slot as** picker. Static route, wins over `[fleetId].js`. |

Until `20261022_fleet_comps.sql` is applied every read answers **503** "waiting
on a database update" (`_store.js`'s `readFailure` over `isMissingTable`) rather
than PostgREST's schema-cache text as a 500. Verdicts on a slot (`shipClass`, `overSize`, `fitTank`) are computed in
`serializeSlot` on every read, **not stored**: the size cap can change after
someone slots in, and a heuristic that improves should apply to every sheet.
`tankOf` is lopsided-or-nothing (≥2 pieces of evidence and 3× the other side;
`Nano Pump` is an armor rig, `Field Extender` a shield one, and remote reps vote).
Theory rows are serialized the same way (`serializeLine`, verdicts on read).
Pure helpers in `fleetcomp/_fleet.js` (tested — `rowsOnlyPatch` (0.125.0), `validateLines`/`toLineRows`/
`lineCounts`/`storedCounts`/`serializeLine` among them), corp-scoped reads in
`fleetcomp/_store.js`, hull names → typeIDs in `fleetcomp/_ships.js`
(`resolveHulls`: one `resolveTypeIds` for the whole batch, one
`resolveTypeNames` for the hulls only; `null`/`not_ship`/`unknown`/`unverified`).
`theory.test.js` is endpoint-level: the rev guard, the 409, one resolve per
save, no rows on a scheduled fleet, no sign-ups on a theory comp. **The numbers** (DPS, EHP, reps) are never computed
server-side: the dogma engine runs in the browser, because the Workers free
plan's CPU limit is ~10 ms a request and the data is 10 MB.

**Link previews and short links** (0.114.0) are not `/api/fleetcomp` routes:
the Worker's document rewrite (`functions/_meta.js`, `fleetPreview` +
`fleetMeta`) reads one fleet row for a `?tab=fleets&fleet=<uuid>` URL, and
`functions/_shortlinks.js` maps `/f/<code>` to that URL, both with no auth at
all, because a crawler has none. The UUID — and now the short code, which is
the one that actually gets pasted — is the only key, which is why the copy is
held to the Ping text and the read to `FLEET_PREVIEW_COLS`, and why the code is
**random and 8 characters** (32⁸ ≈ 1.1 trillion — appraisals' 6 would be ~1
billion, few enough to stumble onto a live op) and never derived from the name
or settable through the API. Anything added to the sheet later (a new column, a
slot field) stays out of the preview unless it would also belong in the Ping
text. The code is the column's default, `fleet_comp_short_code()`, so the
create endpoint writes nothing for it; a unique-index collision
(`isShortCodeCollision` — a `23505` naming `short_code`, nothing else) is
retried once. Every sheet payload carries `shortCode` via `serializeFleet`
(`select("*")` reads, so it is null before the migration and the client shares
the full link). Both **lists** deliberately leave `short_code` out of
`LIST_COLS` (`functions/api/fleetcomp.js`): their cards share nothing, and
naming a column an unapplied migration never added is a PostgREST 400 —
`readFailure` only maps a missing *table* to 503 — that would take the whole
list down.

## Schema

Fleet Comp (0.112.0, `20261022_fleet_comps.sql`): `fleet_comps` (one sign-up
sheet or theory comp — `kind` (`scheduled`/`theory`, CHECKed, and a theory comp
CHECKed to have no `form_up_at`), `lines jsonb` (theory only: `[{ id, role,
count, ship_name, ship_type_id, fit, ship_check }]`, size-CHECKed as a corruption
rail far above the API's 30 rows / 200 ships), `line_counts jsonb` (role → ships,
written alongside `lines` so the list never reads them; partial index
`(corp_id, updated_at desc) where kind = 'theory'` for that list), `corp_id`, `name`, the three knobs `tank` / `max_size` / `style` under
CHECKs mirroring `_fleet.js`'s vocabularies, optional `form_up_at` / `doctrine`
(a tag, deliberately **not** FK'd — renaming a doctrine must not orphan a past
fleet) / `notes` / `targets jsonb` / on a scheduled fleet, `lines` as its plan
when scheduled from a comp (0.121.0) (an absent key is "no target", never "0
wanted"), `status`, `created_by_*`, `rev`, and since 0.114.0
(`20261026_fleet_comp_short_codes.sql`) `short_code` — the `/f/<code>` share
link: not null, unique (`fleet_comps_short_code_key`), CHECKed to 8 characters
of `_slug.js`'s alphabet, defaulted by `fleet_comp_short_code()`, which draws
its bytes from `gen_random_uuid()` so no extension is needed; adding it with a
volatile default backfilled every existing row in the one statement, without
firing the rev trigger) and `fleet_comp_slots` (PK
`(fleet_id, character_id)` — one slot per pilot — FK cascade to the fleet,
`role`, optional `ship_type_id` / `ship_name` / `fit` (≤6000 chars, verbatim),
`added_by_*` so a main can pull the alt it slotted, and since 0.125.0
`fit_edited_by_id`/`_name`/`fit_edited_at` — set when someone with fit rights
changed the pilot's fit, cleared by the pilot's own save). Beside them,
`fleet_comp_editors` (0.125.0, `20261107_fleet_comp_editors.sql`, PK
`(corp_id, character_id)`, `character_name`, `granted_by_*`): the Fleet Comp
editors, member config written only by `/api/admin/fleet-editors`, RLS on and
no policies; in `BACKUP_TABLES`, a `permanent` `RETENTION_KNOBS` entry. **The `rev` is the
triggers' job, not the endpoints'**: a BEFORE UPDATE trigger bumps a fleet's
`rev` on any update, and an AFTER trigger on every slot insert/update/delete
touches its fleet row in the same transaction — so a slot write and its rev bump
commit together under the fleet row's lock, and no writer can forget to bump it.
The cascade delete of a fleet's slots finds the fleet row already gone and
updates nothing (tested against Postgres 16). Pruned once
`FLEET_COMP_RETENTION_MS` (60 days) has passed since creation **and** form-up (a
fleet planned weeks ahead is not deleted at its own form-up), theory comps once
`THEORY_COMP_RETENTION_MS` (a year) has passed since their last edit, both by the
warzone cron once a day. `fleet_comps` **is** in `BACKUP_TABLES` (a theory comp
is somebody's work, like a doctrine fit); `fleet_comp_slots` is not (a past
sign-up sheet is not irreplaceable).
