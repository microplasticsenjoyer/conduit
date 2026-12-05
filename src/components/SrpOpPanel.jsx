import React, { useState } from "react";
import styles from "./SrpTab.module.css";
import { showToast } from "../lib/toast.js";
import { fmtIsk as fmt } from "../lib/format.js";
import { fmtKillDate } from "./srpFormat.js";
import { opEfficiencyParts } from "./srpStatus.js";

// The scheduled-op block on an op SRP fleet (0.128.0): the op's window, who
// counts, and its ISK efficiency from the killboard — see functions/api/srp/
// _op.js for the rules. The FC who scheduled it, or leadership, can end the
// op early (or undo that).
export default function OpPanel({ auth, fleetId, op, onChanged, onOpenSheet }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const w = op.window;
  const tally = op.tally;
  const eff = opEfficiencyParts(tally);

  async function setEnded(ended) {
    setBusy(true);
    setErr(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}/op`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ended }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't update the op");
      showToast(ended ? "Op ended — efficiency counts up to now" : "Op window reopened");
      onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const stateLabel = !w ? "—"
    : w.state === "upcoming" ? "Upcoming"
    : w.state === "live" ? "Live"
    : "Ended";
  const windowText = !w ? "No form-up time"
    : w.state === "upcoming" ? `Forms up ${fmtKillDate(w.start)}`
    : `${fmtKillDate(w.start)} → ${w.state === "live" ? "now" : fmtKillDate(w.end)}`;
  const endNote = w?.endedBy === "manual" ? "ended by the FC"
    : w?.endedBy === "cap" ? "6-hour limit"
    : w?.state === "live" ? "counting until the FC ends it, 6h at most"
    : null;

  return (
    <section className={`${styles.panel} ${styles.opPanel}`} aria-labelledby="srp-op">
      <div className={styles.panelHead}>
        <h3 className={styles.panelTitle} id="srp-op">Scheduled op</h3>
        <span className={`${styles.opState} ${styles["opState_" + (w?.state ?? "none")] ?? ""}`}>{stateLabel}</span>
        <span className={styles.panelSub}>
          {windowText}{endNote ? ` · ${endNote}` : ""}
        </span>
        <div className={styles.panelHeadAction}>
          {onOpenSheet && (
            <button type="button" className={styles.btnGhost} onClick={() => onOpenSheet(op.fleetCompId)}>
              Fleet Comp sheet ↗
            </button>
          )}
          {op.canEnd && w && w.state === "live" && (
            <button type="button" className={styles.btn} onClick={() => setEnded(true)} disabled={busy}
              title="Stop counting kills and losses for this op now">
              {busy ? "Saving…" : "End op"}
            </button>
          )}
          {op.canEnd && w?.endedBy === "manual" && (
            <button type="button" className={styles.btnGhost} onClick={() => setEnded(false)} disabled={busy}
              title="Undo End op — the window runs to the 6-hour limit again">
              {busy ? "Saving…" : "Resume"}
            </button>
          )}
        </div>
      </div>

      {err && <div className={styles.error}>⚠ {err}</div>}

      <div className={styles.opGrid}>
        <div className={styles.opEff}>
          <span className={styles.statLabel}>ISK efficiency</span>
          <span className={styles.opEffValue}>
            {eff.pct != null ? `${eff.pct}%` : "—"}
          </span>
          {tally && (
            <div
              className={styles.effBar}
              role="img"
              aria-label={eff.pct != null
                ? `${fmt(tally.iskKilled)} ISK killed, ${fmt(tally.iskLost)} ISK lost`
                : "No kills or losses recorded"}
            >
              {eff.killedShare > 0 && <span className={styles.effKilled} style={{ width: `${eff.killedShare * 100}%` }} />}
              {eff.lostShare > 0 && <span className={styles.effLost} style={{ width: `${eff.lostShare * 100}%` }} />}
            </div>
          )}
          <span className={styles.statSub}>
            {w?.state === "upcoming" ? "Counts once the op forms up"
              : op.tallyError ? op.tallyError
              : eff.pct == null ? "No kills or losses on the killboard yet"
              : w?.state === "live" ? "So far"
              : "Killed ÷ (killed + lost)"}
          </span>
        </div>
        <div className={styles.opStat}>
          <span className={styles.statLabel}>Killed</span>
          <span className={`${styles.statValue} ${styles.effKilledText}`}>{tally ? `${fmt(tally.iskKilled)} ISK` : "—"}</span>
          <span className={styles.statSub}>{tally ? `${tally.kills} ${tally.kills === 1 ? "kill" : "kills"}` : ""}</span>
        </div>
        <div className={styles.opStat}>
          <span className={styles.statLabel}>Lost</span>
          <span className={`${styles.statValue} ${styles.effLostText}`}>{tally ? `${fmt(tally.iskLost)} ISK` : "—"}</span>
          <span className={styles.statSub}>{tally ? `${tally.losses} ${tally.losses === 1 ? "loss" : "losses"}` : ""}</span>
        </div>
        <div className={styles.opStat}>
          <span className={styles.statLabel}>Pilots counted</span>
          <span className={styles.statValue}>{op.signups ?? "—"}</span>
          <span className={styles.statSub}>
            {op.pilots != null && op.signups != null && op.pilots > op.signups
              ? `sign-ups, plus ${op.pilots - op.signups} of their alts`
              : "signed up on the sheet"}
          </span>
        </div>
      </div>
    </section>
  );
}
