# Cron jobs

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

- **`worker/index.js`** — the Worker's `main` entry: a thin wrapper that
  re-exports the compiled function bundle's fetch handler and adds the
  `scheduled` handler for Cloudflare Cron. Nine jobs dispatch from here, each
  independently gated and best-effort, across **five** schedules — the Workers
  **free plan caps subrequests at 50 per invocation** and Supabase calls count
  toward it (they're `fetch()`), so running everything in one tick risked a
  warzone refresh + a Discord sweep + a killmail burst coinciding well past the
  ceiling. Each cron fires its own invocation, hence its own budget;
  `scheduled` switches on `event.cron` (`FIVE_MINUTE_CRON`, `DISCORD_SWEEP_CRON`,
  `MAP_SNAPSHOT_CRON`, `SALES_INGEST_CRON` and `OUTFLOW_INGEST_CRON` must match
  `wrangler.jsonc`'s five entries in order; `worker/cron.test.js` asserts it).
  **An unrecognized value runs nothing** and writes an `ERROR` row (source
  `cron`) to Admin → Audit (0.158.0). It used to fall through to the
  five-minute tick, whose killboard ingest uses the Director token, so a renamed
  schedule could start a second token user on an unchecked minute and one of
  the two would silently lose the refresh lock every time. On `*/5 * * * *`: (1) the
  Warzone background refresh (`functions/api/warzone/_cron.js`), which also
  piggybacks the killmail-cache, old-appraisal (1 year, or 90 days unowned —
  one delete), fleet-comp
  and `perf_daily` prunes plus the once-a-day `usage_history` size reading Admin → Usage's growth
  line needs; and
  (2) the **killboard ingest** (`functions/api/killboard/_cron.js`,
  `runKillboardIngest`) — pulls the corp's new killmails from ESI via the stored
  Director token into the `killmails` table (no-op without a token/scope,
  `maxFetch: 15` so a burst drains over several ticks; see `docs/features/killboard.md`).
  A gateway error or timeout from ESI **during daily downtime** (11:00–11:30
  UTC, `_upstream.js`'s `isDowntimeBlip`) is logged to the console but writes
  no `ERROR` audit row, here and in the doctrine-sales ingest — the next tick
  retries; the same failure at any other hour is still recorded.
  On `3-59/5 * * * *`, alone: (3) the **map activity
  snapshot** (`functions/api/map/_cron.js`, `runMapActivitySnapshot`) — pokes
  the hourly ESI kills/jumps refresh so each published hour lands in
  `system_activity_history`, which is what the Map tab's 24h window sums (and
  the Hunter tab's hour-on-hour change). Since 0.115.0 each feed is gated by its
  `system_activity_buckets` marker against ESI's own `Expires` (`refreshDue` in
  `_activity_history.js`), so a new hour is read within a tick of ESI
  publishing it rather than up to 50 minutes later, and the jumps half calls
  `refreshTraffic`, which reads the marker instead of the ~60KB traffic blob.
  Idle ticks cost two small reads; the 1h overlays stay lazy-on-read, but a bucket nobody
  opened the tab for would be missing from the day forever. It gets its own
  schedule because the hourly capture is a ~15-subrequest burst of chunked
  upserts across ~5k systems that can't be deferred to a quiet tick — it has to
  be running when ESI publishes. **Then, in sequence** (0.161.0), (3b) Home's
  **player-count reading** (`runServerPlayersReading`, same file): one ESI
  `/status/` GET and one `record_server_players` RPC, which widens the current
  UTC hour's peak/low in `server_status_history` and prunes past 8 days — two
  subrequests a tick, always after the capture's burst. A downtime 503 is
  skipped without an `ERROR` row (`isDowntimeBlip`); an unapplied migration is
  a quiet no-op, so its proof of life is Admin → Health's `player-count` job (newest `server_status_history.updated_at`). See `docs/features/home.md`. On `2-59/5 * * * *`, alone because it's the
  heaviest and least urgent: (4) the **Discord
  role-sync sweep** (`functions/api/_discord_cron.js`, `runDiscordSyncSweep`) —
  a rolling ~24h reconcile of every linked account so members who leave the corp
  lose their corp roles automatically (see `docs/reference/discord.md`). On
  `4 * * * *` (hourly since 0.117.1; `4-59/5` before), alone: (5) the **doctrine sales ingest**
  (`functions/api/inventory/_cron.js`, `runDoctrineSalesIngest`) — pulls the
  corp's finished contracts via the stored Director token and records the
  title-matched ones into `corp_doctrine_sales`, so the Sales history no longer
  depends on a member opening Stock Status and pressing refresh inside ESI's
  ~30-day window (a month nobody did was previously lost outright). TTL-gated to
  **one run a day** (0.117.1 — was ~4; Stock Status's refresh records sales on
  demand) off `corp_doctrine_meta.sales_ingested_at`, so almost every
  firing is one indexed read. It records doctrine sales only; the off-doctrine
  ship-sale pass is an unbounded per-contract ESI fan-out and stays interactive.
  It is on its tick for the token-lock reason above, not just budget.
  Sharing that same hourly tick is (6) the **EVE-Scout watch**
  (`functions/api/thera/_cron.js`, `runEveScoutWatch`) — polls the Thera/Turnur
  signature list, diffs it against what has already been announced, and posts a
  Discord alert per matching watch rule. It shares rather than taking the
  account's **last free cron slot**, and it is the one job that safely can: the
  reason the other three are separated is `getStoredDirectorToken`'s refresh
  lock, and this job uses **no EVE token at all**. ~4 subrequests on the
  lightest of the five schedules; `worker/cron.test.js` asserting the trigger
  count is the check that this stays true. **Hourly** is the watch's cadence
  (0.117.1 — was every 5 min, by the member's call): an alert reaches Discord
  within the hour of a hole being scanned, nothing is ever announced twice
  (`diffSignatures` compares against the announced set, not the last poll), and
  a hole that opens and closes inside one hour is missed; Alert health's
  stale-snapshot warning moved to 2.5h (`SNAPSHOT_STALE_MS`) to match. And
  since 0.120.0, the third job on that tick: (6b) the
  **Lancer watch** (`functions/api/jump/_cron.js`, `runLancerWatch`) — one
  zKillboard read of `/api/groupID/4594/pastSeconds/N/` (full killmails,
  attackers included, so no ESI fan-out) into `lancer_sightings` for the Jump
  Planner. Same grounds as the EVE-Scout watch: **no EVE token** (cron.test.js
  asserts the file never names one), ~5 subrequests (marker read, one or two
  zKill pages, upsert, marker write; a delete once a day). **Since 0.120.0
  the three jobs on this tick are awaited in sequence in ONE `waitUntil`**
  (doctrine sales, then EVE-Scout, then Lancers, each through a `step` that
  catches): they share one invocation's CPU and subrequests, and raced, a
  heavy Lancer parse past the CPU limit (a fleet fight's attacker lists can
  run to megabytes) would kill the doctrine-sales ingest between spending the
  rotating Director refresh token and saving its successor. `cron.test.js`
  asserts the order and the single `waitUntil`. zKillboard answers one page
  of ~200 killmails, newest first, so a page of `ZKILL_FULL_PAGE` (150) or
  more is followed by **one** more page (no 429 retries — it is extra); a
  second full page marks the run `capped` on the marker and in the log, never
  passed off as the whole window. The window is the time since the last good
  run plus an hour, ≥2h, **≤24h** (`watchWindowSeconds`, `WATCH_MAX_WINDOW_S`
  — a week was ~4 MB, past the CPU, and a run that dies writes no marker, so
  an open-ended catch-up would read a wider window every hour it kept
  failing), so a missed tick costs nothing and a gap over a day loses only its
  older sightings; the `lancer:watch`
  marker in `universe_overlay_cache` is written **only after the upsert
  landed** and is Admin → Health's proof (`lancer-watch`); a zKill error
  object is a failure, never "no Lancers" (`sightingsFrom` throws); one hour of
  zKillboard timing out or answering 429/5xx writes no `ERROR` row while the
  marker is under 90 minutes old (`watchFailureIsQuiet` — the next run's wider
  window covers it), and the second miss in a row does; a missing
  table returns before the marker (the first run always prunes, so it is
  caught even in an hour with no Lancer). On
  `6,36 * * * *` (twice an hour since 0.117.1 — the old `5-59/5` fired on the
  same minutes as the `*/5` killboard ingest, both Director-token users;
  `worker/cron.test.js` now expands every schedule's minutes and fails on any
  shared minute), **shared by two
  jobs in a fixed order**: (7) the
  **corp outflow ingest** (`functions/api/outflow/_cron.js`,
  `runCorpOutflowIngest`) — archives the corp wallet journal, hangar asset
  snapshots, ALSC container logs and role-change history for Admin → Outflow.
  It is alone for the usual refresh-lock reason *and* for a sharper one: every
  feed it reads has a short upstream window (seven days for container logs,
  thirty for the journal, and corp assets have no history at all), so a run that
  overruns the 50-subrequest cap does not error loudly — it truncates, and what
  it truncates cannot be re-fetched. Four independent TTL gates, **each a day**
  since 0.117.1 (was 1h/1h/6h/6h — the corp writes under one journal row a day
  and no container logs, and a day is well inside the 7- and 30-day upstream
  windows; the cost is that an item added and removed between two daily asset
  passes is never seen), mean most ticks are two indexed reads. Since 0.105.0 it is **no longer alone
  on this tick** — all five cron slots the account gets were spent, so (8) the
  **member character sweep** (`functions/api/characters/_cron.js`,
  `runCharacterSweep`) shares it, **sequenced after the outflow ingest on ONE
  shared budget object** (`functions/api/_budget.js`'s `makeBudget`, lifted out
  of `outflow/_cron.js` for exactly this):

  ```js
  const budget = makeBudget(OUTFLOW_SUBREQUEST_BUDGET);
  await runCorpOutflowIngest(env, budget);   // FIRST
  await runCharacterSweep(env, budget);      // with whatever is left
  ```

  **The order is load-bearing and must not be refactored away.** Outflow goes
  first because *its* data cannot be re-fetched (the paragraph above); the sweep
  reads "right now" — assets, wallet, jobs — and a character it yields is read
  in full five minutes later. Yielding costs nothing there and costs everything
  here. `worker/cron.test.js` asserts the order, the single shared budget object
  and that the two are **awaited in sequence rather than raced** (a
  `Promise.all` would let the sweep spend budget the outflow ingest had already
  counted on). The two may share an invocation despite the Director-token
  refresh-lock rule that keeps the other four apart, because **the sweep uses no
  Director token at all** — its own lock is anchored on `eve_character_token`'s
  primary key, so two characters can never contend. The sweep polls each
  character at `CHARACTER_POLL_TTL_MS` (**24h** since 0.117.1 — was 30 min; a
  new or resumed character has a null `last_polled_at` and is still read on the
  next tick, and two or three characters a tick at two ticks an hour is ~100 a
  day against 21 tracked); since 0.106.2 a successful
  poll also spends one **public** ESI read on `refreshCharacterMembership`
  (hence `CHARACTER_POLL_COST` 12 → 13), which is what keeps a claimed alt's
  corp flag true without that character ever logging in — it rides the poll's
  own TTL rather than carrying a second one, and a failure there is caught so a
  cosmetic tag can never turn a successful poll into an unstamped one. Since
  0.111.0 the sweep's read also selects `plex_vault`, retried without it on a
  missing-column error so an unapplied migration costs the PLEX figure, not the
  sweep; the opt-in corp-wallet read takes its own 2 from the shared budget
  through `pollCharacter`'s per-feed gate rather than raising
  `CHARACTER_POLL_COST` for every character. That constant is an up-front
  **allowance**, not a reservation the poll draws from — every feed takes its
  own cost on top — so a second character can pass the gate and run dry
  part-way. Since 0.111.0 a poll whose **net-worth** feed (corp wallet, assets,
  wallet, orders, PLEX price) the budget refused returns `budgetShort`, writes
  no snapshot, and is the `starved` outcome: **not stamped**, and the tick ends,
  so it is first in line next tick instead of skipped for a whole TTL. **Once
  in a row** (`starvedOutcome`): a starved poll leaves `STARVED_MARKER` on
  `last_error` (`markStarved`), and a second short read while the marker is
  there is stamped as before. Not "unless it was the tick's first poll" — the
  first cut — because the outflow ingest runs first on the same budget and its
  hourly passes take 18+ of the 40, so the first poll did not have the whole
  tick and was stamped unread; and not a budget threshold either, because while
  outflow kept eating the budget a big character at the queue head would starve
  every tick and nobody behind it would ever be read. One retry bounds the
  worst case to one extra tick per character. The
  sweep has its own
  `admin/_health.js` `JOBS` entry, which is **not optional**: a job running
  second on another job's leftovers is precisely the arrangement that can
  silently never run while every deploy looks healthy. A **paused** character is
  filtered out twice on purpose — in the query (an optimization, keeping the
  read inside the partial index) and again in the pure `selectPollBatch` (the
  rule). A pause that held only in a PostgREST `.is()` would be one forgotten
  line away from reading a character the member switched off, and nothing
  downstream would notice, since a polled character looks like a polled
  character.

(The character sweep's guest-lapse handling — and, since 0.130.0, the same
suspension for a member who has left the corp — continues in
`docs/features/industry.md` → Background jobs.)
