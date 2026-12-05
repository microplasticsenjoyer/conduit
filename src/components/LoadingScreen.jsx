import React, { useState } from "react";
import SkeletonRows from "./SkeletonRows.jsx";
import { pickRandomQuote } from "../lib/quotes.js";
import styles from "./LoadingScreen.module.css";

// What shows while the app signs in or a page's code loads (0.163.0): the
// skeleton rows, with a corp quote under them. The quotes used to sit in the
// header's tagline slot; they live here now, where there's a moment to read one.
export default function LoadingScreen({ rows = 8, label = "Loading", rng }) {
  const [quote] = useState(() => pickRandomQuote(undefined, rng));
  return (
    <div className={styles.wrap}>
      {quote ? (
        <p className={styles.quote}>
          <span className={styles.text}>“{quote.text}”</span>
          {quote.by ? <span className={styles.by}> — {quote.by}</span> : null}
        </p>
      ) : null}
      <SkeletonRows rows={rows} label={label} />
    </div>
  );
}
