import React, { useState, useEffect, useCallback } from "react";
import styles from "./KillRecords.module.css";
import { PageActions } from "./PageHeader.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import StatTile from "./StatTile.jsx";
import KillShowcase from "./KillShowcase.jsx";
import { fmtIsk, timeAgo } from "../lib/format.js";
import { dayLabel, monthLabel } from "./killboardLogic.js";

// Records — the corp's all-time hall of fame, from /api/killboard/records: the
// biggest kills, best solo kills and worst losses ever recorded (ship-render
// cards linking to the kill mail), and the standing day, month and streak
// records. Independent of the Overview's window: a record is a record.

const days = (n) => `${n} day${n === 1 ? "" : "s"}`;

export default function KillRecords({ api, onKill }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback((refresh) => {
    let live = true;
    setBusy(true); setError(null);
    api(`/records${refresh ? "?refresh=1" : ""}`)
      .then((j) => { if (live) setData(j); })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [api]);
  useEffect(() => load(false), [load]);

  const t = data?.totals;
  const s = data?.streaks;
  const empty = t && t.kills + t.losses === 0;

  return (
    <div className={styles.wrap}>
      <p className={styles.sub}>
        {data?.since ? `All time — on the board since ${dayLabel(data.since.slice(0, 10))}` : "All time"}
      </p>
      <PageActions>
        <span className={styles.controls}>
          <button type="button" className={styles.btn} disabled={busy} onClick={() => load(true)}>{busy ? "Loading…" : "↻ Refresh"}</button>
          {data?.cachedAt && <span className={styles.stamp}>updated {timeAgo(data.cachedAt)}</span>}
        </span>
      </PageActions>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && !data && <SkeletonRows rows={8} label="Loading records" />}
      {empty && <p className={styles.empty}>No killmails on the board yet, so no records to hold.</p>}

      {t && !empty && (
        <>
          <div className={styles.tiles}>
            <StatTile label="Kills" value={t.kills.toLocaleString()} tone="kill" big />
            <StatTile label="Losses" value={t.losses.toLocaleString()} tone="loss" big />
            <StatTile label="ISK destroyed" value={fmtIsk(t.iskDestroyed)} tone="kill" big />
            <StatTile label="ISK lost" value={fmtIsk(t.iskLost)} tone="loss" big />
            <StatTile label="ISK efficiency" value={t.efficiency == null ? "—" : `${t.efficiency.toFixed(1)}%`} big />
            <StatTile label="Solo kills" value={t.soloKills.toLocaleString()} sub={t.kills ? `${Math.round((t.soloKills / t.kills) * 100)}% of kills` : undefined} big />
          </div>

          <div className={styles.records}>
            <Record
              label="Longest kill streak"
              value={s?.longest ? days(s.longest.days) : "—"}
              detail={s?.longest ? `${dayLabel(s.longest.from)} → ${dayLabel(s.longest.to)}` : "no kills yet"}
              note="consecutive days with at least one kill"
            />
            <Record
              label="Current streak"
              value={s?.current ? days(s.current.days) : "0 days"}
              detail={s?.current ? `since ${dayLabel(s.current.from)}` : "no kill today or yesterday"}
              note={s?.current && s?.longest && s.current.days >= s.longest.days ? "this is the record — keep it alive" : "a day without a kill resets it"}
              live={!!s?.current}
            />
            <Record
              label="Busiest day"
              value={data.busiestDay ? `${data.busiestDay.kills} kills` : "—"}
              detail={data.busiestDay ? dayLabel(data.busiestDay.date) : ""}
              note={data.busiestDay ? `${fmtIsk(data.busiestDay.iskDestroyed)} destroyed · ${data.busiestDay.losses} lost` : ""}
            />
            <Record
              label="Richest day"
              value={data.richestDay ? fmtIsk(data.richestDay.iskDestroyed) : "—"}
              detail={data.richestDay ? dayLabel(data.richestDay.date) : ""}
              note={data.richestDay ? `destroyed across ${data.richestDay.kills} kill${data.richestDay.kills === 1 ? "" : "s"}` : ""}
            />
            <Record
              label="Best month"
              value={data.bestMonth ? `${data.bestMonth.kills.toLocaleString()} kills` : "—"}
              detail={data.bestMonth ? monthLabel(data.bestMonth.month) : ""}
              note={data.bestMonth ? `${fmtIsk(data.bestMonth.iskDestroyed)} destroyed` : ""}
            />
            <Record
              label="Costliest day"
              tone="loss"
              value={data.worstDay ? fmtIsk(data.worstDay.iskLost) : "—"}
              detail={data.worstDay ? dayLabel(data.worstDay.date) : ""}
              note={data.worstDay ? `lost across ${data.worstDay.losses} loss${data.worstDay.losses === 1 ? "" : "es"}` : ""}
            />
          </div>
          <p className={styles.caption}>Days are EVE days (UTC). {data.activeDays ? `We've scored a kill on ${data.activeDays.toLocaleString()} different days.` : ""}</p>

          <KillShowcase title="Biggest kills" note="most ISK destroyed in one mail" kills={data.biggestKills} onKill={onKill} killTag="kill" />
          <KillShowcase title="Best solo kills" note="one pilot, no help" kills={data.bestSoloKills} onKill={onKill} killTag="solo" />
          <KillShowcase title="Worst losses" note="the ones that hurt" losses={data.worstLosses} onKill={onKill} lossTag="loss" />
          {data.truncated && <p className={styles.caption}>The board holds more killmails than one read covers — records are from the most recent 15,000.</p>}
        </>
      )}
    </div>
  );
}

// One standing record: what it is, the figure, when it was set.
export function Record({ label, value, detail, note, tone, live = false }) {
  return (
    <div className={`${styles.record} ${live ? styles.recordLive : ""}`}>
      <span className={styles.recordLabel}>{label}</span>
      <span className={`${styles.recordValue} ${tone === "loss" ? styles.recordLoss : ""}`}>{value}</span>
      {detail && <span className={styles.recordDetail}>{detail}</span>}
      {note && <span className={styles.recordNote}>{note}</span>}
    </div>
  );
}
