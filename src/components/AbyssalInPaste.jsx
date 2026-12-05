import React, { useEffect, useState } from "react";
import InfoTip from "./InfoTip.jsx";
import { fmtIsk } from "../lib/format.js";
import { sumEstimates, fmtPasteTotal } from "./abyssalLogic.js";
import styles from "./AbyssalAppraise.module.css";

// Under an ordinary appraisal: the abyssal modules its paste linked from EVE
// chat, priced through MutaMarket (POST /api/abyssal/appraise). Market prices
// can't value a rolled module, so these sit beside the totals above, not in them.
// Shown only when the paste holds a chat item link (`hasAbyssalLinks`).

export default function AbyssalInPaste({ auth, rawInput, onOpenAbyssal, autoRun = true }) {
  // A shared link's paste is someone else's: price it only on the viewer's click.
  const [run, setRun] = useState(autoRun);
  const [state, setState] = useState({ loading: autoRun, error: null, data: null });

  useEffect(() => {
    if (!run) return undefined;
    let live = true;
    setState({ loading: true, error: null, data: null });
    (async () => {
      const token = await auth.getAccessToken();
      if (!token) throw new Error("Log in again to price abyssal modules.");
      const res = await fetch("/api/abyssal/appraise", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: rawInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    })()
      .then((data) => live && setState({ loading: false, error: null, data }))
      .catch((e) => live && setState({ loading: false, error: e.message, data: null }));
    return () => { live = false; };
  }, [auth, rawInput, run]);

  const modules = state.data?.modules ?? [];
  const totalLine = fmtPasteTotal(sumEstimates(modules), !!state.data?.truncated, fmtIsk);

  return (
    <section className={styles.card} aria-label="Abyssal modules in this paste">
      <header className={styles.cardHead}>
        <h3 className="sectionTitle">
          Abyssal modules
          <InfoTip label="About abyssal pricing" align="start">
            Rolled modules have no market price, so the item list above shows them as unpriced. These are
            MutaMarket&apos;s estimates for the exact modules your chat links point to. They are not included in the totals above.
          </InfoTip>
        </h3>
        {totalLine && <span className={styles.total}>{totalLine}</span>}
      </header>
      {!run && (
        <p className={styles.pasteNote}>
          This paste links abyssal modules.{" "}
          <button type="button" className="uiBtnGhost" onClick={() => setRun(true)}>Price them on MutaMarket</button>
        </p>
      )}
      {state.loading && <p className={styles.pasteNote}>Pricing on MutaMarket…</p>}
      {state.error && <div className="errorBanner">⚠ {state.error}</div>}
      {modules.length > 0 && (
        <div className={styles.tableWrap}>
          <table className="uiTable">
            <thead>
              <tr>
                <th className={styles.left}>Module</th>
                <th>Estimate</th>
                <th aria-label="Link" />
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.itemId}>
                  <td className={styles.left}>
                    {m.error ? <span className={styles.dim}>Item {m.itemId}: {m.error}</span> : (
                      <>
                        {m.typeName}
                        {m.sourceName && <span className={styles.dim}> · {m.sourceName}</span>}
                      </>
                    )}
                  </td>
                  <td>{m.error ? "—" : m.estimatedValue == null ? <span className={styles.tone_unknown}>No estimate</span> : `${fmtIsk(m.estimatedValue)} ISK`}</td>
                  <td>{m.url && <a href={m.url} target="_blank" rel="noopener noreferrer">MutaMarket ↗</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {state.data?.truncated && (
        <p className={styles.pasteNote}>
          Only the first 5 linked modules are priced here. Price the others a few at a time in{" "}
          <button type="button" className="uiBtnGhost" onClick={onOpenAbyssal}>Abyssal modules</button>
        </p>
      )}
    </section>
  );
}
