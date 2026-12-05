import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import styles from "./SrpTab.module.css";
import { showToast } from "../lib/toast.js";
import { fmtIsk as fmt, timeAgo } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import SortTh from "./SortTh.jsx";
import ReadyToPay from "./SrpReadyToPay.jsx";
import OpPanel from "./SrpOpPanel.jsx";
import { StatusBadge, StatCard, MoreMenu } from "./srpUi.jsx";
import { buildLossCsv, lossMatchesSearch, compareLosses } from "./srpLosses.js";
import { pickerSince, killOffFleet, filableLosses, monthInputValue, killIdFromInput, previewFromPicker } from "./srpPicker.js";
import { SRP_DEFAULT_PCT, SRP_PAYOUT_CAP, computePayout, expectedPayout, groupReadyToPay } from "./srpPayout.js";
import { KILL_FLEET_GAP_MS, lossOffFleet } from "./srpStatus.js";
import { fmtDate, fmtMonth, fmtFleetWhen, fmtKillDate } from "./srpFormat.js";

// How long the kill preview waits for typing to stop before asking the server.
// A paste lands in one change event, so this only ever delays hand-typing.
const PREVIEW_DEBOUNCE_MS = 400;

const POLICY_TEXT = `Pays about ${Math.round(SRP_DEFAULT_PCT * 100)}% of fitted value, up to ${fmt(SRP_PAYOUT_CAP)} ISK per loss — leadership decides each claim.`;

// ── File a loss ───────────────────────────────────────────────────────────
// The card at the top of an open fleet (0.127.0 — it used to sit under the
// whole loss table and the payout panel). Expanded for members, collapsed for
// leadership, who mostly review; the header still says how many of your own
// recent losses are unfiled, so a collapsed card isn't a hidden one.
function FileLossCard({ auth, fleetId, fleet, startOpen, prefill, onFiled, onOpenFleet }) {
  const [expanded,   setExpanded]   = useState(startOpen || !!prefill);
  const [zkillUrl,   setZkillUrl]   = useState(prefill ?? "");
  const [notes,      setNotes]      = useState("");
  const [altAccount, setAltAccount] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr,  setSubmitErr]  = useState(null);
  const [zkillPreview, setZkillPreview] = useState(null); // null | { loading } | { error } | { killId, shipName, lossValue, killTime }
  // "Your recent losses": the pilot's own losses from the in-house killboard
  // (alts folded), over at least the last two weeks (see srpPicker.js).
  // null = not loaded, [] = none, else rows from /api/srp/mylosses.
  const [recentLosses, setRecentLosses] = useState(null);

  // Kill preview (0.110.0). Asks /api/srp/preview, which runs the same lookup
  // the submit runs — so the fitted value shown here is the value leadership
  // sees. A loss picked from "Your recent losses" already carries everything
  // the preview needs, from the same store, so it costs no request at all.
  const killId = killIdFromInput(zkillUrl);
  const pickedPreview = useMemo(
    () => (killId ? previewFromPicker(recentLosses, killId) : null),
    [recentLosses, killId],
  );
  useEffect(() => {
    if (!killId) { setZkillPreview(null); return; }
    if (pickedPreview) { setZkillPreview(pickedPreview); return; }
    setZkillPreview({ loading: true });
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch(`/api/srp/preview?killId=${killId}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: ctrl.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.preview) throw new Error(data.error || "Preview unavailable");
        setZkillPreview(data.preview);
      } catch (err) {
        if (err.name !== "AbortError") setZkillPreview({ error: err.message || "Preview unavailable" });
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [auth, killId, pickedPreview]);

  // The corp files SRP into one entry per month, so the window starts at the
  // fleet's month start, two days before the fleet date, or a flat fortnight
  // back — whichever is earliest (see srpPicker.js); the endpoint caps it at
  // 60 rows / 75 days.
  const fleetDate = fleet.fleetDate ?? null;
  const fleetCoversMonth = !!fleet.coversMonth;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const since = pickerSince(fleetDate, Date.now(), { coversMonth: fleetCoversMonth });
        const res = await fetch(`/api/srp/mylosses?since=${encodeURIComponent(since)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled) setRecentLosses(res.ok ? (data.losses ?? []) : []);
      } catch {
        if (!cancelled) setRecentLosses([]);
      }
    })();
    return () => { cancelled = true; };
  }, [auth, fleetDate, fleetCoversMonth]);

  // What the picker offers: everything not already filed for SRP. Submitting
  // stamps `claimed` on the row, so a filed loss leaves the list at once.
  const pickerLosses = useMemo(() => filableLosses(recentLosses), [recentLosses]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!zkillUrl.trim()) return;
    setSubmitting(true);
    setSubmitErr(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}/losses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          zkillUrl: zkillUrl.trim(),
          notes: notes.trim() || undefined,
          altAccount: altAccount || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Submission failed");
      const filedId = data.loss?.killId;
      if (filedId) {
        setRecentLosses((prev) => (prev ?? []).map((l) => (
          l.killId === filedId ? { ...l, claimed: { fleetName: fleet.fleetName ?? "this fleet", fleetSlug: null, status: "pending" } } : l
        )));
      }
      setZkillUrl("");
      setNotes("");
      setAltAccount(false);
      showToast("Loss filed — leadership will review it");
      onFiled();
    } catch (err) {
      setSubmitErr(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const estimate = zkillPreview?.killId != null ? expectedPayout(zkillPreview.lossValue) : null;
  // The scheduled op this kill happened on, when the picker knows (0.128.0):
  // losses during an op belong in the op's own SRP fleet, not the monthly one.
  const pickedOp = killId ? (recentLosses ?? []).find((l) => String(l.killId) === String(killId))?.op ?? null : null;
  const offFleet = zkillPreview?.killId != null && zkillPreview.killTime && fleet.fleetDate &&
    killOffFleet(zkillPreview.killTime, fleet.fleetDate, { gapMs: KILL_FLEET_GAP_MS, coversMonth: fleet.coversMonth });

  return (
    <section className={`${styles.panel} ${styles.fileCard}`} aria-labelledby="srp-file-loss">
      <div className={styles.panelHead}>
        <h3 className={styles.panelTitle} id="srp-file-loss">File a loss</h3>
        <span className={styles.panelSub}>
          {pickerLosses.length > 0
            ? `${pickerLosses.length} of your recent ${pickerLosses.length === 1 ? "loss isn't" : "losses aren't"} filed yet`
            : POLICY_TEXT}
        </span>
        <button
          type="button"
          className={`${styles.btnGhost} ${styles.panelHeadAction}`}
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls="srp-file-loss-body"
        >
          {expanded ? "Hide" : "File a loss"}
        </button>
      </div>

      {expanded && (
        <form id="srp-file-loss-body" className={styles.fileBody} onSubmit={handleSubmit}>
          {submitErr && <div className={styles.error}>⚠ {submitErr}</div>}

          {pickerLosses.length > 0 && (
            <div className={styles.recentLosses}>
              <div className={styles.recentLossesTitle}>
                Your recent losses <span className={styles.dim}>— click one to fill it in</span>
              </div>
              <div className={styles.recentLossList}>
                {pickerLosses.map((l) => {
                  const picked = zkillUrl.trim() === l.zkillUrl;
                  return (
                    <button
                      key={l.killId}
                      type="button"
                      className={`${styles.recentLossBtn} ${picked ? styles.recentLossPicked : ""}`}
                      onClick={() => setZkillUrl(l.zkillUrl)}
                      aria-pressed={picked}
                      title={`Lost ${fmtKillDate(l.killTime)}`}
                    >
                      <span className={styles.recentLossShip}>{l.shipName ?? "Unknown ship"}</span>
                      {/* The list spans every character filed under your main,
                          so name the pilot whenever it isn't you. */}
                      {l.victimName && Number(l.victimCharacterId) !== Number(auth.eveAuth?.characterId) && (
                        <span className={styles.recentLossMeta}>{l.victimName}</span>
                      )}
                      <span className={styles.recentLossMeta}>
                        {l.fittedValue != null ? `${fmt(l.fittedValue)} fitted` : "—"}
                        {l.systemName ? ` · ${l.systemName}` : ""}
                        {` · ${timeAgo(l.killTime)}`}
                      </span>
                      {l.op && (
                        <span className={styles.opChipTag} title="Lost during this scheduled op">
                          op · {l.op.fleetName}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className={styles.fileRow}>
            <div className={`${styles.fieldRow} ${styles.fileUrl}`}>
              <label className={styles.label} htmlFor="srp-zkill-url">zKillboard link</label>
              <input
                id="srp-zkill-url"
                className={styles.input}
                type="url"
                placeholder="https://zkillboard.com/kill/12345678/"
                value={zkillUrl}
                onChange={(e) => setZkillUrl(e.target.value)}
                required
              />
            </div>
            <div className={`${styles.fieldRow} ${styles.fileNotes}`}>
              <label className={styles.label} htmlFor="srp-notes">Notes (optional)</label>
              <input
                id="srp-notes"
                className={styles.input}
                type="text"
                placeholder="e.g. Was primary, got alpha'd before reps landed"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
              />
            </div>
            <button className={`${styles.btnPrimary} ${styles.fileSubmit}`} type="submit" disabled={submitting || !zkillUrl.trim()}>
              {submitting ? "Filing…" : "File loss"}
            </button>
          </div>

          {zkillPreview && (
            <div className={styles.zkillPreview} role="status">
              {zkillPreview.loading && (
                <span className={styles.dim}>
                  <span className={styles.spinner} />Verifying kill…
                </span>
              )}
              {zkillPreview.error && <span className={styles.previewErr}>⚠ {zkillPreview.error}</span>}
              {zkillPreview.killId != null && (
                <span className={styles.previewOk}>
                  ✓ {zkillPreview.shipName ?? "Unknown ship"} — {zkillPreview.lossValue != null
                    ? `${fmt(zkillPreview.lossValue)} ISK fitted`
                    : "fitted value unknown"}
                  {estimate && (
                    <span className={styles.previewEstimate}>
                      {" · "}est. payout <strong>≈ {fmt(estimate.amount)} ISK</strong>
                      {estimate.capped ? ` (capped at ${fmt(SRP_PAYOUT_CAP)})` : ` (${Math.round(SRP_DEFAULT_PCT * 100)}%)`}
                    </span>
                  )}
                </span>
              )}
              {pickedOp && pickedOp.slug !== fleet.slug && (
                <span className={styles.opSuggest}>
                  <span>This loss was during <strong>{pickedOp.fleetName}</strong>, a scheduled op with its own SRP fleet.</span>
                  {onOpenFleet && (
                    <button
                      type="button"
                      className={styles.btnSm}
                      onClick={() => onOpenFleet(pickedOp.slug, zkillUrl.trim())}
                    >
                      File it there →
                    </button>
                  )}
                </span>
              )}
              {offFleet && !pickedOp && (
                <span className={styles.previewWarn}>
                  ⚠ This kill is from {fmtKillDate(zkillPreview.killTime)}, but this fleet{" "}
                  {fleet.coversMonth
                    ? `covers ${fmtFleetWhen(fleet)}`
                    : `is dated ${fmtKillDate(fleet.fleetDate)}`}. Double-check you're filing to the right fleet.
                </span>
              )}
            </div>
          )}

          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={altAccount}
              onChange={(e) => setAltAccount(e.target.checked)}
            />
            <span>
              Filing for another character{" "}
              <span className={styles.checkboxHint}>
                — e.g. an out-of-corp alt flown on a specialized fleet. Not needed for characters added under Profile → My Characters.
              </span>
            </span>
          </label>
          {pickerLosses.length > 0 && <span className={styles.fieldHint}>{POLICY_TEXT}</span>}
        </form>
      )}
    </section>
  );
}

// ── Approve / reject / edit form ──────────────────────────────────────────
// Rendered inline under the loss it acts on (0.127.0 — it used to open below
// the whole table and scroll you away from the row), or under the bulk bar
// for a bulk approval.
function ActionForm({ action, setAction, fleet, onSubmit, formRef }) {
  const titleText = action.type === "bulkApprove"
    ? `Approve ${action.lossIds.length} losses`
    : `${
        action.type === "approve" ? "Approve"
        : action.type === "editPayment" ? "Edit payment"
        : action.type === "editNotes" ? "Edit notes"
        : "Reject"
      }: ${action.lossLabel}`;

  let fields;
  if (action.type === "bulkApprove") {
    const pct = (parseFloat(action.bulkPctStr) || 0) / 100;
    const cap = (parseFloat(action.bulkCapMStr) || 0) * 1_000_000;
    const lossesById = new Map((fleet.losses ?? []).map((l) => [l.id, l]));
    let total = 0;
    let cappedCount = 0;
    for (const id of action.lossIds) {
      const loss = lossesById.get(id);
      const lv = Number(loss?.lossValue ?? 0);
      total += computePayout(lv, pct, cap);
      if (lv * pct > cap) cappedCount += 1;
    }
    fields = (
      <>
        <div className={styles.bulkFields}>
          <div className={styles.fieldRow}>
            <label className={styles.label} htmlFor="srp-bulk-pct">Payout % of loss</label>
            <input
              id="srp-bulk-pct"
              className={styles.input}
              type="number" min="0" max="100" step="1"
              value={action.bulkPctStr}
              onChange={(e) => setAction((prev) => ({ ...prev, bulkPctStr: e.target.value }))}
            />
          </div>
          <div className={styles.fieldRow}>
            <label className={styles.label} htmlFor="srp-bulk-cap">Cap per loss (M ISK)</label>
            <input
              id="srp-bulk-cap"
              className={styles.input}
              type="number" min="0" step="1"
              value={action.bulkCapMStr}
              onChange={(e) => setAction((prev) => ({ ...prev, bulkCapMStr: e.target.value }))}
            />
          </div>
        </div>
        <div className={styles.bulkPreview}>
          <span>Total payout: <strong className={styles.paymentAmt}>{fmt(total)} ISK</strong></span>
          {cappedCount > 0 && (
            <span className={styles.dim}>
              {cappedCount} of {action.lossIds.length} hit the {action.bulkCapMStr}M cap
            </span>
          )}
        </div>
        <span className={styles.fieldHint}>
          Each loss is paid at the percentage above, capped per loss. Individual payments can be edited afterwards.
        </span>
      </>
    );
  } else if (action.type === "editNotes") {
    fields = (
      <div className={styles.fieldRow}>
        <label className={styles.label} htmlFor="srp-edit-notes">Notes</label>
        <textarea
          id="srp-edit-notes"
          className={styles.textarea}
          rows={3}
          placeholder="Add or fix your note for this loss…"
          value={action.notesDraft}
          onChange={(e) => setAction((prev) => ({ ...prev, notesDraft: e.target.value }))}
          maxLength={2000}
        />
      </div>
    );
  } else if (action.type !== "reject") {
    const loss = (fleet.losses ?? []).find((l) => l.id === action.lossId);
    const lv = Number(loss?.lossValue ?? 0);
    const pay = parseFloat(action.paymentAmount) || 0;
    const pct = lv > 0 ? (pay / lv) * 100 : null;
    fields = (
      <div className={styles.fieldRow}>
        <label className={styles.label} htmlFor="srp-pay-amount">Payment amount (ISK)</label>
        <div className={styles.inlineFieldRow}>
          <input
            id="srp-pay-amount"
            className={`${styles.input} ${styles.inputAmount}`}
            type="number" min="0" step="1"
            value={action.paymentAmount}
            onChange={(e) => setAction((prev) => ({ ...prev, paymentAmount: e.target.value }))}
            required
            autoFocus
          />
          {pay > 0 && (
            <span className={styles.payHint}>
              {fmt(pay)} ISK{pct != null ? ` · ${pct.toFixed(1)}% of ${fmt(lv)} ISK` : ""}
            </span>
          )}
        </div>
      </div>
    );
  } else {
    fields = (
      <div className={styles.fieldRow}>
        <label className={styles.label} htmlFor="srp-reject-reason">Reason (optional, shown to the pilot)</label>
        <textarea
          id="srp-reject-reason"
          className={styles.textarea}
          rows={2}
          placeholder="e.g. Ship not on doctrine, not on fleet"
          value={action.rejectionReason}
          onChange={(e) => setAction((prev) => ({ ...prev, rejectionReason: e.target.value }))}
          maxLength={500}
          autoFocus
        />
      </div>
    );
  }

  return (
    <form ref={formRef} className={styles.actionPanel} onSubmit={onSubmit}>
      <div className={styles.actionPanelHeader}>
        <span className={styles.actionPanelTitle}>{titleText}</span>
        {action.type !== "editNotes" && <span className={styles.leaderTag}>★ Leadership</span>}
      </div>
      {action.error && <div className={styles.error}>⚠ {action.error}</div>}
      {fields}
      <div className={styles.formActions}>
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => setAction(null)}
          disabled={action.submitting}
        >
          Cancel
        </button>
        <button
          type="submit"
          className={action.type === "reject" ? styles.btnDanger : styles.btnSuccess}
          disabled={action.submitting}
        >
          {action.submitting
            ? "Saving…"
            : action.type === "approve" ? "Approve"
            : action.type === "editPayment" ? "Save payment"
            : action.type === "editNotes" ? "Save notes"
            : action.type === "bulkApprove" ? `Approve ${action.lossIds.length}`
            : "Reject"}
        </button>
      </div>
    </form>
  );
}

// Pending first so leadership sees the work-to-do at the top, then approved,
// then rejected. Stable within each bucket by creation order.
const STATUS_ORDER = { pending: 0, approved: 1, rejected: 2 };

export default function FleetDetail({ auth, fleetId, prefill, onBack, onOpenFleet, onOpenSheet }) {
  const [fleet,      setFleet]      = useState(null);
  const [error,      setError]      = useState(null);
  const [closing,    setClosing]    = useState(false);
  const [deleting,   setDeleting]   = useState(false);
  const [periodSaving, setPeriodSaving] = useState(false);
  const [action,     setAction]     = useState(null); // { lossId, lossLabel, type, paymentAmount, rejectionReason, submitting, error }
  const [statusFilter, setStatusFilter] = useState(null); // null = all, else one status (the stat tiles)
  const [lossSearch, setLossSearch] = useState("");
  const [lossSort, setLossSort] = useState(null); // null = status-grouped default; else { key, dir }
  const [selectedLossIds, setSelectedLossIds] = useState(new Set());
  const abortRef = useRef(null);
  const actionPanelRef = useRef(null);

  // Scroll the action form into view when the action target changes. Keyed on
  // a derived string so the effect deps are exactly the values that matter.
  const actionScrollKey = action ? `${action.type ?? ""}:${action.lossId ?? ""}` : null;
  useEffect(() => {
    if (actionScrollKey && actionPanelRef.current) {
      actionPanelRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [actionScrollKey]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load fleet");
      setFleet(data.fleet);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    }
  }, [auth, fleetId]);

  useEffect(() => { load(); return () => abortRef.current?.abort(); }, [load]);

  async function handleToggleStatus() {
    if (!fleet) return;
    const newStatus = fleet.status === "open" ? "closed" : "open";
    setClosing(true);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      setFleet((prev) => ({ ...prev, status: newStatus }));
      showToast(newStatus === "closed" ? "Fleet closed" : "Fleet re-opened");
    } catch (err) {
      setError(err.message);
    } finally {
      setClosing(false);
    }
  }

  // Convert an existing fleet between "one op" and "the whole month". The
  // server re-normalizes the stored date, so an entry created as "September
  // SRP" on Aug 31 lands on September rather than staying in August.
  async function handleTogglePeriod() {
    if (!fleet) return;
    const coversMonth = !fleet.coversMonth;
    setPeriodSaving(true);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ coversMonth }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      setFleet((prev) => ({ ...prev, coversMonth, fleetDate: data.fleet?.fleetDate ?? prev.fleetDate }));
      showToast(coversMonth
        ? `Fleet now covers ${fmtMonth(monthInputValue(data.fleet?.fleetDate ?? fleet.fleetDate))}`
        : "Fleet is back to a single op");
    } catch (err) {
      setError(err.message);
    } finally {
      setPeriodSaving(false);
    }
  }

  async function handleDelete() {
    if (!fleet) return;
    setDeleting(true);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Delete failed");
      }
      onBack();
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  }

  const lossLabel = (loss) => `${loss.characterName}'s ${loss.shipName ?? "ship"}`;

  function openApprove(loss) {
    setAction({
      lossId: loss.id, lossLabel: lossLabel(loss), type: "approve",
      paymentAmount: String(computePayout(loss.lossValue, SRP_DEFAULT_PCT, SRP_PAYOUT_CAP)),
      rejectionReason: "", submitting: false, error: null,
    });
  }

  function openReject(loss) {
    setAction({
      lossId: loss.id, lossLabel: lossLabel(loss), type: "reject",
      paymentAmount: "", rejectionReason: "", submitting: false, error: null,
    });
  }

  function openEditPayment(loss) {
    setAction({
      lossId: loss.id, lossLabel: lossLabel(loss), type: "editPayment",
      paymentAmount: Number(loss.paymentAmount ?? 0).toFixed(0),
      rejectionReason: "", submitting: false, error: null,
    });
  }

  function openEditNotes(loss) {
    setAction({
      lossId: loss.id, lossLabel: lossLabel(loss), type: "editNotes",
      notesDraft: loss.notes ?? "", submitting: false, error: null,
    });
  }

  async function handleDeleteOwnLoss(loss) {
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/srp/${fleetId}/losses/${loss.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Delete failed");
      }
      setFleet((prev) => ({ ...prev, losses: prev.losses.filter((l) => l.id !== loss.id) }));
      showToast("Claim withdrawn");
    } catch (err) {
      setError(err.message);
    }
  }

  function openBulkApprove(lossIds) {
    setAction({
      type: "bulkApprove",
      lossIds: [...lossIds],
      bulkPctStr: String(Math.round(SRP_DEFAULT_PCT * 100)),
      bulkCapMStr: String(Math.round(SRP_PAYOUT_CAP / 1_000_000)),
      submitting: false,
      error: null,
    });
  }

  async function handleConfirmAction(e) {
    e.preventDefault();
    if (!action) return;
    setAction((prev) => ({ ...prev, submitting: true, error: null }));
    try {
      const token = await auth.getAccessToken();

      if (action.type === "bulkApprove") {
        const lossesById = new Map((fleet.losses ?? []).map((l) => [l.id, l]));
        const pct = (parseFloat(action.bulkPctStr) || 0) / 100;
        const cap = (parseFloat(action.bulkCapMStr) || 0) * 1_000_000;
        const results = await Promise.allSettled(
          action.lossIds.map(async (id) => {
            const loss = lossesById.get(id);
            const paymentAmount = computePayout(loss?.lossValue ?? 0, pct, cap);
            const res = await fetch(`/api/srp/${fleetId}/losses/${id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ status: "approved", paymentAmount }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Update failed");
            return data.loss;
          })
        );
        const updated = new Map();
        const failures = [];
        results.forEach((r, i) => {
          if (r.status === "fulfilled") updated.set(r.value.id, r.value);
          else failures.push({ id: action.lossIds[i], reason: r.reason?.message ?? "Failed" });
        });
        setFleet((prev) => ({
          ...prev,
          losses: prev.losses.map((l) => (updated.has(l.id) ? { ...l, ...updated.get(l.id) } : l)),
        }));
        setSelectedLossIds(new Set());
        if (failures.length > 0) {
          setAction((prev) => ({
            ...prev,
            submitting: false,
            error: `Approved ${updated.size} of ${action.lossIds.length}. ${failures.length} failed: ${failures[0].reason}`,
          }));
        } else {
          setAction(null);
          showToast(`Approved ${updated.size} ${updated.size === 1 ? "loss" : "losses"}`);
        }
        return;
      }

      const body = {};
      if (action.type === "editNotes") {
        body.notes = action.notesDraft.trim() || null;
      } else {
        body.status = action.type === "reject" ? "rejected" : "approved";
        if (body.status === "approved") body.paymentAmount = parseFloat(action.paymentAmount) || 0;
        else body.rejectionReason = action.rejectionReason.trim() || undefined;
      }

      const res = await fetch(`/api/srp/${fleetId}/losses/${action.lossId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      setFleet((prev) => ({
        ...prev,
        // Merged, not replaced — the update endpoints don't return the
        // "alt of X" label the fleet read added.
        losses: prev.losses.map((l) => l.id === action.lossId ? { ...l, ...data.loss } : l),
      }));
      setAction(null);
    } catch (err) {
      setAction((prev) => ({ ...prev, submitting: false, error: err.message }));
    }
  }

  function toggleLossSelection(lossId) {
    setSelectedLossIds((prev) => {
      const next = new Set(prev);
      if (next.has(lossId)) next.delete(lossId);
      else next.add(lossId);
      return next;
    });
  }

  // Mark (or un-mark) approved losses as paid. With a lossId, just that one
  // loss; otherwise every approved loss for the pilot. Throws on failure so the
  // Ready-to-Pay panel can surface the error inline.
  async function handleMarkPaid(characterName, paid, lossId) {
    const token = await auth.getAccessToken();
    const res = await fetch(`/api/srp/${fleetId}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(lossId ? { lossId, paid } : { characterName, paid }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to update payment");
    const updated = new Map((data.losses ?? []).map((l) => [l.id, l]));
    setFleet((prev) => ({
      ...prev,
      losses: prev.losses.map((l) => (updated.has(l.id) ? { ...l, ...updated.get(l.id) } : l)),
    }));
  }

  const crumbs = (
    <nav className={styles.breadcrumb} aria-label="Breadcrumb">
      <button type="button" className={styles.crumbLink} onClick={onBack}>Fleets</button>
      <span className={styles.crumbSep} aria-hidden="true">›</span>
      <span className={styles.crumbHere} aria-current="page">{fleet?.fleetName ?? "Fleet"}</span>
    </nav>
  );

  if (error && !fleet) {
    return (
      <div className={styles.stack}>
        {crumbs}
        <div className={styles.error}>⚠ {error}</div>
      </div>
    );
  }

  if (!fleet) {
    return (
      <div className={styles.stack}>
        {crumbs}
        <SkeletonRows rows={6} label="Loading fleet" />
      </div>
    );
  }

  const losses = fleet.losses ?? [];
  const sortedLosses = [...losses].sort((a, b) => {
    // An explicit column sort overrides the default status grouping.
    if (lossSort) return compareLosses(a, b, lossSort.key, lossSort.dir);
    const sa = STATUS_ORDER[a.status] ?? 99;
    const sb = STATUS_ORDER[b.status] ?? 99;
    if (sa !== sb) return sa - sb;
    return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
  });
  const displayedLosses = sortedLosses.filter(
    (l) => (statusFilter == null || l.status === statusFilter) && lossMatchesSearch(l, lossSearch)
  );
  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const l of losses) if (counts[l.status] != null) counts[l.status] += 1;
  const totalRequested = losses.reduce((s, l) => s + Number(l.lossValue ?? 0), 0);
  const totalPayout = losses.filter((l) => l.status === "approved")
    .reduce((s, l) => s + Number(l.paymentAmount ?? 0), 0);
  const canApprove = fleet.canApprove ?? false;
  const fleetOpen = fleet.status === "open";
  const viewerCharacterId = auth?.eveAuth?.characterId ?? null;
  const pendingDisplayed = displayedLosses.filter((l) => l.status === "pending");
  const allPendingSelected = pendingDisplayed.length > 0
    && pendingDisplayed.every((l) => selectedLossIds.has(l.id));
  const readyToPay = groupReadyToPay(losses);
  const colCount = canApprove ? 8 : 7;
  const busy = closing || deleting || periodSaving;

  // Clicking a column header toggles desc/asc, or clears back to the default
  // status-grouped order on a third click of the same key.
  function toggleLossSort(key) {
    setLossSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: "desc" };
      if (prev.dir === "desc") return { key, dir: "asc" };
      return null;
    });
  }
  const sortTh = (key, label, numeric) => (
    <SortTh
      className={`${styles.sortable} ${numeric ? styles.num : ""}`}
      onClick={() => toggleLossSort(key)}
      active={lossSort?.key === key}
      dir={lossSort?.dir}
    >
      {label}{lossSort?.key === key ? (lossSort.dir === "asc" ? " ▲" : " ▼") : ""}
    </SortTh>
  );
  const filterTile = (status) => () => setStatusFilter((cur) => (cur === status ? null : status));

  function handleExportLossesCsv() {
    // Export what's on screen (respects search + status filter + sort).
    const csv = buildLossCsv(displayedLosses);
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = fleet.slug ?? fleet.id ?? "fleet";
    a.href = url;
    a.download = `srp-${slug}-losses.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className={styles.stack}>
      {crumbs}

      {/* Fleet header */}
      <section className={`${styles.panel} ${styles.fleetHeader}`}>
        <div className={styles.fleetHeaderTop}>
          <div className={styles.fleetHeaderText}>
            <h3 className={styles.fleetName}>{fleet.fleetName}</h3>
            <div className={styles.detailMeta}>
              <StatusBadge status={fleet.status} />
              <span>{fmtFleetWhen(fleet)}</span>
              {fleet.coversMonth && (
                <span className={styles.monthTag} title="Every loss from this calendar month belongs to this fleet">
                  whole month
                </span>
              )}
              {fleet.fleetCompId && (
                <span className={styles.opTag} title="Scheduled in Fleet Comp — created automatically">op</span>
              )}
              <span>FC {fleet.fcCharacterName}</span>
            </div>
          </div>
          {canApprove && (
            <div className={styles.fleetHeaderActions}>
              <button
                type="button"
                className={fleetOpen ? styles.btn : styles.btnGhost}
                onClick={handleToggleStatus}
                disabled={busy}
                title={fleetOpen ? "Stop new claims — leadership can still decide and pay" : "Accept new claims again"}
              >
                {closing ? "Updating…" : fleetOpen ? "Close fleet" : "Re-open fleet"}
              </button>
              <MoreMenu label="More fleet actions" disabled={busy}>
                {(close) => (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.moreItem}
                      onClick={() => { close(); handleTogglePeriod(); }}
                    >
                      {periodSaving ? "Saving…" : fleet.coversMonth ? "Make it a single op" : "Cover the whole month"}
                      <span className={styles.moreHint}>
                        {fleet.coversMonth
                          ? "Treat this fleet as one op on its date again"
                          : "Every loss from this calendar month belongs here"}
                      </span>
                    </button>
                    <ConfirmButton
                      role="menuitem"
                      className={`${styles.moreItem} ${styles.moreItemDanger}`}
                      onConfirm={() => { close(); handleDelete(); }}
                      confirmLabel="Click again to delete the fleet and every claim"
                      title="Permanently delete this fleet and all its losses"
                    >
                      {deleting ? "Deleting…" : "Delete fleet…"}
                    </ConfirmButton>
                  </>
                )}
              </MoreMenu>
            </div>
          )}
        </div>
        {fleet.pingText && <div className={styles.detailPing}>{fleet.pingText}</div>}
        {error && <div className={styles.error}>⚠ {error}</div>}
      </section>

      {fleet.op && (
        <OpPanel auth={auth} fleetId={fleetId} op={fleet.op} onChanged={load} onOpenSheet={onOpenSheet} />
      )}

      {fleetOpen && (
        <FileLossCard
          auth={auth}
          fleetId={fleetId}
          fleet={fleet}
          startOpen={!canApprove}
          prefill={prefill}
          onFiled={load}
          onOpenFleet={onOpenFleet}
        />
      )}

      {/* Stat tiles — the status ones double as the loss filter. */}
      <div className={`${styles.statsRow} ${styles.statsRow6}`} role="group" aria-label="Filter losses by status">
        <StatCard label="All losses" value={losses.length} onClick={() => setStatusFilter(null)} active={statusFilter == null} />
        <StatCard label="Pending" value={counts.pending} accent="warning" onClick={filterTile("pending")} active={statusFilter === "pending"} />
        <StatCard label="Approved" value={counts.approved} accent="success" onClick={filterTile("approved")} active={statusFilter === "approved"} />
        <StatCard label="Rejected" value={counts.rejected} accent="danger" onClick={filterTile("rejected")} active={statusFilter === "rejected"} />
        <StatCard label="Ship value" value={`${fmt(totalRequested)} ISK`} />
        <StatCard label="Approved payout" value={`${fmt(totalPayout)} ISK`} accent="success" />
      </div>

      <section className={styles.lossSection} aria-labelledby="srp-losses">
        <div className={styles.toolbar}>
          <h3 className={styles.sectionTitle} id="srp-losses">
            {statusFilter ? `${statusFilter[0].toUpperCase()}${statusFilter.slice(1)} losses` : "Losses"}
          </h3>
          {!canApprove && losses.length > 0 && (
            <span className={styles.viewOnlyNotice}>Leadership approves and pays claims</span>
          )}
          {losses.length > 0 && (
            <div className={styles.toolbarEnd}>
              <input
                className={styles.searchInput}
                type="search"
                value={lossSearch}
                placeholder="Search pilot, ship, notes…"
                onChange={(e) => setLossSearch(e.target.value)}
                aria-label="Search losses"
              />
              <button
                className={styles.btnGhost}
                type="button"
                onClick={handleExportLossesCsv}
                title="Download the shown losses as CSV"
              >
                ⬇ CSV
              </button>
            </div>
          )}
        </div>

        {canApprove && selectedLossIds.size > 0 && (
          <div className={styles.bulkBar}>
            <span className={styles.bulkBarCount}>{selectedLossIds.size} selected</span>
            <button
              type="button"
              className={styles.btnSuccess}
              onClick={() => openBulkApprove(selectedLossIds)}
              disabled={!!action}
            >
              Approve {selectedLossIds.size} selected
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => setSelectedLossIds(new Set())}
              disabled={!!action}
            >
              Clear
            </button>
          </div>
        )}
        {action?.type === "bulkApprove" && (
          <ActionForm action={action} setAction={setAction} fleet={fleet} onSubmit={handleConfirmAction} formRef={actionPanelRef} />
        )}

        {losses.length === 0 && (
          <div className={styles.empty}>
            {fleetOpen
              ? "No losses filed yet. Use “File a loss” above to claim one."
              : "This fleet is closed. No losses were filed."}
          </div>
        )}
        {losses.length > 0 && displayedLosses.length === 0 && (
          <div className={styles.empty}>
            No losses match{lossSearch.trim() ? ` “${lossSearch.trim()}”` : ""}{statusFilter ? ` in ${statusFilter}` : ""}.
          </div>
        )}

        {displayedLosses.length > 0 && (
          <div className={styles.tableWrap}>
            <table className={`uiTable ${styles.table} ${styles.tableStatic} ${styles.cardTable} ${styles.lossTable}`}>
              <thead>
                <tr>
                  {canApprove && (
                    <th className={styles.checkboxCell}>
                      <input
                        type="checkbox"
                        aria-label="Select all shown pending losses"
                        title="Select all shown pending losses"
                        checked={allPendingSelected}
                        disabled={pendingDisplayed.length === 0 || !!action}
                        onChange={() => {
                          setSelectedLossIds((prev) => {
                            const next = new Set(prev);
                            for (const l of pendingDisplayed) {
                              if (allPendingSelected) next.delete(l.id);
                              else next.add(l.id);
                            }
                            return next;
                          });
                        }}
                      />
                    </th>
                  )}
                  {sortTh("characterName", "Pilot")}
                  {sortTh("shipName", "Ship")}
                  {sortTh("killTime", "Lost")}
                  {sortTh("lossValue", "Loss value", true)}
                  {sortTh("paymentAmount", "Payment", true)}
                  <th>Status</th>
                  <th><span className={styles.srOnly}>Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {displayedLosses.map((l) => {
                  const isMine = viewerCharacterId != null &&
                    (l.characterId === viewerCharacterId || l.submittedById === viewerCharacterId);
                  const submittedByOther = l.submittedById != null && l.submittedById !== l.characterId;
                  const offTag = lossOffFleet(l.killTime, fleet);
                  const inlineAction = action && action.type !== "bulkApprove" && action.lossId === l.id;
                  const hasActions = (canApprove && (l.status === "pending" || l.status === "approved")) ||
                    (isMine && l.status === "pending");
                  return (
                    <React.Fragment key={l.id}>
                      <tr className={[
                        inlineAction ? styles.rowActive : "",
                        styles["rowStatus_" + l.status] ?? "",
                        isMine ? styles.rowMine : "",
                      ].filter(Boolean).join(" ")}>
                        {canApprove && (
                          <td className={styles.checkboxCell}>
                            {l.status === "pending" ? (
                              <input
                                type="checkbox"
                                aria-label={`Select ${lossLabel(l)}`}
                                checked={selectedLossIds.has(l.id)}
                                disabled={!!action}
                                onChange={() => toggleLossSelection(l.id)}
                              />
                            ) : null}
                          </td>
                        )}
                        <td className={styles.cardTitle}>
                          <span className={styles.pilotName}>{l.characterName}</span>
                          {isMine && <span className={styles.youTag} title="This is you">YOU</span>}
                          {/* Whose alt this is, from Profile → My Characters — so a
                              reviewer approving a name they don't know can see who
                              it belongs to (0.107.0). */}
                          {l.mainCharacterName && (
                            <span className={styles.altOfTag} title="Filed under this main in Profile → My Characters">
                              alt of {l.mainCharacterName}
                            </span>
                          )}
                          {submittedByOther && (
                            <div className={styles.submittedBy}>
                              filed by {l.submittedByName ?? "Unknown"}
                            </div>
                          )}
                          {/* Notes sit under the pilot rather than in their own
                              column, which pushed the review buttons off-screen. */}
                          {l.notes && <div className={styles.lossNote} title={l.notes}>“{l.notes}”</div>}
                        </td>
                        <td data-label="Ship">
                          {l.zkillUrl ? (
                            <a
                              href={l.zkillUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.shipLink}
                              title="Open the killmail on zKillboard"
                            >
                              {l.shipName ?? "Unknown"}<span className={styles.extIcon} aria-hidden="true">↗</span>
                            </a>
                          ) : (l.shipName ?? <span className={styles.dim}>Unknown</span>)}
                        </td>
                        <td className={styles.nowrap} data-label="Lost">
                          {l.killTime ? (
                            <span
                              className={offTag ? styles.killTimeOff : styles.dim}
                              title={offTag ? `Lost outside this fleet's ${fleet.coversMonth ? "month" : "date"} (${fmtFleetWhen(fleet)})` : undefined}
                            >
                              {fmtKillDate(l.killTime)}
                              {offTag && <span className={styles.offMonthTag}>{offTag}</span>}
                            </span>
                          ) : <span className={styles.dim}>—</span>}
                        </td>
                        <td className={styles.num} data-label="Loss value">{fmt(l.lossValue)} ISK</td>
                        <td className={`${styles.num} ${l.status === "approved" ? "" : styles.hideOnCard}`} data-label="Payment">
                          {l.status === "approved"
                            ? <span className={styles.paymentAmt}>{fmt(l.paymentAmount)} ISK</span>
                            : <span className={styles.dim}>—</span>}
                        </td>
                        <td data-label="Status">
                          <StatusBadge status={l.status} />
                          {l.status === "rejected" && l.rejectionReason && (
                            <span className={styles.rejReasonInline}>{l.rejectionReason}</span>
                          )}
                          {(l.status === "approved" || l.status === "rejected") && l.decidedBy && (
                            <span
                              className={styles.decidedByInline}
                              title={l.decidedAt ? `${l.status === "approved" ? "Approved" : "Rejected"} by ${l.decidedBy} · ${fmtDate(l.decidedAt)}` : undefined}
                            >
                              by {l.decidedBy}
                            </span>
                          )}
                        </td>
                        <td className={`${styles.cellEnd} ${hasActions ? "" : styles.hideOnCard}`}>
                          <div className={styles.actionBtns}>
                            {canApprove && l.status === "pending" && (
                              <span className={styles.actionGroup}>
                                <button
                                  type="button"
                                  className={`${styles.btnSm} ${styles.btnApprove}`}
                                  onClick={() => openApprove(l)}
                                  disabled={!!action}
                                  aria-label={`Approve ${lossLabel(l)}`}
                                >✓ Approve</button>
                                <button
                                  type="button"
                                  className={`${styles.btnSm} ${styles.btnReject}`}
                                  onClick={() => openReject(l)}
                                  disabled={!!action}
                                  aria-label={`Reject ${lossLabel(l)}`}
                                >✕</button>
                              </span>
                            )}
                            {canApprove && l.status === "approved" && (
                              <button
                                type="button"
                                className={styles.btnSm}
                                onClick={() => openEditPayment(l)}
                                disabled={!!action}
                                title="Edit payment amount"
                              >Edit pay</button>
                            )}
                            {isMine && l.status === "pending" && (
                              <span className={styles.actionGroup}>
                                <button
                                  type="button"
                                  className={styles.btnSm}
                                  onClick={() => openEditNotes(l)}
                                  disabled={!!action}
                                  title="Edit your notes"
                                >Notes</button>
                                <ConfirmButton
                                  className={`${styles.btnSm} ${styles.btnReject}`}
                                  onConfirm={() => handleDeleteOwnLoss(l)}
                                  confirmLabel="Withdraw?"
                                  disabled={!!action}
                                  title="Withdraw this claim"
                                >Withdraw</ConfirmButton>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                      {inlineAction && (
                        <tr className={styles.inlineActionRow}>
                          <td colSpan={colCount}>
                            <ActionForm action={action} setAction={setAction} fleet={fleet} onSubmit={handleConfirmAction} formRef={actionPanelRef} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Ready-to-pay rollup — approved losses grouped by pilot */}
      {readyToPay.length > 0 && (
        <ReadyToPay pilots={readyToPay} canApprove={canApprove} onMarkPaid={handleMarkPaid} />
      )}
    </div>
  );
}
