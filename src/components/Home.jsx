import React, { useEffect, useMemo, useState } from "react";
import { useNow } from "../lib/useNow.js";
import { readRecent, recentChips, RECENT_EVENT } from "../lib/recentPages.js";
import TrendTile from "./TrendTile.jsx";
import RingGauge from "./RingGauge.jsx";
import ActivityHeatmap from "./ActivityHeatmap.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import HomeAnnouncements from "./HomeAnnouncements.jsx";
import {
  readDoctrineSnapshot, doctrineStockSummary, needsYou, warzoneSummary,
  latestKills, latestTopics, snapshotAgeHours, HOME_WARZONES, freshStock,
  topPilotsSummary, weekHighlights, greetingFor, msUntilDowntime, fmtCountdown,
  fmtPlayers, sparkline, historySpanLabel, needsCount,
} from "./homeLogic.js";
import { periodDelta, efficiencyReading } from "./killboardLogic.js";
import { fmtIsk, timeAgo } from "../lib/format.js";
import styles from "./Home.module.css";

// Home — where a corp member lands (see tabFromParams in App.jsx).
//
// Every other page answers one question; this one answers "what has leadership
// announced, is anything waiting on me, and what has the corp been up to?" and
// then gets out of the way. It has no page header of its own. Apart from
// Announcements (leadership's own posts, /api/announcements — see
// HomeAnnouncements.jsx), every panel reads a GET another tab already uses
// (all on apiCache's allow-list, so opening that tab next is free), loads on
// its own and fails on its own. A panel whose read failed says "unavailable" —
// it never shows a zero it didn't read (homeLogic.js).
//
// Layout (0.161.0): a status strip across the top (greeting, Tranquility's
// player count with a 7-day sparkline, the downtime countdown), then two
// columns — the wide one is news and the corp (Announcements, Action items,
// Corp PvP with its heat map and four stat chips), the rail is glanceable
// (Jump back in, latest kills, warzones, doctrine stock, forum). On a phone
// the columns dissolve (`display: contents` + `order`) so Jump back in sits
// right after Action items instead of below the whole PvP card.
//
// Corp members only: App.jsx renders it behind `auth.isCorpMember`, and every
// endpoint here is corp-gated on the server regardless.

const WEEK = 604800;
const IMG = "https://images.evetech.net";
const VS = "vs last week";
const fmtNum = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));

// One GET, with the caller's token. `data` stays undefined until it lands and
// on failure — so "not read" is distinguishable from any real answer.
function useApi(auth, path, { skip = false } = {}) {
  const [state, setState] = useState({ data: undefined, error: null, loading: !skip });
  useEffect(() => {
    if (skip) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        if (!cancelled) setState({ data: body, error: null, loading: false });
      } catch (err) {
        if (!cancelled) setState({ data: undefined, error: err.message || "Request failed", loading: false });
      }
    })();
    return () => { cancelled = true; };
  }, [auth, path, skip]);
  return state;
}

function Panel({ title, action, onAction, slot, children }) {
  return (
    <section className={`${styles.panel} ${slot || ""}`}>
      <div className={styles.panelHead}>
        <h3 className={styles.panelTitle}>{title}</h3>
        {action ? <button type="button" className={styles.panelLink} onClick={onAction}>{action} →</button> : null}
      </div>
      {children}
    </section>
  );
}

// Loading → skeleton; failed → a plain "unavailable" line with the reason.
function Body({ state, rows = 3, children }) {
  if (state.loading) return <SkeletonRows rows={rows} label="Loading" />;
  if (state.data === undefined) return <p className={styles.unavailable}>Unavailable right now{state.error ? ` — ${state.error}` : ""}.</p>;
  return children;
}

export default function Home({ auth, onNavigate }) {
  const mine = useApi(auth, "/api/srp/mine");
  const fleets = useApi(auth, "/api/srp/fleets");
  const pvp = useApi(auth, `/api/pvp/corpstats?window=${WEEK}`);
  const kills = useApi(auth, "/api/killboard/list?filter=all&page=0");
  const doctrines = useApi(auth, "/api/inventory/doctrines");
  const warzoneA = useApi(auth, `/api/warzone/map?wz=${HOME_WARZONES[0].key}&summary=1`);
  const warzoneB = useApi(auth, `/api/warzone/map?wz=${HOME_WARZONES[1].key}&summary=1`);
  const warzones = [warzoneA, warzoneB];
  const forum = useApi(auth, "/api/forum/topics?recent=1");

  const snapshot = useMemo(() => readDoctrineSnapshot(typeof localStorage === "undefined" ? null : localStorage), []);
  const stock = useMemo(
    () => doctrineStockSummary(doctrines.data?.entries, snapshot.contracts),
    [doctrines.data, snapshot],
  );
  const ageH = snapshotAgeHours(snapshot.at);
  const needs = useMemo(
    () => needsYou({ mine: mine.data?.summary, fleets: fleets.data?.fleets, stock: freshStock(stock, ageH) }),
    [mine.data, fleets.data, stock, ageH],
  );
  const needsLoading = mine.loading || fleets.loading || doctrines.loading;

  const go = (tab, params) => onNavigate?.(tab, params);
  const t = pvp.data?.totals;
  const prev = pvp.data?.prev;
  const act = pvp.data?.activity || [];
  const eff = efficiencyReading(t);
  const pilots = topPilotsSummary(pvp.data);
  const highlights = weekHighlights(pvp.data);
  const recentKills = latestKills(kills.data);
  const topics = latestTopics(forum.data);

  const needCount = needsCount(needs);

  return (
    <div className={styles.wrap}>
      <StatusStrip auth={auth} needCount={needsLoading ? null : needCount} />

      <div className={styles.cols}>
        <div className={styles.main}>
          {/* ── Announcements — leadership's own posts, in full, first ── */}
          <div className={styles.slotAnn}><HomeAnnouncements auth={auth} /></div>

          {/* ── Action items ─────────────────────────────────────────── */}
          <section className={`${styles.needs} ${styles.slotNeeds}`} aria-label="Action items">
            <div className={styles.needsHead}>
              <h3 className={styles.panelTitle}>Action items</h3>
            </div>
            {needs.items.length > 0 ? (
              <div className={styles.needsList}>
                {needs.items.map((it) => (
                  <button key={it.key} type="button" className={styles.needChip} onClick={() => go(it.tab, it.params)}>
                    <span className={styles.needLabel}>{it.label}</span>
                    <span>
                      {it.amount != null ? <strong className={styles.needAmt}>{fmtIsk(it.amount)} ISK </strong> : null}
                      {it.text}
                    </span>
                    <span className={styles.needGo} aria-hidden="true">→</span>
                  </button>
                ))}
                {needs.more > 0 ? <span className={styles.needMore}>+{needs.more} more</span> : null}
              </div>
            ) : needsLoading ? (
              <SkeletonRows rows={1} label="Checking your action items" />
            ) : needs.unread.length === 0 ? (
              <p className={styles.allClear}>Nothing is waiting on you.</p>
            ) : null}
            {/* A source that didn't answer is said so — with or without other
                lines — and never folded into an all-clear. */}
            {!needsLoading && needs.unread.length > 0 ? (
              <p className={styles.unavailable}>Couldn&apos;t check {needs.unread.join(" or ")} right now.</p>
            ) : null}
          </section>

          {/* ── Corp PvP ─────────────────────────────────────────────── */}
          <Panel title="Corp PvP · last 7 days" action="Killboard" onAction={() => go("killboard")} slot={styles.slotPvp}>
            <Body state={pvp} rows={4}>
              {t ? (
                <>
                  <div className={styles.pvpTop}>
                    <div className={styles.tiles}>
                      <TrendTile label="Kills" value={fmtNum(t.kills)} tone="kill" delta={periodDelta(t.kills, prev?.kills)} vs={VS} series={act.map((a) => a.kills)} />
                      <TrendTile label="Losses" value={fmtNum(t.losses)} tone="loss" delta={periodDelta(t.losses, prev?.losses, { goodWhenUp: false })} vs={VS} series={act.map((a) => a.losses)} />
                      <TrendTile label="ISK destroyed" value={fmtIsk(t.iskDestroyed)} tone={t.iskDestroyed == null ? undefined : "kill"} isk delta={periodDelta(t.iskDestroyed, prev?.iskDestroyed)} vs={VS} series={act.map((a) => a.iskDestroyed)} />
                      <TrendTile label="ISK lost" value={fmtIsk(t.iskLost)} tone={t.iskLost == null ? undefined : "loss"} isk delta={periodDelta(t.iskLost, prev?.iskLost, { goodWhenUp: false })} vs={VS} series={act.map((a) => a.iskLost)} />
                    </div>
                    {/* Graded against break-even, like the Killboard's ring —
                        green above 50%, red below, gray with no reading. */}
                    <RingGauge
                      fraction={eff.fraction}
                      value={t.efficiency == null ? "—" : `${t.efficiency.toFixed(1)}%`}
                      label="ISK efficiency"
                      sub={eff.sub}
                      color={eff.color}
                      marker={0.5}
                      markerLabel="50% — break-even"
                      size={92}
                    />
                  </div>
                  {/* When the corp fights (kept on Home by request, 0.161.0):
                      the trend tiles' mini bars already draw the week's shape. */}
                  {pvp.data.heatmap ? <ActivityHeatmap data={pvp.data.heatmap} compact /> : null}
                  <PvpChips pilotsTotal={pvp.data.pilotsTotal} pilots={pilots} highlights={highlights} go={go} />
                </>
              ) : (
                <p className={styles.unavailable}>No corp killboard figures yet.</p>
              )}
            </Body>
          </Panel>
        </div>

        <div className={styles.rail}>
          <JumpBackIn go={go} slot={styles.slotJump} />

          {/* ── Latest kills ─────────────────────────────────────────── */}
          <Panel title="Latest kills" action="Feed" onAction={() => go("killboard", { view: "feed" })} slot={styles.slotKills}>
            <Body state={kills} rows={5}>
              {recentKills?.length ? (
                <ul className={styles.killList}>
                  {recentKills.map((k) => (
                    <li key={k.killmailId}>
                      <button type="button" className={styles.killRow} data-loss={k.isLoss ? "1" : undefined} onClick={() => go("killboard", { km: k.killmailId })}>
                        {k.victim?.shipTypeId
                          ? <img className={styles.killShip} src={`${IMG}/types/${k.victim.shipTypeId}/icon?size=64`} alt="" loading="lazy" />
                          : <span className={styles.killShip} />}
                        <span className={styles.killMain}>
                          <span className={styles.killName}>{k.victim?.shipName || "—"}</span>
                          <span className={styles.killSub}>
                            {k.isLoss ? "Loss" : "Kill"} · {k.system?.name || "—"} · {timeAgo(k.time) ?? "—"}
                          </span>
                        </span>
                        <span className={styles.killValue} data-tone={k.totalValue == null ? undefined : k.isLoss ? "loss" : "kill"}>{fmtIsk(k.totalValue)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.quiet}>No killmails yet.</p>
              )}
            </Body>
          </Panel>

          {/* ── Warzones — both, stacked, each read on its own ────────── */}
          <Panel title="Warzones" action="Warzone" onAction={() => go("warzone")} slot={styles.slotWz}>
            <div className={styles.zones}>
              {HOME_WARZONES.map((z, i) => {
                const state = warzones[i];
                const wz = warzoneSummary(state.data);
                return (
                  <div key={z.key} className={styles.zone}>
                    <button type="button" className={styles.zoneName} onClick={() => go("warzone", { wz: z.key })}>
                      {wz?.label || z.label} →
                    </button>
                    <Body state={state} rows={2}>
                      {wz ? (
                        <>
                          <HoldingsBar held={wz.held} change={wz.change24h} />
                          {/* One line, not two tiles: insurgencies are usually a
                              handful, and two tiles per warzone made each block
                              as tall as the holdings it describes. */}
                          <p className={styles.zoneStats}>
                            <span data-warn={wz.contested > 0 ? "1" : undefined}><strong>{wz.contested}</strong> contested</span>
                            <span aria-hidden="true"> · </span>
                            <span><strong>{wz.insurgency}</strong> {wz.insurgency === 1 ? "insurgency system" : "insurgency systems"}</span>
                          </p>
                          {wz.stale ? <p className={styles.foot} data-warn="1">Front-line status is running behind.</p> : null}
                        </>
                      ) : (
                        <p className={styles.unavailable}>No front-line reading yet.</p>
                      )}
                    </Body>
                  </div>
                );
              })}
            </div>
          </Panel>

          {/* ── Doctrine stock ───────────────────────────────────────── */}
          <Panel title="Doctrine stock" action="Status" onAction={() => go("inventory", { sub: "status" })} slot={styles.slotStock}>
            <Body state={doctrines} rows={2}>
              {stock ? (
                stock.tracked === 0 ? (
                  <p className={styles.quiet}>No doctrine fits have a stock target.</p>
                ) : (
                  <>
                    <StockBar stock={stock} />
                    {stock.short.length > 0 ? (
                      <ul className={styles.shortList}>
                        {stock.short.slice(0, 3).map((r) => (
                          <li key={r.id ?? `${r.doctrine}|${r.name}`} className={styles.shortRow}>
                            <span className={styles.shortName}>{r.name}</span>
                            <span className={styles.shortDoc}>{r.doctrine}</span>
                            <span className={styles.shortCount} data-status={r.status}>{r.have}/{r.target}</span>
                          </li>
                        ))}
                        {stock.short.length > 3 ? <li className={styles.more}>+{stock.short.length - 3} more below target</li> : null}
                      </ul>
                    ) : (
                      <p className={styles.allClear}>Every tracked fit is at its target.</p>
                    )}
                    <p className={styles.foot} data-warn={ageH != null && ageH > 24 ? "1" : undefined}>
                      Contracts read {snapshot.at ? timeAgo(new Date(snapshot.at).toISOString()) : "earlier"} in Doctrines
                    </p>
                  </>
                )
              ) : (
                // One line, not a half-row of empty panel (0.161.0).
                <p className={styles.quiet}>
                  Open <button type="button" className={styles.inlineLink} onClick={() => go("inventory", { sub: "status" })}>Doctrines → Status</button> once to see stock here.
                </p>
              )}
            </Body>
          </Panel>

          {/* ── Forum — reply counts and unread dots ─────────────────── */}
          <Panel title="Forum" action="Open" onAction={() => go("forum")} slot={styles.slotForum}>
            <Body state={forum} rows={2}>
              {topics?.length ? (
                <ul className={styles.topicList}>
                  {topics.map((tp) => (
                    <li key={tp.id}>
                      <button type="button" className={styles.topicRow} onClick={() => go("forum", { topic: tp.id })}>
                        <span className={styles.unreadDot} data-on={tp.unread ? "1" : undefined} aria-label={tp.unread ? "Unread" : undefined} />
                        <span className={styles.topicTitle}>{tp.title}</span>
                        <span className={styles.topicMeta}>
                          {Number.isFinite(tp.replyCount) ? `${tp.replyCount} ${tp.replyCount === 1 ? "reply" : "replies"} · ` : ""}
                          {timeAgo(tp.lastPostAt) ?? "—"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.quiet}>No topics yet.</p>
              )}
            </Body>
          </Panel>
        </div>
      </div>
    </div>
  );
}

// The greeting, Tranquility and the downtime countdown (0.161.0). Reads
// /api/home/status once; the clock ticks so the countdown counts down. A
// server that didn't answer says so — never "0 pilots".
export function StatusStrip({ auth, needCount, initial }) {
  const fetched = useApi(auth, "/api/home/status", { skip: initial !== undefined });
  const status = initial !== undefined ? { data: initial, loading: false } : fetched;
  const now = useNow(30_000);
  const [hour, setHour] = useState(null);
  // Local hour after mount: the server render has no viewer timezone.
  useEffect(() => { setHour(new Date(now).getHours()); }, [now]);
  // The whole character name: EVE names aren't "first last" ("Pilot One" is
  // one name), so cutting at the first space greeted people as "No".
  const name = (auth?.eveAuth?.characterName ?? auth?.characterName ?? "").trim() || null;
  const live = status.data?.live ?? null;
  const hist = status.data?.history ?? null;
  const spark = hist ? sparkline(hist.points, hist.peak, hist.low, 120, 22) : null;
  const span = historySpanLabel(hist?.points) || "7d";

  return (
    <section className={styles.strip} aria-label="Server status">
      <span className={styles.hello}>
        {greetingFor(hour)}{name ? <>, <b>{name}</b></> : null}
        {needCount > 0 ? <> · <span className={styles.helloNeeds}>{needCount} {needCount === 1 ? "thing needs" : "things need"} you</span></> : null}
        {needCount === 0 ? <> · <span className={styles.helloClear}>you&apos;re all caught up</span></> : null}
      </span>
      <span className={styles.stripStat}>
        {status.loading ? (
          <span className={styles.stripDim}>Checking Tranquility…</span>
        ) : live ? (
          <>
            <span className={styles.dot} data-up="1" aria-hidden="true" />
            <b>Tranquility</b>&nbsp;<span className={styles.stripDim}>online</span>
            {live.vip ? <span className={styles.vip}>VIP</span> : null}
          </>
        ) : (
          <>
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.stripDim}>{status.data?.error || "Server status unavailable"}</span>
          </>
        )}
      </span>
      {live ? (
        <span className={styles.stripStat}>
          <b className={styles.mono}>{live.players.toLocaleString("en-US")}</b>&nbsp;<span className={styles.stripDim}>pilots</span>
          {spark?.segments.length ? (
            <>
              <svg className={styles.spark} width="120" height="22" viewBox="0 0 120 22" role="img"
                aria-label={`Player count, last ${span}: peak ${fmtPlayers(hist.peak?.players)}, low ${fmtPlayers(hist.low?.players)}`}>
                {spark.segments.map((pts, i) => <polyline key={i} points={pts} />)}
                {spark.peak ? <circle className={styles.sparkPeak} cx={spark.peak.x} cy={spark.peak.y} r="2.4" /> : null}
                {spark.low ? <circle className={styles.sparkLow} cx={spark.low.x} cy={spark.low.y} r="2.4" /> : null}
              </svg>
              <span className={styles.stripDim}>
                {span} peak <b className={styles.peakNum}>{fmtPlayers(hist.peak?.players)}</b> · low <b className={styles.lowNum}>{fmtPlayers(hist.low?.players)}</b>
              </span>
            </>
          ) : null}
        </span>
      ) : null}
      <span className={styles.stripStat}>
        <span className={styles.stripDim}>downtime in</span>&nbsp;<b className={styles.mono}>{fmtCountdown(msUntilDowntime(now))}</b>
      </span>
    </section>
  );
}

// The last few pages this member opened, newest first (lib/recentPages.js).
// Read after mount (localStorage), and again whenever App records a page or
// the server copy lands. Nothing to show → the panel isn't drawn.
export function JumpBackIn({ go, slot, initial }) {
  const [list, setList] = useState(() => initial ?? []);
  useEffect(() => {
    if (initial) return undefined;
    const read = () => setList(readRecent());
    read();
    window.addEventListener(RECENT_EVENT, read);
    return () => window.removeEventListener(RECENT_EVENT, read);
  }, [initial]);
  const chips = recentChips(list);
  if (!chips.length) return null;
  return (
    <section className={`${styles.panel} ${slot || ""}`} aria-label="Jump back in">
      <div className={styles.panelHead}><h3 className={styles.panelTitle}>Jump back in</h3></div>
      <div className={styles.jump}>
        {chips.map((c) => (
          <button key={c.value} type="button" className={styles.jumpChip} onClick={() => go(c.value)}>
            {c.group ? <span className={styles.jumpGroup}>{c.group}</span> : null}
            {c.label}
          </button>
        ))}
      </div>
    </section>
  );
}

// Four colored chips under the heat map (0.161.0), replacing the pilots table
// and highlight cards (both still on the Killboard's Overview). Each chip has
// its own hue, icon and label, so color is never the only cue; a chip with
// nothing to show isn't drawn.
export function PvpChips({ pilotsTotal, pilots, highlights, go }) {
  const top = pilots?.[0] ?? null;
  const kill = highlights?.kill ?? null;
  const loss = highlights?.loss ?? null;
  const chips = [];
  if (Number.isFinite(pilotsTotal) && pilotsTotal > 0) {
    chips.push({ key: "pilots", tone: "pilots", icon: "👥", label: "Pilots out", value: String(pilotsTotal), sub: pilotsTotal === 1 ? "on a killmail" : "on killmails", onClick: () => go("killboard") });
  }
  if (top) {
    chips.push({ key: "top", tone: "top", img: `${IMG}/characters/${top.characterId}/portrait?size=64`, label: "Top pilot", value: top.characterName, sub: `${fmtNum(top.kills)} kills`, onClick: () => go("killboard", { pilot: top.characterId, alts: top.altCount > 0 ? 1 : null }) });
  }
  if (kill) {
    chips.push({ key: "kill", tone: "kill", img: kill.victimShipTypeId ? `${IMG}/types/${kill.victimShipTypeId}/icon?size=64` : null, label: "Biggest kill", value: kill.victimShipName || "—", sub: fmtIsk(kill.iskValue), onClick: () => go("killboard", { km: kill.killId }) });
  }
  if (loss) {
    chips.push({ key: "loss", tone: "loss", img: loss.victimShipTypeId ? `${IMG}/types/${loss.victimShipTypeId}/icon?size=64` : null, label: "Worst loss", value: loss.victimShipName || "—", sub: fmtIsk(loss.iskValue), onClick: () => go("killboard", { km: loss.killId }) });
  }
  if (!chips.length) return null;
  return (
    <div className={styles.chips}>
      {chips.map((c) => (
        <button key={c.key} type="button" className={styles.chip} data-tone={c.tone} onClick={c.onClick}>
          {c.img
            ? <img className={styles.chipImg} data-round={c.key === "top" ? "1" : undefined} src={c.img} alt="" loading="lazy" />
            : <span className={styles.chipIcon} aria-hidden="true">{c.icon || "•"}</span>}
          <span className={styles.chipText}>
            <span className={styles.chipLabel}>{c.label}</span>
            <span className={styles.chipValue}>{c.value}</span>
            <span className={styles.chipSub}>{c.sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// In stock / low / nothing up, as one segmented bar with its own legend. The
// three states use the app's status colors (--sell / --warning / --danger),
// and each segment is also named with its count, so color is never the only
// carrier.
function StockBar({ stock }) {
  const parts = [
    { key: "in_stock", label: "At target", n: stock.inStock },
    { key: "low", label: "Low", n: stock.low },
    { key: "needed", label: "None up", n: stock.needed },
  ];
  return (
    <div>
      <div className={styles.segBar} role="img" aria-label={parts.map((p) => `${p.label}: ${p.n}`).join(", ")}>
        {parts.filter((p) => p.n > 0).map((p) => (
          <span key={p.key} className={styles.seg} data-status={p.key} style={{ flexGrow: p.n }} />
        ))}
      </div>
      <div className={styles.legend}>
        {parts.map((p) => (
          <span key={p.key} className={styles.legendItem}>
            <span className={styles.swatch} data-status={p.key} />
            {p.label} <strong>{p.n}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

// Systems held by each side: one bar split in two, each end labeled with the
// side's name and count, both in the faction's color (Amarr gold, Minmatar
// burnt orange, Caldari light blue, Gallente green — Home.module.css). The
// labels and position still carry identity, so color is never the only cue.
// `change` (0.161.0) puts "+3 systems · 24h" on the side that gained ground,
// in its color; no baseline → no note at all.
function HoldingsBar({ held, change }) {
  const [a, b] = held;
  if (!a || !b) return null;
  const gain = (f) => (change?.known && change.gainer === f.factionId && change.net > 0
    ? <span className={styles.gain} data-fac={f.fac}>+{change.net} {change.net === 1 ? "system" : "systems"} · 24h</span>
    : null);
  return (
    <div className={styles.hold}>
      <div className={styles.holdLabels}>
        <span data-fac={a.fac}><strong>{a.count}</strong> {a.name}{gain(a)}</span>
        <span data-fac={b.fac}>{gain(b)}{b.name} <strong>{b.count}</strong></span>
      </div>
      <div className={styles.segBar} role="img" aria-label={`${a.name} holds ${a.count} systems, ${b.name} holds ${b.count}`}>
        {a.count > 0 ? <span className={styles.seg} data-fac={a.fac} style={{ flexGrow: a.count }} /> : null}
        {b.count > 0 ? <span className={styles.seg} data-fac={b.fac} style={{ flexGrow: b.count }} /> : null}
      </div>
      {change?.known && !change.gainer ? (
        <p className={styles.holdNote}>
          {change.flips === 0 ? "No systems changed hands in 24h" : `${change.flips} systems traded hands evenly in 24h`}
        </p>
      ) : null}
    </div>
  );
}
