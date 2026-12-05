import React, { useState, useCallback } from "react";
import StatTile from "./StatTile.jsx";
import styles from "./AdminUsage.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import Sparkline from "./Sparkline.jsx";
import { timeAgo, fmtBytes } from "../lib/format.js";

// Admin → Usage. "Does something need to be put on pause?" — the two free-tier
// ceilings this app actually runs into, in one place.
//
// On-demand, like the Intel tools: a button, a cached result, no background
// polling. A page about not burning resources that polled would be a joke.
//
// The Cloudflare half is optional. With no token configured it renders a short
// how-to rather than an error, because the Supabase half — the 500 MB database
// — is the number that forces a pause first, and it needs no credential.

export default function AdminUsage({ auth }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (refresh = false) => {
    setBusy(true); setError(null);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/admin/usage${refresh ? "?refresh=1" : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Failed to read usage");
      setData(j);
    } catch (e) {
      setError(e.message); setData(null);
    } finally {
      setBusy(false);
    }
  }, [auth]);

  return (
    <div className={styles.usage}>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Free-tier headroom</h3>
        <p className={styles.blurb}>
          How close the two free plans this site runs on are to their limits — Supabase&apos;s
          500&nbsp;MB database and Cloudflare&apos;s 100,000 Worker requests a day. Read on demand
          and cached for ten minutes.
        </p>
        <div className={styles.controls}>
          <button className={styles.btn} type="button" disabled={busy} onClick={() => run(data != null)}>
            {busy ? "Reading…" : data ? "↻ Re-check" : "Check usage"}
          </button>
          {data && <span className={styles.stamp}>checked {timeAgo(data.checkedAt)}</span>}
        </div>

        {error && <div className={styles.error}>⚠ {error}</div>}
        {busy && !data && <SkeletonRows rows={4} label="Reading usage" />}

        {data?.warnings?.length > 0 && (
          <ul className={styles.flags}>
            {data.warnings.map((w) => (
              <li key={w.key} className={w.level === "critical" ? styles.flagCrit : styles.flagWarn}>
                <span className={styles.flagDot} />
                <span>
                  <strong>{w.text}</strong>
                  {w.action && <> <span className={styles.dim}>{w.action}</span></>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data && <SupabaseCard sb={data.supabase} />}
      {data && <CloudflareCard cf={data.cloudflare} />}
    </div>
  );
}

/* ── Supabase ─────────────────────────────────────────────────────────────── */

function SupabaseCard({ sb }) {
  if (!sb) return null;
  if (sb.error) {
    return (
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Supabase</h3>
        <div className={styles.error}>⚠ Couldn&apos;t read the database size: {sb.error}</div>
      </section>
    );
  }

  const g = sb.growth;
  const series = (g?.history ?? []).map((h) => h.dbBytes);

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Supabase — database</h3>

      <Meter
        level={sb.level}
        pct={sb.pct}
        label={`${fmtBytes(sb.dbBytes)} of ${fmtBytes(sb.limitBytes)}`}
      />

      <div className={styles.metaRow}>
        {/* Which number is on screen — the whole database, or (as a fallback)
            just the tables this panel can enumerate. */}
        <span className={styles.dim}>
          {sb.dbBytesSource === "database"
            ? `whole database · ${fmtBytes(sb.tablesBytes)} in listed tables`
            : "summed from the table list — the database total was unreadable"}
        </span>
        {g && (
          <span className={styles.dim}>
            {g.daysToLimit != null
              ? `+${fmtBytes(g.perDayBytes)}/day · ~${g.daysToLimit} days to the limit`
              : growthPending(g.points)}
            {series.length > 1 && (
              <> <Sparkline values={series} width={64} height={16} title="Database size, daily" /></>
            )}
          </span>
        )}
      </div>

      <table className={`${styles.table} dataTable scrollTable`}>
        <thead>
          <tr>
            <th>Table</th>
            <th>Size</th>
            <th>Share</th>
            <th>Rows (est.)</th>
            <th>Retention</th>
          </tr>
        </thead>
        <tbody>
          {(sb.tables ?? []).map((t) => (
            <tr key={t.name}>
              <td className={styles.tName}>{t.name}</td>
              <td>{fmtBytes(t.totalBytes)}</td>
              <td>{t.pct != null ? `${t.pct}%` : "—"}</td>
              {/* reltuples, maintained by autovacuum. Counting exactly would
                  mean a sequential scan of every table — the precise work a
                  page about not burning resources shouldn't do. */}
              <td>{t.rowEstimate.toLocaleString()}</td>
              <td className={styles.knob}>
                {t.knob
                  ? <><code>{t.knob}</code> <span className={styles.dim}>{t.knobWhere}</span></>
                  : t.permanent
                    ? <span className={styles.dim}>permanent by design</span>
                    : t.unpruned
                      ? <span className={styles.warnText}>no retention</span>
                      : <span className={styles.dim}>—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className={styles.note}>
        Row counts are estimates from the query planner, not exact counts. Sizes are exact.
        {sb.blindSpots?.length > 0 && (
          <> Not covered here: {sb.blindSpots.join(" and ").toLowerCase()} — those need an
          account-wide Supabase token, which this site deliberately doesn&apos;t store.</>
        )}
      </p>
    </section>
  );
}

// "No projection" must not read as "no growth" — say which it is.
function growthPending(points) {
  if (!points) return "no daily snapshots yet — growth appears after about a week";
  return `${points} daily snapshot${points === 1 ? "" : "s"} so far — not enough to project a trend`;
}

/* ── Cloudflare ───────────────────────────────────────────────────────────── */

function CloudflareCard({ cf }) {
  if (!cf) return null;

  if (!cf.configured) {
    return (
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Cloudflare — Workers</h3>
        <p className={styles.blurb}>
          Not connected. The database half above is the limit this site hits first, so this is
          optional.
        </p>
        <p className={styles.note}>{cf.how}</p>
      </section>
    );
  }

  // Configured but unreadable. Distinct from "not connected" — someone set this
  // up and it isn't working, which is a different thing to tell them.
  if (cf.error) {
    return (
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Cloudflare — Workers</h3>
        <div className={styles.error}>⚠ Couldn&apos;t read Cloudflare analytics: {cf.error}</div>
        <p className={styles.note}>
          The database half above is unaffected. Check that CLOUDFLARE_ACCOUNT_ID is the right
          account and that the token carries Account → Account Analytics → Read.
        </p>
      </section>
    );
  }

  const days = cf.days ?? [];
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Cloudflare — Workers</h3>

      <Meter
        level={cf.level}
        pct={cf.pct}
        label={`${(cf.requestsToday ?? 0).toLocaleString()} of ${(cf.limitPerDay ?? 0).toLocaleString()} requests today`}
      />

      <div className={styles.statGrid}>
        <StatTile label="Errors today" value={(cf.errorsToday ?? 0).toLocaleString()} />
        <StatTile label="Subrequests" value={(cf.subrequestsToday ?? 0).toLocaleString()} />
        <StatTile label="CPU p50" value={cf.cpuP50Ms != null ? `${cf.cpuP50Ms} ms` : "—"} />
        <StatTile label="CPU p99" value={cf.cpuP99Ms != null ? `${cf.cpuP99Ms} ms` : "—"} />
      </div>

      {days.length > 1 && (
        <div className={styles.metaRow}>
          <span className={styles.dim}>Last {days.length} days</span>
          <Sparkline values={days.map((d) => d.requests)} width={120} height={22} title="Requests per day" />
        </div>
      )}

      {/* The full query was rejected and the fallback ran — say which fields
          are therefore missing rather than showing zeroes for them. */}
      {cf.note && <p className={styles.warnText}>{cf.note}</p>}

      {/* Without this the number reads alarmingly low next to a traffic graph. */}
      <p className={styles.note}>
        Counts Worker invocations — this site&apos;s <code>/</code> and <code>/api/*</code> — not the
        JS and CSS the browser downloads, which are served as static assets and don&apos;t count
        against the limit. The day is UTC, which is when the quota resets.
      </p>
    </section>
  );
}

/* ── shared bits ──────────────────────────────────────────────────────────── */

function Meter({ level, pct, label }) {
  const cls = level === "critical" ? styles.barCrit : level === "warn" ? styles.barWarn : styles.barOk;
  // A null percentage means nothing was measured; an empty bar would read as
  // "healthy and empty".
  const width = pct == null ? 0 : Math.min(100, Math.max(0, pct));
  return (
    <div className={styles.meter}>
      <div className={styles.meterHead}>
        <span className={styles.meterLabel}>{label}</span>
        <span className={`${styles.meterPct} ${cls}`}>{pct == null ? "—" : `${pct}%`}</span>
      </div>
      <div className={styles.bar}>
        <span className={`${styles.barFill} ${cls}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

