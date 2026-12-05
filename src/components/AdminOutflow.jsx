import React, { useState, useCallback, useEffect, useRef, useMemo } from "react";
import styles from "./AdminOutflow.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import { fmtIsk, timeAgo, fmtDate } from "../lib/format.js";
import {
  sortReasons, reasonTone, eventTitle, divisionLabel,
  filterTimeline, sortMembers, buildTimelineCsv, emptyStateFor,
} from "./outflowView.js";

// Admin → Outflow. "Did anyone take something?" in one screen.
//
// THE DESIGN PROBLEM THIS SOLVES. A corp wallet journal is roughly 95% market
// transactions, broker fees, rent and tax. Four raw tables — money, items,
// container logs, role changes — is four places to look, and leadership would
// look at none of them. So this is ONE ranked list built from all four, with
// the reasons each row was flagged shown as chips, and the operational noise
// scored out server-side rather than filtered in the browser.
//
// The scoring accepts false positives in exchange for recall, which is exactly
// why this panel is leadership-only and why nothing here posts to Discord: a
// false positive that names a corpmate as a thief in a channel is socially
// unrecoverable.

const WINDOWS = [
  { value: 86400, label: "24h" },
  { value: 7 * 86400, label: "7d" },
  { value: 30 * 86400, label: "30d" },
  { value: 90 * 86400, label: "90d" },
];

const FEED_FILTERS = [
  { value: "all", label: "Everything" },
  { value: "journal", label: "ISK" },
  { value: "movement", label: "Items" },
  { value: "roles", label: "Roles" },
];

const CAP_LABELS = {
  wallet: "wallet journal",
  assets: "hangar assets",
  containers: "container logs",
  roles: "role history",
};

export default function AdminOutflow({ auth }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // Starts true: this panel always loads on mount, so the honest initial state
  // is "loading". Starting false renders a blank panel for one frame, which
  // reads as "nothing to report" — the opposite of what it means.
  const [busy, setBusy] = useState(true);
  const [window_, setWindow] = useState(7 * 86400);
  const [feed, setFeed] = useState("all");
  const [member, setMember] = useState(null);
  const [sort, setSort] = useState({ key: "total", dir: "desc" });
  const [clearing, setClearing] = useState({});

  // Latest-request-wins: a quick window flip must not let the slower earlier
  // answer overwrite the one on screen.
  const seq = useRef(0);

  const load = useCallback(async (win, refresh) => {
    const mine = ++seq.current;
    setBusy(true); setError(null);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(
        `/api/admin/outflow/summary?window=${win}${refresh ? "&refresh=1" : ""}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Failed to read outflow");
      if (mine === seq.current) setData(j);
    } catch (e) {
      if (mine === seq.current) setError(e.message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [auth]);

  useEffect(() => { load(window_, false); }, [window_, load]);

  const clearEvent = useCallback(async (e) => {
    setClearing((c) => ({ ...c, [`${e.type}:${e.key}`]: true }));
    try {
      const token = await auth.getAccessToken();
      await fetch("/api/admin/outflow/review", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ eventType: e.type, eventKey: e.key, cleared: true }),
      });
      // Drop it locally rather than refetching — the summary is cached 10
      // minutes, so a refetch would hand back the row we just cleared.
      setData((d) => d && {
        ...d,
        timeline: d.timeline.filter((x) => !(x.type === e.type && x.key === e.key)),
      });
    } catch { /* leave it on screen; the next load will settle it */ }
  }, [auth]);

  const names = data?.names ?? {};
  const typeNames = data?.typeNames ?? {};
  const nameOf = (id) => (id == null ? null : names[id] ?? `#${id}`);

  const shown = useMemo(
    () => filterTimeline(data?.timeline ?? [], { type: feed, characterId: member }),
    [data, feed, member]
  );
  const members = useMemo(
    () => sortMembers(data?.members ?? [], sort.key, sort.dir),
    [data, sort]
  );

  const toggleSort = (key) => setSort((s) =>
    s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" });

  function downloadCsv() {
    const csv = buildTimelineCsv(shown, names, typeNames);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `conduit-outflow-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (busy && !data) return <SkeletonRows rows={8} label="Reading the corp ledger" />;
  if (error) return <div className="errorBanner">{error}</div>;
  if (!data) return null;

  const v = data.verdict ?? {};
  const feeds = data.feeds ?? {};

  return (
    <div className={styles.outflow}>
      {/* The verdict line. One dot, one sentence — the Health panel idiom. */}
      <div className={styles.section}>
        <div className={styles.verdictRow}>
          <span className={`${styles.dot} ${styles[`dot_${v.level ?? "none"}`]}`} />
          <span className={styles.verdictText}>{v.text}</span>
          <span className={styles.spacer} />
          <select
            className={styles.select}
            value={window_}
            onChange={(e) => setWindow(Number(e.target.value))}
            aria-label="Time window"
          >
            {WINDOWS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
          </select>
          <button className={styles.btnSm} disabled={busy} onClick={() => load(window_, true)}>
            ↻ Refresh
          </button>
        </div>

        <div className={styles.feedRow}>
          {["wallet", "assets", "containers", "roles"].map((c) => (
            <span
              key={c}
              className={`${styles.cap} ${data.capabilities?.includes(c) ? styles.capOn : styles.capOff}`}
              title={data.capabilities?.includes(c)
                ? `The stored Director grant can read the ${CAP_LABELS[c]}`
                : `Not granted — re-authorize from Admin → Members to enable the ${CAP_LABELS[c]}`}
            >
              {data.capabilities?.includes(c) ? "✓" : "✗"} {CAP_LABELS[c]}
            </span>
          ))}
          {feeds.journalAt && (
            <span className={styles.stamp}>ingested {timeAgo(feeds.journalAt)}</span>
          )}
        </div>

        {feeds.lastError && <div className={styles.warnLine}>{feeds.lastError}</div>}

        {/* An empty container-log feed reads as "nothing was taken". It means
            "we cannot see who takes anything". Say which. */}
        {feeds.containersPresent === false && (
          <div className={styles.noteLine}>
            No audit containers found — hangar movements are recorded but <strong>not attributed</strong>.
            Place Audit Log Secure Containers in the corp hangar to get per-pilot attribution.
          </div>
        )}
      </div>

      {/* Headline numbers. Losses red, matching the Killboard convention. */}
      <div className={styles.stats}>
        <div className={styles.stat}>
          <div className={styles.statLabel}>ISK out of corp wallets</div>
          <div className={`${styles.statValue} ${styles.bad}`}>{fmtIsk(data.totals?.iskOut ?? 0)}</div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statLabel}>Value of items removed</div>
          <div className={`${styles.statValue} ${styles.bad}`}>{fmtIsk(data.totals?.itemValueOut ?? 0)}</div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statLabel}>Role escalations</div>
          <div className={styles.statValue}>{data.totals?.roleGrants ?? 0}</div>
        </div>
      </div>

      {/* Per-member rollup — the table leadership actually wants. */}
      {members.length > 0 && (
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>By member</h3>
          <p className={styles.subTitle}>
            Alts folded into their main. Click a row to filter the timeline below.
          </p>
          <table className={`dataTable scrollTable ${styles.table}`}>
            <thead>
              <tr>
                <th>Pilot</th>
                <SortTh active={sort.key === "isk"} dir={sort.dir} onClick={() => toggleSort("isk")}>ISK out</SortTh>
                <SortTh active={sort.key === "items"} dir={sort.dir} onClick={() => toggleSort("items")}>Items out</SortTh>
                <SortTh active={sort.key === "roles"} dir={sort.dir} onClick={() => toggleSort("roles")}>Role grants</SortTh>
                <SortTh active={sort.key === "events"} dir={sort.dir} onClick={() => toggleSort("events")}>Flagged</SortTh>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr
                  key={m.characterId}
                  className={member === m.characterId ? styles.rowActive : undefined}
                  onClick={() => setMember(member === m.characterId ? null : m.characterId)}
                >
                  <td className={styles.pilotCell}>
                    {nameOf(m.characterId)}
                    {m.alts?.length > 0 && <span className={styles.altBadge}>+{m.alts.length}</span>}
                  </td>
                  <td className={m.iskOut ? styles.bad : undefined}>{fmtIsk(m.iskOut, { zeroDash: true })}</td>
                  <td className={m.itemValueOut ? styles.bad : undefined}>{fmtIsk(m.itemValueOut, { zeroDash: true })}</td>
                  <td>{m.roleGrants || "—"}</td>
                  <td>{m.events}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The ranked timeline. */}
      <div className={styles.section}>
        <div className={styles.timelineHead}>
          <h3 className={styles.sectionTitle}>Needs review</h3>
          <span className={styles.spacer} />
          {member != null && (
            <button className={styles.chipBtn} onClick={() => setMember(null)}>
              {nameOf(member)} ✕
            </button>
          )}
          {FEED_FILTERS.map((f) => (
            <button
              key={f.value}
              className={`${styles.filterBtn} ${feed === f.value ? styles.filterOn : ""}`}
              onClick={() => setFeed(f.value)}
            >
              {f.label}
            </button>
          ))}
          {shown.length > 0 && (
            <button className={styles.btnSm} onClick={downloadCsv}>⭳ CSV</button>
          )}
        </div>

        {shown.length === 0 ? (
          <div className={styles.empty}>
            {emptyStateFor({ configured: data.configured, capabilities: data.capabilities, feeds })}
          </div>
        ) : (
          <ul className={styles.timeline}>
            {shown.map((e) => (
              <li key={`${e.type}:${e.key}`} className={styles.event}>
                <div className={styles.eventMain}>
                  <span className={styles.when} title={fmtDate(e.at)}>{timeAgo(e.at)}</span>
                  <span className={styles.who}>{nameOf(e.characterId) ?? "—"}</span>
                  <span className={styles.what}>{eventTitle(e, typeNames)}</span>
                  {e.amount != null && (
                    <span className={styles.amount}>{fmtIsk(Math.abs(e.amount))}</span>
                  )}
                </div>
                <div className={styles.eventMeta}>
                  {sortReasons(e.reasons).map((r) => (
                    <span key={r} className={`${styles.chip} ${styles[`chip_${reasonTone(r)}`]}`}>{r}</span>
                  ))}
                  {e.detail && <span className={styles.detail}>{divisionLabel(e.detail)}</span>}
                  <span className={styles.spacer} />
                  <button
                    className={styles.clearBtn}
                    disabled={!!clearing[`${e.type}:${e.key}`]}
                    onClick={() => clearEvent(e)}
                    title="Mark reviewed — it stops appearing here"
                  >
                    ✓ Clear
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {data.capped && (
          <div className={styles.noteLine}>
            Showing the top-ranked events only — narrow the window to see the rest.
          </div>
        )}
      </div>

      {/* Wallet balances. */}
      {data.balances?.length > 0 && (
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>Corp wallets</h3>
          <div className={styles.wallets}>
            {data.balances.map((b) => (
              <div key={b.division} className={styles.wallet}>
                <div className={styles.statLabel}>Division {b.division}</div>
                <div className={styles.statValue}>{fmtIsk(b.balance)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
