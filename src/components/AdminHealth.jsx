import React, { useState, useCallback, useEffect } from "react";
import StatTile from "./StatTile.jsx";
import styles from "./AdminHealth.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import Sparkline from "./Sparkline.jsx";
import InfoTip from "./InfoTip.jsx";
import { pageMeta, privatePageMeta } from "../lib/navMenus.js";
import { timeAgo } from "../lib/format.js";
import { directorLine } from "./adminHealthLogic.js";

// Admin → Health. "Is the site working?" in one screen.
//
// Three questions that otherwise need three places to answer: did the
// background jobs run, is anything throwing, and is it slow for people. The
// last one is browser-measured — Cloudflare's numbers describe the Worker, and
// the Worker is not where the waiting happens.
//
// Loads on open (unlike Usage, which is button-first): this is the page someone
// opens *because* something looks wrong, and making them press a button before
// telling them anything is a step for no reason. Every read behind it is a
// small indexed query.

const LEVEL_TEXT = {
  ok: "Everything looks healthy",
  warn: "Some things need attention",
  critical: "Something is broken",
};

export default function AdminHealth({ auth }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/health", { headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Failed to read health");
      setData(j);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [auth]);

  useEffect(() => { load(); }, [load]);

  if (!data && busy) return <SkeletonRows rows={8} label="Checking site health" />;

  return (
    <div className={styles.health}>
      <section className={styles.section}>
        <div className={styles.headline}>
          <span className={`${styles.dot} ${styles[`dot_${data?.level ?? "unknown"}`]}`} />
          <h3 className={styles.sectionTitle}>{LEVEL_TEXT[data?.level] ?? "Site health"}</h3>
          <button type="button" className={styles.btn} onClick={load} disabled={busy}>
            {busy ? "Checking…" : "↻ Re-check"}
          </button>
          {data?.checkedAt && <span className={styles.stamp}>checked {timeAgo(data.checkedAt)}</span>}
        </div>

        {error && <div className={styles.error}>⚠ {error}</div>}

        {data?.warnings?.length > 0 && (
          <ul className={styles.flags}>
            {data.warnings.map((w) => (
              <li
                key={w.key}
                className={w.level === "critical" ? styles.flagCrit : w.level === "warn" ? styles.flagWarn : styles.flagInfo}
              >
                <strong>{w.text}</strong>
                {w.action && <> <span className={styles.dim}>{w.action}</span></>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {data && <JobsCard jobs={data.jobs} director={data.director} />}
      {data && <ErrorsCard errors={data.errors} />}
      {data && <PagesCard pages={data.pages} />}
      {data && <PerfCard perf={data.perf} />}
      {data?.site && <SiteCard site={data.site} />}
    </div>
  );
}

/* ── Background jobs ──────────────────────────────────────────────────────── */

const JOB_STATUS = {
  ok:    { label: "running", cls: "ok" },
  late:  { label: "overdue", cls: "warn" },
  stale: { label: "stopped", cls: "crit" },
  never: { label: "never run", cls: "warn" },
  idle:  { label: "idle", cls: "dim" },
  // An optional job nobody has switched on — listed, never judged.
  off:   { label: "not set up", cls: "dim" },
};

function JobsCard({ jobs = [], director = null }) {
  const line = directorLine(director);
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Background jobs</h3>
      <p className={styles.blurb}>
        There is no job-run log to consult — each row is judged by the freshest thing that job
        actually wrote, so a job cannot report success while producing nothing.
      </p>
      {line && (
        <p className={line.tone === "bad" ? styles.error : line.tone === "dim" ? styles.empty : styles.note}>
          {line.text}
        </p>
      )}

      <table className={`${styles.table} dataTable scrollTable`}>
        <thead>
          <tr>
            <th>Job</th>
            <th>Last run</th>
            <th>Expected</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((j) => {
            const s = JOB_STATUS[j.status] ?? JOB_STATUS.idle;
            return (
              <tr key={j.key}>
                <td className={styles.jobName}>
                  {j.label}
                  <span className={styles.proof} title="What proves this ran">{j.proof}</span>
                </td>
                <td>{j.status === "off" ? <span className={styles.dim}>—</span> : j.lastAt ? timeAgo(j.lastAt) : <span className={styles.dim}>never</span>}</td>
                <td className={styles.dim}>{j.cadence}</td>
                <td>
                  <span className={`${styles.chip} ${styles[`chip_${s.cls}`]}`} title={j.fix}>{s.label}</span>
                  {/* A quiet killboard is not a broken killboard, and the panel
                      must not cry wolf about one. */}
                  {j.activityDriven && j.status === "idle" && (
                    <span className={styles.proof}>only writes when there is something to ingest</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/* ── Errors ───────────────────────────────────────────────────────────────── */

function ErrorsCard({ errors }) {
  if (!errors) return null;
  const max = Math.max(1, ...errors.byDay.map((d) => d.count));

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Server errors</h3>
      <p className={styles.blurb}>
        Every <code>/api/*</code> 5xx, uncaught exception and cron failure the Worker captured
        over the last {errors.days} days. Grouped by source — ten rows from one broken endpoint
        is one problem.
      </p>

      <div className={styles.statGrid}>
        <StatTile label="Last 24h" value={errors.last24h} tone={errors.last24h > 0 ? "warn" : "ok"} />
        <StatTile label={`Last ${errors.days}d`} value={errors.total} />
        <StatTile label="Sources" value={errors.bySource.length} />
      </div>

      <div className={styles.days} role="img" aria-label={`Errors per day over ${errors.days} days`}>
        {errors.byDay.map((d) => (
          <div key={d.day} className={styles.day} title={`${d.day}: ${d.count}`}>
            <div className={styles.dayBarWrap}>
              <span
                className={`${styles.dayBar} ${d.count ? styles.dayBarHot : ""}`}
                style={{ height: `${Math.round((d.count / max) * 100)}%` }}
              />
            </div>
            <span className={styles.dayLabel}>{d.day.slice(8)}</span>
          </div>
        ))}
      </div>

      {errors.total === 0 ? (
        <p className={styles.empty}>Nothing captured — no 5xx, no uncaught exceptions, no failed cron runs.</p>
      ) : (
        <>
          <table className={`${styles.table} dataTable scrollTable`}>
            <thead>
              <tr>
                <th>Source</th>
                <th>Count</th>
                <th>Status</th>
                <th>Last</th>
                <th>Most recent message</th>
              </tr>
            </thead>
            <tbody>
              {errors.bySource.map((s) => (
                <tr key={s.source}>
                  <td className={styles.jobName}><code>{s.source}</code></td>
                  <td>{s.count}</td>
                  <td className={styles.dim}>{s.statuses.join(", ") || "—"}</td>
                  <td className={styles.dim}>{s.lastAt ? timeAgo(s.lastAt) : "—"}</td>
                  <td className={styles.msg}>{s.lastMessage ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.note}>
            Full rows, with the actor and target of every audited action alongside them, are in
            Admin → Audit.
          </p>
        </>
      )}
    </section>
  );
}

/* ── Pages (0.164.0) ──────────────────────────────────────────────────────── */

export function PagesCard({ pages }) {
  if (pages === undefined) return null;
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Pages</h3>
      {pages === null ? (
        <p className={styles.empty}>Couldn&apos;t read page timings just now.</p>
      ) : (
        <>
          <p className={styles.blurb}>
            Last {pages.windowDays} days, most opened first. The time runs from opening a page
            until its data is on screen, measured in people&apos;s browsers.
          </p>
          {pages.truncated && (
            <p className={styles.note}>Too many rows to read in one go: the oldest days are left out.</p>
          )}
          <LayoutLine layouts={pages.layouts} />
          {pages.pages.length ? (
            <table className={`${styles.table} dataTable scrollTable`}>
              <thead>
                <tr><th>Page</th><th>Opens</th><th>Typical</th><th>Slow (p95)</th>
                  <th>
                    This week{" "}
                    <InfoTip label="About this week" align="end">
                      The last 7 days&apos; average time against the 7 before. &ldquo;Steady&rdquo; means
                      within 10%; &ldquo;—&rdquo; means fewer than 5 opens in either week.
                    </InfoTip>
                  </th></tr>
              </thead>
              <tbody>
                {pages.pages.map((p) => (
                  <tr key={p.key}>
                    <td className={styles.jobName}>{pageName(p.key)}</td>
                    <td>{p.opens.toLocaleString()}</td>
                    <td>{fmtMs(p.p50)}</td>
                    <td className={p.p95?.over ? styles.slowText : undefined}>{fmtMs(p.p95)}</td>
                    <td className={trendClass(p.trend)}>{trendText(p.trend)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={styles.empty}>No page opens measured yet.</p>
          )}
        </>
      )}
    </section>
  );
}

const LAYOUT_NAMES = { menus: "Menus", classic: "Classic tabs", phone: "Phone" };

// Anonymous: one count per browser session per layout, nothing per person.
function LayoutLine({ layouts }) {
  if (!layouts?.total) return <p className={styles.note}>No menu-layout counts yet.</p>;
  return (
    <p className={styles.metaRow}>
      <span className={styles.dim}>Menus used, by browser session:</span>{" "}
      {layouts.layouts.map((l, i) => (
        <span key={l.key}>
          {i ? " · " : ""}{LAYOUT_NAMES[l.key] ?? l.key} <strong>{l.pct}%</strong>{" "}
          <span className={styles.dim}>({l.sessions.toLocaleString()})</span>
        </span>
      ))}
    </p>
  );
}

function pageName(key) {
  return pageMeta(key)?.label ?? privatePageMeta(key)?.label ?? key;
}

// Under 10% either way is "steady": a weekly average moves that much on its own.
function trendText(t) {
  if (!t || t.pct == null) return "—";
  if (Math.abs(t.pct) < 10) return "steady";
  return t.pct < 0 ? `${-t.pct}% faster` : `${t.pct}% slower`;
}
function trendClass(t) {
  if (!t || t.pct == null || Math.abs(t.pct) < 10) return styles.dim;
  return t.pct > 0 ? styles.slowText : undefined;
}

/* ── Performance ──────────────────────────────────────────────────────────── */

function PerfCard({ perf }) {
  if (!perf) return null;

  if (!perf.samples) {
    return (
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Load times</h3>
        <p className={styles.blurb}>
          No timing data yet. Measurements are collected in members&apos; browsers and shipped in
          batches, so the first numbers appear once people have used the site since this
          shipped.
        </p>
      </section>
    );
  }

  const series = (perf.daily ?? []).map((d) => d.avgMs ?? 0);

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Load times</h3>
      <p className={styles.blurb}>
        Measured in members&apos; browsers over the last {perf.windowDays} days, so it includes the
        network — the part server metrics can&apos;t see. {perf.samples.toLocaleString()} measurements.
      </p>

      {series.length > 1 && (
        <div className={styles.metaRow}>
          <span className={styles.dim}>Average API response, daily</span>
          <Sparkline values={series} width={120} height={22} title="Average API response time per day" />
        </div>
      )}

      <h4 className={styles.subTitle}>API calls</h4>
      <PerfTable rows={perf.api} nameHeader="Route" />

      <h4 className={styles.subTitle}>Tab opens</h4>
      <PerfTable rows={perf.tabs} nameHeader="Tab" />

      <p className={styles.note}>
        A tab time is from the click to that tab appearing — its code downloading and rendering,
        not its data arriving. The data is the API row underneath it, which is why the two are
        listed apart. p50/p95 come from a fixed histogram, so they land on bucket boundaries;
        <code> &gt;8s</code> means the bucket is open-ended, not that the number is exactly eight.
      </p>
    </section>
  );
}

function PerfTable({ rows = [], nameHeader }) {
  if (!rows.length) return <p className={styles.empty}>Nothing measured yet.</p>;

  return (
    <table className={`${styles.table} dataTable scrollTable`}>
      <thead>
        <tr>
          <th>{nameHeader}</th>
          <th>Calls</th>
          <th>Median</th>
          <th>p95</th>
          <th>Slowest</th>
          <th>Slow</th>
          <th>Failed</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className={styles.jobName}><code>{r.key}</code></td>
            <td>{r.samples.toLocaleString()}</td>
            <td>{fmtMs(r.p50)}</td>
            <td className={r.p95?.over ? styles.slowText : undefined}>{fmtMs(r.p95)}</td>
            <td className={styles.dim}>{r.maxMs != null ? fmtMs({ ms: r.maxMs, over: false }) : "—"}</td>
            <td className={r.slowPct >= 5 ? styles.slowText : styles.dim}>
              {r.slowPct ? `${r.slowPct}%` : "—"}
            </td>
            <td className={r.errors ? styles.slowText : styles.dim}>{r.errors || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// The open-ended bucket is rendered as "> 8s" rather than "8s": the histogram
// genuinely does not know where in the tail a sample landed, and printing a
// bare number would claim it does.
function fmtMs(p) {
  if (!p || p.ms == null) return "—";
  const s = p.ms >= 1000 ? `${(p.ms / 1000).toFixed(p.ms >= 10_000 ? 0 : 1)}s` : `${p.ms}ms`;
  return p.over ? `>${s}` : s;
}

/* ── Site totals ──────────────────────────────────────────────────────────── */

function SiteCard({ site }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>What&apos;s in here</h3>
      <div className={styles.statGrid}>
        {site.map((s) => (
          <StatTile key={s.table} label={s.label} value={s.rows.toLocaleString()} />
        ))}
      </div>
      <p className={styles.note}>
        Row estimates from the query planner, same source as Admin → Usage — exact counts would
        mean scanning every one of these tables to draw a number nobody acts on.
      </p>
    </section>
  );
}

