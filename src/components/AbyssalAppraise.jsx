import React, { useEffect, useRef, useState } from "react";
import { showToast } from "../lib/toast.js";
import InfoTip from "./InfoTip.jsx";
import { fmtIsk, timeAgo } from "../lib/format.js";
import { fmtAttr, attrDelta, fmtDelta, deltaTone, qualityLabel, overallQuality, contractIsLive, rollPayoff } from "./abyssalLogic.js";
import RollCalculator from "./RollCalculator.jsx";
import RollSimulator from "./RollSimulator.jsx";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import styles from "./AbyssalAppraise.module.css";

// Appraise → Abyssal modules: price rolled modules through MutaMarket's model
// (POST /api/abyssal/appraise proxies it; see functions/api/abyssal/).
// Nothing is stored: the answer is shown and linked out.

const PLACEHOLDER = `Link the module in any EVE chat window, then copy the chat line and paste it here.

A MutaMarket link or a bare item ID also works (up to 5 modules at a time).`;

const MODES = ["price", "roll", "sim"];

export default function AbyssalAppraise({ auth, initialText = "" }) {
  // `?mode=roll` opens "Should I roll?", `?mode=sim` the roll simulator;
  // pricing is the default, kept out of the URL.
  const [mode, setMode] = useState(() => (MODES.includes(readUrlParam("mode")) ? readUrlParam("mode") : "price"));
  function pick(m) {
    setMode(m);
    writeUrlParams({
      mode: m === "price" ? null : m,
      rollType: m === "roll" ? readUrlParam("rollType") : null,
      simType: m === "sim" ? readUrlParam("simType") : null,
      simMuta: m === "sim" ? readUrlParam("simMuta") : null,
      simBase: m === "sim" ? readUrlParam("simBase") : null,
      item: null,
    });
  }
  // A priced module's "See all rolls": Should I roll? on that module's type.
  function openRoll(typeId) {
    setMode("roll");
    writeUrlParams({ mode: "roll", rollType: String(typeId), item: null });
  }
  return (
    <div className={styles.wrap}>
      <div className="segNav" role="tablist" aria-label="Abyssal tools">
        {[["price", "Price a module"], ["roll", "Should I roll?"], ["sim", "Roll simulator"]].map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={mode === v}
            className={mode === v ? "segBtn segOn" : "segBtn"} onClick={() => pick(v)}>
            {label}
          </button>
        ))}
      </div>
      {mode === "roll" ? <RollCalculator auth={auth} />
        : mode === "sim" ? <RollSimulator auth={auth} />
        : <PriceModules auth={auth} initialText={initialText} onOpenRoll={openRoll} />}
    </div>
  );
}

/** The link that opens one module here (and unfurls with its stats in Discord). */
export function moduleLink(itemId, origin = window.location.origin) {
  return `${origin}/?tab=appraise&view=abyssal&item=${itemId}`;
}

// Recent-roll samples by abyssal type, shared by every card on the page for
// ROLL_SAMPLE_TTL_MS (the server caches the sample for 6 h anyway). A failed
// fetch is dropped, so the next card or paste tries again.
const ROLL_SAMPLE_TTL_MS = 10 * 60 * 1000;
const rollSamples = new Map(); // typeId → { at, promise }

function loadRollSample(auth, typeId) {
  const hit = rollSamples.get(typeId);
  if (hit && Date.now() - hit.at < ROLL_SAMPLE_TTL_MS) return hit.promise;
  const promise = (async () => {
    const token = await auth.getAccessToken();
    if (!token) throw new Error("Log in again.");
    const res = await fetch(`/api/abyssal/roll?type=${encodeURIComponent(typeId)}`, { headers: { Authorization: `Bearer ${token}` } });
    // 400: MutaMarket has no roll ranges for this type, so there is no sample.
    if (res.status === 400) return { unlisted: true, combos: [] };
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return res.json();
  })();
  const entry = { at: Date.now(), promise };
  rollSamples.set(typeId, entry);
  // A failure, or a sample cut short (the server won't cache it either), is
  // not kept: the next card or paste asks again. Only this entry is dropped,
  // never a newer one stored after it.
  const drop = () => { if (rollSamples.get(typeId) === entry) rollSamples.delete(typeId); };
  promise.then((b) => { if (b?.partial) drop(); }, drop);
  return promise;
}

/** typeId → { state: "loading" | "ok" | "error" | "unlisted", combos, partial } for the priced modules' types. */
function useRollSamples(auth, modules) {
  const [samples, setSamples] = useState({});
  const typeIds = [...new Set((modules ?? []).filter((m) => !m.error && m.typeId != null).map((m) => m.typeId))];
  const key = typeIds.join(",");
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    setSamples(Object.fromEntries(typeIds.map((t) => [t, { state: "loading" }])));
    for (const t of typeIds) {
      loadRollSample(auth, t)
        .then((b) => live && setSamples((s) => ({
          ...s,
          [t]: b.unlisted ? { state: "unlisted" } : { state: "ok", combos: b.combos ?? [], partial: !!b.partial },
        })))
        .catch(() => live && setSamples((s) => ({ ...s, [t]: { state: "error" } })));
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, key]);
  return samples;
}

/** A card's roll-payoff state from its type's sample (see rollPayoff). */
export function cardRoll(m, sample) {
  if (!sample) return null;
  if (sample.state !== "ok") return { state: sample.state };
  const payoff = rollPayoff(m, sample.combos);
  return payoff ? { state: "ok", payoff: { ...payoff, partial: !!sample.partial } } : { state: "none" };
}

function PriceModules({ auth, initialText = "", onOpenRoll }) {
  // `?item=<id>` (a shared module link) opens with that module priced.
  const [linkedItem] = useState(() => {
    const id = readUrlParam("item");
    return id && /^\d{13,20}$/.test(id) ? id : null;
  });
  const [text, setText] = useState(initialText || linkedItem || "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const autoRan = useRef(false);
  const samples = useRollSamples(auth, result?.modules);

  useEffect(() => {
    if (linkedItem && !autoRan.current) {
      autoRan.current = true;
      submit(linkedItem);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedItem]);

  async function submit(override) {
    const input = typeof override === "string" ? override : text;
    if (!input.trim() || loading) return;
    setLoading(true);
    setError(null);
    setResult(null); // never leave the last paste's cards under a new error
    try {
      const token = await auth.getAccessToken();
      if (!token) throw new Error("Log in again to price modules.");
      const res = await fetch("/api/abyssal/appraise", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: input }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      setResult(data);
      // One module priced: the address bar becomes its shareable link.
      const priced = (data.modules ?? []).filter((m) => !m.error);
      writeUrlParams({ item: priced.length === 1 && data.modules.length === 1 ? priced[0].itemId : null });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.input}>
        <textarea
          className={styles.textarea}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
          }}
          placeholder={PLACEHOLDER}
          aria-label="Abyssal module links"
          spellCheck={false}
        />
        <div className={styles.actions}>
          <span className={styles.hint}>Prices from MutaMarket&apos;s model</span>
          <button type="button" className={styles.btn} onClick={submit} disabled={loading || !text.trim()}>
            {loading ? "PRICING…" : "PRICE"}
          </button>
        </div>
      </div>

      {error && <div className="errorBanner">⚠ {error}</div>}
      {result?.truncated && (
        <p className={styles.note}>Only the first 5 modules were priced. Paste the rest separately.</p>
      )}
      {result?.modules?.map((m) => (m.error ? (
        <div key={m.itemId} className="errorBanner">Item {m.itemId}: {m.error}</div>
      ) : (
        <ModuleCard key={m.itemId} m={m} rollCheck={cardRoll(m, samples[m.typeId])} onOpenRoll={onOpenRoll} />
      )))}
    </div>
  );
}

export function ModuleCard({ m, rollCheck = null, onOpenRoll }) {
  const roll = overallQuality(m.attributes);
  const overall = qualityLabel(roll.quality);
  const partial = roll.quality != null && roll.known < roll.total;
  const live = contractIsLive(m.contract);
  return (
    <section className={styles.card}>
      <header className={styles.cardHead}>
        <div>
          <h3 className={styles.name}>{m.typeName ?? "Abyssal module"}</h3>
          <div className={styles.sub}>
            {[m.sourceName, m.sourceMetaGroup, m.mutaplasmidName].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className={styles.headActions}>
          <CopyLink itemId={m.itemId} />
          <a className={styles.link} href={m.url} target="_blank" rel="noopener noreferrer">
            MutaMarket ↗
          </a>
        </div>
      </header>

      <div className={styles.figures}>
        <div className={styles.figure}>
          <span className={styles.figLabel}>
            ESTIMATE
            <InfoTip label="About the estimate">
              MutaMarket&apos;s model, trained on sold contracts for this module type. It is a guess, not an offer.
              {m.estimatedAt ? ` Updated ${timeAgo(m.estimatedAt)}.` : ""}
            </InfoTip>
          </span>
          <span className={m.estimatedValue == null ? styles.figUnknown : styles.figValue}>
            {m.estimatedValue == null ? "No estimate" : `${fmtIsk(m.estimatedValue)} ISK`}
          </span>
        </div>
        <div className={styles.figure}>
          <span className={styles.figLabel}>
            ON CONTRACT
            <InfoTip label="About the contract price">
              The public contract MutaMarket last saw this exact module on. It may have sold since.
              {live && m.contract.bundled ? " That contract has other items in it too, so its price is for the whole bundle." : ""}
            </InfoTip>
          </span>
          <span className={!live ? styles.figUnknown : styles.figValue}>
            {!live
              ? "Not listed"
              : `${fmtIsk(m.contract.price)} ISK${m.contract.type === "auction" ? " (auction)" : ""}${m.contract.bundled ? " (bundle)" : ""}`}
          </span>
        </div>
        <div className={styles.figure}>
          <span className={styles.figLabel}>
            ROLL
            <InfoTip label="About roll quality">
              The average of the rolled stats below, where 0% is the worst roll this module type can get and 100% the best.
              {partial ? ` Only ${roll.known} of the ${roll.total} stats have a known range, so this covers just those.` : ""}
            </InfoTip>
          </span>
          <span className={`${styles.figValue} ${styles[`tone_${overall.tone}`]}`}>
            {overall.text}
            {partial && <span className={styles.figNote}> ({roll.known} of {roll.total} stats)</span>}
          </span>
        </div>
      </div>

      {rollCheck && <RollPayoff m={m} roll={rollCheck} onOpenRoll={onOpenRoll} />}

      <div className={styles.tableWrap}>
        <table className="uiTable">
          <thead>
            <tr>
              <th className={styles.left}>Stat</th>
              <th>Rolled</th>
              <th>vs base</th>
              <th>Roll</th>
            </tr>
          </thead>
          <tbody>
            {m.attributes.map((a) => {
              const d = attrDelta(a.value, a.baseValue);
              const q = qualityLabel(a.quality);
              return (
                <tr key={a.id ?? a.name}>
                  <td className={styles.left}>{a.name}</td>
                  <td>{fmtAttr(a.value, a.unit)}</td>
                  <td className={styles[`delta_${deltaTone(d, a.better, a.unit)}`]}>{fmtDelta(d, a.unit)}</td>
                  <td>
                    <span className={styles.bar} aria-hidden="true">
                      <span className={`${styles.barFill} ${styles[`fill_${q.tone}`]}`} style={{ width: `${a.quality == null ? 0 : Math.round(a.quality * 100)}%` }} />
                    </span>
                    <span className={styles[`tone_${q.tone}`]}>{q.text}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// "Did the roll pay off?": what it cost to roll this module (base module +
// mutaplasmid at Jita), the estimate minus that cost, and how it ranks among
// recent rolls of the same combination (the Should I roll? sample).
function RollPayoff({ m, roll, onOpenRoll }) {
  const seeAll = onOpenRoll && m.typeId != null ? (
    <button type="button" className={styles.copy} onClick={() => onOpenRoll(m.typeId)}>See all rolls</button>
  ) : null;
  if (roll.state === "loading") return <p className={styles.payoffNote}>Checking recent rolls of this module…</p>;
  if (roll.state === "error") return <p className={styles.payoffNote}>Couldn&apos;t load recent rolls to compare this one with.</p>;
  // The roll endpoint only knows types MutaMarket has roll ranges for.
  if (roll.state === "unlisted") return <p className={styles.payoffNote}>MutaMarket has no roll data for this module type, so there are no recent rolls to compare with.</p>;
  if (roll.state === "none") {
    return (
      <div className={styles.payoffHead}>
        <p className={styles.payoffNote}>No recent rolls of {m.sourceName ?? "this base module"} with this mutaplasmid to compare against.</p>
        {seeAll}
      </div>
    );
  }
  const p = roll.payoff;
  const profitTone = p.profit == null ? styles.figUnknown : `${styles.figValue} ${p.profit >= 0 ? styles.tone_good : styles.tone_poor}`;
  return (
    <div className={styles.payoff}>
      <div className={styles.payoffHead}>
        <span className={styles.figLabel}>
          DID THE ROLL PAY OFF?
          <InfoTip label="About the roll payoff">
            The cost is what rolling this module costs today: the base module plus the mutaplasmid, at the Jita sell
            price. The ranking compares the estimate above with recent rolls of the same base module and
            mutaplasmid on MutaMarket. Bad rolls are often trashed rather than sold, so that sample leans lucky.
          </InfoTip>
        </span>
        {seeAll}
      </div>
      <div className={styles.figures}>
        <div className={styles.figure}>
          <span className={styles.figLabel}>ROLL COST</span>
          <span className={p.cost == null ? styles.figUnknown : styles.figValue}>
            {p.cost == null ? "No Jita price" : `${fmtIsk(p.cost)} ISK`}
          </span>
        </div>
        <div className={styles.figure}>
          <span className={styles.figLabel}>PROFIT</span>
          <span className={profitTone}>
            {p.profit == null ? "—" : `${p.profit > 0 ? "+" : ""}${fmtIsk(p.profit)} ISK`}
          </span>
        </div>
        <div className={styles.figure}>
          <span className={styles.figLabel}>VS RECENT ROLLS</span>
          {p.beats == null ? (
            <span className={styles.figUnknown}>
              {p.few ? `Only ${p.sampled} recent roll${p.sampled === 1 ? "" : "s"}` : "—"}
            </span>
          ) : (
            <span className={styles.figValue}>
              Beats {Math.round(p.beats * 100)}%
              <span className={styles.figNote}> of {p.sampled}{p.partial ? " (partial sample)" : ""}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function CopyLink({ itemId }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(moduleLink(itemId));
      showToast("Link copied. It shows this module's stats when pasted in Discord.");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Couldn't copy. The address bar holds the link.");
    }
  }
  return (
    <button type="button" className={styles.copy} onClick={copy}>
      {copied ? "Copied ✓" : "Copy link"}
    </button>
  );
}
