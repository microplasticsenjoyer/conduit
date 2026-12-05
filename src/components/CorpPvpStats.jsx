import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import TrendTile from "./TrendTile.jsx";
import styles from "./CorpPvpStats.module.css";
import { PageActions } from "./PageHeader.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import InfoTip from "./InfoTip.jsx";
import ActivityChart from "./ActivityChart.jsx";
import ActivityHeatmap from "./ActivityHeatmap.jsx";
import KillShowcase from "./KillShowcase.jsx";
import RingGauge from "./RingGauge.jsx";
import GangCompare from "./GangCompare.jsx";
import Butterfly from "./Butterfly.jsx";
import RegionMap from "./RegionMap.jsx";
import { timeAgo, fmtIsk } from "../lib/format.js";
import { KB_WINDOWS, KB_ALL_WINDOW, clampKbWindow, windowLong, periodDelta, iskEfficiency, sortPilots, efficiencyReading } from "./killboardLogic.js";

// TrendTile moved to its own module (Home uses it too); re-exported for the
// render tests that import it from here.
export { TrendTile };

// Corp PvP overview — the corp's own performance over a selectable window,
// from /api/pvp/corpstats (corp-gated, cache-first, reads the in-house killmail
// store). Rendered as the Overview view inside the Killboard tab. Killboard
// owns the URL, so the window arrives as a prop and changes go back up through
// `onWindow` — which is what makes a 30-day view shareable and reloadable.

const IMG = "https://images.evetech.net";
const portrait = (id, s = 64) => `${IMG}/characters/${id}/portrait?size=${s}`;

export default function CorpPvpStats({ auth, window: winProp, onWindow, onPilot, onKill, onShipClass, onSolo, onSystem, onLookup, onNavigate }) {
  const win = clampKbWindow(winProp);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Latest-request-wins: flipping 7d → 30d → 7d quickly used to let the slow
  // 30d answer land last and overwrite the 7d view it no longer matched.
  const seq = useRef(0);
  const load = useCallback(async (w, refresh) => {
    const mine = ++seq.current;
    setBusy(true); setError(null);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/pvp/corpstats?window=${w}${refresh ? "&refresh=1" : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (mine !== seq.current) return;
      if (!r.ok) throw new Error(j.error || "Request failed");
      setData(j);
    } catch (e) {
      if (mine === seq.current) setError(e.message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [auth]);

  useEffect(() => { load(win, false); }, [win, load]);

  // The payload on screen may still be the previous window's while the new one
  // loads; never label it with the window it isn't.
  const shown = data && data.window === win ? data : null;
  const t = shown?.totals;
  const prev = shown?.prev;
  const act = shown?.activity || [];
  const vs = win === KB_ALL_WINDOW ? null : `vs previous ${windowLong(win)}`;

  return (
    <div className={styles.wrap}>
      <PageActions>
        <div className={styles.controls}>
          <div className={styles.windows} role="group" aria-label="Time window">
            {KB_WINDOWS.map((w) => (
              <button
                key={w.v}
                type="button"
                className={w.v === win ? styles.windowOn : styles.window}
                aria-pressed={w.v === win}
                onClick={() => onWindow?.(w.v)}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button className={styles.btn} type="button" disabled={busy} onClick={() => load(win, true)}>
            {busy ? "Loading…" : "↻ Refresh"}
          </button>
          {shown?.cachedAt && <span className={styles.stamp}>updated {timeAgo(shown.cachedAt)}</span>}
        </div>
      </PageActions>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && !shown && <SkeletonRows rows={8} label="Loading corp killboard" />}
      {shown?.truncated && (
        <p className={styles.note}>This window holds more killmails than one read covers — figures are for the most recent 15,000.</p>
      )}

      {t && (
        <>
          <div className={styles.statGrid}>
            <TrendTile label="Kills" value={fmtNum(t.kills)} tone="kill" delta={periodDelta(t.kills, prev?.kills)} vs={vs} series={act.map((a) => a.kills)} />
            <TrendTile label="Losses" value={fmtNum(t.losses)} tone="loss" delta={periodDelta(t.losses, prev?.losses, { goodWhenUp: false })} vs={vs} series={act.map((a) => a.losses)} />
            <TrendTile label="ISK destroyed" value={t.iskDestroyed == null ? "—" : fmtIsk(t.iskDestroyed)} tone="kill" isk delta={periodDelta(t.iskDestroyed, prev?.iskDestroyed)} vs={vs} series={act.map((a) => a.iskDestroyed)} />
            <TrendTile label="ISK lost" value={t.iskLost == null ? "—" : fmtIsk(t.iskLost)} tone="loss" isk delta={periodDelta(t.iskLost, prev?.iskLost, { goodWhenUp: false })} vs={vs} series={act.map((a) => a.iskLost)} />
          </div>

          <div className={styles.gauges}>
            {/* Graded against break-even: above the 50% tick we destroy more
                than we lose, below it we don't. With nothing on either side
                there is no reading, so no color either. */}
            <RingGauge
              fraction={(t.efficiency || 0) / 100}
              value={t.efficiency == null ? "—" : `${t.efficiency.toFixed(1)}%`}
              label="ISK efficiency"
              sub={efficiencyReading(t).sub}
              color={efficiencyReading(t).color}
              marker={0.5}
              markerLabel="50% — break-even"
            />
            {/* Average bodies on grid: how many of us turn up on a kill, versus
                how many of them turn up on a loss. Two labeled bars rather
                than a ring — see GangCompare.jsx for why. */}
            <GangCompare ours={t.avgGangOurs} theirs={t.avgGangTheirs} />
            <RingGauge
              fraction={t.kills ? t.soloKills / t.kills : 0}
              value={t.kills ? `${Math.round((t.soloKills / t.kills) * 100)}%` : "—"}
              label="Solo kills"
              sub={`${fmtNum(t.soloKills)} solo · ${fmtNum(Math.max(0, t.kills - t.soloKills))} gang`}
              color="var(--accent)"
              onClick={t.soloKills ? onSolo : undefined}
              actionLabel="Show solo kills"
            />
            <PodGauges pods={shown.pods} />
          </div>

          {(shown.topKills?.length > 0 || shown.topLosses?.length > 0 || shown.topLoss) && (
            <KillShowcase kills={shown.topKills} losses={shown.topLosses} loss={shown.topLoss} onKill={onKill} />
          )}

          {(act.length > 1 || shown.heatmap) && (
            <div className={styles.activityRow}>
              {act.length > 1 && <ActivityChart data={act} />}
              {shown.heatmap && <ActivityHeatmap data={shown.heatmap} />}
            </div>
          )}

          <div className={styles.panel}>
            <PilotBoard pilots={shown.topPilots} total={shown.pilotsTotal} win={win} onPilot={onPilot} />
          </div>

          <div className={styles.cols2}>
            <div className={styles.panel}>
              <Butterfly
                title="Hulls killed vs. lost"
                info="Victim hull class on each killmail: what we lost on the left, what we killed on the right, on one scale. Click a bar to open those killmails in the Feed."
                left={shown.shipsLost}
                right={shown.shipsKilled}
                leftLabel="we lost"
                rightLabel="we killed"
                leftTone="loss"
                rightTone="sell"
                onLeft={onShipClass ? (c) => onShipClass(c, "losses") : undefined}
                onRight={onShipClass ? (c) => onShipClass(c, "kills") : undefined}
                leftAction="show in Feed"
                rightAction="show in Feed"
              />
            </div>
            {(shown.shipsFlown?.length > 0 || shown.killedBy?.length > 0) && (
              <div className={styles.panel}>
                <Butterfly
                  title="What we fly vs. what kills us"
                  info="Left: our hulls on our kill mails, counted per pilot. Right: hostile hulls on our loss mails, counted once per mail — a twelve-cruiser blob is one cruiser, not twelve. Players only."
                  left={shown.shipsFlown}
                  right={shown.killedBy}
                  leftLabel="we fly"
                  rightLabel="kills us"
                  leftTone="ours"
                  rightTone="theirs"
                />
              </div>
            )}
          </div>

          <div className={styles.cols2}>
            <WhereWeFight regions={shown.regions} base={shown.regionBase} secClasses={shown.secClasses} onNavigate={onNavigate} />
            <TopSystems systems={shown.topSystems} onSystem={onSystem} />
          </div>

          <div className={styles.cols2}>
            <HullPerformance rows={shown.hullPerformance} />
            <Matchups killed={shown.killedGroups} hostiles={shown.hostileGroups} onLookup={onLookup} />
          </div>
        </>
      )}
    </div>
  );
}

// Pod follow-through, both directions, as two more rings in the gauge row —
// each a share of one whole (pods caught out of ship kills; times podded out of
// ship losses), which is what a ring can say. Capsules are excluded from the
// denominators, so "podded 8 of 15" can't count the pods as opportunities.
export function PodGauges({ pods }) {
  if (!pods || (!pods.shipKills && !pods.shipLosses)) return null;
  const pct = (v) => (v == null ? "—" : `${Math.round(v * 100)}%`);
  return (
    <>
      <RingGauge
        fraction={pods.killedRate || 0}
        value={pct(pods.killedRate)}
        label="Pods caught"
        sub={`${fmtNum(pods.killed)} of ${fmtNum(pods.shipKills)} ship kills`}
        color="var(--sell)"
      />
      <RingGauge
        fraction={pods.lostRate || 0}
        value={pct(pods.lostRate)}
        label="Got podded"
        sub={`${fmtNum(pods.lost)} of ${fmtNum(pods.shipLosses)} ship losses`}
        color="var(--danger)"
      />
    </>
  );
}

const PILOT_COLS = [
  { key: "kills", label: "Kills" },
  { key: "losses", label: "Losses" },
  { key: "iskDestroyed", label: "ISK destroyed" },
  { key: "iskLost", label: "ISK lost", hideSm: true },
  { key: "efficiency", label: "Efficiency", short: "Eff.", info: "ISK destroyed ÷ (ISK destroyed + ISK lost). Every pilot on a kill is credited its full value, so these don't add up to the corp total." },
];

// The leaderboard: sortable, portraits, every column centered under its header
// (the app's table convention), and an efficiency bar against the 50% mark.
// Final blows are deliberately not a column here — nobody ranks pilots by them;
// the kill mail itself marks who landed the last hit.
export function PilotBoard({ pilots, total, win, onPilot }) {
  // The server sends the top N by kills. When that is a cut, say so: re-sorting
  // these rows by losses ranks the top killers by losses, not the whole corp.
  const cut = Number.isFinite(total) && total > (pilots?.length || 0);
  const [sort, setSort] = useState({ key: "kills", dir: "desc" });
  const rows = useMemo(() => sortPilots(pilots, sort.key, sort.dir), [pilots, sort]);
  const flip = (key) => setSort((s) => (s.key === key
    ? { key, dir: s.dir === "desc" ? "asc" : "desc" }
    : { key, dir: key === "characterName" ? "asc" : "desc" }));

  return (
    <>
      <div className={styles.colHead}>
        Top pilots <span className={styles.dim}>· alts folded into mains{cut ? ` · top ${pilots.length} of ${total} by kills` : ""}</span>
        {cut && <InfoTip align="right">Only the {pilots.length} pilots with the most kills are listed. Sorting by another column reorders these {pilots.length} — a pilot outside them isn&apos;t shown.</InfoTip>}
      </div>
      {!pilots?.length ? (
        <p className={styles.dim}>No attributable pilots in this window.</p>
      ) : (
        <div className={styles.tableScroll}>
          <table className={`${styles.table} dataTable`}>
            <thead>
              <tr>
                <th className={styles.rankCol} scope="col">#</th>
                <SortTh className={styles.pilotCol} onClick={() => flip("characterName")} active={sort.key === "characterName"} dir={sort.dir}>
                  Pilot<span className={styles.sortMark} aria-hidden="true">{sort.key === "characterName" ? (sort.dir === "desc" ? "▾" : "▴") : ""}</span>
                </SortTh>
                {PILOT_COLS.map((c) => (
                  <SortTh key={c.key} className={`${styles.numCol} ${c.hideSm ? styles.hideSm : ""}`} onClick={() => flip(c.key)} active={sort.key === c.key} dir={sort.dir} info={c.info} infoAlign="right">
                    {c.short ? <><span className={styles.full}>{c.label}</span><span className={styles.short}>{c.short}</span></> : c.label}<span className={styles.sortMark} aria-hidden="true">{sort.key === c.key ? (sort.dir === "desc" ? "▾" : "▴") : ""}</span>
                  </SortTh>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => {
                const eff = iskEfficiency(p.iskDestroyed, p.iskLost);
                return (
                  <tr key={p.characterId}>
                    <td className={styles.rankCol}>{i + 1}</td>
                    <td className={styles.pilotCol}>
                      <span className={styles.pilotCell}>
                        <img className={styles.portrait} src={portrait(p.characterId)} alt="" loading="lazy" />
                        {onPilot ? (
                          <button type="button" className={styles.charLinkBtn} onClick={() => onPilot(p.characterId, win, p.altCount > 0)}>
                            {p.characterName}
                          </button>
                        ) : (
                          <a className={styles.charLink} href={`https://zkillboard.com/character/${p.characterId}/`} target="_blank" rel="noopener noreferrer">
                            {p.characterName}
                          </a>
                        )}
                        {p.altCount > 0 && <span className={styles.altBadge} title={p.altNames?.join(", ")}>+{p.altCount}</span>}
                      </span>
                    </td>
                    <td className={styles.numCol}>{p.kills}</td>
                    <td className={styles.numCol}>{p.losses}</td>
                    <td className={`${styles.numCol} ${p.iskDestroyed ? styles.iskDestroyedCell : ""}`}>{p.iskDestroyed ? fmtIsk(p.iskDestroyed) : "—"}</td>
                    <td className={`${styles.numCol} ${styles.hideSm} ${p.iskLost ? styles.iskLostCell : ""}`}>{p.iskLost ? fmtIsk(p.iskLost) : "—"}</td>
                    <td className={styles.numCol}><EffBar value={eff} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ISK efficiency as a bar against the 50% break-even tick, with the figure
// beside it. Null (nothing on either side) is a dash, never an empty 0% bar.
export function EffBar({ value }) {
  if (value == null) return <span className={styles.dim}>—</span>;
  return (
    <span className={styles.eff}>
      <span className={styles.effTrack}>
        <span className={`${styles.effFill} ${value >= 50 ? styles.effGood : styles.effBad}`} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
        <span className={styles.effTick} />
      </span>
      <span className={styles.effNum}>{Math.round(value)}%</span>
    </span>
  );
}

// Does this hull pay for itself? What we destroyed while flying a class, against
// what that class costs us. Capsules are reported under the table rather than
// in it: nobody chooses to fly a pod, and its near-zero efficiency was the
// first thing the eye landed on.
export function HullPerformance({ rows }) {
  const all = (rows || []).filter((r) => r.flown > 0 || r.lost > 0);
  if (all.length === 0) return null;
  const list = all.filter((r) => r.className !== "Capsule");
  const pod = all.find((r) => r.className === "Capsule");
  return (
    <div className={styles.panel}>
      <div className={styles.colHead}>
        Hull performance <span className={styles.dim}>· does it pay?</span>
        <InfoTip align="right">
          ISK destroyed is credited once per kill mail to each hull class we had on grid, so a
          three-frigate gang doesn&apos;t book the same kill three times. Efficiency is that against
          what the class cost us; a hull only ever flown, or only ever lost, has none.
        </InfoTip>
      </div>
      {list.length > 0 && (
        <div className={`${styles.tableScroll} ${styles.hullFit}`}>
          <table className={`${styles.table} dataTable`}>
            <thead>
              <tr>
                <th className={styles.pilotCol} scope="col">Hull</th>
                <th className={styles.numCol} scope="col">Flown</th>
                <th className={styles.numCol} scope="col">Destroyed</th>
                <th className={styles.numCol} scope="col">Lost</th>
                <th className={styles.numCol} scope="col">ISK lost</th>
                <th className={styles.numCol} scope="col"><span className={styles.full}>Efficiency</span><span className={styles.short}>Eff.</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.className}>
                  <td className={`${styles.pilotCol} ${styles.hullName}`}>{r.className}</td>
                  <td className={styles.numCol}>{r.flown || "—"}</td>
                  <td className={`${styles.numCol} ${r.iskDestroyed ? styles.iskDestroyedCell : ""}`}>{r.iskDestroyed ? fmtIsk(r.iskDestroyed) : "—"}</td>
                  <td className={styles.numCol}>{r.lost || "—"}</td>
                  <td className={`${styles.numCol} ${r.iskLost ? styles.iskLostCell : ""}`}>{r.iskLost ? fmtIsk(r.iskLost) : "—"}</td>
                  <td className={styles.numCol}><EffBar value={r.efficiency} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pod && pod.lost > 0 && (
        <p className={styles.caption}>Not in the table: {fmtNum(pod.lost)} capsule{pod.lost === 1 ? "" : "s"} lost, {fmtIsk(pod.iskLost)} (mostly implants).</p>
      )}
    </div>
  );
}

const SEC_LABEL = { high: "High", low: "Low", null: "Null", wh: "W-space", unknown: "?" };

// Where the corp fights: the space-type split as one stacked bar, then the
// region map. Names, regions and positions all come from the bundled SDE
// server-side, so this panel costs no extra call.
function WhereWeFight({ regions, base, secClasses, onNavigate }) {
  const sec = (secClasses || []).filter((c) => c.kills + c.losses > 0);
  const secTotal = sec.reduce((a, c) => a + c.kills + c.losses, 0) || 1;
  if (sec.length === 0 && !(regions?.length > 0)) return null;
  return (
    <div className={styles.panel}>
      <div className={styles.colHead}>Where we fight <span className={styles.dim}>· by region</span></div>
      {sec.length > 0 && (
        <>
          <div className={styles.secBar}>
            {sec.map((c) => {
              const pct = ((c.kills + c.losses) / secTotal) * 100;
              const label = SEC_LABEL[c.secClass] || c.secClass;
              return (
                <span
                  key={c.secClass}
                  className={`${styles.secSeg} ${styles[`sec_${c.secClass}`] || ""}`}
                  style={{ width: `${pct}%` }}
                  title={`${label}: ${c.kills + c.losses} engagements (${Math.round(pct)}%)`}
                >
                  {/* A sliver can't hold its own name — the legend below and the
                      tooltip carry it instead of rendering "W-spa…". */}
                  {pct >= 14 && <span className={styles.secLabel}>{label}</span>}
                </span>
              );
            })}
          </div>
          <div className={styles.secLegend}>
            {sec.map((c) => (
              <span key={c.secClass} className={styles.secKey}>
                <span className={`${styles.secDot} ${styles[`sec_${c.secClass}`] || ""}`} />
                {SEC_LABEL[c.secClass] || c.secClass}
                <span className={styles.dim}>{Math.round(((c.kills + c.losses) / secTotal) * 100)}%</span>
              </span>
            ))}
          </div>
        </>
      )}
      <RegionMap regions={regions} base={base} onRegion={onNavigate ? (name) => onNavigate("map", { reg: name }) : undefined} />
    </div>
  );
}

// The systems we fight in most, kills over losses on one scale. Each row opens
// the Feed filtered to that system.
function TopSystems({ systems, onSystem }) {
  const rows = systems || [];
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.kills, r.losses)));
  return (
    <div className={styles.panel}>
      <div className={styles.colHead}>Top systems <span className={styles.dim}>· kills over losses · click for the Feed</span></div>
      <ul className={styles.classList}>
        {rows.map((r) => {
          const name = r.systemName || `System ${r.systemId}`;
          const Tag = onSystem ? "button" : "div";
          const props = onSystem ? { type: "button", onClick: () => onSystem({ id: r.systemId, name }), title: `Show ${name} killmails in the Feed` } : {};
          return (
            <li key={r.systemId}>
              <Tag {...props} className={`${styles.geoRow} ${onSystem ? styles.rowBtn : ""}`}>
                <span className={styles.geoName}>
                  {name}
                  {r.region && <span className={styles.geoRegion}>{r.region}</span>}
                </span>
                <span className={styles.geoBars}>
                  <span className={styles.classBarWrap}><span className={`${styles.classBar} ${styles.barSell}`} style={{ width: `${(r.kills / max) * 100}%` }} /></span>
                  <span className={styles.classBarWrap}><span className={`${styles.classBar} ${styles.barLoss}`} style={{ width: `${(r.losses / max) * 100}%` }} /></span>
                </span>
                <span className={styles.geoCount} title={`${r.kills} killed · ${r.losses} lost`}>
                  <span><span className={`${styles.dot} ${styles.barSell}`} />{r.kills}</span>
                  <span><span className={`${styles.dot} ${styles.barLoss}`} />{r.losses}</span>
                </span>
              </Tag>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// Who we kill, and who kills us — by alliance, or by corporation for a corp
// that isn't in one (marked "corp", so a row is never mistaken for an
// alliance). Hostiles are deduped per killmail, so a 50-pilot blob counts
// once — otherwise this just ranks the biggest fleet.
function Matchups({ killed, hostiles, onLookup }) {
  const top = killed || [];
  const hos = hostiles || [];
  if (top.length === 0 && hos.length === 0) return null;
  return (
    <div className={styles.panel}>
      <div className={styles.colHead}>
        Matchups <span className={styles.dim}>· who we fight</span>
        <InfoTip align="right">
          By alliance; a corporation is listed on its own only when it isn&apos;t in an alliance (marked &ldquo;corp&rdquo;).
          Counted per killmail, so a fleet counts once, not once per pilot. Each row opens that group in the Lookup.
        </InfoTip>
      </div>
      <div className={styles.matchGrid}>
        <EntityList title="We kill most" tone="sell" rows={top} onLookup={onLookup} />
        <EntityList title="Kill us most" tone="loss" rows={hos} onLookup={onLookup} />
      </div>
    </div>
  );
}

// A row opens the group in the Lookup view when `onLookup` is given, and on
// zKillboard otherwise.
export function EntityList({ title, tone, rows, onLookup }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const barClass = tone === "loss" ? styles.barLoss : styles.barSell;
  return (
    <div className={styles.entityCol}>
      <div className={styles.entityHead}>{title}</div>
      {rows.length === 0 ? (
        <p className={styles.dim}>Nothing in the window.</p>
      ) : (
        <ul className={styles.classList}>
          {rows.map((r) => {
            const isCorp = r.kind === "corporation";
            const path = isCorp ? "corporation" : "alliance";
            const name = r.name || `${isCorp ? "Corporation" : "Alliance"} ${r.id}`;
            const body = (
              <>
                <img className={styles.logo} src={`${IMG}/${path}s/${r.id}/logo?size=64`} alt="" loading="lazy" />
                <span className={styles.entityBody}>
                  {/* The whole name, wrapped — a truncated name is a guess. */}
                  <span className={styles.entityName}>
                    {name}
                    {isCorp && <span className={styles.corpTag}>corp</span>}
                  </span>
                  <span className={styles.classBarWrap}>
                    <span className={`${styles.classBar} ${barClass}`} style={{ width: `${(r.count / max) * 100}%` }} />
                  </span>
                </span>
                <span className={styles.classCount}>{r.count}</span>
              </>
            );
            return (
              <li key={`${path}-${r.id}`}>
                {onLookup ? (
                  <button type="button" className={`${styles.entityRow} ${styles.entityRowBtn}`} onClick={() => onLookup({ kind: path, id: r.id })} title={`Look up ${name}`}>{body}</button>
                ) : (
                  <a className={styles.entityRow} href={`https://zkillboard.com/${path}/${r.id}/`} target="_blank" rel="noopener noreferrer" title={`${name} on zKillboard`}>{body}</a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const fmtNum = (n) => (n == null ? "—" : Number(n).toLocaleString());
