# Supabase

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## Supabase

`functions/api/_supabase.js` exports one client factory:
- `getServiceClient(env)` — service-role key; **every** read and write.

RLS is enabled on every table and **no table has an anon policy**, so the
service-role client behind an endpoint is the only way in. There is no
anon-key client any more: `getPublicClient` was removed in 0.79.0 along with
the `select to anon using (true)` policies on `item_cache` / `price_cache` /
`appraisals` / `appraisal_items` (`20260724_drop_anon_read_policies.sql`).
Those policies made *every* saved appraisal readable to anything holding the
publishable key rather than only the one whose slug it had; the two callers
(`/api/appraisal/:slug` and `functions/_meta.js`'s link-preview builder) already
ran server-side inside the Worker, so the switch was behaviour-neutral. Anon
reads are not a pattern to reintroduce — add an endpoint instead.

(`20260821_drop_remaining_anon_policies.sql` removed the last four, on
`blueprint_cache`, `industry_indices`, `lp_offers` and `market_history`.) If you
add a table with an anon policy, this is the invariant you are breaking. The
check is one query:
`select * from pg_policies where schemaname='public' and roles::text like '%anon%'`
should return nothing.

### Schema (grouped by feature)

Caches: `item_cache`, `price_cache` (keyed by `type_id` and **deliberately not
FK'd to `item_cache`** — `20260820_price_cache_drop_item_fk.sql` dropped that
reference. Only the appraise path writes `item_cache`, so once the killboard
and the doctrine fit pricer started valuing typeIDs by ID rather than by name,
the constraint rejected their upserts — and rejected them *whole*, so one
unnamed module cost the whole batch its cache. A price for an item we have no
name for is still a price; don't reintroduce the FK), `market_history` (Jita daily-average
price history; read only by the LP Store's Top Movers strip via `/api/lp/history`
— the Market Games that also wrote it were removed, and the sparklines the
old text here mentioned no longer exist. Its FK onto `item_cache` is the one
`price_cache` shed, for the same reason, and is dropped by
`20260927_market_history_drop_item_fk.sql`), `blueprint_cache`, `industry_indices`, `lp_offers`,
`rate_limits`, `corp_ticker_cache` (corp ID→ticker, 30-day TTL, for Discord
nicknames), `type_id_cache` (immutable name→type_id).

Per-character: `user_preferences`, `build_my_prices` (the Build Calculator's My prices, 0.183.0).

Every other table is documented with its feature, under "Schema" in
`docs/features/<feature>.md`; Discord's tables are in `docs/reference/discord.md`.

### Table list (one line each)

| Table | Purpose |
|---|---|
| `item_cache` | EVE item name → typeID + category + volume, 7-day TTL |
| `price_cache` | Per-station buy/sell prices, 30-min TTL |
| `market_history` | 30-day Jita volume + average per typeID, 24h TTL (LP Store Top Movers) |
| `industry_indices` | ESI manufacturing cost-index per popular system, 1h TTL |
| `lp_offers` | LP store offers per corporation, 24h TTL |
| `blueprint_cache` | BPO/BPC material requirements for restock costing, 30-day TTL |
| `corp_ticker_cache` | Corp ID → ticker for Discord nicknames, 30-day TTL |
| `type_id_cache` | Immutable name → type_id (never expires) |
| `system_kill_activity` | Universe-wide ESI last-hour ship/pod/npc kill counts, 1h TTL |
| `system_pvp_recent` | Per-system zKill ISK + solo/gang summary, cap counts, ship-class composition (window-keyed), 20m TTL |
| `system_pvp_detail` | Per-system killboard: class breakdown + killmail sample (incl. victims) + active-gangs leaderboard (window-keyed), 20m TTL |
| `killmail_cache` | Trimmed immutable ESI killmail detail, shared by both PvP endpoints (pruned past 8 days by the cron) |
| `warzone_cache` | Raw CCP Frontlines payloads (map layout 7d, campaigns 15m) |
| `warzone_system_status` | Merged per-system FW status + insurgency overlay, 15m TTL |
| `warzone_history` | Append-only FW snapshots powering deltas + sparklines (pruned to 8 days — sparklines span ≤7d) |
| `universe_overlay_cache` | Whole-universe sovereignty + ship-jump payloads for the Map tab (1h TTL) |
| `system_activity_history` | Hourly kill/jump snapshots kept ~26h, so the Map tab's 24h window has something to sum (ESI only serves the last hour) — and the Hunter tab's hour-on-hour change |
| `system_activity_buckets` | Which EVE hours each feed (kills, jumps) actually landed, with ESI's own "next publish" time — what tells a missing hour from a quiet one, and when to read the next |
| `jump_cyno_spots` | The Jump Planner's shared cyno spots: one row per (corp, system) where members keep a cyno alt, with a note, who added it and who last changed it; member config, never pruned |
| `lancer_sightings` | One row per killmail with a Lancer dreadnought on it (attacker or victim), read hourly from zKillboard for the Jump Planner's flags; pruned after 30 days |
| `appraisals` / `appraisal_items` | Each paste submission with totals + slug + owner, line items (pruned after 1 year; old unowned ones from before Appraise needed a login after 90 days) |
| `rate_limits` | Fixed-window counters for the rate-limited public endpoints, one row per (endpoint bucket, IP) |
| `user_preferences` | Per-character synced settings (+ `recent_pages`, Home's "Jump back in", 0.161.0) |
| `build_my_prices` | Per-character material prices for the Build Calculator (My prices, 0.183.0), ≤ 500 a character |
| `server_status_history` | Tranquility's hourly player peak/low for Home's status strip (0.161.0); written only by `record_server_players`, which prunes past 8 days (~192 rows) |
| `srp_fleets` / `srp_losses` | SRP fleets + losses (submitter, decision audit, kill time) |
| `corp_doctrine` / `corp_doctrine_changelog` / `corp_doctrine_notes` | Doctrine config, edit audit log, per-doctrine bulletin notes |
| `corp_doctrine_sales` | Accumulated finished doctrine contracts (Sales sub-tab) |
| `fund_investors` / `fund_ledger` / `fund_rates` | Trust fund principal, ledger entries, monthly rates |
| `income_entries` | Income statement inflow/outflow (soft-deleted via `deleted_at`) |
| `corp_project_snapshot` / `corp_lp_project_archive` | Cached project leaderboard; frozen finished LP projects |
| `announcements` / `announcement_seen` | Leadership's announcements on Home (title, markdown body, pin, optional end date, author/editor); each member's "seen up to" marker for the *New* tag |
| `forum_categories` / `forum_topics` / `forum_posts` | Boards → topics → Markdown posts (opening post is a normal post row) |
| `forum_reads` / `forum_reactions` / `forum_subscriptions` | Per-character read markers (cross-device unread), emoji reactions, topic watches |
| `forum_polls` / `forum_poll_options` / `forum_poll_votes` | One poll per topic + options + one-vote-per-option-per-member |
| `forum_prefixes` | Corp-configurable topic tag set (key/label/colour/order) |
| `discord_links` | One row per linked EVE character (titles + applied roles) |
| `title_role_map` / `militia_role_map` | Title → role and FW faction → role maps (the "managed set") |
| `discord_sync_log` | Append-only role-sync audit log |
| `admin_users` | Runtime-granted admins (supplements `EVE_LEADERSHIP_IDS`) |
| `admin_audit_log` | Append-only trail of sensitive leadership actions (read via Admin → Audit) |
| `guest_access` | Paid guest grants (character, `access_until`, hand-picked `features` add-ons, note, granted-by) |
| `evescout_watches` | Per-member Thera/Turnur alert rules (hub / systems / class / effect / statics / region / size) |
| `fleet_comps` | Fleet Comp sheets — `kind` scheduled (tank / size cap / style / form-up / targets, plus `lines` as its plan when scheduled from a comp) or **theory** (the same knobs + `lines`, rows of "N × ship or fit", and `line_counts`); `rev` bumped by triggers for cheap polling; scheduled sheets pruned 60 days after creation and form-up, theory comps a year after their last edit; `short_code` (random, 8 characters, unique) is the `/f/<code>` share link |
| `fleet_comp_slots` | One row per pilot on a sheet (role, optional ship + EFT fit, who slotted them, and who last changed the fit if it wasn't the pilot); cascades with its fleet |
| `fleet_comp_editors` | Fleet Comp editors — members (not admins) leadership lets change the fittings on any fleet comp |
| `killboard_lookup_cache` | Killboard Lookup summaries, one per pilot / corp / alliance looked up (1h TTL, pruned at 30 days) — never the killmails |
| `killmails` | The in-house killboard: every corp kill and loss, valued at our Jita prices (kept forever) |
| `corp_pvp_stats` | Cached Killboard Overview payload per window |
| `eve_service_token` | The stored Director token the background jobs use (refresh-locked) |
| `eve_character_token` | Members' character grants for My Characters / Industry (tracking on/off, suspended when they leave) |
| `character_assets` / `character_blueprints` / `character_industry_jobs` / `character_networth_history` | What My Characters reads for each tracked character: assets, blueprints, jobs, daily net worth |
| `location_name_cache` | Station / structure / system names for asset locations |
| `corp_wallet_journal` / `corp_wallet_balance` / `corp_assets_current` / `corp_asset_movements` / `corp_container_logs` / `corp_roles_history` / `corp_outflow_meta` / `corp_outflow_notes` | Admin → Outflow: the corp's wallet, asset and role history, and leadership's review notes |
| `corp_doctrine_meta` | Doctrine save counter + when sales were last ingested |
| `fund_month_acks` | Trust Fund months leadership marked "paid as intended" |
| `usage_history` / `perf_daily` | Admin → Usage's daily size readings; Admin → Health's daily page-speed summary |
| `intel_vetting_cache` / `intel_activity_cache` | Recruitment-vetting payloads (6h TTL); activity-audit snapshots (refresh-on-demand) |

RLS is enabled on every table. No table has an anon policy: every read and
write goes through the service-role key behind an endpoint, and every
corp-gated one behind an authed endpoint. Leadership write
paths (SRP approvals/payouts, trust fund + income edits, the whole Admin tab)
additionally check `isLeader()` against `EVE_LEADERSHIP_IDS` **or** the
`admin_users` table before mutating.
