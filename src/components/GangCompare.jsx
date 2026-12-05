import React from "react";
import styles from "./GangCompare.module.css";
import { gangCompare } from "./chartGeom.js";

// "Avg. gang size" — mean corp pilots on one of our kills vs. mean hostile
// pilots on one of our losses.
//
// This slot used to be a ring gauge, and a ring was the wrong shape for it: a
// ring says "part of a whole", while these are two independent averages. The
// arc was drawn from our share of bodies on grid while the number in the middle
// was our average alone, so the two encodings disagreed; the colours had no
// legend; and the ours/theirs figures were repeated in text underneath anyway.
// Two labelled bars scaled against the bigger side say the same thing without
// a key, and the ratio underneath states the conclusion outright.
//
// Deliberately not colour-graded pass/fail: being outnumbered and winning is a
// good outcome, so neither side is "bad".
export default function GangCompare({ ours, theirs }) {
  const { oursPct, theirsPct, note } = gangCompare(ours, theirs);
  const fmt = (v) => (Number.isFinite(v) && v > 0 ? v.toFixed(1) : "—");

  return (
    <div className={styles.compare}>
      <div className={styles.rows}>
        <div className={styles.row} title="Average corp pilots on one of our kills">
          <span className={styles.name}>Ours</span>
          <span className={styles.track}>
            <span className={`${styles.bar} ${styles.barOurs}`} style={{ width: `${oursPct}%` }} />
          </span>
          <span className={`${styles.val} ${styles.valOurs}`}>{fmt(ours)}</span>
        </div>
        <div className={styles.row} title="Average hostile pilots on one of our losses">
          <span className={styles.name}>Theirs</span>
          <span className={styles.track}>
            <span className={`${styles.bar} ${styles.barTheirs}`} style={{ width: `${theirsPct}%` }} />
          </span>
          <span className={`${styles.val} ${styles.valTheirs}`}>{fmt(theirs)}</span>
        </div>
      </div>
      <span className={styles.label}>Avg. gang size</span>
      <span className={styles.sub}>{note}</span>
    </div>
  );
}
