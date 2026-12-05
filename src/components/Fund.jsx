import React, { useState, useEffect, useCallback, useRef } from "react";
import styles from "./Fund.module.css";
import { fmtIsk, fmtDate } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import StatTile from "./StatTile.jsx";
import InfoTip from "./InfoTip.jsx";
import FundPayouts from "./FundPayouts.jsx";
import FundRecord from "./FundRecord.jsx";
import FundHero from "./FundHero.jsx";
import FundInvestors from "./FundInvestors.jsx";
import FundTiles from "./FundTiles.jsx";
import { showToast } from "../lib/toast.js";
import {
  KINDS,
  MONTH_STATUS_LABEL,
  buildInvestorCsv,
  buildLedgerCsv,
  defaultPayoutMonth,
  defaultFlatRateMonth,
  interestBannerText,
  kindClassKey,
  kindLabel,
  ledgerQuery,
  bracketRows,
  scheduleCeiling,
  dayLabel,
  monthLabel,
  pctLabel,
  rateLabel,
  shortIsk,
} from "./fundLogic.js";

// The Trust Fund tab. Laid out for the two people who use it:
//   - a viewer reads, top down: their own investment (if they have one), the
//     four numbers that matter, how interest works, who's in, what happened;
//   - leadership gets the two jobs they actually do, at the top and open by
//     default — tick off this month's payouts as the ISK is sent, and record a
//     deposit or withdrawal in one line.

const LEDGER_PAGE = 25;

const kindClass = (k) => styles[kindClassKey(k)];

// A non-JSON body — an HTML 502 from the edge, say — must not reach the user as
// "Unexpected token '<'".
async function readJson(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return null; }
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Fund({ auth }) {
  const [summary,      setSummary]      = useState(null);
  const [ledger,       setLedger]       = useState(null);
  const [hasMore,      setHasMore]      = useState(false);
  const [error,        setError]        = useState(null);
  const [showTools,    setShowTools]    = useState(true);
  const [payMonth,     setPayMonth]     = useState(null);
  const [prefill,      setPrefill]      = useState(null);
  const [editingEntry, setEditingEntry] = useState(null);
  const [busy,         setBusy]         = useState(false);
  const [filterKind,   setFilterKind]   = useState("");
  const abortRef = useRef(null);
  const recordRef = useRef(null);
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; abortRef.current?.abort(); }, []);

  const fetchLedger = useCallback(async (headers, signal, offset) => {
    const qs = ledgerQuery({ limit: LEDGER_PAGE, offset, kind: filterKind });
    const res = await fetch(`/api/fund/ledger?${qs}`, { headers, signal });
    const body = await readJson(res);
    if (!res.ok) throw new Error(body?.error || `Failed to load ledger (${res.status})`);
    return body;
  }, [filterKind]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const headers = { Authorization: `Bearer ${token}` };
      const [sRes, l] = await Promise.all([
        fetch("/api/fund/summary", { headers, signal: ctrl.signal }),
        fetchLedger(headers, ctrl.signal, 0),
      ]);
      const sBody = await readJson(sRes);
      if (!sRes.ok) throw new Error(sBody?.error || `Failed to load summary (${sRes.status})`);
      if (!mounted.current) return;
      setSummary(sBody);
      setLedger(l.entries ?? []);
      setHasMore(Boolean(l.hasMore));
    } catch (err) {
      // Deliberately does NOT clear `summary`: a transient blip used to blank
      // the whole tab, throwing away data that was already on screen.
      if (err.name !== "AbortError" && mounted.current) setError(err.message);
    }
  }, [auth, fetchLedger]);

  useEffect(() => { load(); }, [load]);

  async function loadMore() {
    if (busy) return;
    setBusy(true);
    try {
      const token = await auth.getAccessToken();
      const body = await fetchLedger({ Authorization: `Bearer ${token}` }, undefined, ledger?.length ?? 0);
      if (!mounted.current) return;
      setLedger((prev) => [...(prev ?? []), ...(body.entries ?? [])]);
      setHasMore(Boolean(body.hasMore));
    } catch (err) {
      if (mounted.current) setError(err.message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  // Soft delete + Undo. The server archives the row rather than erasing it, so
  // the toast's Undo is a real restore rather than a re-insert under a new id.
  async function removeEntry(entry) {
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/fund/ledger/${entry.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await readJson(res))?.error || "Delete failed");
      setLedger((prev) => (prev ?? []).filter((e) => e.id !== entry.id));
      showToast("Entry deleted", {
        actionLabel: "Undo",
        onAction: () => restoreEntry(entry),
        duration: 10000,
      });
      load();
    } catch (err) {
      if (mounted.current) setError(err.message);
    }
  }

  async function restoreEntry(entry) {
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/fund/ledger/${entry.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ restore: true }),
      });
      if (!res.ok) throw new Error((await readJson(res))?.error || "Restore failed");
      showToast("Entry restored");
      load();
    } catch (err) {
      showToast(`Restore failed: ${err.message}`);
    }
  }

  // An investor row's Deposit / Withdraw: fill the record form and bring it
  // into view. A fresh object each click so the same row twice still fires.
  function startEntry(inv, action) {
    setShowTools(true);
    setPrefill({ name: inv.characterName, action });
    recordRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }

  const currentMonth = summary?.currentMonth ?? "";

  // Only a first-load failure replaces the tab. Once there is data on screen the
  // error becomes a dismissible strip above it — losing everything you were
  // reading because one refresh blipped is the wrong trade.
  if (error && !summary) {
    return (
      <div className={styles.wrap}>
        <div className={styles.topBar}>
          <h2 className={styles.title}>#trustfund</h2>
        </div>
        <div className={styles.error} role="alert">⚠ {error}</div>
        <div className={styles.formActions}>
          <button className={styles.btn} onClick={load}>Retry</button>
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className={styles.wrap}>
        <div className={styles.topBar}>
          <h2 className={styles.title}>#trustfund</h2>
        </div>
        <SkeletonRows rows={6} label="Loading trust fund" />
      </div>
    );
  }

  const {
    currentRatePct, isLeader, totals, investors,
    monthlyActivity, firstActivityMonth, interestStatus,
    currentModel, nextMonth: followingMonth, nextModel, nextRatePct,
    schedule, upcomingSchedule, earningCap, viewerCharacterId, growth,
  } = summary;
  const tieredSince = (schedule ?? upcomingSchedule)?.since ?? null;
  const me = investors.find((i) => viewerCharacterId != null && i.characterId === viewerCharacterId && !i.dormant);
  const thisMonthStatus = (interestStatus ?? []).find((m) => m.month === currentMonth)?.status;
  const bannerText = interestBannerText(interestStatus);
  const year = currentMonth.slice(0, 4);
  const colCount = isLeader ? 6 : 5;

  return (
    <div className={styles.wrap}>
      <div className={styles.topBar}>
        <div>
          <h2 className={styles.title}>#trustfund</h2>
          <span className={styles.subtitle}> · pooled investment fund</span>
        </div>
        <div className={styles.actionGroup}>
          <button className={`${styles.btn} ${styles.btnGhost}`} onClick={load} title="Reload the fund">
            ↻ Refresh
          </button>
          {isLeader && (
            <button className={styles.btn} aria-expanded={showTools} onClick={() => setShowTools((v) => !v)}>
              {showTools ? "Hide tools" : "Manage fund"}
            </button>
          )}
        </div>
      </div>

      {/* A refresh that failed while data is already on screen. */}
      {error && (
        <div className={styles.error} role="alert">
          ⚠ {error}{" "}
          <button className={styles.linkBtn} onClick={load}>Retry</button>{" "}
          <button className={styles.linkBtn} onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      <FundHero
        principal={totals.principal}
        investorCount={totals.investorCount}
        growth={growth}
        firstActivityMonth={firstActivityMonth}
        currentMonth={currentMonth}
        schedule={schedule}
        upcomingSchedule={upcomingSchedule}
      />

      {/* Past months still owed. Leadership sees the same months as chips on
          the payout checklist, so the banner is for everyone else. */}
      {bannerText && !(isLeader && showTools) && (
        <div className={styles.notice} role="status">
          <strong>Interest catching up:</strong> {bannerText}.
        </div>
      )}

      {me && <YourInvestment inv={me} currentMonth={currentMonth} nextMonth={followingMonth} earningCap={earningCap} />}

      <FundTiles
        currentMonth={currentMonth}
        followingMonth={followingMonth}
        year={year}
        totals={totals}
        thisMonth={(interestStatus ?? []).find((m) => m.month === currentMonth) ?? null}
        currentLabel={`${rateLabel(currentModel, currentRatePct)}${thisMonthStatus ? ` · ${MONTH_STATUS_LABEL[thisMonthStatus] ?? thisMonthStatus}` : ""}`}
        nextLabel={rateLabel(nextModel, nextRatePct)}
        growth={growth}
      />

      {/* Leadership: the two jobs, open by default. */}
      {isLeader && showTools && (
        <div className={styles.toolsGrid}>
          <FundPayouts
            auth={auth}
            month={payMonth ?? defaultPayoutMonth(interestStatus, currentMonth)}
            onMonthChange={setPayMonth}
            onChanged={load}
          />
          <div className={`${styles.panel} ${styles.panelLeadership}`} ref={recordRef}>
            <FundRecord
              auth={auth}
              currentMonth={currentMonth}
              tieredSince={tieredSince}
              investors={investors}
              prefill={prefill}
              onChange={load}
            />
          </div>
        </div>
      )}
      {isLeader && showTools && tieredSince && tieredSince > firstActivityMonth && (
        <details className={styles.legacyTools}>
          <summary>Flat rates for months before {monthLabel(tieredSince)}</summary>
          <DeclareRateForm auth={auth} currentMonth={currentMonth} tieredSince={tieredSince} onChange={load} />
        </details>
      )}

      {(schedule || upcomingSchedule) && (
        <InterestSchedule
          schedule={schedule}
          upcomingSchedule={upcomingSchedule}
          earningCap={earningCap}
        />
      )}

      {/* Investors */}
      <div className={styles.topBar}>
        <h2 className={styles.title}>Investors</h2>
        {investors.length > 0 && (
          <button
            className={`${styles.btn} ${styles.btnGhost}`}
            onClick={() => download("trustfund-investors.csv", buildInvestorCsv(investors))}
          >
            ⭳ Export CSV
          </button>
        )}
      </div>
      {investors.length === 0 && (
        <div className={styles.empty}>
          No investors yet. {isLeader ? "Record the first deposit above." : ""}
        </div>
      )}
      {investors.length > 0 && (
        <FundInvestors
          investors={investors}
          principal={totals.principal}
          currentMonth={currentMonth}
          followingMonth={followingMonth}
          currentModel={currentModel}
          nextModel={nextModel}
          earningCap={earningCap}
          isLeader={isLeader}
          onEntry={startEntry}
        />
      )}

      {/* Ledger feed */}
      <div className={styles.topBar}>
        <h2 className={styles.title}>Activity</h2>
        <div className={styles.actionGroup}>
          <select
            className={styles.selectSm}
            aria-label="Show"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value)}
          >
            <option value="">Everything</option>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}s</option>)}
          </select>
          {ledger?.length > 0 && (
            <button
              className={`${styles.btn} ${styles.btnGhost}`}
              onClick={() => download("trustfund-ledger.csv", buildLedgerCsv(ledger))}
            >
              ⭳ Export CSV
            </button>
          )}
        </div>
      </div>
      {(!ledger || ledger.length === 0) && (
        <div className={styles.empty}>
          {filterKind ? "Nothing of that kind yet." : "No activity yet."}
        </div>
      )}
      {ledger && ledger.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col" className={styles.left}>Date</th>
                <th scope="col" className={styles.left}>Investor</th>
                <th scope="col">What</th>
                <th scope="col" className={styles.right}>Amount</th>
                <th scope="col" className={styles.left}>Note</th>
                {isLeader && <th scope="col"><span className={styles.srOnly}>Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {ledger.map((e) => {
                if (editingEntry?.id === e.id) {
                  return (
                    <EditLedgerRow
                      key={e.id}
                      entry={editingEntry}
                      auth={auth}
                      colSpan={colCount}
                      onDone={() => { setEditingEntry(null); load(); }}
                      onCancel={() => setEditingEntry(null)}
                    />
                  );
                }
                const recordedMonth = String(e.recordedAt ?? "").slice(0, 7);
                return (
                  <tr key={e.id}>
                    <td
                      className={`${styles.left} ${styles.dim} ${styles.nowrap}`}
                      title={`Recorded by ${e.recordedByName ?? "unknown"}${e.editedAt ? ` · edited ${fmtDate(e.editedAt)}${e.editedByName ? ` by ${e.editedByName}` : ""}` : ""}`}
                    >
                      {dayLabel(e.recordedAt)}
                      {e.effectiveMonth && e.effectiveMonth !== recordedMonth && (
                        <span className={styles.helperText}> · for {monthLabel(e.effectiveMonth)}</span>
                      )}
                      {e.editedAt && <span className={styles.editedMark}> (edited)</span>}
                    </td>
                    <td className={styles.left}>{e.characterName ?? `#${e.characterId}`}</td>
                    <td>
                      <span className={`${styles.kindBadge} ${kindClass(e.kind)}`}>
                        {kindLabel(e.kind)}
                      </span>
                    </td>
                    {/* Interest is paid OUT to the investor, so it carries no
                        "+": a plus here reads as money into the fund. */}
                    <td className={`${styles.right} ${styles.nowrap} ${e.kind === "interest" ? styles.return : e.amount >= 0 ? styles.amountPositive : styles.amountNegative}`}>
                      {e.kind !== "interest" && e.amount > 0 ? "+" : ""}{fmtIsk(e.amount)}
                    </td>
                    <td className={`${styles.left} ${styles.dim}`}>{e.notes ?? ""}</td>
                    {isLeader && (
                      <td className={styles.actionsCell}>
                        <button
                          className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                          onClick={() => setEditingEntry(e)}
                        >
                          Edit
                        </button>
                        <ConfirmButton
                          className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`}
                          confirmLabel="Really delete?"
                          onConfirm={() => removeEntry(e)}
                        >
                          Delete
                        </ConfirmButton>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {hasMore && (
        <div className={styles.formActions}>
          <button className={`${styles.btn} ${styles.btnGhost}`} onClick={loadMore} disabled={busy}>
            {busy ? "Loading…" : "Load more"}
          </button>
        </div>
      )}

      {/* Trends, last: useful context, not what anyone opens the tab for. */}
      <div className={styles.miniPanel}>
        <ActivityChart data={monthlyActivity ?? []} inceptionMonth={firstActivityMonth} />
      </div>
    </div>
  );
}

// ── Your investment (the viewer's own row, if they're an investor) ─────────

export function YourInvestment({ inv, currentMonth, nextMonth, earningCap }) {
  return (
    <div className={`${styles.panel} ${styles.yourPanel}`}>
      <span className={styles.panelTitle}>Your investment</span>
      <div className={styles.statGrid}>
        <StatTile big label="Your balance" value={`${fmtIsk(inv.balance)} ISK`}
          sub={inv.aboveEarningCap ? `first ${shortCap(earningCap)} earns interest` : undefined} />
        <StatTile label={`Interest for ${monthLabel(currentMonth)}`} value={inv.monthlyReturn > 0 ? `${fmtIsk(inv.monthlyReturn)} ISK` : "—"}
          sub={inv.effectivePct != null ? `${pctLabel(inv.effectivePct)} of your balance` : "not earning this month"} />
        {nextMonth && (
          <StatTile label={`${monthLabel(nextMonth)} (estimate)`} value={inv.nextMonthReturn > 0 ? `${fmtIsk(inv.nextMonthReturn)} ISK` : "—"}
            sub={inv.nextEffectivePct != null ? `${pctLabel(inv.nextEffectivePct)} of your balance` : undefined} />
        )}
        <StatTile label="Paid to you so far" value={inv.interestPaid > 0 ? `${fmtIsk(inv.interestPaid)} ISK` : "—"} />
      </div>
    </div>
  );
}

// ── Monthly activity bars (deposits in / payouts out) ──────────────────────

export function ActivityChart({ data, inceptionMonth }) {
  // Hide just the inception month's *deposits*: those are the one-off backdated
  // principal seed imported from the old tracking spreadsheet, and their
  // lump-sum size would dwarf every ongoing month and flatten the chart. The
  // month's payouts (e.g. the real interest paid for that month) are kept, so
  // the bar still shows. Only applied when the inception month is the earliest
  // row in view (older funds whose window has scrolled past inception keep
  // every visible month untouched).
  const all = data ?? [];
  const excluded = inceptionMonth && all[0]?.month === inceptionMonth;
  const rows = excluded
    ? all.map((d) => (d.month === inceptionMonth ? { ...d, deposits: 0 } : d))
    : all;
  const max = Math.max(1, ...rows.map((d) => Math.max(d.deposits, d.payouts)));
  const hasAny = rows.some((d) => d.deposits || d.payouts);
  return (
    <div className={styles.chartWrap}>
      <div className={styles.chartHeader}>
        <span className={styles.chartLabel}>Monthly activity</span>
        <span className={styles.actLegend}>
          {excluded && <span className={styles.dim} title={`${inceptionMonth} backdated deposits hidden so the seed import doesn't skew the scale — payouts (e.g. interest) still shown`}>excl. {inceptionMonth} deposits</span>}
          <span className={styles.actKeyIn}>deposits</span>
          <span className={styles.actKeyOut}>payouts</span>
        </span>
      </div>
      {!hasAny ? (
        <div className={styles.chartEmpty}>No activity in range</div>
      ) : (
        <>
          <div className={styles.actChart}>
            {rows.map((d) => (
              <div
                key={d.month}
                className={styles.actCol}
                title={`${d.month}\n+${fmtIsk(d.deposits)} ISK in\n−${fmtIsk(d.payouts)} ISK out`}
              >
                <div className={styles.actUp}>
                  <div className={styles.actBarIn} style={{ height: `${(d.deposits / max) * 100}%` }} />
                </div>
                <div className={styles.actDown}>
                  <div className={styles.actBarOut} style={{ height: `${(d.payouts / max) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className={styles.miniAxis}>
            <span>{rows[0]?.month}</span>
            <span>{rows[rows.length - 1]?.month}</span>
          </div>
        </>
      )}
    </div>
  );
}

// ── Interest schedule ──────────────────────────────────────────────────────

const shortCap = (cap) => (cap ? shortIsk(cap) : "30B");


// The marginal brackets, straight from the API's `schedule` / `upcomingSchedule`
// (RATE_SCHEDULES on the server), plus the timing rules a member needs to read
// their own payout.
export function InterestSchedule({ schedule, upcomingSchedule, earningCap }) {
  const shown = upcomingSchedule ?? schedule;
  if (!shown) return null;
  const rows = bracketRows(shown.brackets);
  const ceiling = scheduleCeiling(shown.brackets);
  const heading = upcomingSchedule
    ? `Interest schedule — starts ${monthLabel(upcomingSchedule.since)}`
    : `Interest schedule — since ${monthLabel(schedule.since)}`;
  return (
    <div className={styles.panel}>
      <span className={styles.panelTitle}>{heading}</span>
      <span className={styles.panelSubtitle}>
        Monthly rates, applied slice by slice like tax brackets — adding ISK never lowers
        what the ISK already in earns.
      </span>
      {ceiling && (
        <div className={styles.scheduleCeiling}>
          <span className={styles.scheduleCeilingValue}>{fmtIsk(ceiling.amount)} ISK a month</span>
          <span>
            the most any balance earns, reached at {shortIsk(ceiling.balance)}
            {ceiling.effectivePct != null ? ` (${pctLabel(ceiling.effectivePct)} of ${shortIsk(ceiling.balance)})` : ""}
          </span>
        </div>
      )}
      <div className={styles.tableWrap}>
        <table className={`dataTable ${styles.table} ${styles.scheduleTable}`}>
          <thead>
            <tr>
              <th scope="col">Slice of your balance</th>
              <th scope="col">Rate on this slice</th>
              <th scope="col">This slice adds</th>
              <th scope="col">
                Total a month with this much{" "}
                <InfoTip label="About the running total" align="end">
                  What a balance at the top of each slice earns in all, every slice below it
                  included, and that as a share of the whole balance. A 10B balance earns
                  4% on its first 2B plus 2% on the next 8B, not 2% on all of it.
                </InfoTip>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={r.ratePct === 0 ? styles.rowSkipped : undefined}>
                <td>{r.label}</td>
                <td className={r.ratePct === 0 ? undefined : styles.rateCell}>{r.ratePct === 0 ? "no interest" : pctLabel(r.ratePct)}</td>
                <td className={r.ratePct === 0 ? styles.dim : undefined}>
                  {r.ratePct === 0 ? "—" : `+${fmtIsk(r.maxMonthly)}`}
                </td>
                <td className={styles.return}>
                  {r.ratePct === 0
                    ? <span className={styles.dim}>stays {fmtIsk(r.totalAtTop)} ISK</span>
                    : <>
                        {fmtIsk(r.totalAtTop)} ISK
                        <span className={styles.helperText}> at {shortIsk(r.top)} · {pctLabel(r.effectivePctAtTop)}</span>
                      </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={styles.scheduleRules}>
        <li>Deposits start earning the month after they arrive.</li>
        <li>ISK withdrawn earns nothing in the month it leaves.</li>
        <li>
          You can deposit more than {shortCap(earningCap)}, but only the first{" "}
          {shortCap(earningCap)} earns interest.
        </li>
      </ul>
    </div>
  );
}


// ── Legacy flat rates ──────────────────────────────────────────────────────

function DeclareRateForm({ auth, currentMonth, tieredSince, onChange }) {
  const [month,   setMonth]   = useState(defaultFlatRateMonth(currentMonth, tieredSince));
  const [ratePct, setRatePct] = useState("2.00");
  const [reason,  setReason]  = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error,   setError]   = useState(null);
  const [success, setSuccess] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/fund/rates", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          month,
          ratePct: parseFloat(ratePct),
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to declare rate");
      setSuccess(`Set ${month} to ${data.rate.ratePct}%.`);
      setReason("");
      onChange?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
      <span className={styles.panelSubtitle}>
        Declare a flat rate for a month (overrides the standard 2.00%)
        {tieredSince ? ` — only months before ${tieredSince}; from then the tiered schedule applies` : ""}
      </span>
      {error   && <div className={styles.error}>⚠ {error}</div>}
      {success && <div className={styles.success}>✓ {success}</div>}
      <div className={styles.formGrid} style={{ marginTop: 10 }}>
        <div className={styles.fieldRow}>
          <label className={styles.label}>Month</label>
          <input
            className={styles.input}
            type="text"
            pattern="\d{4}-\d{2}"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            required
          />
        </div>
        <div className={styles.fieldRow}>
          <label className={styles.label}>Rate %</label>
          <select className={styles.select} value={ratePct} onChange={(e) => setRatePct(e.target.value)}>
            <option value="1.00">1.00</option>
            <option value="1.50">1.50</option>
            <option value="2.00">2.00 (standard)</option>
            <option value="2.50">2.50</option>
          </select>
        </div>
        <div className={styles.fieldRow} style={{ gridColumn: "span 2" }}>
          <label className={styles.label}>Reason</label>
          <input
            className={styles.input}
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. 1500+ kills milestone hit"
            maxLength={500}
            required
          />
        </div>
      </div>
      <div className={styles.formActions} style={{ marginTop: 14 }}>
        <button className={styles.btn} type="submit" disabled={submitting || !reason.trim()}>
          {submitting ? "Saving…" : "Declare rate"}
        </button>
      </div>
    </form>
  );
}

// ── Inline ledger row: edit ────────────────────────────────────────────────

function EditLedgerRow({ entry, auth, colSpan, onDone, onCancel }) {
  const [kind,           setKind]           = useState(entry.kind);
  const [amount,         setAmount]         = useState(String(Math.abs(entry.amount)));
  const [effectiveMonth, setEffectiveMonth] = useState(entry.effectiveMonth);
  const [notes,          setNotes]          = useState(entry.notes ?? "");
  const [submitting,     setSubmitting]     = useState(false);
  const [error,          setError]          = useState(null);

  async function save(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/fund/ledger/${entry.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          kind,
          amount: parseFloat(amount),
          effectiveMonth,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update entry");
      if (data.warning) showToast(data.warning, { duration: 10000 });
      onDone();
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  return (
    <tr className={styles.editRow}>
      <td colSpan={colSpan}>
        <form onSubmit={save} className={styles.inlineForm}>
          <span className={styles.panelSubtitle}>
            Editing entry for {entry.characterName ?? `#${entry.characterId}`}
          </span>
          {error && <div className={styles.error}>⚠ {error}</div>}
          <div className={styles.formGrid} style={{ marginTop: 8 }}>
            <div className={styles.fieldRow}>
              <label className={styles.label}>Kind</label>
              <select className={styles.select} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="deposit">Deposit</option>
                <option value="withdrawal">Withdrawal</option>
                <option value="interest">Interest payout</option>
                <option value="adjustment">Adjustment</option>
              </select>
            </div>
            <div className={styles.fieldRow}>
              <label className={styles.label}>Amount (ISK)</label>
              <input
                className={styles.input}
                type="number"
                min="0"
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
            <div className={styles.fieldRow}>
              <label className={styles.label}>Effective month</label>
              <input
                className={styles.input}
                type="text"
                pattern="\d{4}-\d{2}"
                value={effectiveMonth}
                onChange={(e) => setEffectiveMonth(e.target.value)}
                required
              />
            </div>
            <div className={styles.fieldRow}>
              <label className={styles.label}>Notes</label>
              <input
                className={styles.input}
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
              />
            </div>
          </div>
          <div className={styles.formActions} style={{ marginTop: 10 }}>
            <button className={styles.btn} type="submit" disabled={submitting || !amount}>
              {submitting ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              onClick={onCancel}
              disabled={submitting}
            >
              Cancel
            </button>
          </div>
        </form>
      </td>
    </tr>
  );
}
