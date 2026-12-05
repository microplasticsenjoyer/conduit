import React, { useEffect, useState, useMemo, useRef, useCallback } from "react";
import styles from "./LpStore.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import InfoTip from "./InfoTip.jsx";
import Sparkline from "./Sparkline.jsx";
import LpFactionWorth from "./LpFactionWorth.jsx";
import LpPlanner from "./LpPlanner.jsx";
import { CATEGORY_LABELS, categoryLabel } from "./lpCategories.js";
import { tradeActivity, liquidity } from "./lpFactionWorth.js";
import { useCorpGroups } from "../lib/corps.js";
import { timeAgo, fmtIsk } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import {
  adjustOffer, bestOfferByType, isBetterOffer, byIskPerLpDesc, profitTone,
  dailyVolume, latestHistoryDate, iskPerLpShare, bestIskPerLp, priceWindow } from "./lpMath.js";

const fmt = (v) => fmtIsk(v, { zeroDash: true, maxFractionDigits: 2 });

// Null means "a price it needs is unknown" (lpMath.js) — shown as a dash, the
// same as a true zero. `isFinite(null)` is true, hence the explicit check.
function fmtIskPerLp(v) {
  if (v == null || !Number.isFinite(v) || v === 0) return "—";
  return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

// Units a day — "—" for unknown (history not loaded), "0" for a quiet market.
function fmtCount(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v > 0 && v < 1) return "<1";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e4) return `${Math.round(v / 1e3)}k`;
  return Math.round(v).toLocaleString("en-US");
}

function LiquidityTag({ value }) {
  const tag = LIQUIDITY_TAGS[value];
  if (!tag) return null;
  return (
    <span className={`${styles.liqTag} ${styles[`liq_${value}`]}`} title={tag.title}>
      {tag.label}
    </span>
  );
}

// How many times the history loop re-asks for the types the server couldn't
// fetch yet (`pending`). A cold ~400-offer store is ~10 calls of 40.
const MAX_HISTORY_ROUNDS = 12;


// Bucket a value (`v`) against a sorted reference array using a 4-tier scale.
function volumeTier(v, sortedAll) {
  if (v == null || sortedAll.length === 0) return null;
  const n = sortedAll.length;
  const idx = lowerBound(sortedAll, v);
  const pct = idx / n;
  if (pct < 0.25) return "low";
  if (pct < 0.5) return "midLow";
  if (pct < 0.75) return "midHigh";
  return "high";
}

// How each liquidity verdict (lpFactionWorth.js) shows on a row. "unchecked"
// (history not loaded yet) gets no tag — unknown is not thin.
const LIQUIDITY_TAGS = {
  liquid: { label: "LIQUID", title: "Trades steadily: sold on 20+ of the last 30 days, 7+ a day, 50M+ ISK a day, and listed near what it trades at." },
  rarely: { label: "RARE", title: "Sold on fewer than 20 of the last 30 days — this ISK/LP may not be there when you list." },
  slow: { label: "SLOW", title: "Fewer than 7 sell a day — you'd wait in line behind every other seller." },
  small: { label: "THIN", title: "Under ~50M ISK of it trades a day — a market this small fills slowly." },
  spiked: { label: "SPIKED", title: "Listed more than 50% above what it actually traded at over 30 days — the ISK/LP is inflated." },
};
const LIQUIDITY_HELP =
  "Each item is tagged from its last 30 days at Jita. LIQUID: sold on 20+ days, 7+ a day, 50M+ ISK a day, listed near what it trades at. " +
  "RARE: sold on fewer than 20 days. SLOW: fewer than 7 a day. THIN: under ~50M ISK a day. SPIKED: listed over 50% above what it traded at. " +
  "LIQUID ONLY hides RARE, SLOW, THIN and SPIKED items; a search still finds them.";
const HIDDEN_LIQUIDITY = new Set(["rarely", "slow", "small", "spiked"]);

// Phones get the card list instead of the table (0.175.0).
const PHONE_QUERY = "(max-width: 640px)";
function useIsPhone() {
  const get = () => {
    try { return typeof window !== "undefined" && window.matchMedia?.(PHONE_QUERY).matches === true; } catch { return false; }
  };
  const [phone, setPhone] = useState(get);
  useEffect(() => {
    let mq;
    try { mq = window.matchMedia?.(PHONE_QUERY); } catch { return undefined; }
    if (!mq) return undefined;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return phone;
}

const PHONE_SORTS = [
  ["iskPerLpSell", "ISK/LP (sell)"],
  ["iskPerLpBuy", "ISK/LP (buy)"],
  ["avgDailyVol", "Sells / day"],
  ["profitSell", "Profit (sell)"],
  ["name", "Name"],
];

const STORAGE_PREFIX = "conduit:lpStore:";
function readStored(key) {
  try {
    return localStorage.getItem(STORAGE_PREFIX + key) ?? "0";
  } catch {
    return "0";
  }
}
function parseStored(key) {
  return Math.max(0, parseFloat(readStored(key)) || 0);
}
function writeStored(key, value) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, String(value ?? ""));
  } catch {
    /* storage unavailable — ignore */
  }
}

function lowerBound(arr, target) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// URL params live alongside ?tab=lp so deep-links keep working. The helpers
// now live in ../lib/urlParams.js — the Doctrines tab shares them.

export default function LpStore({ onPrefsChange }) {
  const { groups: CORP_GROUPS, allCorps: ALL_CORPS, enabledCorps: ENABLED_CORPS, loading: corpsLoading } = useCorpGroups();

  // corpId starts null; resolved only after ALL_CORPS loads to avoid firing a
  // fetch with a stale URL param (e.g. old corp ID from a previous session).
  const [corpId, setCorpId] = useState(null);

  // Once the corp list arrives, pick the best starting corp:
  //   1. URL param if valid; 2. first enabled corp in the list.
  // Disabled (placeholder) corps are honoured if the URL points to one so
  // deep-links still work — the user just sees the "coming soon" panel.
  // Runs only when ALL_CORPS changes (not on every setCorpId) so routine
  // corp-selector changes don't re-trigger this guard.
  useEffect(() => {
    if (ALL_CORPS.length === 0) return;
    const fromUrl = parseInt(readUrlParam("corp") ?? "", 10);
    const preferred = Number.isFinite(fromUrl) ? fromUrl : null;
    const valid = preferred != null && ALL_CORPS.some((c) => c.id === preferred);
    const fallback = ENABLED_CORPS[0]?.id ?? ALL_CORPS[0].id;
    if (valid) {
      if (corpId !== preferred) setCorpId(preferred);
    } else if (corpId == null || !ALL_CORPS.some((c) => c.id === corpId)) {
      setCorpId(fallback);
    }
  }, [ALL_CORPS]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedCorp = ALL_CORPS.find((c) => c.id === corpId) ?? null;
  const corpDisabled = !!selectedCorp?.disabled;
  const [data, setData] = useState(null);
  const [history, setHistory] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Sort state — persisted across page loads and corp switches.
  const [sortKey, setSortKey] = useState(
    () => localStorage.getItem(STORAGE_PREFIX + "sortKey") ?? "iskPerLpSell"
  );
  const [sortDir, setSortDir] = useState(
    () => localStorage.getItem(STORAGE_PREFIX + "sortDir") ?? "desc"
  );

  const [search, setSearch] = useState(() => readUrlParam("q") ?? "");
  const [categoryFilter, setCategoryFilter] = useState(() => {
    const c = parseInt(readUrlParam("cat") ?? "", 10);
    return Number.isFinite(c) ? c : null;
  });

  // Persist filter/search/corp to URL for deep-linking. Not before the corp
  // is resolved: on first paint corpId is null, and writing it would delete a
  // shared link's `&corp=` before the corp list arrives to read it (0.175.0).
  useEffect(() => {
    if (corpId == null) return;
    writeUrlParams({
      corp: corpId,
      cat: categoryFilter,
      q: search.trim() || null,
    });
  }, [corpId, categoryFilter, search]);

  // Advanced toggle — persisted to localStorage; falls back to viewport width.
  const [advanced, setAdvanced] = useState(() => {
    const s = localStorage.getItem(STORAGE_PREFIX + "advanced");
    return s !== null ? s === "true" : window.innerWidth >= 768;
  });

  // Liquid only (0.175.0): hide rows the price guide's rules call thin, rare or
  // spiked, so the top of the table is what actually sells. On by default.
  const [liquidOnly, setLiquidOnly] = useState(() => readStored("liquidOnly") !== "false");
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [expanded, setExpanded] = useState(null); // phone card opened, by offerId
  const isPhone = useIsPhone();

  // Group-by-item: collapse duplicate products to best ISK/LP offer.
  const [groupByItem, setGroupByItem] = useState(false);

  // Copy-to-clipboard feedback: stores the offerId that was just copied.
  const [copied, setCopied] = useState(null);

  // Draft strings (what the user types) — applied on Calculate.
  const [draftLpPrice, setDraftLpPrice] = useState(() => readStored("lpPrice"));
  const [draftSalesTax, setDraftSalesTax] = useState(() => readStored("salesTax"));
  const [draftBrokerFee, setDraftBrokerFee] = useState(() => readStored("brokerFee"));
  const [draftMfgTax, setDraftMfgTax] = useState(() => readStored("mfgTax"));

  // Applied values used for computation.
  const [lpPrice, setLpPrice] = useState(() => parseStored("lpPrice"));
  const [salesTax, setSalesTax] = useState(() => parseStored("salesTax"));
  const [brokerFee, setBrokerFee] = useState(() => parseStored("brokerFee"));
  const [mfgTax, setMfgTax] = useState(() => parseStored("mfgTax"));
  const fees = useMemo(() => ({ lpPrice, salesTax, brokerFee, mfgTax }), [lpPrice, salesTax, brokerFee, mfgTax]);

  const historyAbortRef = useRef(null);

  // Multi-corp comparison
  const [compareOffer, setCompareOffer] = useState(null);
  const [compareData, setCompareData] = useState({});
  const corpCacheRef = useRef(new Map());

  // Seed cache with current corp data as it loads.
  // Keyed by the corp the payload is FOR (its own corpId): on the render where
  // the picker moves A→B, `data` still holds A's offers, and keying by the
  // picker filed them under B (0.175.0 — the price guide reads this cache too).
  useEffect(() => {
    if (data?.corpId != null) corpCacheRef.current.set(data.corpId, data);
  }, [data]);

  // Close compare panel when the user switches corp.
  useEffect(() => { setCompareOffer(null); }, [corpId]);

  // When comparison opens, initialise from cache and fetch any missing corps.
  useEffect(() => {
    if (!compareOffer || !ENABLED_CORPS.length) return;
    const cache = corpCacheRef.current;
    const initial = {};
    ENABLED_CORPS.forEach((c) => {
      initial[c.id] = cache.has(c.id)
        ? { loading: false, error: null, corpData: cache.get(c.id) }
        : { loading: true, error: null, corpData: null };
    });
    setCompareData(initial);
    ENABLED_CORPS.filter((c) => !cache.has(c.id)).forEach(async (c) => {
      try {
        const res = await fetch(`/api/lp/${c.id}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Request failed");
        cache.set(c.id, json);
        setCompareData((prev) => ({ ...prev, [c.id]: { loading: false, error: null, corpData: json } }));
      } catch (err) {
        setCompareData((prev) => ({ ...prev, [c.id]: { loading: false, error: err.message, corpData: null } }));
      }
    });
  }, [compareOffer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Industry-system picker. ESI's manufacturing cost index for the selected
  // system maps to "extra cost as a fraction of input materials" — we feed
  // it into the existing MFG TAX field as a one-click prefill.
  const [industrySystems, setIndustrySystems] = useState([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/industry/indices")
      .then((r) => r.ok ? r.json() : null)
      .then((j) => { if (!cancelled && j?.systems) setIndustrySystems(j.systems); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  function applyIndustrySystem(systemIdStr) {
    const id = parseInt(systemIdStr, 10);
    if (!Number.isFinite(id)) return;
    const sys = industrySystems.find((s) => s.systemId === id);
    if (!sys) return;
    const pct = (sys.manufacturingIndex * 100).toFixed(2);
    setDraftMfgTax(pct);
  }

  function handleCalculate() {
    const lp = Math.max(0, parseFloat(draftLpPrice) || 0);
    const st = Math.max(0, parseFloat(draftSalesTax) || 0);
    const bf = Math.max(0, parseFloat(draftBrokerFee) || 0);
    const mt = Math.max(0, parseFloat(draftMfgTax) || 0);
    setLpPrice(lp);
    setSalesTax(st);
    setBrokerFee(bf);
    setMfgTax(mt);
    writeStored("lpPrice", draftLpPrice);
    writeStored("salesTax", draftSalesTax);
    writeStored("brokerFee", draftBrokerFee);
    writeStored("mfgTax", draftMfgTax);
    onPrefsChange?.({ lpPrice: lp, mfgTax: mt });
  }

  function draftInput(value, setter) {
    return (
      <input
        type="text"
        inputMode="decimal"
        className={styles.numInput}
        value={value}
        placeholder="0"
        onChange={(e) => setter(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => { if (e.key === "Enter") handleCalculate(); }}
      />
    );
  }

  // Stale-response guard: a bumped request id wins, so a slow earlier fetch
  // (or one for a corp the user already navigated away from) can't clobber.
  const reqIdRef = useRef(0);

  const fetchCorp = useCallback(async (forceRefresh = false) => {
    if (corpId == null || corpDisabled) return;
    const myReq = ++reqIdRef.current;
    setLoading(true);
    setError(null);
    setData(null);
    setHistory({});
    try {
      let res;
      try {
        res = await fetch(`/api/lp/${corpId}${forceRefresh ? "?refresh=1" : ""}`);
      } catch {
        throw new Error("Network error — check your connection and retry.");
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 500) {
          throw new Error(`The LP service had a problem (HTTP ${res.status}). Try again shortly.`);
        }
        throw new Error(json.error || `Request failed (HTTP ${res.status}).`);
      }
      if (myReq === reqIdRef.current) setData(json);
    } catch (err) {
      if (myReq === reqIdRef.current) setError(err.message);
    } finally {
      if (myReq === reqIdRef.current) setLoading(false);
    }
  }, [corpId, corpDisabled]);

  useEffect(() => {
    if (corpId == null) return;
    if (corpDisabled) {
      reqIdRef.current++; // invalidate any in-flight fetch for the prior corp
      setLoading(false);
      setError(null);
      setData(null);
      setHistory({});
      return;
    }
    fetchCorp(false);
  }, [corpId, corpDisabled, fetchCorp]);

  // Background fetch: 30-day volume + price history for every product type.
  // The server fetches at most 40 types a call (the Worker's subrequest cap)
  // and names the rest in `pending`, so this asks again for just those until
  // none are left — merging each answer in as it lands (0.110.0). It used to
  // send all ~400 in one call, which could never be answered in full.
  useEffect(() => {
    if (!data?.offers?.length) return;
    const controller = new AbortController();
    historyAbortRef.current?.abort();
    historyAbortRef.current = controller;

    (async () => {
      let ids = [...new Set(data.offers.map((o) => o.typeID))];
      for (let round = 0; round < MAX_HISTORY_ROUNDS && ids.length > 0; round++) {
        const res = await fetch("/api/lp/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ typeIds: ids }),
          signal: controller.signal,
        });
        if (!res.ok) return; // rate-limited or down — keep what arrived
        const j = await res.json();
        if (j?.history) setHistory((prev) => ({ ...prev, ...j.history }));
        const next = Array.isArray(j?.pending) ? j.pending : [];
        // No progress means the server can't fetch them now; don't spin.
        if (next.length >= ids.length) return;
        ids = next;
      }
    })().catch(() => { /* aborted or network error — silent */ });

    return () => controller.abort();
  }, [data]);

  function handleSort(key) {
    if (sortKey === key) {
      const next = sortDir === "asc" ? "desc" : "asc";
      setSortDir(next);
      writeStored("sortDir", next);
    } else {
      setSortKey(key);
      setSortDir("desc");
      writeStored("sortKey", key);
      writeStored("sortDir", "desc");
    }
  }

  function toggleAdvanced() {
    setAdvanced((a) => {
      writeStored("advanced", !a);
      return !a;
    });
  }

  const arrow = (key) => (sortKey === key ? (sortDir === "asc" ? " ▲" : " ▼") : "");

  // Step 1: apply the member's fees on top of the raw API data (lpMath.js —
  // one copy of the maths, shared with the compare popup below).
  const adjustedOffers = useMemo(() => {
    if (!data?.offers) return [];
    return data.offers.map((o) => adjustOffer(o, fees));
  }, [data, fees]);

  // The newest day ESI has published history for — the end of every volume
  // window, so a thin item's last trade weeks ago can't pose as "this week".
  const historyEnd = useMemo(() => latestHistoryDate(history), [history]);

  // Step 2: merge history data — avgDailyVol, daysOfSupply, priceHistory.
  const withHistory = useMemo(() => {
    return adjustedOffers.map((o) => {
      const h = history[o.typeID];
      const avg = dailyVolume(h, { days: 30, endDate: historyEnd });
      // Unrounded: a slow market's 0.4 a day is "<1", not "0" (fmtCount).
      const avgDailyVol = avg;
      const daysOfSupply =
        o.sellVolume != null && avgDailyVol != null && avgDailyVol > 0
          ? Math.round(o.sellVolume / avgDailyVol)
          : null;
      // The price guide's liquidity rules, per row (lpFactionWorth.js).
      const activity = tradeActivity(h, { endDate: historyEnd });
      // ISK/LP with the LP free — what the planner ranks by (the LP is held).
      const iskPerLpGross = o.profitSell == null || !(o.lpCost > 0)
        ? null
        : (o.profitSell + o.lpCost * lpPrice) / o.lpCost;
      return {
        ...o, avgDailyVol, daysOfSupply, priceHistory: h,
        activity, liquidity: liquidity(o, activity), iskPerLpGross,
      };
    });
  }, [adjustedOffers, history, historyEnd, lpPrice]);

  // Step 3: collapse duplicate products to best-ISK/LP offer when grouping.
  // An offer we couldn't price never wins (lpMath.js isBetterOffer).
  const offersForDisplay = useMemo(
    () => (groupByItem ? bestOfferByType(withHistory) : withHistory),
    [withHistory, groupByItem],
  );

  // The best profitable ISK/LP on screen — what every row's bar is drawn
  // against (lpMath.js iskPerLpShare).
  const bestShown = useMemo(() => bestIskPerLp(offersForDisplay), [offersForDisplay]);

  // Sorted sell-volume references for color tiering (relative to current display set).
  const sortedVolumes = useMemo(() => {
    return offersForDisplay
      .map((o) => o.sellVolume)
      .filter((v) => v != null && v > 0)
      .sort((a, b) => a - b);
  }, [offersForDisplay]);

  // Top 20 movers: highest average daily volume over the last 7 CALENDAR days
  // (days with no trades count as zero — dailyVolume), best offer per product.
  const topMovers = useMemo(() => {
    if (!Object.keys(history).length) return [];
    return bestOfferByType(withHistory)
      .map((o) => {
        const v = dailyVolume(o.priceHistory, { days: 7, endDate: historyEnd });
        return { ...o, vol7d: v == null ? null : Math.round(v) };
      })
      .filter((o) => o.vol7d != null && o.vol7d > 0)
      .sort((a, b) => (b.vol7d ?? 0) - (a.vol7d ?? 0))
      .slice(0, 20);
  }, [withHistory, history, historyEnd]);

  // ISK/LP for the selected item across every enabled corp.
  const compareResults = useMemo(() => {
    if (!compareOffer) return [];
    return ENABLED_CORPS.map((corp) => {
      const cd = compareData[corp.id];
      if (!cd || cd.loading) return { corp, loading: true };
      if (cd.error) return { corp, error: cd.error };
      const matching = (cd.corpData?.offers ?? []).filter((o) => o.typeID === compareOffer.typeID);
      if (!matching.length) return { corp, notAvailable: true };
      // Same maths as the table (lpMath.js), so the popup can't disagree with it.
      let best = null;
      for (const o of matching) {
        const a = adjustOffer(o, fees);
        if (!best || isBetterOffer(a, best)) best = a;
      }
      return { corp, iskPerLpSell: best.iskPerLpSell, iskPerLpBuy: best.iskPerLpBuy };
    }).sort((a, b) => {
      if (a.loading && !b.loading) return 1;
      if (!a.loading && b.loading) return -1;
      const aOk = !a.notAvailable && !a.error && !a.loading;
      const bOk = !b.notAvailable && !b.error && !b.loading;
      if (!aOk && bOk) return 1;
      if (aOk && !bOk) return -1;
      return byIskPerLpDesc(a, b);
    });
  }, [compareOffer, compareData, fees, ENABLED_CORPS]);

  const presentCategories = useMemo(() => {
    const seen = new Map();
    for (const o of offersForDisplay) {
      if (o.categoryId != null && !seen.has(o.categoryId)) {
        seen.set(o.categoryId, categoryLabel(o.categoryId));
      }
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [offersForDisplay]);

  const searched = useMemo(() => {
    let result = offersForDisplay;
    const q = search.trim().toLowerCase();
    if (q) result = result.filter((o) => o.name.toLowerCase().includes(q));
    if (categoryFilter != null) result = result.filter((o) => o.categoryId === categoryFilter);
    return result;
  }, [offersForDisplay, search, categoryFilter]);

  // A searched-for item stays visible even when thin: the member asked for it.
  const filtered = useMemo(() => {
    if (!liquidOnly || search.trim()) return searched;
    return searched.filter((o) => !HIDDEN_LIQUIDITY.has(o.liquidity));
  }, [searched, liquidOnly, search]);
  const hiddenThin = searched.length - filtered.length;
  // Products whose history hasn't arrived yet (or never did) — the planner
  // must not speak for the whole store while any remain.
  const uncheckedCount = useMemo(
    () => new Set(withHistory.filter((o) => o.liquidity === "unchecked").map((o) => o.typeID)).size,
    [withHistory],
  );

  function toggleLiquidOnly() {
    setLiquidOnly((v) => { writeStored("liquidOnly", !v); return !v; });
  }

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      let av = a[sortKey], bv = b[sortKey];
      // Nulls always sink to the bottom regardless of sort direction.
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string") av = av.toLowerCase();
      if (typeof bv === "string") bv = bv.toLowerCase();
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  function copyItem(offerId, name) {
    navigator.clipboard.writeText(name).catch(() => {});
    showToast("Copied to clipboard");
    setCopied(offerId);
    setTimeout(() => setCopied((prev) => (prev === offerId ? null : prev)), 1500);
  }

  // Copy this offer's input materials as a multibuy-friendly paste
  // (one "<qty> <name>" per line), so members can paste it into Jita
  // multibuy directly. Uses a distinct copied-token so the per-row
  // checkmark animation doesn't collide with copyItem's name-copy.
  function copyMultibuy(offerId, inputs) {
    if (!inputs?.length) return;
    const text = inputs.map((i) => `${i.quantity} ${i.name}`).join("\n");
    navigator.clipboard.writeText(text).catch(() => {});
    showToast("Copied to clipboard");
    const tag = `mb-${offerId}`;
    setCopied(tag);
    setTimeout(() => setCopied((prev) => (prev === tag ? null : prev)), 1500);
  }

  function exportTsv() {
    const headers = ["Item", "Category", "QTY", "LP Cost", "ISK Cost", "Input Cost",
      "On Market", "Sells/Day", "Liquidity", "Sell Val", "Profit (Sell)", "ISK/LP (Sell)", "ISK/LP (Buy)"];
    // Unknown figures export blank — a 0 in a spreadsheet reads as a real value.
    const num = (v) => (v == null || !Number.isFinite(v) ? "" : Math.round(v));
    const rows = sorted.map((o) => [
      o.name,
      CATEGORY_LABELS[o.categoryId] ?? "",
      o.quantity,
      o.lpCost,
      num(o.iskCost),
      num(o.adjMaterialCost),
      o.sellVolume ?? "",
      o.avgDailyVol == null ? "" : Math.round(o.avgDailyVol * 10) / 10,
      LIQUIDITY_TAGS[o.liquidity]?.label ?? "",
      num(o.revenueSell),
      num(o.profitSell),
      num(o.iskPerLpSell),
      num(o.iskPerLpBuy),
    ]);
    const tsv = [headers, ...rows]
      .map((r) => r.map((v) => String(v ?? "").replace(/\t/g, " ")).join("\t"))
      .join("\n");
    const blob = new Blob([tsv], { type: "text/tab-separated-values" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lp-${data?.corp?.name?.replace(/\s+/g, "-") ?? "store"}-${new Date().toISOString().slice(0, 10)}.tsv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Phones (0.175.0): each offer is a card — name, tag, ISK/LP, sells a day and
  // the 30-day line — that opens to the rest of the row. No sideways scroll.
  function renderCards() {
    return (
      <div className={styles.cardList}>
        <div className={styles.cardSort}>
          <label className={styles.label} htmlFor="lp-card-sort">SORT</label>
          <select
            id="lp-card-sort"
            className={styles.select}
            value={sortKey}
            onChange={(e) => {
              const key = e.target.value;
              const dir = key === "name" ? "asc" : "desc";
              setSortKey(key); setSortDir(dir);
              writeStored("sortKey", key); writeStored("sortDir", dir);
            }}
          >
            {PHONE_SORTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            {/* A sort picked on the desktop table stays named, not mislabeled. */}
            {!PHONE_SORTS.some(([k]) => k === sortKey) && <option value={sortKey}>{sortKey} (from table)</option>}
          </select>
          <button
            type="button"
            className={styles.toggleBtn}
            onClick={() => handleSort(sortKey)}
            aria-label={sortDir === "asc" ? "Sorted lowest first — switch" : "Sorted highest first — switch"}
          >
            {sortDir === "asc" ? "▲" : "▼"}
          </button>
          <InfoTip>{LIQUIDITY_HELP}</InfoTip>
        </div>
        {sorted.map((o) => {
          const open = expanded === o.offerId;
          const pts = priceWindow(o.priceHistory, { days: 30, endDate: historyEnd });
          const share = iskPerLpShare(o.iskPerLpSell, bestShown);
          return (
            <div key={o.offerId} className={`${styles.offerCard} ${o.iskPerLpSell < 0 ? styles.rowNegative : ""}`}>
              <button
                type="button"
                className={styles.offerCardHead}
                onClick={() => setExpanded(open ? null : o.offerId)}
                aria-expanded={open}
              >
                <span className={styles.offerCardName}>
                  {o.name}
                  {groupByItem && (o.offerCount ?? 1) > 1 && <span className={styles.dimNote}> · {o.offerCount} offers</span>}
                </span>
                <span className={styles.offerCardTags}>
                  <LiquidityTag value={o.liquidity} />
                  {o.built && <span className={styles.builtBadge}>BUILT</span>}
                </span>
                <span className={styles.offerCardStats}>
                  <span className={styles.offerCardStat}>
                    <span className={`${styles.offerCardBig} ${toneCls(o.iskPerLpSell, styles.sell)}`}>{fmtIskPerLp(o.iskPerLpSell)}</span>
                    <span className={styles.offerCardLabel}>ISK/LP</span>
                    {share != null && (
                      <span className={styles.lpBar} aria-hidden="true">
                        <span className={styles.lpBarFill} style={{ width: `${Math.max(2, share * 100)}%` }} />
                      </span>
                    )}
                  </span>
                  <span className={styles.offerCardStat}>
                    <span className={styles.offerCardVal}>{fmtCount(o.avgDailyVol)}</span>
                    <span className={styles.offerCardLabel}>SELLS/DAY</span>
                  </span>
                  <span className={styles.offerCardSpark}>
                    {pts && pts.length >= 2
                      ? <Sparkline values={pts} width={72} height={20} title={`${o.name} — average price, last 30 days`} />
                      : <span className={styles.sparkNone}>—</span>}
                  </span>
                </span>
              </button>
              {open && (
                <div className={styles.offerCardBody}>
                  <dl className={styles.offerCardGrid}>
                    <div><dt>LP</dt><dd>{o.lpCost.toLocaleString()}</dd></div>
                    <div><dt>QTY</dt><dd>{o.quantity.toLocaleString()}</dd></div>
                    <div><dt>ISK COST</dt><dd>{fmt(o.iskCost)}</dd></div>
                    <div><dt>INPUTS</dt><dd className={o.adjMaterialCost == null ? styles.unpriced : ""}>{fmt(o.adjMaterialCost)}</dd></div>
                    <div><dt>SELL VAL</dt><dd className={styles.sell}>{fmt(o.revenueSell)}</dd></div>
                    <div><dt>PROFIT</dt><dd className={toneCls(o.profitSell, styles.sell)}>{fmt(o.profitSell)}</dd></div>
                    <div><dt>ISK/LP BUY</dt><dd className={toneCls(o.iskPerLpBuy, styles.buy)}>{fmtIskPerLp(o.iskPerLpBuy)}</dd></div>
                    <div><dt>ON MARKET</dt><dd>{o.sellVolume != null ? fmt(o.sellVolume) : "—"}</dd></div>
                  </dl>
                  {o.inputs.length > 0 && (
                    <div className={styles.inputs}>
                      {o.inputs.map((i) => (
                        <span key={i.typeID} className={i.sellEach == null ? `${styles.input} ${styles.inputUnpriced}` : styles.input}>
                          {i.quantity}× {i.name}{i.sellEach == null ? " ?" : ""}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className={styles.offerCardActions}>
                    <button type="button" className={styles.toggleBtn} onClick={() => copyItem(o.offerId, o.name)}>
                      {copied === o.offerId ? "COPIED ✓" : "COPY NAME"}
                    </button>
                    {o.inputs.length > 0 && (
                      <button type="button" className={styles.toggleBtn} onClick={() => copyMultibuy(o.offerId, o.inputs)}>
                        {copied === `mb-${o.offerId}` ? "COPIED ✓" : "MULTIBUY"}
                      </button>
                    )}
                    <button type="button" className={styles.toggleBtn} onClick={() => setCompareOffer(o)}>COMPARE</button>
                    <a className={styles.toggleBtn} href={`https://www.everef.net/type/${o.typeID}`} target="_blank" rel="noopener noreferrer">EVEREF ↗</a>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // Colour for a profit-like figure: an unknown gets its own muted tone, never
  // the green a real zero or gain would get.
  const toneCls = (v, posCls) => {
    const t = profitTone(v);
    return t === "pos" ? posCls : t === "neg" ? styles.danger : styles.unpriced;
  };

  return (
    <>
      <div className={styles.controls}>
        {/* Group 1: corp selector + search filter */}
        <div className={styles.selectorGroup}>
          <div className={styles.field}>
            <label className={styles.label}>CORPORATION</label>
            <select
              className={styles.select}
              value={corpId ?? ""}
              onChange={(e) => setCorpId(parseInt(e.target.value, 10))}
              disabled={corpsLoading || CORP_GROUPS.length === 0}
            >
              {corpsLoading && <option value="">Loading…</option>}
              {CORP_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.corps.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.faction}{c.disabled ? " (coming soon)" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>FILTER</label>
            <input
              className={styles.search}
              type="text"
              placeholder="search item name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {/* Group 2: tax inputs + calculate (always on same line) */}
        <div className={styles.taxGroup}>
          <div className={styles.field}>
            <label className={styles.label}>LP PRICE (ISK/LP)</label>
            {draftInput(draftLpPrice, setDraftLpPrice)}
          </div>
          <div className={styles.field} title="Charged on every sale — into a buy order or from your own sell order">
            <label className={styles.label}>SALES TAX %</label>
            {draftInput(draftSalesTax, setDraftSalesTax)}
          </div>
          <div className={styles.field} title="Charged for listing a sell order — so it applies to ISK/LP (SELL) only">
            <label className={styles.label}>BROKER FEE %</label>
            {draftInput(draftBrokerFee, setDraftBrokerFee)}
          </div>
          <div className={styles.field} title="The manufacturing job cost — applied to the build materials of BUILT offers only">
            <label className={styles.label}>MFG TAX %</label>
            {draftInput(draftMfgTax, setDraftMfgTax)}
          </div>
          {industrySystems.length > 0 && (
            <div className={styles.field}>
              <label className={styles.label}>MFG SYSTEM</label>
              <select
                className={styles.indexSelect}
                defaultValue=""
                onChange={(e) => { applyIndustrySystem(e.target.value); e.target.value = ""; }}
                title="Pick a system to prefill MFG TAX % from its current manufacturing index"
              >
                <option value="">prefill from system…</option>
                {industrySystems.map((s) => (
                  <option key={s.systemId} value={s.systemId}>
                    {s.systemName} — {(s.manufacturingIndex * 100).toFixed(2)}%
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className={styles.field}>
            <label className={styles.label}>&nbsp;</label>
            <button className={styles.calcBtn} onClick={handleCalculate}>CALCULATE</button>
          </div>
        </div>
      </div>

      {/* Price guide: what each faction's LP is worth, liquid items only. */}
      <LpFactionWorth
        corps={ENABLED_CORPS}
        corpCache={corpCacheRef}
        fees={fees}
        lpPrice={lpPrice}
        currentCorpId={corpId}
        currentData={data}
        currentError={error}
        onPickCorp={setCorpId}
      />

      {corpDisabled && (
        <div className={styles.comingSoon}>
          {selectedCorp?.name ?? "This LP store"} — coming soon. We're working on it.
        </div>
      )}

      {!corpDisabled && loading && <SkeletonRows rows={12} label="Loading LP store" />}
      {!corpDisabled && error && !loading && (
        <div className={styles.error}>
          <span>⚠ {error}</span>
          <button type="button" className={styles.retryBtn} onClick={() => fetchCorp(false)}>
            RETRY
          </button>
        </div>
      )}

      {!corpDisabled && data && !loading && (
        <>
          {/* Top Movers — shown once history loads, highest 7-day avg daily volume */}
          {topMovers.length > 0 && (
            <div className={styles.topPicks}>
              <div className={styles.topPicksLabel}>TOP MOVERS — 7-DAY AVG DAILY VOLUME</div>
              <div className={styles.topPicksScroller}>
                <div className={styles.topPicksTrack}>
                  {[...topMovers, ...topMovers].map((o, i) => (
                    <div
                      key={`${o.offerId}-${i}`}
                      className={styles.topPickCard}
                    >
                      <a
                        href={`https://www.everef.net/type/${o.typeID}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.topPickName}
                        title={o.name}
                      >
                        {o.name}
                      </a>
                      <div className={styles.topPickStats}>
                        <div className={styles.topPickStat}>
                          <span className={styles.topPickVal}>{fmt(o.vol7d)}</span>
                          <span className={styles.topPickStatLabel}>7D AVG/DAY</span>
                        </div>
                        <div className={styles.topPickStat}>
                          <span className={o.iskPerLpSell < 0 ? styles.topPickValNeg : styles.topPickVolVal}>
                            {fmtIskPerLp(o.iskPerLpSell)}
                          </span>
                          <span className={styles.topPickStatLabel}>ISK/LP</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Type filter chips */}
          {presentCategories.length > 1 && (
            <div className={styles.chipRow}>
              <button
                className={`${styles.chip} ${categoryFilter === null ? styles.chipActive : ""}`}
                onClick={() => setCategoryFilter(null)}
              >
                ALL
              </button>
              {presentCategories.map(([catId, label]) => (
                <button
                  key={catId}
                  className={`${styles.chip} ${categoryFilter === catId ? styles.chipActive : ""}`}
                  onClick={() => setCategoryFilter((prev) => prev === catId ? null : catId)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {(data.offersStale || data.pricesStale) && (
            <div className={styles.incompleteBanner}>
              ⚠ {data.offersStale
                ? `EVE's servers didn't answer, so these are the offers saved ${timeAgo(data.offersUpdatedAt) ?? "earlier"}.`
                : "Some prices couldn't be refreshed, so the last ones saved are shown."}
              {" "}Try Refresh in a few minutes.
            </div>
          )}

          {(() => {
            const unknownCount = data.offers.filter((o) => o.unknown).length;
            const frac = data.offers.length ? unknownCount / data.offers.length : 0;
            return frac >= 0.25 ? (
              <div className={styles.incompleteBanner}>
                ⚠ {unknownCount} of {data.offers.length} offers are missing live prices —
                profit and ISK/LP for those rows may be incomplete. Try Refresh in a minute.
              </div>
            ) : null;
          })()}

          <div className={styles.tableToolbar}>
            <div className={styles.meta}>
              <div>
                {filtered.length} / {data.offers.length} offers
                {liquidOnly && hiddenThin > 0 && (
                  <span className={styles.hiddenNote}>
                    {" "}· {hiddenThin} hidden (rare, slow, thin or spiked)
                    <InfoTip>{LIQUIDITY_HELP}</InfoTip>
                  </span>
                )}
              </div>
              {data.offersUpdatedAt && (
                <div className={styles.cacheAge}>
                  offers {timeAgo(data.offersUpdatedAt)} · prices {data.pricesUpdatedAt ? timeAgo(data.pricesUpdatedAt) : "unavailable"}
                </div>
              )}
            </div>
            <div className={styles.toolbarBtns}>
              <button
                className={`${styles.toggleBtn} ${liquidOnly ? styles.toggleBtnActive : ""}`}
                onClick={toggleLiquidOnly}
                aria-pressed={liquidOnly}
                title="Hide items that rarely trade, sell too few a day, trade too little, or are listed far above what they sell for"
              >
                LIQUID ONLY
              </button>
              <button
                className={`${styles.toggleBtn} ${plannerOpen ? styles.toggleBtnActive : ""}`}
                onClick={() => setPlannerOpen((v) => !v)}
                aria-expanded={plannerOpen}
                title="Split the LP you hold across liquid items"
              >
                SPEND MY LP
              </button>
              <button
                className={styles.toggleBtn}
                onClick={() => fetchCorp(true)}
                title="Re-pull offers from EVE now, bypassing the 24h cache"
              >
                ↻ REFRESH
              </button>
              <button
                className={`${styles.toggleBtn} ${groupByItem ? styles.toggleBtnActive : ""}`}
                onClick={() => setGroupByItem((g) => !g)}
                title="Show only the best offer per product (highest ISK/LP sell)"
              >
                {groupByItem ? "GROUPED" : "GROUP BY ITEM"}
              </button>
              <button className={styles.toggleBtn} onClick={toggleAdvanced}>
                {advanced ? "SIMPLIFIED" : "ADVANCED"}
              </button>
              <button className={styles.toggleBtn} onClick={exportTsv} title="Download as TSV (Excel/Sheets compatible)">
                EXPORT TSV
              </button>
            </div>
          </div>

          {plannerOpen && (
            <LpPlanner
              offers={withHistory}
              unchecked={uncheckedCount}
              categoryLabels={CATEGORY_LABELS}
              lpPrice={lpPrice}
              historyLoaded={historyEnd != null}
              onClose={() => setPlannerOpen(false)}
            />
          )}

          {isPhone ? renderCards() : (
          <div className={styles.wrapper}>
            <table className={`uiTable ${styles.table}`}>
              <thead>
                <tr>
                  <SortTh className={styles.thName} onClick={() => handleSort("name")} active={sortKey === "name"} dir={sortDir}>ITEM{arrow("name")}</SortTh>
                  {advanced && <SortTh className={styles.thNum} onClick={() => handleSort("quantity")} active={sortKey === "quantity"} dir={sortDir}>QTY{arrow("quantity")}</SortTh>}
                  {advanced && <SortTh className={styles.thNum} onClick={() => handleSort("lpCost")} active={sortKey === "lpCost"} dir={sortDir}>LP{arrow("lpCost")}</SortTh>}
                  {advanced && <SortTh className={styles.thNum} onClick={() => handleSort("iskCost")} active={sortKey === "iskCost"} dir={sortDir}>ISK COST{arrow("iskCost")}</SortTh>}
                  {advanced && <SortTh className={styles.thNum} onClick={() => handleSort("adjMaterialCost")} active={sortKey === "adjMaterialCost"} dir={sortDir}>INPUTS{arrow("adjMaterialCost")}</SortTh>}
                  {advanced && (
                    <SortTh
                      className={styles.thNum}
                      onClick={() => handleSort("sellVolume")}
                      info="Total quantity currently listed on Jita 4-4 sell orders — market depth, not daily sales."
                      active={sortKey === "sellVolume"}
                      dir={sortDir}
                    >
                      ON MARKET{arrow("sellVolume")}
                    </SortTh>
                  )}
                  {advanced && <SortTh className={styles.thNum} onClick={() => handleSort("revenueSell")} active={sortKey === "revenueSell"} dir={sortDir}>SELL VAL{arrow("revenueSell")}</SortTh>}
                  {advanced && <SortTh className={styles.thNum} onClick={() => handleSort("profitSell")} active={sortKey === "profitSell"} dir={sortDir}>PROFIT (SELL){arrow("profitSell")}</SortTh>}
                  <SortTh
                    className={styles.thNum}
                    onClick={() => handleSort("avgDailyVol")}
                    active={sortKey === "avgDailyVol"}
                    dir={sortDir}
                    info="Units sold a day at Jita, averaged over the last 30 calendar days (days with no trades count as zero). How fast you could sell what you redeem."
                  >
                    SELLS/DAY{arrow("avgDailyVol")}
                  </SortTh>
                  <th className={styles.thNum}>30D<InfoTip>Average Jita price over the last 30 days, drawn from the days it traded. Green rising, red falling; the dots mark the high and the low. A dash means it traded on fewer than two of them.</InfoTip></th>
                  <SortTh
                    className={`${styles.thNum} ${styles.thHighlight}`}
                    onClick={() => handleSort("iskPerLpSell")}
                    active={sortKey === "iskPerLpSell"}
                    dir={sortDir}
                    info="ISK you make per loyalty point, listing the product on Jita sell orders, after the store's ISK cost, the items it asks for and your fees. The bar compares each offer with the best one shown."
                    infoAlign="right"
                  >
                    ISK/LP (SELL){arrow("iskPerLpSell")}
                  </SortTh>
                  <SortTh
                    className={styles.thNum}
                    onClick={() => handleSort("iskPerLpBuy")}
                    active={sortKey === "iskPerLpBuy"}
                    dir={sortDir}
                    info="The same, selling the product straight to Jita buy orders — lower, but paid at once."
                    infoAlign="right"
                  >
                    ISK/LP (BUY){arrow("iskPerLpBuy")}
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {sorted.map((o) => {
                  const tier = volumeTier(o.sellVolume, sortedVolumes);
                  const volClass = tier ? styles[`vol_${tier}`] : "";
                  const isNegative = o.iskPerLpSell < 0;
                  return (
                    <tr
                      key={o.offerId}
                      className={[
                        o.unknown ? styles.unknown : "",
                        isNegative ? styles.rowNegative : "",
                      ].filter(Boolean).join(" ")}
                    >
                      <td className={styles.tdName}>
                        <div className={styles.nameRow}>
                          <a
                            href={`https://www.everef.net/type/${o.typeID}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={styles.link}
                          >
                            {o.name}
                          </a>
                          <button
                            className={`${styles.copyBtn} ${copied === o.offerId ? styles.copyBtnDone : ""}`}
                            onClick={() => copyItem(o.offerId, o.name)}
                            title="Copy item name"
                          >
                            {copied === o.offerId ? "✓" : "⎘"}
                          </button>
                          <button
                            className={`${styles.compareBtn} ${compareOffer?.typeID === o.typeID ? styles.compareBtnActive : ""}`}
                            onClick={() => setCompareOffer(compareOffer?.typeID === o.typeID ? null : o)}
                            title="Compare ISK/LP across all corps"
                          >
                            ↔
                          </button>
                          {o.built && (
                            <span
                              className={styles.builtBadge}
                              title="Profit assumes you build the BPC and sell the finished product (ME0/TE0). Inputs include the BPC's LP-store cost plus manufacturing materials; MFG TAX applies to the manufacturing materials only."
                            >
                              BUILT
                            </span>
                          )}
                          {groupByItem && (o.offerCount ?? 1) > 1 && (
                            <span className={styles.offerCount}>{o.offerCount} offers</span>
                          )}
                        </div>
                        {LIQUIDITY_TAGS[o.liquidity] && (
                          <div className={styles.tagRow}><LiquidityTag value={o.liquidity} /></div>
                        )}
                        {o.inputs.length > 0 && (
                          <div className={styles.inputs}>
                            <button
                              className={`${styles.multibuyBtn} ${copied === `mb-${o.offerId}` ? styles.multibuyBtnDone : ""}`}
                              onClick={() => copyMultibuy(o.offerId, o.inputs)}
                              title="Copy materials as multibuy paste"
                            >
                              {copied === `mb-${o.offerId}` ? "COPIED ✓" : "MULTIBUY"}
                            </button>
                            {o.inputs.map((i) => (
                              <span
                                key={i.typeID}
                                className={i.sellEach == null ? `${styles.input} ${styles.inputUnpriced}` : styles.input}
                                title={i.sellEach == null ? "No Jita sell orders — this input can't be priced, so neither can the offer" : undefined}
                              >
                                {i.quantity}× {i.name}{i.sellEach == null ? " ?" : ""}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      {advanced && <td className={styles.tdNum}>{o.quantity.toLocaleString()}</td>}
                      {advanced && <td className={styles.tdNum}>{o.lpCost.toLocaleString()}</td>}
                      {advanced && <td className={styles.tdNum}>{fmt(o.iskCost)}</td>}
                      {advanced && (
                        <td
                          className={`${styles.tdNum} ${o.adjMaterialCost == null ? styles.unpriced : ""}`}
                          title={o.adjMaterialCost == null ? "One or more inputs have no Jita sell orders" : undefined}
                        >
                          {fmt(o.adjMaterialCost)}
                        </td>
                      )}
                      {advanced && (
                        <td className={`${styles.tdNum} ${volClass}`}>
                          {o.sellVolume != null ? fmt(o.sellVolume) : "—"}
                        </td>
                      )}
                      {advanced && <td className={`${styles.tdNum} ${styles.sell}`}>{fmt(o.revenueSell)}</td>}
                      {advanced && (
                        <td className={`${styles.tdNum} ${toneCls(o.profitSell, styles.sell)}`}>
                          {fmt(o.profitSell)}
                        </td>
                      )}
                      <td className={`${styles.tdNum} ${o.avgDailyVol == null ? styles.unpriced : ""}`}>
                        {fmtCount(o.avgDailyVol)}
                      </td>
                      <td className={styles.tdSpark}>
                        {(() => {
                          // Calendar days, not the last 30 rows — see priceWindow.
                          const pts = priceWindow(o.priceHistory, { days: 30, endDate: historyEnd });
                          return pts && pts.length >= 2
                            ? <Sparkline values={pts} width={72} height={20} title={`${o.name} — average price, last 30 days (${pts.length} days with trades)`} />
                            : <span className={styles.sparkNone} title={pts ? "Fewer than two days with trades in the last 30" : undefined}>—</span>;
                        })()}
                      </td>
                      <td className={`${styles.tdNum} ${styles.highlight} ${toneCls(o.iskPerLpSell, styles.sell)}`}>
                        {fmtIskPerLp(o.iskPerLpSell)}
                        {(() => {
                          const share = iskPerLpShare(o.iskPerLpSell, bestShown);
                          return share == null ? null : (
                            <span className={styles.lpBar} aria-hidden="true">
                              <span className={styles.lpBarFill} style={{ width: `${Math.max(2, share * 100)}%` }} />
                            </span>
                          );
                        })()}
                      </td>
                      <td className={`${styles.tdNum} ${toneCls(o.iskPerLpBuy, styles.buy)}`}>
                        {fmtIskPerLp(o.iskPerLpBuy)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </>
      )}

      {/* Cross-corp comparison overlay */}
      {compareOffer && (
        <div className={styles.compareOverlay} onClick={() => setCompareOffer(null)}>
          <div
            className={styles.compareModal}
            role="dialog"
            aria-modal="true"
            aria-label={`Cross-corp ISK/LP comparison for ${compareOffer.name}`}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Escape") setCompareOffer(null); }}
          >
            <div className={styles.compareModalHeader}>
              <div>
                <div className={styles.compareModalTitle}>{compareOffer.name}</div>
                <div className={styles.compareModalSub}>CROSS-CORP ISK/LP COMPARISON</div>
              </div>
              <button className={styles.compareClose} aria-label="Close comparison" autoFocus onClick={() => setCompareOffer(null)}>✕</button>
            </div>
            <table className={`uiTable ${styles.compareTable}`}>
              <thead>
                <tr>
                  <th className={styles.compareTh}>CORPORATION</th>
                  <th className={styles.compareTh}>FACTION</th>
                  <th className={`${styles.compareTh} ${styles.compareThR}`}>ISK/LP (SELL)</th>
                  <th className={`${styles.compareTh} ${styles.compareThR}`}>ISK/LP (BUY)</th>
                </tr>
              </thead>
              <tbody>
                {compareResults.map((r, i) => {
                  const isCurrent = r.corp?.id === corpId;
                  const isBest = i === 0 && !r.loading && !r.notAvailable && !r.error && r.iskPerLpSell != null;
                  return (
                    <tr
                      key={r.corp?.id ?? i}
                      className={[
                        isCurrent ? styles.compareRowCurrent : "",
                        isBest ? styles.compareRowBest : "",
                      ].filter(Boolean).join(" ")}
                    >
                      <td className={styles.compareTd}>
                        <button
                          type="button"
                          className={styles.compareCorpLink}
                          onClick={() => { setCompareOffer(null); setCorpId(r.corp.id); }}
                          title="Switch to this corp"
                        >
                          {r.corp?.name}
                        </button>
                        {isCurrent && <span className={styles.compareCurrentBadge}>CURRENT</span>}
                      </td>
                      <td className={styles.compareTd} style={{ color: "var(--text-dim)" }}>
                        {r.corp?.faction ?? "—"}
                      </td>
                      <td className={`${styles.compareTd} ${styles.compareTdR}`}>
                        {r.loading
                          ? <span className={styles.compareSpinner}>…</span>
                          : r.error
                          ? <span className={styles.compareError} title={r.error}>ERR</span>
                          : r.notAvailable
                          ? <span className={styles.compareNA}>—</span>
                          : <span className={toneCls(r.iskPerLpSell, styles.sell)}>
                              {fmtIskPerLp(r.iskPerLpSell)}
                            </span>
                        }
                      </td>
                      <td className={`${styles.compareTd} ${styles.compareTdR}`}>
                        {!r.loading && !r.error && !r.notAvailable && (
                          <span className={toneCls(r.iskPerLpBuy, styles.buy)}>
                            {fmtIskPerLp(r.iskPerLpBuy)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className={styles.compareFooter}>
              LP {fmt(lpPrice)} ISK · Sales tax {salesTax}% · Broker fee {brokerFee}% · MFG tax {mfgTax}%
            </div>
          </div>
        </div>
      )}
    </>
  );
}
