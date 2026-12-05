import React, { useState, useEffect, useMemo, useCallback } from "react";
import styles from "./Inventory.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import { fmtIsk, timeAgo as timeAgoBase, fmtDate } from "../lib/format.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { docColor, sortRows, priceDrift, buildCsv, monthSeries } from "./doctrineLogic.js";

// The Doctrines tab's Sales sub-tab. Split out of Inventory.jsx because it is
// the one sub-tab whose state is genuinely local — the other two share the
// doctrine list, live contracts, resolved type ids and derived stock rows.

const fmt = (v) => fmtIsk(v);
const timeAgo = (ts) => timeAgoBase(ts) ?? "—";
const count = (n) => (n ?? 0).toLocaleString("en-US");

// Chart windows. The endpoint returns 24 months; the UI used to hard-code
// `.slice(-12)` and label it "last 12 months", so half the payload arrived and
// was dropped with no way to ask for it.
const MONTH_WINDOWS = [6, 12, 24];
const DEFAULT_MONTHS = 12;

// A section's sort state lives per table, so sorting By Fit doesn't reorder
// Recent Sales. `null` column means "server order", which is already the
// meaningful default (count descending).
function useSort(defaultCol, defaultDir = "desc") {
  const [sort, setSort] = useState({ col: defaultCol, dir: defaultDir });
  const toggle = (col) =>
    setSort((s) => (s.col === col ? { col, dir: s.dir === "asc" ? "desc" : "asc" } : { col, dir: "desc" }));
  return [sort, toggle];
}

// Download `text` as a file. The Blob/anchor/revoke dance matches SrpTab's CSV
// export; the row-to-CSV conversion itself is pure and unit-tested.
function downloadCsv(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// Collapsible section. These were plain <div>s wearing .collapseToggle, which
// carries cursor:pointer and a hover colour — so five headers lit up orange and
// did nothing. Real buttons, and they remember their state.
function Section({ id, title, meta, storageKey, actions, children }) {
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(`conduit:inventory:sales:${storageKey}`);
      return v === null ? true : JSON.parse(v);
    } catch { return true; }
  });
  const set = (next) => {
    setOpen(next);
    try { localStorage.setItem(`conduit:inventory:sales:${storageKey}`, JSON.stringify(next)); } catch { /* private mode */ }
  };
  return (
    <div className={styles.collapsible}>
      <button
        className={styles.collapseToggle}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => set(!open)}
      >
        <span className={styles.caret}>{open ? "▾" : "▸"}</span>
        {title}
        {meta && <span className={styles.configCount}>{meta}</span>}
      </button>
      {open && (
        <div id={id}>
          {actions && <div className={styles.sectionActions}>{actions}</div>}
          {children}
        </div>
      )}
    </div>
  );
}

function CsvButton({ onClick, label = "⬇ CSV" }) {
  return (
    <button className={styles.btnSm} onClick={onClick} title="Export this table as CSV">
      {label}
    </button>
  );
}

export default function InventorySales({ getAccessToken }) {
  const [sales, setSales] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Deep-linked view state. Defaults stay out of the URL.
  const [query, setQuery] = useState(() => readUrlParam("q") ?? "");
  const [months, setMonths] = useState(() => {
    const n = Number(readUrlParam("months"));
    return MONTH_WINDOWS.includes(n) ? n : DEFAULT_MONTHS;
  });

  const [docSort, toggleDocSort] = useSort("count");
  const [fitSort, toggleFitSort] = useSort("count");
  const [sellerSort, toggleSellerSort] = useSort("count");
  const [recentSort, toggleRecentSort] = useSort("accepted_at");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getAccessToken();
      if (!token) throw new Error("Not signed in");
      const res = await fetch("/api/inventory/sales", { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `sales ${res.status}`);
      }
      setSales(await res.json());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [getAccessToken]);

  useEffect(() => { load(); }, [load]);

  // Mirror view state into the URL. `null` deletes, so a default-view link is
  // just ?tab=inventory&sub=sales.
  useEffect(() => {
    writeUrlParams({
      q: query.trim() || null,
      months: months === DEFAULT_MONTHS ? null : months,
    });
  }, [query, months]);

  const q = query.trim().toLowerCase();
  const matches = (...fields) =>
    !q || fields.some((f) => String(f ?? "").toLowerCase().includes(q));

  const byDoctrine = useMemo(
    () => sortRows((sales?.byDoctrine ?? []).filter((g) => matches(g.doctrine)), docSort.col, docSort.dir),
    [sales, q, docSort] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const byFit = useMemo(
    () => sortRows((sales?.byFit ?? []).filter((f) => matches(f.doctrine, f.name)), fitSort.col, fitSort.dir),
    [sales, q, fitSort] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const topSellers = useMemo(
    () => sortRows((sales?.topSellers ?? []).filter((s) => matches(s.name)), sellerSort.col, sellerSort.dir),
    [sales, q, sellerSort] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const recent = useMemo(
    () => sortRows(
      (sales?.recent ?? []).filter((r) => matches(r.doctrine, r.entry_name, r.issuerName, r.acceptorName)),
      recentSort.col, recentSort.dir
    ),
    [sales, q, recentSort] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Zero-filled and extended to the current month — see `monthSeries`. A bare
  // `.slice(-months)` dropped quiet months out of the axis entirely.
  const chartMonths = useMemo(() => monthSeries(sales?.monthly, months), [sales, months]);

  const sortProps = (sort, toggle, col) => ({
    onClick: () => toggle(col),
    active: sort.col === col,
    dir: sort.dir,
  });

  const t = sales?.totals;
  // Month-over-month, from the rolling lastMonth the endpoint already computes
  // and the UI used to discard.
  const momPct = t && t.lastMonth > 0 ? ((t.thisMonth - t.lastMonth) / t.lastMonth) * 100 : null;

  return (
    <>
      <div className={styles.topBar}>
        <span className={styles.refreshedAt}>
          {loading ? "Loading sales…" : sales ? `${count(sales.totals.total)} total sales tracked` : "No sales loaded yet"}
        </span>
        <button className={styles.btn} onClick={load} disabled={loading}>
          {loading ? "REFRESHING…" : "↻ REFRESH"}
        </button>
      </div>

      {error && (
        <div className={styles.errBar}>
          <span>⚠ {error}</span>
          <button className={styles.btnSm} onClick={load} disabled={loading}>
            {loading ? "RETRYING…" : "↻ RETRY"}
          </button>
        </div>
      )}

      {loading && !sales && <SkeletonRows rows={8} label="Loading sales" />}

      {sales && sales.totals.total === 0 ? (
        <div className={styles.firstRun}>
          <div className={styles.firstRunTitle}>NO SALES TRACKED YET</div>
          <div className={styles.firstRunBody}>
            Doctrine contract sales are recorded whenever someone hits
            <strong> ↻ REFRESH</strong> in the Stock Status tab. ESI only
            returns finished contracts for ~30 days, so this table starts
            accumulating from the next refresh onward.
          </div>
        </div>
      ) : sales ? (
        <>
          {/* Each count is paired with its ISK — the endpoint computed both all
              along and the tiles showed only one side of each. */}
          <div className={styles.kpiBar}>
            <div className={styles.kpiTile}>
              <span className={styles.kpiVal}>{count(t.total)}</span>
              <span className={styles.kpiLabel}>All-Time Sales</span>
              <span className={styles.kpiSub}>{fmt(t.totalIsk)}</span>
            </div>
            <div className={styles.kpiTile}>
              <span className={styles.kpiVal}>{count(t.thisMonth)}</span>
              <span className={styles.kpiLabel}>This Month</span>
              <span className={styles.kpiSub}>
                {fmt(t.thisMonthIsk)}
                {momPct != null && (
                  <span className={momPct >= 0 ? styles.deltaUp : styles.deltaDown}>
                    {" "}{momPct >= 0 ? "▲" : "▼"}{Math.abs(Math.round(momPct))}%
                  </span>
                )}
              </span>
            </div>
            <div className={styles.kpiTile}>
              <span className={styles.kpiVal}>{count(t.thisYear)}</span>
              <span className={styles.kpiLabel}>This Year ({new Date().getUTCFullYear()})</span>
              <span className={styles.kpiSub}>{fmt(t.thisYearIsk)}</span>
            </div>
            <div className={`${styles.kpiTile} ${styles.kpiCost}`}>
              <span className={styles.kpiVal}>{count(t.lastMonth)}</span>
              <span className={styles.kpiLabel}>Previous 30 Days</span>
              <span className={styles.kpiSub}>{fmt(t.lastMonthIsk)}</span>
            </div>
          </div>

          <div className={styles.salesSearchRow}>
            <input
              type="search"
              className={styles.filterInput}
              aria-label="Search sales by doctrine, fitting, seller or buyer"
              placeholder="Search doctrine, fitting, seller or buyer…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {q && (
              <button className={styles.clearFilters} onClick={() => setQuery("")} title="Clear search">
                ✕ CLEAR
              </button>
            )}
          </div>

          <Section
            id="sales-monthly"
            storageKey="monthly"
            title="Sales by Month"
            meta={`last ${chartMonths.length || 0} months`}
            actions={
              <div className={styles.windowPicker} role="group" aria-label="Chart window">
                {MONTH_WINDOWS.map((m) => (
                  <button
                    key={m}
                    className={`${styles.docFilterPill} ${months === m ? styles.docFilterPillActive : ""}`}
                    aria-pressed={months === m}
                    onClick={() => setMonths(m)}
                  >
                    {m}M
                  </button>
                ))}
              </div>
            }
          >
            <div className={styles.salesChartPanel}>
              <SalesMonthlyChart monthly={chartMonths} />
            </div>
          </Section>

          <Section
            id="sales-by-doctrine"
            storageKey="byDoctrine"
            title="Sales by Doctrine"
            meta={`${byDoctrine.length} doctrines`}
            actions={
              <CsvButton
                onClick={() => downloadCsv(`doctrine-sales-by-doctrine-${today()}.csv`, buildCsv(byDoctrine, [
                  { key: "doctrine", label: "Doctrine" },
                  { key: "count", label: "Contracts" },
                  { key: "isk", label: "ISK Total" },
                  { label: "Avg Price", value: (g) => (g.count > 0 ? Math.round(g.isk / g.count) : "") },
                ]))}
              />
            }
          >
            <div className={styles.tableScroll}>
              <table className={`${styles.table} dataTable`}>
                <thead>
                  <tr>
                    <SortTh {...sortProps(docSort, toggleDocSort, "doctrine")}>Doctrine</SortTh>
                    <SortTh className={styles.num} {...sortProps(docSort, toggleDocSort, "count")}>Contracts</SortTh>
                    <SortTh className={styles.num} {...sortProps(docSort, toggleDocSort, "isk")}>ISK Total</SortTh>
                    <th className={styles.num}>Avg Price</th>
                  </tr>
                </thead>
                <tbody>
                  {byDoctrine.map((g) => (
                    <tr key={g.doctrine}>
                      <td><span className={styles.docTag} style={docColor(g.doctrine)}>{g.doctrine}</span></td>
                      <td className={styles.num}>{count(g.count)}</td>
                      <td className={styles.num}>{fmt(g.isk)}</td>
                      <td className={styles.num}>{g.count > 0 ? fmt(g.isk / g.count) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {byDoctrine.length === 0 && <div className={styles.empty}>No doctrines match this search.</div>}
          </Section>

          <Section
            id="sales-by-fit"
            storageKey="byFit"
            title="Sales by Fit"
            meta={`${byFit.length} fits`}
            actions={
              <CsvButton
                onClick={() => downloadCsv(`doctrine-sales-by-fit-${today()}.csv`, buildCsv(byFit, [
                  { key: "doctrine", label: "Doctrine" },
                  { key: "name", label: "Fitting" },
                  { key: "count", label: "Contracts" },
                  { key: "isk", label: "ISK Total" },
                  { label: "Avg Price", value: (f) => f.avgPrice ?? (f.count > 0 ? Math.round(f.isk / f.count) : "") },
                  { key: "recentAvgPrice", label: "Recent Avg (90d)" },
                  { key: "recentCount", label: "Recent Sales (90d)" },
                ]))}
              />
            }
          >
            <div className={styles.tableScroll}>
              <table className={`${styles.table} dataTable`}>
                <thead>
                  <tr>
                    <SortTh {...sortProps(fitSort, toggleFitSort, "doctrine")}>Doctrine</SortTh>
                    <SortTh {...sortProps(fitSort, toggleFitSort, "name")}>Fitting</SortTh>
                    <SortTh className={styles.num} {...sortProps(fitSort, toggleFitSort, "count")}>Contracts</SortTh>
                    <SortTh className={styles.num} {...sortProps(fitSort, toggleFitSort, "isk")}>ISK Total</SortTh>
                    <SortTh className={styles.num} {...sortProps(fitSort, toggleFitSort, "avgPrice")}>Avg Price</SortTh>
                    <SortTh className={styles.num} {...sortProps(fitSort, toggleFitSort, "recentAvgPrice")}>Recent Avg (90d)</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {byFit.map((f) => {
                    const avg = f.avgPrice ?? (f.count > 0 ? f.isk / f.count : null);
                    const drift = priceDrift(f);
                    const driftCls = drift?.significant ? (drift.pct > 0 ? styles.avgUp : styles.avgDown) : "";
                    const driftTitle = !drift ? undefined
                      : drift.significant
                        ? `${drift.pct > 0 ? "+" : ""}${Math.round(drift.pct * 100)}% vs all-time avg (${drift.recentCount} recent sales)`
                        : `${drift.recentCount} recent sale${drift.recentCount === 1 ? "" : "s"} — too few to compare against the all-time average`;
                    return (
                      <tr key={`${f.doctrine}|${f.name}`}>
                        <td><span className={styles.docTag} style={docColor(f.doctrine)}>{f.doctrine}</span></td>
                        <td>{f.name}</td>
                        <td className={styles.num}>{count(f.count)}</td>
                        <td className={styles.num}>{fmt(f.isk)}</td>
                        <td className={styles.num}>{avg != null ? fmt(avg) : "—"}</td>
                        <td className={`${styles.num} ${driftCls}`} title={driftTitle}>
                          {f.recentAvgPrice != null ? fmt(f.recentAvgPrice) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {byFit.length === 0 && <div className={styles.empty}>No fits match this search.</div>}
            <div className={styles.caption}>
              Recent Avg is highlighted only when it moves more than 10% off the
              all-time average <em>and</em> there are enough sales on both sides
              to mean anything.
            </div>
          </Section>

          {sales.topSellers?.length > 0 && (
            <Section
              id="sales-top-sellers"
              storageKey="topSellers"
              title="Top Sellers"
              meta={`${topSellers.length} members`}
              actions={
                <CsvButton
                  onClick={() => downloadCsv(`doctrine-sales-top-sellers-${today()}.csv`, buildCsv(topSellers, [
                    { label: "Member", value: (s) => s.name || `Character ${s.id}` },
                    { key: "count", label: "Contracts" },
                    { key: "isk", label: "ISK Total" },
                  ]))}
                />
              }
            >
              <div className={styles.tableScroll}>
                <table className={`${styles.table} dataTable`}>
                  <thead>
                    <tr>
                      <SortTh {...sortProps(sellerSort, toggleSellerSort, "name")}>Member</SortTh>
                      <SortTh className={styles.num} {...sortProps(sellerSort, toggleSellerSort, "count")}>Contracts</SortTh>
                      <SortTh className={styles.num} {...sortProps(sellerSort, toggleSellerSort, "isk")}>ISK Total</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {topSellers.map((s) => (
                      <tr key={s.id}>
                        <td>{s.name || `Character ${s.id}`}</td>
                        <td className={styles.num}>{count(s.count)}</td>
                        <td className={styles.num}>{fmt(s.isk)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* The asymmetry is deliberate server-side and used to be invisible. */}
              <div className={styles.caption}>
                Counts every ship contract sold, including off-doctrine ones — so
                these totals will not reconcile with Sales by Doctrine above.
              </div>
            </Section>
          )}

          <Section
            id="sales-recent"
            storageKey="recent"
            title="Recent Sales"
            meta={`last ${recent.length}`}
            actions={
              <CsvButton
                onClick={() => downloadCsv(`doctrine-sales-recent-${today()}.csv`, buildCsv(recent, [
                  { key: "accepted_at", label: "Accepted (UTC)" },
                  { key: "doctrine", label: "Doctrine" },
                  { key: "entry_name", label: "Fitting" },
                  { label: "Seller", value: (r) => r.issuerName || (r.issuer_id ? `Character ${r.issuer_id}` : "") },
                  { label: "Buyer", value: (r) => r.acceptorName || (r.acceptor_id ? `Character ${r.acceptor_id}` : "") },
                  { key: "price", label: "Price" },
                ]))}
              />
            }
          >
            <div className={styles.tableScroll}>
              <table className={`${styles.table} dataTable`}>
                <thead>
                  <tr>
                    <SortTh {...sortProps(recentSort, toggleRecentSort, "accepted_at")}>When</SortTh>
                    <SortTh {...sortProps(recentSort, toggleRecentSort, "doctrine")}>Doctrine</SortTh>
                    <SortTh {...sortProps(recentSort, toggleRecentSort, "entry_name")}>Fitting</SortTh>
                    <SortTh {...sortProps(recentSort, toggleRecentSort, "issuerName")}>Seller</SortTh>
                    <SortTh {...sortProps(recentSort, toggleRecentSort, "acceptorName")}>Buyer</SortTh>
                    <SortTh className={styles.num} {...sortProps(recentSort, toggleRecentSort, "price")}>Price</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((r) => (
                    <tr key={r.contract_id}>
                      <td title={fmtDate(r.accepted_at)}>{timeAgo(Date.parse(r.accepted_at))}</td>
                      <td><span className={styles.docTag} style={docColor(r.doctrine)}>{r.doctrine}</span></td>
                      <td>{r.entry_name}</td>
                      <td>{r.issuerName || (r.issuer_id ? `Character ${r.issuer_id}` : "—")}</td>
                      <td>{r.acceptorName || (r.acceptor_id ? `Character ${r.acceptor_id}` : "—")}</td>
                      <td className={styles.num}>{r.price != null ? fmt(r.price) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {recent.length === 0 && <div className={styles.empty}>No recent sales match this search.</div>}
          </Section>
        </>
      ) : null}
    </>
  );
}

// Monthly sales bar chart — inline SVG so it doesn't drag in a chart lib.
// Each bar's height is proportional to that month's contract count; the ISK
// total appears in the tooltip.
export function SalesMonthlyChart({ monthly }) {
  if (!monthly || monthly.length === 0) {
    return <div className={styles.empty}>No monthly data yet.</div>;
  }
  const width = 640;
  const height = 150;
  const padL = 34, padR = 8, padT = 12, padB = 22;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const max = Math.max(...monthly.map((m) => m.count), 1);
  const baseY = padT + innerH;
  const slot = innerW / monthly.length;
  const barW = Math.max(4, Math.min(38, slot * 0.62));
  // Every month label is unreadable past a year's worth once the viewBox is
  // scaled down to a phone, so thin them out and let January carry the year.
  const labelStep = Math.ceil(monthly.length / 12);

  return (
    <div className={styles.salesChartWrap}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={styles.salesChart} aria-hidden="true">
        {/* Scale: without the peak written down, a bar chart says only which
            month was busiest, not by how much. */}
        <line x1={padL} y1={padT} x2={width - padR} y2={padT} className={styles.salesGrid} />
        <line x1={padL} y1={baseY} x2={width - padR} y2={baseY} className={styles.salesAxis} />
        <text x={padL - 6} y={padT + 4} textAnchor="end" className={styles.salesAxisLabel}>{max}</text>
        <text x={padL - 6} y={baseY} textAnchor="end" className={styles.salesAxisLabel}>0</text>

        {monthly.map((m, i) => {
          const h = (m.count / max) * innerH;
          const x = padL + slot * i + (slot - barW) / 2;
          const y = baseY - h;
          const isJan = m.month.endsWith("-01");
          const showLabel = isJan || i % labelStep === 0 || i === monthly.length - 1;
          return (
            <g key={m.month}>
              <rect
                x={x}
                y={m.count > 0 ? y : baseY - 1}
                width={barW}
                height={m.count > 0 ? Math.max(2, h) : 1}
                rx="2"
                className={m.count > 0 ? styles.salesBar : styles.salesBarEmpty}
              >
                <title>{`${m.month} — ${m.count} sale${m.count === 1 ? "" : "s"} · ${fmt(m.isk)} ISK`}</title>
              </rect>
              {showLabel && (
                <text x={x + barW / 2} y={height - 7} textAnchor="middle" className={styles.salesBarLabel}>
                  {isJan ? `'${m.month.slice(2, 4)}` : m.month.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {/* The <title>s above are unreachable to a screen reader once the svg is
          one image, so the same numbers are also a real table, visually hidden. */}
      <table className={styles.visuallyHidden}>
        <caption>Doctrine sales by month</caption>
        <thead>
          <tr><th scope="col">Month</th><th scope="col">Sales</th><th scope="col">ISK</th></tr>
        </thead>
        <tbody>
          {monthly.map((m) => (
            <tr key={m.month}>
              <td>{m.month}</td>
              <td>{m.count}</td>
              <td>{fmt(m.isk)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
