import React, { useEffect, useMemo, useRef, useState } from "react";
import styles from "./LpStore.module.css";
import InfoTip from "./InfoTip.jsx";
import { latestHistoryDate } from "./lpMath.js";
import {
  factionWorth, worthCandidates, lpVerdict, maxLpPrice,
  MIN_DAYS_TRADED, MIN_DAILY_UNITS, WINDOW_DAYS, MIN_DAILY_TURNOVER, MAX_PRICE_PREMIUM, TOP_LIQUID, GOOD_RETURN,
} from "./lpFactionWorth.js";

// The LP Store's price guide (0.175.0): one card per faction warfare store
// with what its LP turns into at Jita, counting only offers that trade
// steadily (lpFactionWorth.js has the method). Loads every store's offers
// (sharing the compare popup's cache) and the trade history of each store's
// best ~40 products only — a few history rounds, not one per offer.

const MAX_HISTORY_ROUNDS = 10;
const STORAGE_KEY = "conduit:lpStore:worthOpen";

function readOpen() {
  try { return localStorage.getItem(STORAGE_KEY) !== "false"; } catch { return true; }
}

const fmtLp = (v) => (v == null || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-US"));

function fmtCompact(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k`;
  return String(Math.round(v));
}

const signed = (v) => `${v >= 0 ? "+" : "−"}${fmtLp(Math.abs(v))}`;

export default function LpFactionWorth({ corps, corpCache, fees, lpPrice, currentCorpId, currentData, currentError, onPickCorp }) {
  const [open, setOpen] = useState(readOpen);
  const [stores, setStores] = useState({}); // corpId → { offers } | { error }
  const [history, setHistory] = useState({});
  const requestedRef = useRef(new Set());
  // Types whose history read failed (non-OK answer, no progress, or left out
  // of both `history` and `pending`). Not illiquid — unknown, and said so.
  const [failed, setFailed] = useState(() => new Set());
  const [retryTick, setRetryTick] = useState(0);

  function retryFailed() {
    setFailed(new Set());
    setRetryTick((t) => t + 1);
  }

  function toggle() {
    setOpen((o) => {
      try { localStorage.setItem(STORAGE_KEY, String(!o)); } catch { /* ignore */ }
      return !o;
    });
  }

  // The store the table is showing comes from the table's own fetch, never a
  // second request for it.
  useEffect(() => {
    if (!currentData?.offers || currentData.corpId == null) return;
    setStores((prev) => ({ ...prev, [currentData.corpId]: { offers: currentData.offers } }));
  }, [currentData]);

  // Every other store's offers — from the shared cache when the compare popup
  // already loaded them.
  useEffect(() => {
    if (!open || !corps.length) return;
    let cancelled = false;
    for (const c of corps) {
      if (c.id === currentCorpId) continue;
      const cached = corpCache.current.get(c.id);
      if (cached) {
        setStores((prev) => (prev[c.id] ? prev : { ...prev, [c.id]: { offers: cached.offers ?? [] } }));
        continue;
      }
      fetch(`/api/lp/${c.id}`)
        .then(async (res) => {
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
          corpCache.current.set(c.id, json);
          if (!cancelled) setStores((prev) => ({ ...prev, [c.id]: { offers: json.offers ?? [] } }));
        })
        .catch((err) => {
          if (!cancelled) setStores((prev) => (prev[c.id]?.offers ? prev : { ...prev, [c.id]: { error: err.message } }));
        });
    }
    return () => { cancelled = true; };
  }, [open, corps, corpCache]); // eslint-disable-line react-hooks/exhaustive-deps -- the current store is fed by currentData

  // The products whose history decides each store's worth.
  const candidateIds = useMemo(() => {
    const ids = new Set();
    for (const s of Object.values(stores)) {
      for (const o of worthCandidates(s.offers ?? [], fees)) ids.add(o.typeID);
    }
    return [...ids].sort((a, b) => a - b);
  }, [stores, fees]);

  // Their history, in the server's rounds of 40, asking only for what hasn't
  // been asked for yet. A new store landing mid-loop starts its own loop for
  // its own products; only leaving the page aborts (unmountRef).
  const unmountRef = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    unmountRef.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!open) return;
    const fresh = candidateIds.filter((id) => !requestedRef.current.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => requestedRef.current.add(id));
    const received = new Set();
    (async () => {
      let ids = fresh;
      for (let round = 0; round < MAX_HISTORY_ROUNDS && ids.length > 0; round++) {
        const res = await fetch("/api/lp/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ typeIds: ids }),
          signal: unmountRef.current?.signal,
        });
        if (!res.ok) break; // rate-limited or down — keep what arrived
        const j = await res.json();
        if (j?.history) {
          Object.keys(j.history).forEach((id) => received.add(Number(id)));
          setHistory((prev) => ({ ...prev, ...j.history }));
        }
        const next = Array.isArray(j?.pending) ? j.pending : [];
        if (next.length >= ids.length) break; // no progress — don't spin
        ids = next;
      }
    })()
      .catch(() => { /* aborted or network error */ })
      .finally(() => {
        // Whatever never arrived is marked failed (the card says so and offers
        // a retry) and can be asked for again on a later pass.
        const missed = fresh.filter((id) => !received.has(id));
        missed.forEach((id) => requestedRef.current.delete(id));
        if (missed.length && !unmountRef.current?.signal.aborted) {
          setFailed((prev) => new Set([...prev, ...missed]));
        }
      });
  }, [open, candidateIds, retryTick]);

  const endDate = useMemo(() => latestHistoryDate(history), [history]);

  const cards = useMemo(() => corps.map((corp) => {
    const s = stores[corp.id];
    if (!s) {
      return corp.id === currentCorpId && currentError ? { corp, error: currentError } : { corp, loading: true };
    }
    if (s.error) return { corp, error: s.error };
    return { corp, worth: factionWorth(s.offers, history, { fees, endDate, failed }) };
  }), [corps, stores, history, fees, endDate, failed, currentCorpId, currentError]);

  return (
    <section className={styles.worth} aria-label="Faction LP worth">
      <div className={styles.worthHead}>
        <div className={styles.topPicksLabel}>
          FACTION LP WORTH — PRICE GUIDE
          <InfoTip>
            What one LP from each store turns into at Jita, after your sales tax and broker fee,
            counting only items that trade steadily: sold on at least {MIN_DAYS_TRADED} of the
            last {WINDOW_DAYS} days, at least {MIN_DAILY_UNITS} sold a day, about {fmtCompact(MIN_DAILY_TURNOVER)} ISK or more changing
            hands a day, and listed no more than {Math.round(MAX_PRICE_PREMIUM * 100)}% above
            what it actually traded at. The figure is the middle (median) ISK/LP of the
            {" "}{TOP_LIQUID} best of those, so one thin or overpriced item can't move it. Listed
            means selling through your own sell orders; instant means dumping into buy orders.
            Enter an LP PRICE above to see your margin.
          </InfoTip>
        </div>
        <button type="button" className={styles.toggleBtn} onClick={toggle} aria-expanded={open}>
          {open ? "HIDE" : "SHOW"}
        </button>
      </div>
      {open && (
        <div className={styles.worthGrid}>
          {cards.map(({ corp, loading, error, worth }) => (
            <WorthCard
              key={corp.id}
              corp={corp}
              loading={loading}
              error={error}
              worth={worth}
              lpPrice={lpPrice}
              current={corp.id === currentCorpId}
              onPick={() => onPickCorp(corp.id)}
              onRetry={retryFailed}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function WorthCard({ corp, loading, error, worth, lpPrice, current, onPick, onRetry }) {
  const verdict = worth ? lpVerdict(worth.sell, lpPrice) : null;
  const ceiling = worth ? maxLpPrice(worth.sell) : null;
  const toneCls = verdict
    ? verdict.tone === "good" ? styles.sell : verdict.tone === "loss" ? styles.danger : styles.worthThin
    : "";
  const failedNote = worth?.failed > 0 && worth.pending === 0;
  return (
    <div className={`${styles.worthCard} ${current ? styles.worthCardCurrent : ""}`}>
      <button
        type="button"
        className={styles.worthPick}
        onClick={onPick}
        title={`Open the ${corp.name} store`}
      >
        <span className={styles.worthIdentity}>
          {/* The militia corp's logo — the faction's emblem in its colors. */}
          <img
            className={styles.worthLogo}
            src={`https://images.evetech.net/corporations/${corp.id}/logo?size=64`}
            alt=""
            width={32}
            height={32}
            loading="lazy"
          />
          <span className={styles.worthNames}>
            <span className={styles.worthFaction}>{corp.faction}</span>
            <span className={styles.worthCorp}>{corp.name}</span>
          </span>
        </span>
        {loading ? (
          <span className={styles.worthNote}>Loading store…</span>
        ) : error ? (
          <span className={`${styles.worthNote} ${styles.danger}`}>Couldn't load: {error}</span>
        ) : worth.sell == null ? (
          <>
            <span className={`${styles.worthValue} ${styles.unpriced}`}>—</span>
            <span className={styles.worthNote}>
              {worth.waiting
                ? `Checking trade history… ${worth.checked}/${worth.candidates} items`
                : `Too thin to call — only ${worth.liquidCount} of its best items trade steadily`}
            </span>
          </>
        ) : (
          <>
            <span className={styles.worthValueRow}>
              <span className={styles.worthValue}>{fmtLp(worth.sell)}</span>
              <span className={styles.worthUnit}>ISK/LP listed</span>
            </span>
            <span className={styles.worthLine}>
              Instant <b>{fmtLp(worth.buy)}</b> · pay ≤ <b>{fmtLp(ceiling)}</b> for {GOOD_RETURN * 100}%
            </span>
            {verdict && (
              <span className={`${styles.worthLine} ${toneCls}`}>
                At {fmtLp(lpPrice)}: {signed(verdict.margin)}/LP ({verdict.ratio >= 0 ? "+" : "−"}
                {Math.abs(verdict.ratio * 100).toFixed(0)}%)
                {verdict.tone === "good" ? " · worth it" : verdict.tone === "thin" ? ` · under ${GOOD_RETURN * 100}%` : " · loses ISK"}
              </span>
            )}
            <span className={styles.worthNote}>
              {worth.liquidCount} liquid items · ~{fmtCompact(worth.lpPerDay)} LP/day market
              {worth.pending > 0 ? ` · ${worth.pending} still checking` : ""}
              {worth.failed > 0 ? ` · ${worth.failed} couldn't be checked` : ""}
            </span>
            {worth.best && (
              <span className={`${styles.worthNote} ${styles.worthNoteClip}`} title={worth.best.name}>
                Best: <span className={styles.worthBest}>{worth.best.name}</span> {fmtLp(worth.best.iskPerLpSell)}
              </span>
            )}
          </>
        )}
      </button>
      {failedNote && (
        <button type="button" className={styles.worthRetry} onClick={onRetry}>
          Couldn't check {worth.failed} items — retry
        </button>
      )}
    </div>
  );
}
