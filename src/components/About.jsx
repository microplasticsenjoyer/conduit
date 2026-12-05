import React, { useEffect, useState } from "react";
import MarkdownText from "./MarkdownText.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { parseChangelog } from "./changelog.js";
import { fmtIsk, fmtDate } from "../lib/format.js";
import { STATION_SHORT_NAMES } from "../lib/stations.js";
import changelogRaw from "virtual:changelog-head";
import StatTile from "./StatTile.jsx";
import { pickRandomQuote } from "../lib/quotes.js";
import styles from "./About.module.css";

// Info screen reached by clicking the footer version number (?tab=about):
// app version, cumulative appraisal nerd-stats, and the recent changelog.
// Stats come from /api/appraisal/stats (deduplicated server-side — identical
// item-sets re-appraised within 24h count once); the changelog is bundled at
// build time — the head of CHANGELOG.md, cut to the last CHANGELOG_LIMIT
// entries by the `changelog-head` plugin in vite.config.js — so it can never
// drift from the deployed version, and the About chunk doesn't carry the
// whole release history.

const CHANGELOG_LIMIT = 10;

function fmtVol(m3) {
  if (m3 == null || !isFinite(Number(m3))) return "—";
  const n = Number(m3);
  if (n >= 1e6) return (n / 1e6).toFixed(2) + " M m³";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + " k m³";
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 }) + " m³";
}

export default function About({ auth, rng }) {
  // A corp quote under the version, a new one each visit (0.163.0).
  const [quote] = useState(() => pickRandomQuote(undefined, rng));
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch("/api/appraisal/stats", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (!cancelled) setStats(data.stats);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [auth]);

  const entries = parseChangelog(changelogRaw, { limit: CHANGELOG_LIMIT });
  const dupes = stats ? Math.max(0, (stats.rawCount ?? 0) - (stats.appraisalCount ?? 0)) : 0;
  const maxMonthly = stats?.monthly?.length
    ? Math.max(...stats.monthly.map((m) => m.count))
    : 0;

  return (
    <div className={styles.wrap}>
      <div className={styles.hero}>
        <span className={styles.appName}>conduit</span>
        <span className={styles.version}>v{__APP_VERSION__}</span>
      </div>
      {quote ? (
        <p className={styles.quote}>
          <span className={styles.quoteText}>“{quote.text}”</span>
          {quote.by ? <span className={styles.quoteBy}> — {quote.by}</span> : null}
        </p>
      ) : null}

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>📊 APPRAISAL STATS</h3>
        {loading ? (
          <SkeletonRows rows={4} label="Loading appraisal stats" />
        ) : error ? (
          <div className={styles.statsError}>⚠ Stats unavailable — {error}</div>
        ) : stats ? (
          <>
            <div className={styles.tiles}>
              <StatTile label="APPRAISALS" value={stats.appraisalCount?.toLocaleString("en-US") ?? "—"}
                    sub={dupes > 0 ? `+${dupes.toLocaleString("en-US")} duplicates folded` : "no duplicates yet"} />
              <StatTile label="LAST 30 DAYS" value={stats.last30d?.toLocaleString("en-US") ?? "—"} />
              <StatTile label="ISK APPRAISED" value={fmtIsk(stats.totalSell)} sub={`${fmtIsk(stats.totalBuy)} at buy`} tone="sell" />
              <StatTile label="VOLUME APPRAISED" value={fmtVol(stats.totalVolume)} />
              <StatTile label="LINE ITEMS" value={stats.totalItems?.toLocaleString("en-US") ?? "—"} />
              <StatTile label="BIGGEST APPRAISAL" value={fmtIsk(stats.biggestSell)} tone="sell" />
            </div>

            {stats.topItems?.length > 0 && (
              <div className={styles.subBlock}>
                <div className={styles.subTitle}>MOST APPRAISED ITEMS (BY SELL VALUE)</div>
                <table className={`uiTable scrollTable ${styles.itemTable}`}>
                  <thead>
                    <tr><th>#</th><th className={styles.itemName}>ITEM</th><th>QTY</th><th>SELL TOTAL</th><th>SEEN IN</th></tr>
                  </thead>
                  <tbody>
                    {stats.topItems.map((it, i) => (
                      <tr key={it.name}>
                        <td className={styles.dim}>{i + 1}</td>
                        <td className={styles.itemName}>{it.name}</td>
                        <td>{Number(it.quantity).toLocaleString("en-US")}</td>
                        <td className={styles.sell}>{fmtIsk(it.sellTotal)}</td>
                        <td className={styles.dim}>{it.appraisals}×</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className={styles.splitRow}>
              {stats.stations?.length > 0 && (
                <div className={styles.subBlock}>
                  <div className={styles.subTitle}>BY STATION</div>
                  <div className={styles.chips}>
                    {stats.stations.map((s) => (
                      <span key={s.stationId ?? "none"} className={styles.chip}>
                        {STATION_SHORT_NAMES[s.stationId] ?? "Unknown"} · {s.count}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {stats.monthly?.length > 0 && (
                <div className={styles.subBlock}>
                  <div className={styles.subTitle}>PER MONTH</div>
                  <div className={styles.months}>
                    {stats.monthly.map((m) => (
                      <div key={m.month} className={styles.monthRow}>
                        <span className={styles.monthLabel}>{m.month}</span>
                        <span className={styles.monthBar}
                              style={{ width: `${maxMonthly ? Math.max(4, (m.count / maxMonthly) * 100) : 0}%` }} />
                        <span className={styles.monthCount}>{m.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className={styles.footnote}>
              These numbers say what gets appraised, never by whom.
              Identical item-sets re-appraised within 24h count once. Saved appraisals expire after a year,
              so this is a rolling 12-month view{stats.oldest ? ` (oldest: ${fmtDate(stats.oldest)})` : ""}.
            </div>
          </>
        ) : null}
      </section>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>📜 RECENT CHANGES</h3>
        <div className={styles.changelog}>
          {entries.map((e) => (
            <article key={e.version ?? e.title} className={styles.entry}>
              <div className={styles.entryHead}>
                {e.version && <span className={styles.entryVersion}>v{e.version}</span>}
                <span className={styles.entryTitle}>{e.title}</span>
                {e.date && <span className={styles.entryDate}>{e.date}</span>}
              </div>
              <div className={styles.entryBody}>
                <MarkdownText>{e.body}</MarkdownText>
              </div>
            </article>
          ))}
        </div>
        <div className={styles.footnote}>
          Showing the last {Math.min(entries.length, CHANGELOG_LIMIT)} releases — the full history lives in CHANGELOG.md.
        </div>
      </section>
    </div>
  );
}

