import React, { useState, useEffect, useRef } from "react";
import styles from "./KillLookup.module.css";
import StatTile from "./StatTile.jsx";
import InfoTip from "./InfoTip.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import ActivityHeatmap from "./ActivityHeatmap.jsx";
import Butterfly from "./Butterfly.jsx";
import { timeAgo, fmtIsk, fmtDate } from "../lib/format.js";
import { secColor, fmtSec } from "./hunterLogic.js";
import {
  KIND_LABEL, MIN_NAME, cleanName, entityImage, entityName, sampleLine, daysAgoText, gangText,
  mailUrl, outsideUrl, lookupNotice, spaceSplit, refreshWaitMs, waitText,
  trendSentence, recentAreaText, fitShare, RACK_LABEL, rightNow, withUsLines, oursText, efficiencyText, efficiencyNote,
} from "./killLookupLogic.js";

// Killboard → Lookup: intel on ANY pilot, corporation or alliance — what they
// fly, who they fly with, when and where — from their 200 most recent
// killmails. Unlike the rest of the tab this is not our own board: the mails
// are fetched on demand from a public killboard and only the summary is kept
// (see functions/api/killboard/lookup.js). The page says how much it is
// looking at and where it came from, because a sample must not read as a
// full history.

const IMG = "https://images.evetech.net";
const GANG_ROWS = 4;
const itemIcon = (id, s = 64) => `${IMG}/types/${id}/icon?size=${s}`;

export default function KillLookup({ api, ent, onEnt, onKill }) {
  return (
    <div className={styles.page}>
      <LookupSearch api={api} onPick={onEnt} />
      {ent
        ? <LookupEntity key={`${ent.kind}:${ent.id}`} api={api} ent={ent} onEnt={onEnt} onKill={onKill} />
        : (
          <p className={styles.intro}>
            Type a pilot, corporation or alliance name <b>exactly as it is spelled in game</b> to see what they have been
            flying, who they fly with, and when and where they fight — from their 200 most recent killmails.
          </p>
        )}
    </div>
  );
}

/* ── Search ───────────────────────────────────────────────────────────────── */
export function LookupSearch({ api, onPick, initial = "" }) {
  const [q, setQ] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null); // { matches } | { error }
  const seq = useRef(0);

  const name = cleanName(q);
  const submit = async (e) => {
    e.preventDefault();
    if (name.length < MIN_NAME || busy) return;
    const mine = ++seq.current;
    setBusy(true); setRes(null);
    try {
      const j = await api(`/lookup?q=${encodeURIComponent(name)}`);
      if (mine !== seq.current) return;
      if (j.matches?.length === 1) { setQ(""); onPick(j.matches[0]); }
      else setRes({ matches: j.matches || [], q: name });
    } catch (err) {
      if (mine === seq.current) setRes({ error: err.message });
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  };

  return (
    <div>
      <form className={styles.searchForm} onSubmit={submit} role="search">
        <input
          className={styles.searchInput}
          type="search"
          value={q}
          placeholder="Exact pilot, corporation or alliance name…"
          aria-label="Look up a pilot, corporation or alliance by exact name"
          onChange={(e) => { setQ(e.target.value); setRes(null); }}
        />
        <button type="submit" className={styles.searchBtn} disabled={busy || name.length < MIN_NAME}>
          {busy ? "Looking…" : "Look up"}
        </button>
        <InfoTip align="right">
          EVE only matches whole names, so type it exactly — copying it from Local or a Show Info window is easiest.
          Capital letters don&apos;t matter.
        </InfoTip>
      </form>
      {res?.error && <div className={styles.error}>⚠ {res.error}</div>}
      {res?.matches?.length === 0 && (
        <p className={styles.note}>
          Nobody is called exactly &ldquo;{res.q}&rdquo;. EVE matches whole names only — check the spelling, spaces and punctuation.
        </p>
      )}
      {res?.matches?.length > 1 && (
        <div className={styles.matches}>
          <span className={styles.dim}>More than one thing has that name:</span>
          {res.matches.map((m) => (
            <button key={`${m.kind}:${m.id}`} type="button" className={styles.matchBtn} onClick={() => { setQ(""); setRes(null); onPick(m); }}>
              <img className={styles.matchImg} src={entityImage(m.kind, m.id, 64)} alt="" loading="lazy" />
              <span>{m.name}</span>
              <span className={styles.kindTag}>{KIND_LABEL[m.kind]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── One entity ───────────────────────────────────────────────────────────── */
function LookupEntity({ api, ent, onEnt, onKill }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);
  const seq = useRef(0);

  const load = (refresh) => {
    const mine = ++seq.current;
    setBusy(true); setError(null);
    api(`/lookup?kind=${ent.kind}&id=${ent.id}${refresh ? "&refresh=1" : ""}`)
      .then((j) => { if (mine === seq.current) setData(j); })
      .catch((e) => { if (mine === seq.current) setError(e.message); })
      .finally(() => { if (mine === seq.current) setBusy(false); });
  };
  // Keyed on the entity by the parent, so this runs once per entity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); return () => { seq.current++; }; }, []);

  if (error && !data) {
    return (
      <div className={styles.error}>
        ⚠ {error} <button type="button" className={styles.retryBtn} onClick={() => load(false)}>↻ Try again</button>
      </div>
    );
  }
  if (!data) return <SkeletonRows rows={8} label="Looking up killmails" />;
  return <LookupPage data={data} onEnt={onEnt} onKill={onKill} onRefresh={() => load(true)} busy={busy} error={error} />;
}

// The page for one looked-up entity. Presentational, so the render test can
// mount it with a payload.
export function LookupPage({ data, onEnt, onKill, onRefresh, busy = false, error = null }) {
  const notice = lookupNotice(data);
  // The Refresh button waits out the hour the sources cache for; re-render
  // when the wait ends so it comes back on its own.
  const [, tick] = useState(0);
  const wait = refreshWaitMs(data);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => tick((n) => n + 1), Math.min(wait, 60000) + 250);
    return () => clearTimeout(timer);
  });
  const kind = data.kind;
  const name = entityName(data, kind);
  const head = (
    <header className={styles.head}>
      <img className={kind === "character" ? styles.portrait : styles.logo} src={entityImage(kind, data.id, 128)} alt="" />
      <div className={styles.headMain}>
        <div className={styles.name}>
          {name}
          {data.ticker && <span className={styles.ticker}>{`[${data.ticker}]`}</span>}
          <span className={styles.kindTag}>{KIND_LABEL[kind]}</span>
          {oursText(data.us) && <span className={styles.usTag}>Us</span>}
        </div>
        <div className={styles.affil}>
          {data.corporation && <EntLink e={{ kind: "corporation", ...data.corporation }} onEnt={onEnt} />}
          {data.corporation && data.alliance && <span className={styles.dim}> · </span>}
          {data.alliance && <EntLink e={{ kind: "alliance", ...data.alliance }} onEnt={onEnt} />}
          {data.memberCount != null && <span className={styles.dim}>{` · ${data.memberCount.toLocaleString()} members`}</span>}
          {data.securityStatus != null && <span className={styles.dim}> · sec status {data.securityStatus.toFixed(1)}</span>}
        </div>
        {!data.degraded && <RightNow now={rightNow(data.recent)} label={data.ownDataOnly ? "Last fought us" : "Last seen"} />}
        <a className={styles.out} href={outsideUrl(kind, data.id)} target="_blank" rel="noopener noreferrer">Full history on zKillboard ↗</a>
      </div>
      {onRefresh && !data.degraded && (
        <span className={styles.refreshWrap}>
          <button type="button" className={styles.refreshBtn} onClick={onRefresh} disabled={busy || wait > 0}>
            {busy ? "Refreshing…" : wait > 0 ? `↻ Refresh in ${waitText(wait)}` : "↻ Refresh"}
          </button>
          {wait > 0 && (
            <InfoTip align="right">
              The killboards we read only update this feed once an hour, so asking again sooner would return the same killmails.
            </InfoTip>
          )}
        </span>
      )}
    </header>
  );

  if (data.degraded) {
    return (
      <div className={styles.entity}>
        {head}
        <div className={styles.notice} role="status">{notice.text}</div>
        <WithUs withUs={data.withUs} us={data.us} onKill={onKill} />
        {onRefresh && <button type="button" className={styles.retryBtn} onClick={onRefresh} disabled={busy}>{busy ? "Trying…" : "↻ Try again"}</button>}
      </div>
    );
  }

  const t = data.totals;
  const line = sampleLine(data.sample);
  const quiet = !data.sample?.count;
  const split = spaceSplit(data.space);
  const fetched = data.cachedAt || data.fetchedAt;
  // A stale copy's "last 7 days" ended when it was read: say when.
  const area = recentAreaText(data.recentArea, data.regions, 3, data.stale && data.fetchedAt ? fmtDate(data.fetchedAt) : null);

  return (
    <div className={styles.entity}>
      {head}
      {error && <div className={styles.error}>⚠ Couldn&apos;t refresh: {error}</div>}
      {notice && <div className={styles.notice} role="status">{notice.text}</div>}

      <p className={styles.sampleLine}>
        {quiet ? "No killmails on record for this one." : line}{" "}
        <span className={styles.dim}>
          From {data.sourceLabel}{fetched ? `, read ${timeAgo(fetched)}` : ""}.
        </span>
        {!quiet && (
          <InfoTip>
            Everything below describes these killmails only — the most recent {data.sample.count}, kills and losses together —
            not this {KIND_LABEL[kind].toLowerCase()}&apos;s whole history.
          </InfoTip>
        )}
      </p>

      {data.flags?.length > 0 && (
        <ul className={styles.flags} aria-label="What stands out">
          {data.flags.map((f) => (
            <li key={f.key} className={styles.flag} data-tone={f.tone || "quiet"}>
              <span className={styles.flagLabel}>{f.label}</span>
              {f.detail && <span className={styles.flagDetail}>{f.detail}</span>}
            </li>
          ))}
        </ul>
      )}

      <WithUs withUs={data.withUs} us={data.us} onKill={onKill} />

      {!quiet && (
        <>
          <div className={styles.tiles}>
            <StatTile label="Kills" value={t.kills.toLocaleString()} tone="kill" big />
            <StatTile label="Losses" value={t.losses.toLocaleString()} tone="loss" big />
            <StatTile label="Solo kills" value={t.soloKills.toLocaleString()} sub={t.kills ? `${Math.round((t.soloKills / t.kills) * 100)}% of kills` : undefined} />
            <StatTile label="Typical gang" value={gangText(t.medianGang)} sub={t.medianGang == null ? "no kills in the sample" : "pilots on a kill (median)"} />
            <StatTile label="ISK destroyed" value={t.iskDestroyed == null ? "—" : fmtIsk(t.iskDestroyed)} tone={t.iskDestroyed == null ? undefined : "kill"} sub={t.iskDestroyed == null ? "not valued by this source" : undefined} />
            <StatTile label="ISK lost" value={t.iskLost == null ? "—" : fmtIsk(t.iskLost)} tone={t.iskLost == null ? undefined : "loss"} sub={t.iskLost == null ? "not valued by this source" : undefined} />
            <StatTile label="ISK efficiency" value={efficiencyText(t.efficiency) || "—"} sub={efficiencyNote(t)} />
            <StatTile label="Last seen" value={daysAgoText(data.daysSinceSeen) || "—"} sub={data.lastSeen ? fmtDate(data.lastSeen) : undefined} />
          </div>

          <div className={styles.grid}>
            <section className={styles.block} data-tone="neutral">
              <Butterfly
                title="Hulls flown vs. lost"
                info="Left: the hull class on each loss. Right: the hull class flown on each kill — counted once a killmail, so ten members in frigates is one frigate kill."
                left={data.classesLost}
                right={data.classesFlown}
                leftLabel="lost"
                rightLabel="kills in"
                leftTone="loss"
                rightTone="sell"
              />
              {data.gangHulls?.length > 0 && (
                <div className={styles.subPanel}>
                  <RankList
                    title="Flown alongside them"
                    tone="ally"
                    note={`on ${data.gangKills} kill${data.gangKills === 1 ? "" : "s"}`}
                    info={kind === "character"
                      ? "The hulls the rest of the gang flew on their kills — every other pilot on the mail, counted once a killmail per hull. Pods left out."
                      : "The hulls on their kills — every pilot on the mail, theirs included, counted once a killmail per hull. Pods left out."}
                    rows={data.gangHulls.slice(0, GANG_ROWS).map((h) => ({ key: h.typeId, img: itemIcon(h.typeId), name: h.name, tag: h.shipClass, count: h.count, extra: data.gangKills ? `${Math.round((h.count / data.gangKills) * 100)}%` : undefined }))}
                  />
                </div>
              )}
            </section>
            <RankList title="Ships flown" tone="kill" note="kills in each" rows={(data.shipsFlown || []).map((s) => ({ key: s.typeId, img: itemIcon(s.typeId), name: s.name, tag: s.shipClass, count: s.count }))} />
            <RankList title="Ships lost" tone="loss" rows={(data.shipsLost || []).map((s) => ({ key: s.typeId, img: itemIcon(s.typeId), name: s.name, tag: s.shipClass, count: s.count }))} />
          </div>

          <div className={styles.grid}>
            {kind === "character" && (
              <RankList title="Flies with" tone="ally" note="pilots · killmails together" rows={entRows(data.fliesWithPilots, "character", onEnt)} empty="Nobody else on their kills." />
            )}
            {kind !== "character" && (
              <RankList title="Most active pilots" tone="ally" note="kills · losses" rows={(data.topPilots || []).map((p) => ({ key: p.id, img: entityImage("character", p.id), name: entityName(p, "character"), count: p.kills, extra: `${p.losses} lost`, onClick: onEnt ? () => onEnt({ kind: "character", id: p.id }) : undefined }))} />
            )}
            <RankList
              title="Friends"
              tone="friend"
              note="groups on their kills"
              info={`Other alliances — or corporations with no alliance — that were on the same kills, counted once a killmail. Their own ${kind === "alliance" ? "alliance" : "corporation and alliance"} is left out.`}
              rows={entRows(data.fliesWith, null, onEnt)}
              empty="Nobody outside their own group."
            />
            <RankList title="Dies to" tone="loss" note="groups on their losses" rows={entRows(data.diesTo, null, onEnt)} empty="No losses in the sample." />
          </div>

          {data.fits?.length > 0 && <FitPanel fits={data.fits} />}

          <div className={styles.pair}>
            <section className={styles.block} data-tone="neutral">
              <ActivityHeatmap data={data.heatmap} title="When they fight" />
              <WeeklyTrend weekly={data.weekly} />
            </section>
            <section className={styles.block} data-tone="neutral">
              <RankList
                title="Where they fight"
                tone="place"
                note="killmails per system"
                info="Each system's bar and badge wear its security status in the in-game colors, as in PvP Discovery: green high-sec, yellow 0.5, orange to red low-sec, deep red null-sec and wormholes."
                rows={(data.systems || []).map(systemRow)}
              />
              {split.length > 0 && (
                <p className={styles.split}>
                  {split.map((s) => `${s.label} ${Math.round(s.share * 100)}%`).join(" · ")}
                </p>
              )}
              {area && (
                <p className={styles.area}>
                  {area.moved && <span className={styles.movedTag}>Moved</span>}
                  <span>{area.text}</span>
                  {area.usual && <span className={styles.dim}> · usually {area.usual}</span>}
                </p>
              )}
            </section>
          </div>

          <h3 className={styles.blockTitle}>Recent killmails</h3>
          <ul className={styles.recent}>
            {(data.recent || []).map((r) => <RecentRow key={r.killmailId} r={r} source={data.source} onEnt={onEnt} />)}
          </ul>
        </>
      )}
    </div>
  );
}

const entRows = (list, kind, onEnt) => (list || []).map((e) => {
  const k = kind || e.kind;
  return {
    key: `${k}:${e.id}`,
    img: entityImage(k, e.id),
    name: entityName(e, k),
    tag: kind ? null : k === "corporation" ? "corp" : null,
    count: e.count,
    onClick: onEnt ? () => onEnt({ kind: k, id: e.id }) : undefined,
  };
});

// A "Where they fight" row: the security status replaces the (absent) image as
// a badge in the in-game color, and the bar wears the same color, so low-sec,
// null-sec and high-sec read apart at a glance. Unknown security stays neutral.
export const systemRow = (s) => {
  const known = s.security != null && Number.isFinite(Number(s.security));
  const color = known ? secColor(Number(s.security)) : null;
  return {
    key: s.id,
    name: s.name || `System ${s.id}`,
    tag: s.region || null,
    badge: { text: known ? fmtSec(Number(s.security)) : "?", color, label: known ? `security ${fmtSec(Number(s.security))}` : "security unknown" },
    color,
    count: s.count,
  };
};

// "Right now": the newest killmail as one line under the name — where, in
// what, and how long ago — so the first thing read answers "is this them?".
// On an own-data-only answer the newest mail is only the newest fight with
// us, so the label says that instead. The system wears its security badge in the in-game color, as in "Where they
// fight"; an unknown security gets no badge rather than a guessed one.
function RightNow({ now, label = "Last seen" }) {
  if (!now) return null;
  const sec = now.system?.security;
  const known = sec != null && Number.isFinite(Number(sec));
  return (
    <p className={styles.rightNow} data-side={now.isLoss ? "loss" : "kill"}>
      <span className={styles.rightNowLabel}>{label}</span>
      {now.system && (
        <span className={styles.rightNowWhere}>
          {known && <span className={styles.secBadge} style={{ color: secColor(Number(sec)), borderColor: secColor(Number(sec)) }} title={`security ${fmtSec(Number(sec))}`}>{fmtSec(Number(sec))}</span>}
          <b>{now.system.name}</b>
          {now.system.region && <span className={styles.dim}> · {now.system.region}</span>}
        </span>
      )}
      <span className={styles.rightNowWhat}>
        {now.text}
        {now.gang && <span className={styles.dim}> · {now.gang}</span>}
        {now.time && <span className={styles.dim}> · {timeAgo(now.time)}</span>}
      </span>
    </p>
  );
}

// "History with us": their record against our corp, from our own killboard.
// Two cells, one a side — what they've done to us (loss red), what we've done
// to them (kill green) — each opening the newest such killmail on our board.
// Our own corp, alliance or pilots get one line saying so instead.
function WithUs({ withUs, us, onKill }) {
  const ours = oursText(us);
  if (ours) {
    return (
      <section className={styles.withUs} aria-label="One of ours">
        <p className={styles.usNote}>{ours} <span className={styles.dim}>No history with us to show for our own side.</span></p>
      </section>
    );
  }
  const lines = withUsLines(withUs, { fmtIsk });
  if (!lines) return null;
  if (lines.none) {
    return (
      <section className={styles.withUs} aria-label="History with us">
        <p className={styles.withUsNone}><span className={styles.withUsTitle}>History with us</span> No fights with us on our killboard.</p>
      </section>
    );
  }
  return (
    <section className={styles.withUs} aria-label="History with us">
      <h3 className={styles.withUsTitle}>History with us</h3>
      <div className={styles.withUsGrid}>
        {[lines.they, lines.we].map((l) => (
          <div key={l.key} className={styles.withUsCell} data-tone={l.tone}>
            <span className={styles.withUsHead}>{l.text}</span>
            {l.count > 0 && (
              <span className={styles.withUsSub}>
                {l.isk != null && <>{l.isk} · </>}
                last {l.last || "—"}
                {onKill && l.lastKillmailId && (
                  <> · <button type="button" className={styles.linkBtn} onClick={() => onKill(l.lastKillmailId)}>open it</button></>
                )}
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function EntLink({ e, onEnt }) {
  const label = entityName(e, e.kind);
  if (!onEnt) return <span>{label}</span>;
  return <button type="button" className={styles.link} onClick={() => onEnt({ kind: e.kind, id: e.id })}>{label}</button>;
}

// A ranked list as a small bar chart: image, name, a bar scaled to the leader,
// and the count beside it. A row with `onClick` opens that entity's lookup.
// `tone` gives the panel its own color (bar + top edge) so neighboring lists
// don't blend: kill green, loss red, ally cyan, friend violet; "place" leaves
// it to each row's `color` (the security status). A row's `badge` stands in
// for its image.
export function RankList({ title, note, info, tone, rows, empty = "—" }) {
  const max = Math.max(1, ...(rows || []).map((r) => r.count));
  return (
    <section className={styles.block} data-tone={tone || "them"}>
      <h3 className={styles.blockTitle}>
        {title} {note && <span className={styles.titleNote}>· {note}</span>}
        {info && <InfoTip>{info}</InfoTip>}
      </h3>
      {!rows?.length ? <p className={styles.dim}>{empty}</p> : (
        <ul className={styles.rank} style={{ "--rank-rows": Math.ceil(rows.length / 2) }}>
          {rows.map((r) => {
            const body = (
              <>
                {r.badge
                  ? <span className={styles.rankBadge} style={r.badge.color ? { color: r.badge.color, borderColor: r.badge.color } : undefined} title={r.badge.label}>{r.badge.text}</span>
                  : r.img ? <img className={styles.rankImg} src={r.img} alt="" loading="lazy" /> : <span className={styles.rankImg} />}
                <span className={styles.rankBody}>
                  <span className={styles.rankName}>
                    {r.name}
                    {r.tag && <span className={styles.rankTag}>{r.tag}</span>}
                  </span>
                  <span className={styles.rankTrack}>
                    <span className={styles.rankBar} style={{ width: `${(r.count / max) * 100}%`, ...(r.color ? { background: r.color } : null) }} />
                  </span>
                </span>
                <span className={styles.rankCount}>
                  {r.count}
                  {r.extra && <span className={styles.rankExtra}>{r.extra}</span>}
                </span>
              </>
            );
            return (
              <li key={r.key} className={styles.rankItem}>
                {r.onClick
                  ? <button type="button" className={`${styles.rankRow} ${styles.rankRowBtn}`} onClick={r.onClick} title={`Look up ${r.name}`}>{body}</button>
                  : <div className={styles.rankRow}>{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// "How they fit it": a card per most-lost hull — the modules seen on its
// losses, rack by rack, each with how many it usually ran and the share of
// fits that carried it. A module on at least half the fits is drawn bright, a
// one-off dim. Read from loss mails only: it is what they died in.
export function FitPanel({ fits }) {
  const anyRead = fits.some((f) => f.fitsRead > 0);
  return (
    <section className={styles.block} data-tone="loss">
      <h3 className={styles.blockTitle}>
        How they fit it <span className={styles.titleNote}>· their most-lost hulls</span>
        <InfoTip>
          Read from the fits on their losses — what they were flying when they died. Each module shows how many they usually
          fitted (×2) and how many of the fits read carried it (3/4). A charge loaded in a module is not counted as a module.
        </InfoTip>
      </h3>
      {!anyRead ? (
        <p className={styles.dim}>This source doesn&apos;t include the fits on its killmails.</p>
      ) : (
        <div className={styles.fits}>
          {fits.map((f) => (
            <article key={f.typeId} className={styles.fitCard}>
              <header className={styles.fitHead}>
                <img className={styles.fitImg} src={itemIcon(f.typeId)} alt="" loading="lazy" />
                <span className={styles.fitName}>{f.name}</span>
                <span className={styles.fitMeta}>
                  lost {f.losses}{f.fitsRead < f.losses ? ` · ${f.fitsRead} fit${f.fitsRead === 1 ? "" : "s"} read` : ""}
                </span>
              </header>
              {f.fitsRead === 0 ? <p className={styles.dim}>No fit on these killmails.</p> : (
                <dl className={styles.racks}>
                  {f.racks.map((r) => (
                    <React.Fragment key={r.rack}>
                      <dt className={styles.rackLabel}>{RACK_LABEL[r.rack] || r.rack}</dt>
                      <dd className={styles.rackMods}>
                        {r.modules.map((m) => {
                          const share = fitShare(m, f.fitsRead);
                          return (
                            <span key={m.typeId} className={share.common ? styles.mod : styles.modRare}>
                              <span className={styles.modCount}>{m.count > 1 ? `${m.count}×` : ""}</span>
                              <span className={styles.modName}>{m.name}</span>
                              <span className={styles.modShare}>{share.text}</span>
                            </span>
                          );
                        })}
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

// Kills above, losses below a center line, one bar pair per week, oldest on
// the left. Same encoding as the Overview's activity chart, at strip size, with
// the direction said in words underneath.
export function WeeklyTrend({ weekly }) {
  const weeks = weekly?.weeks;
  if (!Array.isArray(weeks) || weeks.length < 2) return null;
  const ordered = [...weeks].reverse();
  const max = Math.max(1, ...ordered.map((w) => Math.max(w.kills, w.losses)));
  const W = 100 / ordered.length;
  const sentence = trendSentence(weeks);
  return (
    <div className={styles.trend}>
      <div className={styles.trendHead}>
        <span className={styles.trendTitle}>Per week</span>
        <span className={styles.dim}>{`last ${weeks.length} weeks · `}</span>
        <span className={styles.trendKey}><span className={styles.keyKill} />kills</span>
        <span className={styles.trendKey}><span className={styles.keyLoss} />losses</span>
      </div>
      <svg className={styles.trendSvg} viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={sentence?.text || "Kills and losses per week"}>
        <line x1="0" x2="100" y1="20" y2="20" className={styles.trendAxis} />
        {ordered.map((w, i) => {
          const kh = (w.kills / max) * 19;
          const lh = (w.losses / max) * 19;
          const x = i * W + W * 0.15;
          const bw = W * 0.7;
          const label = `Week of ${fmtDate(w.start)}: ${w.kills} kill${w.kills === 1 ? "" : "s"}, ${w.losses} loss${w.losses === 1 ? "" : "es"}`;
          return (
            <g key={w.start}>
              <title>{label}</title>
              <rect x={i * W} y="0" width={W} height="40" fill="transparent" />
              {kh > 0 && <rect x={x} y={20 - kh} width={bw} height={kh} className={styles.trendKill} />}
              {lh > 0 && <rect x={x} y={20} width={bw} height={lh} className={styles.trendLoss} />}
            </g>
          );
        })}
      </svg>
      {sentence && <p className={styles.trendText} data-tone={sentence.tone}>{sentence.text}</p>}
    </div>
  );
}

// One killmail of theirs. KILL / LOSS is written out as well as colored.
function RecentRow({ r, source, onEnt }) {
  const v = r.victim;
  const victim = v.characterId
    ? { kind: "character", id: v.characterId, name: v.characterName }
    : v.corporationId ? { kind: "corporation", id: v.corporationId, name: v.corporationName } : null;
  return (
    <li className={`${styles.mail} ${r.isLoss ? styles.mailLoss : styles.mailKill}`}>
      <span className={styles.mailSide}>{r.isLoss ? "LOSS" : "KILL"}</span>
      {v.shipTypeId ? <img className={styles.mailShip} src={itemIcon(v.shipTypeId)} alt="" loading="lazy" /> : <span className={styles.mailShip} />}
      <span className={styles.mailMain}>
        <span className={styles.mailShipName}>
          {v.shipName || "Unknown ship"} {v.shipClass && <span className={styles.dim}>· {v.shipClass}</span>}
        </span>
        <span className={styles.mailSub}>
          {victim ? <EntLink e={victim} onEnt={onEnt} /> : <span>Structure / NPC</span>}
          {v.characterId && v.corporationName && <span className={styles.dim}> · {v.corporationName}</span>}
          {!r.isLoss && r.flownName && <span className={styles.dim}> · flying {r.flownName}</span>}
        </span>
      </span>
      <span className={styles.mailMeta}>
        <span className={styles.mailValue}>{r.value == null ? "—" : fmtIsk(r.value)}</span>
        <span className={styles.dim}>{r.system?.name || "—"}{r.system?.region ? ` · ${r.system.region}` : ""}</span>
        <span className={styles.dim}>
          {r.solo ? "solo" : `${r.attackerCount} pilot${r.attackerCount === 1 ? "" : "s"}`} · {timeAgo(r.time)}
        </span>
      </span>
      {source !== "own" && (
        <a className={styles.mailOut} href={mailUrl(source, r.killmailId)} target="_blank" rel="noopener noreferrer" aria-label="Open this killmail on the source killboard">↗</a>
      )}
    </li>
  );
}
