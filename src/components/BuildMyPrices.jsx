// The Build Calculator's "My prices" (0.183.0): a member's own price for a
// material, used instead of Jita. Saved to their account through
// /api/build/prices (one row per character and material), or kept for the
// build on screen only ("Just this build"). Set by tapping a Unit price in the
// Materials table, or by pasting a list into the My prices panel.
//
// The pure parts (materialUnit, parsePriceList, parsePastedPrice, isOldPrice,
// myPricedTally) are in buildCalcLogic.js.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./BuildCalculator.module.css";
import ConfirmButton from "./ConfirmButton.jsx";
import InfoTip from "./InfoTip.jsx";
import { fmtIsk, timeAgo } from "../lib/format.js";
import { isOldPrice, parsePastedPrice, parsePriceList } from "./buildCalcLogic.js";

export const MY_PRICES_FLAG_KEY = "conduit:build:myPrices";
// The server's MAX_PER_WRITE (functions/api/build/_myPrices.js).
export const MAX_PASTE = 200;

function readFlag() {
  try { return localStorage.getItem(MY_PRICES_FLAG_KEY) !== "0"; } catch { return true; }
}

// A unit price in full below a million ("1,950", not "1.9k"): a member is
// checking the number they typed.
const fmtUnit = (v) => (Math.abs(v) < 1e6 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : fmtIsk(v, { maxFractionDigits: 2 }));

/**
 * The member's prices and what the page can do with them. `status` is
 * "loading", "ok", "waiting" (the table's migration isn't applied: only
 * "Just this build" works) or "error". `map` is what computeBuild reads —
 * null while the member has My prices switched off.
 */
export function useMyPrices(auth) {
  const [saved, setSaved] = useState([]);
  const [status, setStatus] = useState("loading");
  const [session, setSession] = useState({});
  const [enabled, setEnabledState] = useState(readFlag);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const call = useCallback(async (method, body) => {
    const token = await auth.getAccessToken();
    const res = await fetch("/api/build/prices", {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 503 && /database update/i.test(j.error ?? "")) {
      setStatus("waiting");
      throw new Error(j.error);
    }
    if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`);
    if (Array.isArray(j.prices)) { setSaved(j.prices); setStatus("ok"); }
    return j;
  }, [auth]);

  useEffect(() => {
    let cancelled = false;
    // A different login: the last character's list must not price this one's builds.
    setSaved([]);
    setSession({});
    setStatus("loading");
    call("GET").catch(() => { if (!cancelled) setStatus((s) => (s === "waiting" ? s : "error")); });
    return () => { cancelled = true; };
  }, [call]);

  const setEnabled = useCallback((on) => {
    setEnabledState(on);
    try { localStorage.setItem(MY_PRICES_FLAG_KEY, on ? "1" : "0"); } catch { /* private mode */ }
  }, []);

  // One write at a time; a failure is shown, never swallowed.
  const run = useCallback(async (fn) => {
    setBusy(true);
    setError(null);
    try { return await fn(); } catch (err) { setError(err.message); return null; } finally { setBusy(false); }
  }, []);

  const dropSession = (typeId) => setSession((cur) => {
    if (!(typeId in cur)) return cur;
    const next = { ...cur };
    delete next[typeId];
    return next;
  });

  const actions = useMemo(() => ({
    save: (typeId, price) => run(async () => {
      setEnabled(true);
      await call("PUT", { prices: [{ typeId, price }] });
      dropSession(typeId);
      return true;
    }),
    once: (typeId, price) => {
      setEnabled(true);
      setSession((cur) => ({ ...cur, [typeId]: price }));
    },
    remove: (typeId) => {
      dropSession(typeId);
      if (!saved.some((p) => p.typeId === typeId)) return Promise.resolve(true);
      return run(async () => { await call("DELETE", { typeIds: [typeId] }); return true; });
    },
    importList: (entries) => run(async () => {
      setEnabled(true);
      return call("PUT", { prices: entries.map(({ name, price }) => ({ name, price })) });
    }),
    clearAll: () => run(async () => { await call("DELETE", { all: true }); setSession({}); return true; }),
    resetSession: () => setSession({}),
  }), [call, run, saved, setEnabled]);

  // Saved prices count only once they have loaded; until then (or when the
  // read failed) the bar says so, rather than a quiet Jita build.
  const map = useMemo(() => {
    if (!enabled) return null;
    const m = new Map(status === "ok" ? saved.map((p) => [p.typeId, p.price]) : []);
    for (const [id, price] of Object.entries(session)) m.set(Number(id), price);
    return m;
  }, [enabled, saved, session, status]);

  return useMemo(() => ({
    saved, status, session, enabled, setEnabled, busy, error, map, ...actions,
  }), [saved, status, session, enabled, setEnabled, busy, error, map, actions]);
}

/** The Materials card's price switch and the way into the My prices panel. */
export function MyPricesBar({ mine, open, setOpen }) {
  const count = mine.saved.length + Object.keys(mine.session).filter((id) => !mine.saved.some((p) => p.typeId === Number(id))).length;
  return (
    <div className={styles.makeBar}>
      <span className="segNav" role="group" aria-label="Price materials at">
        <button type="button" className={`segBtn ${mine.enabled ? "" : "segOn"}`} aria-pressed={!mine.enabled}
          onClick={() => mine.setEnabled(false)}>Jita</button>
        <button type="button" className={`segBtn ${mine.enabled ? "segOn" : ""}`} aria-pressed={mine.enabled}
          onClick={() => mine.setEnabled(true)}>My prices{count ? ` (${count})` : ""}</button>
      </span>
      <button type="button" className={styles.ghostBtn} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Close list" : "Edit list"}
      </button>
      <span className={styles.makeHint}>
        Tap a unit price to set your own.
        <InfoTip label="About My prices">
          Your price for a material is used instead of Jita, for this build and every later one, on any device
          you log in from with this character. The Jita price shows struck through under yours. 0 counts it as
          free (you mined it). Materials you haven&apos;t priced use Jita. Only you see your prices.
        </InfoTip>
      </span>
      {mine.enabled && mine.status === "error" && (
        <span className={styles.editorError} role="alert">Couldn&apos;t load your saved prices — this build uses Jita for them.</span>
      )}
      {mine.enabled && mine.status === "loading" && (
        <span className={styles.editorNote}>Loading your saved prices…</span>
      )}
    </div>
  );
}

/** The Materials table's Unit cell: a button when My prices can be edited. */
export function UnitCell({ line, mine, editing, onEdit, unpricedLabel = "no price" }) {
  const shown = line.unitPrice === null
    ? <span className={styles.unpriced}>{unpricedLabel}</span>
    : fmtIsk(line.unitPrice, { maxFractionDigits: 2 });
  if (!mine || line.built) return shown;
  return (
    <button type="button" className={styles.unitBtn} data-mine={line.mine ? "1" : undefined}
      aria-expanded={editing} aria-label={`Set your price for ${line.name ?? "this material"}`} onClick={onEdit}>
      <span className={styles.unitVal}>{shown}</span>
      {line.mine && line.jitaUnit !== null && (
        <span className={styles.unitWas} title="Jita price">{fmtIsk(line.jitaUnit, { maxFractionDigits: 2 })}</span>
      )}
    </button>
  );
}

/** The editor under a material's row: save, this build only, free, or back to Jita. */
export function PriceEditorRow({ line, mine, onClose }) {
  const isSaved = mine.saved.some((p) => p.typeId === line.typeId);
  const [text, setText] = useState(line.mine ? String(line.unitPrice) : "");
  const price = parsePastedPrice(text);
  const canSave = mine.status === "ok" && !mine.busy;
  const done = (ok) => { if (ok) onClose(); };
  // A typo guard, not a rule: "3.6m" for Tritanium is almost always a slip.
  const ratio = price !== null && price > 0 && line.jitaUnit ? price / line.jitaUnit : null;
  const farOff = ratio !== null && (ratio >= 10 || ratio <= 0.1);
  return (
    <tr className={styles.editRow}>
      <td colSpan={5}>
        <form className={styles.editor} onSubmit={(e) => {
          e.preventDefault();
          // Enter saves; when saving isn't possible it does nothing, rather
          // than quietly keeping the price for this build only.
          if (price === null || !canSave) return;
          mine.save(line.typeId, price).then(done);
        }}>
          <div className={styles.editorHead}>
            <strong>{line.name ?? `Type ${line.typeId}`}</strong>
            <span>{line.jitaUnit !== null ? `Jita ${fmtUnit(line.jitaUnit)}` : "no Jita price"}</span>
          </div>
          <div className={styles.editorRow}>
            <input className={styles.input} value={text} onChange={(e) => setText(e.target.value)}
              inputMode="decimal" autoComplete="off" spellCheck={false} maxLength={20} autoFocus
              placeholder={line.jitaUnit !== null ? String(line.jitaUnit) : "e.g. 95 or 1.2k"}
              aria-label={`Your price for ${line.name ?? "this material"}`} />
            <button type="submit" className={styles.solidBtn} disabled={price === null || !canSave}>Save to my prices</button>
            <button type="button" className={styles.ghostBtn} disabled={price === null}
              onClick={() => { mine.once(line.typeId, price); onClose(); }}>Just this build</button>
          </div>
          <div className={styles.editorRow}>
            <button type="button" className={styles.ghostBtn} disabled={!canSave}
              onClick={() => mine.save(line.typeId, 0).then(done)}>
              0 · I mined it
            </button>
            {(line.mine || isSaved) && (
              <button type="button" className={styles.ghostBtn} disabled={mine.busy}
                onClick={() => mine.remove(line.typeId).then(done)}>Use Jita again</button>
            )}
            <button type="button" className={styles.linkBtn} onClick={onClose}>Cancel</button>
          </div>
          {farOff && (
            <p className={styles.editorError}>
              That&apos;s {ratio >= 10 ? `${Math.round(ratio).toLocaleString("en-US")}× Jita` : `${(ratio * 100).toFixed(ratio < 0.01 ? 2 : 0)}% of Jita`} — check the number before saving.
            </p>
          )}
          {mine.status !== "ok" && (
            <p className={styles.editorNote}>
              {mine.status === "waiting" ? "Saving is waiting on a database update"
                : mine.status === "loading" ? "Your saved prices are still loading"
                : "Couldn't reach your saved prices"}; Just this build still works.
            </p>
          )}
          {mine.error && <p className={styles.editorError} role="alert">{mine.error}</p>}
        </form>
      </td>
    </tr>
  );
}

/** The My prices panel: paste a list, and the whole saved list with its dates. */
export function MyPricesPanel({ mine }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const parsed = useMemo(() => parsePriceList(text), [text]);
  const good = parsed.filter((p) => !p.error);
  const bad = parsed.filter((p) => p.error);
  const tooMany = good.length > MAX_PASTE;
  const canSave = mine.status === "ok" && !mine.busy && good.length > 0 && !tooMany;

  async function save() {
    const j = await mine.importList(good);
    if (!j) return;
    setResult({ saved: j.saved ?? 0, unknown: j.unknown ?? [], unresolved: j.unresolved ?? [], rejected: j.rejected ?? 0 });
    setText("");
  }

  return (
    <div className={styles.myPanel}>
      <label className={styles.label} htmlFor="build-my-paste">Paste names and prices, one per line</label>
      <textarea id="build-my-paste" className={`${styles.input} ${styles.paste}`} value={text} rows={4}
        onChange={(e) => { setText(e.target.value); setResult(null); }} spellCheck={false}
        placeholder={"Tritanium 3.6\nPyerite\t7.10\nIsogen 95"} />
      {parsed.length > 0 && (
        <p className={styles.parsed}>
          {good.map((p) => <span key={p.line} className={styles.parsedOk}>✓ {p.name} {fmtUnit(p.price)}</span>)}
          {bad.map((p) => <span key={p.line} className={styles.parsedBad}>✗ line {p.line}: {p.error}</span>)}
        </p>
      )}
      <div className={styles.editorRow}>
        <button type="button" className={styles.solidBtn} disabled={!canSave} onClick={save}>
          {good.length ? `Save ${good.length} price${good.length === 1 ? "" : "s"}` : "Save prices"}
        </button>
        {mine.saved.length > 0 && (
          <ConfirmButton className={styles.ghostBtn} confirmLabel="Remove all?" onConfirm={() => mine.clearAll()} disabled={mine.busy}>
            Clear all
          </ConfirmButton>
        )}
      </div>
      {tooMany && <p className={styles.editorError}>Paste at most {MAX_PASTE} prices at a time.</p>}
      {result && (
        <p className={styles.editorNote}>
          Saved {result.saved} price{result.saved === 1 ? "" : "s"}.
          {result.unknown.length ? ` Not EVE items: ${result.unknown.join(", ")}.` : ""}
          {result.unresolved.length ? ` Couldn't check right now, try again: ${result.unresolved.join(", ")}.` : ""}
          {result.rejected ? ` ${result.rejected} not saved (no usable price).` : ""}
        </p>
      )}
      {mine.status === "waiting" && <p className={styles.editorNote}>Saving is waiting on a database update.</p>}
      {mine.status === "error" && <p className={styles.editorError}>Couldn&apos;t load your saved prices.</p>}
      {mine.error && <p className={styles.editorError} role="alert">{mine.error}</p>}

      {mine.saved.length > 0 ? (
        <ul className={styles.myList}>
          {mine.saved.map((p) => {
            const old = isOldPrice(p.updatedAt);
            return (
              <li key={p.typeId} data-old={old ? "1" : undefined}>
                <span className={styles.myName}>
                  {p.name ?? `Type ${p.typeId}`}
                  <span className={styles.myAge}>{timeAgo(p.updatedAt)}</span>
                  {old && <span className={styles.oldTag}>old</span>}
                </span>
                <span className={styles.myPrice}>{p.price === 0 ? "0 · free" : fmtUnit(p.price)}</span>
                <button type="button" className={styles.myRemove} aria-label={`Remove ${p.name ?? "this price"}`}
                  disabled={mine.busy} onClick={() => mine.remove(p.typeId)}>✕</button>
              </li>
            );
          })}
        </ul>
      ) : mine.status === "ok" && (
        <p className={styles.editorNote}>No saved prices yet.</p>
      )}
    </div>
  );
}
