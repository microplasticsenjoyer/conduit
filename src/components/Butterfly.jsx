import React from "react";
import styles from "./Butterfly.module.css";
import InfoTip from "./InfoTip.jsx";
import { butterflyRows } from "./chartGeom.js";

// A butterfly chart: one row per hull class, a bar growing left and a bar
// growing right from a shared spine, both scaled against the largest value on
// either side. It replaces pairs of separate bar lists (ships killed / ships
// lost, what we fly / what kills us) that could only be compared by reading two
// lists against each other — and each list was scaled to its own maximum, so
// equal-length bars meant different counts.
//
// Each half of a row is a button when its side has a handler (the Overview's
// kill/loss halves open the Feed filtered to that class); otherwise plain text.
// Counts are printed beside every bar, so nothing is read from length alone.
export default function Butterfly({ title, note, info, left, right, leftLabel, rightLabel, leftTone = "loss", rightTone = "sell", onLeft, onRight, leftAction, rightAction }) {
  const rows = butterflyRows(left, right);
  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <span className={styles.title}>{title} {note && <span className={styles.dim}>· {note}</span>}</span>
        {info && <InfoTip align="right">{info}</InfoTip>}
      </div>
      {rows.length === 0 ? (
        <p className={styles.dim}>Nothing in this window.</p>
      ) : (
        <>
          <div className={styles.legend} aria-hidden="true">
            <span className={styles.legLeft}><span className={`${styles.swatch} ${styles[`tone_${leftTone}`]}`} />{leftLabel}</span>
            <span />
            <span className={styles.legRight}>{rightLabel}<span className={`${styles.swatch} ${styles[`tone_${rightTone}`]}`} /></span>
          </div>
          <ul className={styles.rows}>
            {rows.map((r) => (
              <li key={r.className} className={styles.row}>
                <Half side="left" count={r.left} pct={r.leftPct} tone={leftTone} onClick={onLeft && r.left ? () => onLeft(r.className) : null} label={`${r.className}: ${r.left} ${leftLabel}${leftAction ? ` — ${leftAction}` : ""}`} />
                <span className={styles.name}>{r.className}</span>
                <Half side="right" count={r.right} pct={r.rightPct} tone={rightTone} onClick={onRight && r.right ? () => onRight(r.className) : null} label={`${r.className}: ${r.right} ${rightLabel}${rightAction ? ` — ${rightAction}` : ""}`} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Half({ side, count, pct, tone, onClick, label }) {
  const Tag = onClick ? "button" : "span";
  const props = onClick ? { type: "button", onClick } : {};
  const bar = (
    <span className={styles.track}>
      {count > 0 && <span className={`${styles.bar} ${styles[`tone_${tone}`]}`} style={{ width: `${Math.max(2, pct)}%` }} />}
    </span>
  );
  const num = <span className={count ? styles.count : styles.countZero}>{count}</span>;
  return (
    <Tag {...props} className={`${styles.half} ${side === "left" ? styles.halfLeft : styles.halfRight} ${onClick ? styles.clickable : ""}`} title={label} aria-label={label}>
      {side === "left" ? <>{num}{bar}</> : <>{bar}{num}</>}
    </Tag>
  );
}
