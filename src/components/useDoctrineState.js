import { useState, useEffect, useMemo, useRef } from "react";
import { showToast } from "../lib/toast.js";
import { fmtIsk as fmt } from "../lib/format.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import {
  normalizeTitle,
  contractPattern,
  parseEftHeader,
  parseEftFitting,
  fittingHash,
  validateContract,
  stockStatus,
  burnRates,
  sortStatusRows,
  buildCsv,
  restockRows,
  applyMarkup,
  markupPct,
  markupFromPercent,
  MARKUP_DEFAULT,
  nextAutoRefreshAt,
  AUTO_REFRESH_MS,
  contractTitle,
  entryProblem,
} from "./doctrineLogic.js";

// Doctrine matching, EFT parsing, contract validation, burn rate, sorting and
// CSV all live in the React-free `doctrineLogic.js` sibling so they can be unit
// tested in Node — same split as `srpLosses.js` / `markdownTokens.js`.

const STORAGE_PREFIX = "conduit:inventory:";
const ESI_BASE = "https://esi.evetech.net/latest";
// Long enough to collect a whole library-visibility change into one request,
// short enough that prices appear as part of the same interaction.
const PRICE_BATCH_MS = 150;
// Mirrors MAX_FITS in functions/api/inventory/_priceFit.js.
const PRICE_BATCH_MAX = 60;
const BURN_RATE_DAYS = 30; // burn rate window for stock projection

// ── Storage helpers ────────────────────────────────────────────────────────

function read(key, fallback = null) {
  try {
    const v = localStorage.getItem(STORAGE_PREFIX + key);
    return v !== null ? JSON.parse(v) : fallback;
  } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); } catch {}
}

function useLocalState(key, initial) {
  const [v, setV] = useState(() => {
    // read()'s fallback is a default parameter, so passing `undefined` got
    // null back and `initial` was never used: a new browser opened with the
    // stock table collapsed and the group lists null. Nothing stores null.
    const stored = read(key, null);
    return stored === null ? initial : stored;
  });
  const setAndPersist = (next) => {
    setV((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      write(key, value);
      return value;
    });
  };
  return [v, setAndPersist];
}

// ── Formatters ─────────────────────────────────────────────────────────────



// All of the Doctrines tab's shared state: the doctrine list, live contracts,
// resolved type IDs, prices and the derived stock rows. Fittings and Stock
// Status both read it, so it lives above them in Inventory.jsx and is handed
// down whole — the sub-tabs are split into their own files for readability,
// not bundle size (lazyTab splits per tab, not sub-tab).
export function useDoctrineState({ auth, sub = "doctrines", onSubChange }) {
  // EVE auth comes from the shared site-wide hook. Site already gated us
  // through AuthGate so eveAuth + isCorpMember are guaranteed truthy here.
  const { eveAuth, getAccessToken } = auth;

  // Doctrine config — corp-shared, served by /api/inventory/doctrines.
  // Each save replaces the whole list server-side; corp mates pick up
  // changes on next mount (or via the manual refresh button).
  const [doctrine, setDoctrine] = useState([]);
  const [doctrineLoading, setDoctrineLoading] = useState(true);
  const [doctrineSyncing, setDoctrineSyncing] = useState(false);
  const [doctrineSyncError, setDoctrineSyncError] = useState(null);
  const [doctrineLastSync, setDoctrineLastSync] = useState(null);
  const doctrineSaveTimer = useRef(null);
  const doctrineLatestRef = useRef([]);
  // The revision this client is editing from. Sent with every save so the
  // server can tell us we are stale instead of silently overwriting whoever
  // saved in between.
  const doctrineRevRef = useRef(null);

  // Contract data
  const [contracts, setContracts] = useState(() => read("contracts"));
  const [lastRefreshed, setLastRefreshed] = useState(() => read("lastRefreshed"));
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  // When the last contract refresh failed (or couldn't start), so the hourly
  // auto-refresh backs off instead of retrying in a tight loop.
  const [lastFailedAt, setLastFailedAt] = useState(null);

  // Recent finished item-exchange contracts (last 30 days), used to compute
  // the per-doctrine burn rate so we can project how long current stock lasts.
  const [finishedContracts, setFinishedContracts] = useState(() => read("finishedContracts"));

  // Sales history — corp-shared, served by /api/inventory/sales. Server keeps
  // a durable record (ESI only returns ~30 days of finished contracts), so
  // monthly/yearly rollups span as long as someone refreshes the tab.

  // Suggested prices keyed by "doctrine|name", with timestamp map for staleness
  // Raw Jita-sell totals from the server, before markup. Keeping them raw is
  // what lets a markup change re-derive every displayed figure with no refetch.
  const [rawPrices, setRawPrices] = useState({});
  // Corp-wide pricing policy, served with the doctrine list. Anyone may change
  // it — the suggested price is what the corp charges, so it is deliberately
  // not a personal preference.
  const [markup, setMarkup] = useState(MARKUP_DEFAULT);
  const [markupDraft, setMarkupDraft] = useState(String(markupPct(MARKUP_DEFAULT)));
  const [pricesComputedAt, setPricesComputedAt] = useState({});
  const [pricingInFlight, setPricingInFlight] = useState(new Set());
  // Pending price requests, collapsed into one POST by a short debounce.
  const pendingPriceRef = useRef(new Map());
  const priceFlushRef = useRef(null);

  // Contract-items cache (immutable once issued, so we keep them forever):
  // { [contract_id]: ESI items[] }. Persisted to localStorage so refreshes only
  // hit ESI for contracts we haven't seen before.
  const [contractItemsCache, setContractItemsCache] = useState(() => read("contractItems", {}) ?? {});

  // Resolved type IDs for each doctrine entry's fitting, keyed by entry.id.
  // { [entry.id]: { hash, items: [{type_id, qty, name}], unresolvedCount } }
  // `hash` invalidates the cache whenever the doctrine fitting text changes.
  const [doctrineTypeIds, setDoctrineTypeIds] = useState(() => read("doctrineTypeIds", {}) ?? {});

  // True while fitting items are being (re)resolved to type IDs — drives the
  // small "resolving item types…" hint in the Stock Status top bar.
  const [resolvingTypes, setResolvingTypes] = useState(false);
  // True when the last type-id resolution hit an ESI outage rather than a
  // genuinely unknown item name. Drives the notice + suppresses the "fix your
  // typos" wording, which is wrong and alarming when the fittings are fine.
  const [typeLookupDown, setTypeLookupDown] = useState(false);

  // Per-contract item fetches currently in flight, deduped across rerenders.
  const validationInFlightRef = useRef(new Set());

  // Character-name cache for contract issuers, keyed by character_id. ESI names
  // rarely change so we keep them in localStorage essentially forever.
  const [characterNames, setCharacterNames] = useState(() => read("characterNames", {}) ?? {});
  const characterNameFetchInFlightRef = useRef(new Set());

  // Stock Status rows the user has expanded to see incomplete-contract detail.
  const [expandedStockRows, setExpandedStockRows] = useState(new Set());
  function toggleStockRowExpand(id) {
    setExpandedStockRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Tracks which incomplete-contract row just had its ping message copied,
  // so we can flip the button label briefly.
  const [copiedPingKey, setCopiedPingKey] = useState(null);

  // Change log — corp-wide, served alongside the doctrine config by
  // /api/inventory/doctrines. Covers adds, deletes, and per-field edits.
  const [changeLog, setChangeLog] = useState([]);

  // UI toggles — persisted across sessions
  const [showGuide, setShowGuide] = useLocalState("ui.showGuide", false);
  const [showConfig, setShowConfig] = useLocalState("ui.showConfig", false);
  const [showAllContracts, setShowAllContracts] = useLocalState("ui.showAllContracts", false);
  const [showChangeLog, setShowChangeLog] = useLocalState("ui.showDeletionLog", false);
  const [showStatusTable, setShowStatusTable] = useLocalState("ui.showStatusTable", true);

  // Sort state for main table
  // Seeded from the URL so a shared link restores the view. Defaults are
  // omitted from the query string (writeUrlParams deletes empty values), so a
  // link to the plain tab stays ?tab=inventory.
  const [sortCol, setSortCol] = useState(() => readUrlParam("sort") ?? "status");
  const [sortDir, setSortDir] = useState(() => (readUrlParam("dir") === "desc" ? "desc" : "asc"));

  // Per-doctrine group collapse state for status table
  const [collapsedGroups, setCollapsedGroups] = useLocalState("ui.collapsedGroups", []);

  // Per-doctrine group collapse state for config table (independent)
  const [collapsedConfigGroups, setCollapsedConfigGroups] = useLocalState("ui.collapsedConfigGroups", []);
  const collapsedSet = useMemo(() => new Set(collapsedGroups), [collapsedGroups]);
  function toggleGroup(tag) {
    setCollapsedGroups((prev) => {
      const s = new Set(prev);
      if (s.has(tag)) s.delete(tag); else s.add(tag);
      return [...s];
    });
  }

  const collapsedConfigSet = useMemo(() => new Set(collapsedConfigGroups), [collapsedConfigGroups]);
  function toggleConfigGroup(tag) {
    setCollapsedConfigGroups((prev) => {
      const s = new Set(prev);
      if (s.has(tag)) s.delete(tag); else s.add(tag);
      return [...s];
    });
  }

  // Per-doctrine expand state for the fitting library — empty means every
  // group is collapsed, so the library defaults to collapsed as it grows.
  const [expandedLibGroups, setExpandedLibGroups] = useLocalState("ui.expandedLibGroups", []);
  const expandedLibSet = useMemo(() => new Set(expandedLibGroups), [expandedLibGroups]);
  function toggleLibGroup(tag) {
    setExpandedLibGroups((prev) => {
      const s = new Set(prev);
      if (s.has(tag)) s.delete(tag); else s.add(tag);
      return [...s];
    });
  }

  // Filter state for status table
  const [filterQ, setFilterQ] = useState(() => readUrlParam("q") ?? "");
  const [filterStatuses, setFilterStatuses] = useState(
    () => new Set((readUrlParam("st") ?? "").split(",").filter(Boolean))
  );
  function toggleFilterStatus(s) {
    setFilterStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s); else next.add(s);
      return next;
    });
  }

  // Bulk-selection state for doctrine config
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkTargetDraft, setBulkTargetDraft] = useState("");
  function toggleSelected(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Fitting editor: which config entry is expanded for fitting edit
  const [editFittingId, setEditFittingId] = useState(null);

  // Inline edit state for doctrine config rows
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  // Why the open edit (or the add form) can't be saved: an empty field or a
  // title another entry already uses.
  const [editError, setEditError] = useState(null);
  const [addError, setAddError] = useState(null);

  // Fitting preview expansion in config table (Set of entry IDs)
  const [expandedFittings, setExpandedFittings] = useState(new Set());

  function toggleFittingExpand(id) {
    setExpandedFittings((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Doctrines sub-tab: filter pill + text search + selected card
  const [docFilter, setDocFilter] = useState(() => readUrlParam("doc"));
  const [docSearch, setDocSearch] = useState(() => readUrlParam("q") ?? "");
  const [selectedFitId, setSelectedFitId] = useState(() => readUrlParam("fit"));

  // A shared ?fit= link must land on a visible card. The library defaults to
  // fully collapsed, so without this the recipient of "fly this fit" arrived at
  // a wall of closed groups with nothing selected-looking about any of them.
  // Runs once: after that the member's own expand/collapse choices stand.
  const linkedFitOpened = useRef(false);
  useEffect(() => {
    if (linkedFitOpened.current || !selectedFitId || doctrine.length === 0) return;
    const entry = doctrine.find((e) => e.id === selectedFitId);
    if (!entry) return;
    linkedFitOpened.current = true;
    setExpandedLibGroups((prev) => (prev.includes(entry.doctrine) ? prev : [...prev, entry.doctrine]));
  }, [doctrine, selectedFitId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mirror the visible sub-tab's view state into the query string, always via
  // replaceState — CONTRIBUTING.md reserves history entries for top-level tab
  // switches, so Back leaves the tab rather than stepping through every filter
  // someone tried. Params belonging to the *other* sub-tabs are passed as null
  // so writeUrlParams deletes them; a link therefore only ever carries state
  // that is actually on screen. `sales` writes its own params.
  useEffect(() => {
    if (sub === "doctrines") {
      writeUrlParams({
        doc: docFilter || null,
        q: docSearch.trim() || null,
        fit: selectedFitId || null,
        st: null, sort: null, dir: null, months: null,
      });
    } else if (sub === "status") {
      const st = [...filterStatuses].join(",");
      writeUrlParams({
        q: filterQ.trim() || null,
        st: st || null,
        sort: sortCol === "status" ? null : sortCol,
        dir: sortDir === "asc" ? null : sortDir,
        doc: null, fit: null, months: null,
      });
    } else if (sub === "sales") {
      // Clear the other sub-tabs' params; InventorySales owns q/months.
      writeUrlParams({ doc: null, fit: null, st: null, sort: null, dir: null });
    }
  }, [sub, docFilter, docSearch, selectedFitId, filterQ, filterStatuses, sortCol, sortDir]);

  // Per-doctrine bulletin notes — corp-shared, keyed by doctrine tag, served
  // alongside the doctrine config by /api/inventory/doctrines.
  const [doctrineNotes, setDoctrineNotes] = useState({});
  const [editingNoteTag, setEditingNoteTag] = useState(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState(null);

  // Copy feedback: which row key just had fitting copied
  const [copiedKey, setCopiedKey] = useState(null);
  const [restockCopied, setRestockCopied] = useState(false);
  const copyTimerRef = useRef(null);

  // New-entry form — EFT-paste-first: the pasted fitting drives the name field
  // until the user manually edits it (newNameTouched).
  const [newDoc, setNewDoc] = useState("");
  const [newName, setNewName] = useState("");
  const [newNameTouched, setNewNameTouched] = useState(false);
  const [newTarget, setNewTarget] = useState("1");
  const [newKeepOnHand, setNewKeepOnHand] = useState(true);
  const [newFitting, setNewFitting] = useState("");

  // ── Contract fetch ───────────────────────────────────────────────────────

  async function fetchContracts() {
    setLoading(true);
    setFetchError(null);
    let succeeded = false;
    try {
      const token = await getAccessToken();
      if (!token) { setFetchError("Not connected to EVE. Log in first."); return; }

      const cId = eveAuth.corporationId;
      let all = [];
      let page = 1;
      while (true) {
        const res = await fetch(
          `${ESI_BASE}/corporations/${cId}/contracts/?datasource=tranquility&page=${page}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        // A 403 here means the session simply wasn't granted the contracts
        // scope — a guest-tier login, or a grant predating it. That is a
        // fixable thing the member can act on, not the raw status string this
        // used to surface.
        if (res.status === 403) {
          throw new Error(
            "Your EVE login doesn't include permission to read corp contracts. " +
            "Open Profile and choose \"Grant full access\" to re-login with the member permissions."
          );
        }
        if (!res.ok) throw new Error(`ESI ${res.status}: ${await res.text()}`);
        const data = await res.json();
        all = all.concat(data);
        const totalPages = parseInt(res.headers.get("X-Pages") ?? "1", 10);
        if (page >= totalPages) break;
        page++;
      }

      // Prune the immutable per-contract caches to the live contract set so
      // they don't grow forever (the localStorage quota is ~5 MB; once a write
      // throws it's silently swallowed and the cache stops updating). Items for
      // contracts that have rolled out of ESI's ~30-day window are no longer
      // needed — they're already validated / recorded server-side.
      pruneContractCaches(new Set(all.map((c) => c.contract_id)));

      const outstanding = all.filter(
        (c) => c.type === "item_exchange" && c.status === "outstanding"
      );

      // All finished item-exchange contracts in this ESI response. Everything
      // here gets shipped to the sales endpoint so it accumulates server-side
      // over time (ESI only returns ~30 days of finished contracts).
      const finishedAll = all.filter(
        (c) => c.type === "item_exchange" && c.status === "finished"
      );

      // Burn-rate projection: clip the finished list to the last N days. This
      // stays local (localStorage) since it's just the rolling stock-out rate.
      const windowMs = BURN_RATE_DAYS * 24 * 60 * 60 * 1000;
      const cutoff = Date.now() - windowMs;
      const finished = finishedAll.filter((c) => {
        const done = c.date_completed ? Date.parse(c.date_completed) : 0;
        return done > 0 && done >= cutoff;
      });

      write("contracts", outstanding);
      write("finishedContracts", finished);
      write("lastRefreshed", Date.now());
      setContracts(outstanding);
      setFinishedContracts(finished);
      setLastRefreshed(Date.now());

      // Best-effort: persist finished contracts to the sales table. The server
      // matches them against current doctrine titles and upserts by contract_id,
      // so this is idempotent across refreshes. Send a slimmed payload — the
      // server only needs the fields below.
      if (finishedAll.length > 0) {
        const slim = finishedAll.map((c) => ({
          contract_id:    c.contract_id,
          type:           c.type,
          status:         c.status,
          title:          c.title,
          price:          c.price,
          date_completed: c.date_completed,
          acceptor_id:    c.acceptor_id,
          issuer_id:      c.issuer_id,
        }));
        fetch("/api/inventory/sales", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ contracts: slim }),
        })
          // Say what the refresh actually recorded. The endpoint has always
          // returned these counts and the client discarded them, so a refresh
          // that ingested a month of sales looked identical to one that found
          // nothing.
          .then((res) => (res.ok ? res.json() : null))
          .then((j) => {
            const matched = j?.matched ?? 0;
            if (matched > 0) {
              showToast(`Recorded ${matched} doctrine sale${matched === 1 ? "" : "s"}`);
            }
          })
          .catch(() => {});
      }

      // Second pass: record non-doctrine *ship* sales so Top Sellers stays
      // continuous across doctrine renames. Inspects the items of finished
      // contracts whose title doesn't match a doctrine and records any that
      // contain a ship hull. Best-effort + idempotent server-side.
      recordShipSales(finishedAll, token).catch(() => {});

      setRawPrices({});
      setPricesComputedAt({});
      setPricingInFlight(new Set());
      pendingPriceRef.current.clear();
      succeeded = true;
    } catch (err) {
      setFetchError(`Fetch failed: ${err.message}`);
    } finally {
      setLastFailedAt(succeeded ? null : Date.now());
      setLoading(false);
    }
  }

  // Drop cached entries for contracts no longer in the live ESI set, keeping
  // the contract-items cache and the ship-sale "already inspected" set bounded
  // to the current contract window instead of accumulating forever.
  function pruneContractCaches(liveIds) {
    setContractItemsCache((prev) => {
      const next = {};
      let dropped = false;
      for (const [id, items] of Object.entries(prev)) {
        if (liveIds.has(Number(id))) next[id] = items;
        else dropped = true;
      }
      if (dropped) write("contractItems", next);
      return dropped ? next : prev;
    });
    const checked = read("salesShipChecked", {}) ?? {};
    const prunedChecked = {};
    let changed = false;
    for (const id of Object.keys(checked)) {
      if (liveIds.has(Number(id))) prunedChecked[id] = true;
      else changed = true;
    }
    if (changed) write("salesShipChecked", prunedChecked);
  }

  // ── Non-doctrine ship sales ──────────────────────────────────────────────
  //
  // Finished contracts whose title doesn't match a doctrine are still worth
  // counting toward Top Sellers (a fit sold under an off-convention title is
  // still a sale by that pilot). We fetch each candidate's items, hand the
  // included type IDs to the sales endpoint, and the server records the ones
  // that contain a ship hull. Item fetches are bounded: we skip contracts that
  // match a doctrine (already recorded by title) and contracts we've inspected
  // before (tracked in localStorage), so only genuinely-new off-doctrine
  // contracts ever hit ESI.
  async function recordShipSales(finishedAll, token) {
    if (!Array.isArray(finishedAll) || finishedAll.length === 0) return;

    const docPatterns = new Set(
      doctrine.map((e) => normalizeTitle(`${e.doctrine} - ${e.name}`))
    );
    const checked = read("salesShipChecked", {}) ?? {};

    const candidates = finishedAll.filter((c) => {
      if (!c || c.type !== "item_exchange" || c.status !== "finished") return false;
      if (checked[c.contract_id]) return false;
      return !docPatterns.has(normalizeTitle(c.title));
    });
    if (candidates.length === 0) return;

    const corpId = eveAuth.corporationId;
    const payload = [];
    const newlyChecked = {};
    const ids = candidates.map((c) => c.contract_id);
    const byId = new Map(candidates.map((c) => [c.contract_id, c]));

    const CONCURRENCY = 5;
    let cursor = 0;
    async function worker() {
      while (cursor < ids.length) {
        const cid = ids[cursor++];
        const c = byId.get(cid);
        let items = contractItemsCache[cid];
        if (items == null) {
          try {
            const res = await fetch(
              `${ESI_BASE}/corporations/${corpId}/contracts/${cid}/items/`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (res.ok) items = await res.json();
          } catch {
            // best-effort — leave uninspected, retry on next refresh
          }
        }
        // Mark inspected regardless of outcome so junk (non-ship) contracts
        // aren't re-fetched every refresh.
        newlyChecked[cid] = true;
        if (!Array.isArray(items)) continue;
        const typeIds = [
          ...new Set(items.filter((i) => i?.is_included).map((i) => i.type_id)),
        ];
        if (typeIds.length === 0) continue;
        payload.push({
          contract_id:    cid,
          type:           c.type,
          status:         c.status,
          title:          c.title,
          price:          c.price,
          date_completed: c.date_completed,
          acceptor_id:    c.acceptor_id,
          issuer_id:      c.issuer_id,
          item_type_ids:  typeIds,
        });
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    write("salesShipChecked", { ...checked, ...newlyChecked });
    if (payload.length === 0) return;

    let shipMatched = 0;
    for (let i = 0; i < payload.length; i += 500) {
      const chunk = payload.slice(i, i + 500);
      try {
        const res = await fetch("/api/inventory/sales", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ contracts: chunk }),
        });
        if (res.ok) {
          const j = await res.json().catch(() => ({}));
          shipMatched += j?.shipMatched ?? 0;
        }
      } catch {
        // best-effort
      }
    }
    if (shipMatched > 0) {
      showToast(`Recorded ${shipMatched} off-doctrine ship sale${shipMatched === 1 ? "" : "s"}`);
    }
  }

  // The sales rollup is fetched by InventorySales, which owns that sub-tab.


  // ── Doctrine-vs-contract item validation ────────────────────────────────
  //
  // Stock Status historically counted any title-matched contract as 1 in stock.
  // These helpers add a second check: the contract must also *contain* every
  // item listed in the doctrine fitting at ≥ the EFT qty. Extras are allowed.

  // Stable name → type_id cache. Type IDs never change for a given EVE item
  // name. The corp-shared cache lives in Supabase (so the first user to
  // resolve a name pays the ESI cost, everyone after gets it from the table);
  // localStorage acts as a per-browser fast path that avoids the API round
  // trip for names this browser has already seen.
  //
  // Returns `{ ids, esiUnavailable }`. The endpoint deliberately distinguishes
  // "ESI is down" from "this name doesn't exist" (see the comment in
  // functions/api/inventory/type-ids.js) and the caller must honour it: an
  // unresolved name during an outage is not a typo, and caching the empty
  // result would make a transient failure permanent.
  async function resolveTypeIds(names) {
    const cache = read("typeIdCache", {}) ?? {};
    const out = {};
    const missingOriginals = [];
    for (const n of names) {
      const k = n.toLowerCase();
      if (cache[k] != null) out[k] = cache[k];
      else missingOriginals.push(n);
    }
    if (missingOriginals.length === 0) return { ids: out, esiUnavailable: false };

    // Chunk by 500 — matches the backend's MAX_NAMES per request.
    const chunks = [];
    for (let i = 0; i < missingOriginals.length; i += 500) chunks.push(missingOriginals.slice(i, i + 500));
    let esiUnavailable = false;
    try {
      const token = await getAccessToken();
      if (!token) return { ids: out, esiUnavailable: false };
      for (const chunk of chunks) {
        const res = await fetch("/api/inventory/type-ids", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ names: chunk }),
        });
        // A failed request is indistinguishable from a failed lookup from here,
        // so treat it the same way: don't conclude the names are bad.
        if (!res.ok) { esiUnavailable = true; continue; }
        const data = await res.json();
        if (data?.error === "esi_unavailable") esiUnavailable = true;
        for (const [k, v] of Object.entries(data?.ids ?? {})) {
          out[k] = v;
          cache[k] = v;
        }
      }
    } catch {
      // Network/parse failure — same reasoning as a non-ok response above.
      esiUnavailable = true;
    }
    write("typeIdCache", cache);
    return { ids: out, esiUnavailable };
  }

  // Resolve character IDs to names via ESI POST /universe/names/. Results are
  // cached in localStorage; only previously-unseen IDs hit ESI. Used to show
  // "issued by X" in the incomplete-contract panel.
  async function resolveCharacterNames(ids) {
    const numericIds = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
    const missing = numericIds.filter(
      (id) => characterNames[id] == null && !characterNameFetchInFlightRef.current.has(id)
    );
    if (missing.length === 0) return;
    missing.forEach((id) => characterNameFetchInFlightRef.current.add(id));

    // /universe/names/ accepts up to 1000 ids per call.
    const chunks = [];
    for (let i = 0; i < missing.length; i += 500) chunks.push(missing.slice(i, i + 500));

    const resolved = {};
    for (const chunk of chunks) {
      try {
        const res = await fetch(
          "https://esi.evetech.net/latest/universe/names/?datasource=tranquility",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(chunk),
          }
        );
        if (!res.ok) continue;
        const data = await res.json();
        for (const entry of data ?? []) {
          if (entry?.id && entry?.name) resolved[entry.id] = entry.name;
        }
      } catch {
        // best-effort — leave IDs unresolved, retry next refresh
      }
    }
    missing.forEach((id) => characterNameFetchInFlightRef.current.delete(id));
    if (Object.keys(resolved).length === 0) return;
    setCharacterNames((prev) => {
      const next = { ...prev, ...resolved };
      write("characterNames", next);
      return next;
    });
  }

  // Format a Discord-friendly nudge for an incomplete contract and copy it to
  // the clipboard. The receiver gets a one-paste, ready-to-send ping.
  function copyIncompletePing(row, contract, missing) {
    const pingKey = `${row.id}:${contract.contract_id}`;
    const issuer = characterNames[contract.issuer_id];
    const lines = [];
    lines.push(`⚠ **Incomplete contract** — \`${row.doctrine} - ${row.name}\``);
    if (issuer) lines.push(`Issuer: **${issuer}**`);
    else if (contract.issuer_id) lines.push(`Issuer ID: ${contract.issuer_id}`);
    lines.push(`Contract ID: \`${contract.contract_id}\``);
    lines.push(`Missing items:`);
    for (const m of missing) {
      lines.push(`• ${m.name} — need ${m.need}, have ${m.have} (short ${m.need - m.have})`);
    }
    const text = lines.join("\n");
    navigator.clipboard.writeText(text).catch(() => {});
    showToast("Copied Discord ping");
    setCopiedPingKey(pingKey);
    setTimeout(() => setCopiedPingKey((k) => (k === pingKey ? null : k)), 2000);
  }

  // ── Suggested price (background, per doctrine entry) ────────────────────

  // ── Fit pricing ──────────────────────────────────────────────────────────
  //
  // Pricing moved to /api/inventory/price-fit. It used to happen here: an ESI
  // call to resolve item names plus a Fuzzwork call, per visible fit, with the
  // results living only in React state — so a reload redid all of it and the
  // next member redid it again. The server rides the shared price_cache, so the
  // first member to open the tab warms it for the whole corp.
  //
  // Requests are batched: the library effect below queues every visible fit and
  // a short debounce collapses them into one POST instead of one per card.

  function priceItemsFor(entry) {
    // Prefer the cached contract items when we already have them — the fit is
    // what the corp actually contracts. Falls back to the EFT, which is also
    // the only source for an entry with no matching contract up.
    const matched = matchContracts(contracts, entry);
    const cached = matched.length > 0 ? contractItemsCache[matched[0].contract_id] : null;
    if (Array.isArray(cached) && cached.length > 0) {
      return cached
        .filter((i) => i.is_included)
        .map((i) => ({ typeId: i.type_id, qty: i.quantity }));
    }
    if (!entry.fitting) return [];
    return parseEftFitting(entry.fitting).map((p) => ({ name: p.name, qty: p.qty }));
  }

  function queuePriceFit(entry) {
    const key = `${entry.doctrine}|${entry.name}`;
    if (rawPrices[key] != null || pricingInFlight.has(key) || pendingPriceRef.current.has(key)) return;
    const items = priceItemsFor(entry);
    if (items.length === 0) return;

    pendingPriceRef.current.set(key, { key, items });
    if (priceFlushRef.current) clearTimeout(priceFlushRef.current);
    priceFlushRef.current = setTimeout(flushPriceQueue, PRICE_BATCH_MS);
  }

  async function flushPriceQueue() {
    const batch = [...pendingPriceRef.current.values()];
    pendingPriceRef.current.clear();
    if (batch.length === 0) return;

    const keys = batch.map((f) => f.key);
    setPricingInFlight((prev) => new Set([...prev, ...keys]));
    try {
      const token = await getAccessToken();
      if (!token) return;
      // Chunked to the endpoint’s cap so a big library still resolves.
      for (let i = 0; i < batch.length; i += PRICE_BATCH_MAX) {
        const chunk = batch.slice(i, i + PRICE_BATCH_MAX);
        const res = await fetch("/api/inventory/price-fit", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ fits: chunk }),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const servedAt = json.servedAt ?? Date.now();
        const totals = {};
        const stamps = {};
        for (const [k, v] of Object.entries(json.fits ?? {})) {
          if (v?.total == null) continue; // nothing priced — leave it unknown
          totals[k] = v.total;
          // How old the underlying market data is, not when we asked — the
          // prices come from a shared 30-minute cache, so those differ.
          stamps[k] = v.pricedAt ?? servedAt;
        }
        if (Object.keys(totals).length > 0) {
          setRawPrices((prev) => ({ ...prev, ...totals }));
          setPricesComputedAt((prev) => ({ ...prev, ...stamps }));
        }
      }
    } catch {
      // best-effort — rows fall back to "—" and retry on the next refresh
    } finally {
      setPricingInFlight((prev) => {
        const s = new Set(prev);
        for (const k of keys) s.delete(k);
        return s;
      });
    }
  }

  function refreshPrice(key) {
    setRawPrices((prev) => { const n = { ...prev }; delete n[key]; return n; });
    setPricesComputedAt((prev) => { const n = { ...prev }; delete n[key]; return n; });
  }

  function refreshAllPrices() {
    setRawPrices({});
    setPricesComputedAt({});
  }

  // Commit the markup box. Called on blur and Enter, never on keystroke — so
  // typing "1", "5" produces one PATCH and one audit row, not three of each.
  // Optimistic, because the number is on screen in a dozen places and waiting
  // for a round trip to update them all would read as lag.
  async function commitMarkup() {
    const next = markupFromPercent(markupDraft);
    if (next == null) {
      showToast(`Markup must be between ${markupPct(1)}% and ${markupPct(2)}%`);
      setMarkupDraft(String(markupPct(markup)));
      return;
    }
    if (next === markup) return;

    const previous = markup;
    setMarkup(next);
    setMarkupDraft(String(markupPct(next)));
    try {
      const token = await getAccessToken();
      if (!token) throw new Error("Not signed in");
      const res = await fetch("/api/inventory/doctrines", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ markup: next }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `markup ${res.status}`);
      }
    } catch (err) {
      setMarkup(previous);
      setMarkupDraft(String(markupPct(previous)));
      showToast(`Markup not saved: ${err.message}`);
    }
  }

  // ── Contract matching ────────────────────────────────────────────────────

  function matchContracts(contractList, entry) {
    if (!contractList) return [];
    const pattern = contractPattern(entry);
    return contractList.filter((c) => normalizeTitle(c.title) === pattern);
  }

  // ── Sort helpers ─────────────────────────────────────────────────────────

  function toggleSort(col) {
    if (sortCol === col) {
      setSortDir((d) => d === "asc" ? "desc" : "asc");
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  }


  // ── Suggested prices ─────────────────────────────────────────────────────
  //
  // THE ONLY PLACE MARKUP IS APPLIED. Everything downstream — the status table,
  // the restock-cost KPI, the group subtotals, the shopping list, the CSV and
  // the fit cards — reads `suggestedPrices`, so a markup change re-derives all
  // of them in one render with no refetch, and none of those surfaces can drift
  // apart from the others. The server deliberately returns raw Jita-sell totals
  // so this stays possible.
  const suggestedPrices = useMemo(
    () => applyMarkup(rawPrices, markup),
    [rawPrices, markup]
  );

  // ── Computed rows ────────────────────────────────────────────────────────

  const rows = useMemo(() => {
    // Reference-only fits (target 0) live in the Doctrines library but are not
    // tracked for stock — keep them out of the status table, KPIs and pricing.
    const mapped = doctrine.filter((e) => e.target > 0).map((entry) => {
      const matched = matchContracts(contracts, entry);

      // Item-level validation: a title-matched contract only counts toward
      // stock if it also contains ≥ the required qty of every fitting item.
      // Falls back to title-only counting when we don't have validation data
      // yet (no fitting text, type-ids still resolving, items still fetching).
      const validation = doctrineTypeIds[entry.id];
      const validationAvailable = !!(
        entry.fitting && validation && Array.isArray(validation.items) && validation.items.length > 0
      );

      let completeContracts = matched;
      let incompleteContracts = [];
      let validationPending = false;

      if (validationAvailable) {
        completeContracts = [];
        for (const c of matched) {
          const items = contractItemsCache[c.contract_id];
          if (items == null) {
            // Items still being fetched — don't count this contract either way.
            validationPending = true;
            continue;
          }
          const r = validateContract(items, validation.items);
          if (r.complete) completeContracts.push(c);
          else incompleteContracts.push({ contract: c, missing: r.missing });
        }
      }

      const currentStock = completeContracts.length;
      const status = stockStatus(currentStock, entry.target, contracts != null);
      const avgListed = matched.length > 0
        ? matched.reduce((s, c) => s + (c.price ?? 0), 0) / matched.length
        : null;
      return {
        ...entry,
        key: `${entry.doctrine}|${entry.name}`,
        currentStock,
        matchedCount: matched.length,
        incompleteContracts,
        validationAvailable,
        validationPending,
        unresolvedCount: validation?.unresolvedCount ?? 0,
        status,
        avgListed,
      };
    });

    return sortStatusRows(mapped, sortCol, sortDir, suggestedPrices);
  }, [doctrine, contracts, sortCol, sortDir, suggestedPrices, doctrineTypeIds, contractItemsCache]);

  // ── Burn-rate projection ─────────────────────────────────────────────────
  // Group finished contracts by title (lowercased) and divide by the window
  // to get a per-day sales rate. Then for any doctrine matching that title,
  // estimate days-until-empty from current stock.

  const burnRateByKey = useMemo(
    () => burnRates(finishedContracts, doctrine, BURN_RATE_DAYS),
    [finishedContracts, doctrine]
  );

  // ── Restock cost summary (item B1) ───────────────────────────────────────

  // Naming-guide examples. Real entries beat invented ones — a member reading
  // the guide can copy the third column straight into the contract window.
  const guideExamples = useMemo(() => {
    const real = doctrine
      .slice()
      .sort((a, b) => a.doctrine.localeCompare(b.doctrine) || a.name.localeCompare(b.name))
      .slice(0, 3)
      .map((e) => ({ doctrine: e.doctrine, name: e.name }));
    if (real.length > 0) return real;
    return [
      { doctrine: "AKITE", name: "Sentinel Spendy" },
      { doctrine: "AKITE", name: "Brutix Navy Issue" },
      { doctrine: "ABRAWL", name: "Exequror Navy Issue" },
    ];
  }, [doctrine]);

  const restockCost = useMemo(() => {
    let total = 0; let known = 0; let unknown = 0;
    for (const r of rows) {
      const deficit = Math.max(0, r.target - r.currentStock);
      if (deficit === 0) continue;
      const px = suggestedPrices[r.key];
      if (px != null) { total += px * deficit; known++; }
      else unknown++;
    }
    return { total, known, unknown };
  }, [rows, suggestedPrices]);

  // ── KPI counts ───────────────────────────────────────────────────────────

  const kpi = useMemo(() => {
    let needed = 0, low = 0, inStock = 0, incomplete = 0;
    for (const r of rows) {
      if (r.status === "needed") needed++;
      else if (r.status === "low") low++;
      else if (r.status === "in_stock") inStock++;
      incomplete += r.incompleteContracts?.length ?? 0;
    }
    return { needed, low, inStock, incomplete };
  }, [rows]);

  // ── Config table display order — grouped by doctrine tag, then by name ─────

  const sortedDoctrine = useMemo(() => (
    [...doctrine].sort((a, b) => {
      const dt = a.doctrine.localeCompare(b.doctrine);
      return dt !== 0 ? dt : a.name.localeCompare(b.name);
    })
  ), [doctrine]);

  // Live stock state per tracked entry id — drives the pill on each fit card.
  const statusByEntryId = useMemo(() => {
    const m = new Map();
    for (const r of rows) m.set(r.id, r);
    return m;
  }, [rows]);

  // ── Config table groups ───────────────────────────────────────────────────

  const configGroups = useMemo(() => {
    const groups = new Map();
    for (const e of sortedDoctrine) {
      if (!groups.has(e.doctrine)) groups.set(e.doctrine, []);
      groups.get(e.doctrine).push(e);
    }
    return [...groups.entries()].map(([tag, entries]) => ({ tag, entries }));
  }, [sortedDoctrine]);

  // ── Filter applied to rows for the status table ──────────────────────────

  const filteredRows = useMemo(() => {
    const q = filterQ.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterStatuses.size > 0 && !filterStatuses.has(r.status)) return false;
      if (q) {
        const hay = `${r.doctrine} ${r.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filterQ, filterStatuses]);

  // How many of the *visible* rows an export would carry — both export buttons
  // act on the filtered set, so the disabled state has to match it.
  const restockableCount = useMemo(
    () => filteredRows.filter((r) => r.status === "needed" || r.status === "low").length,
    [filteredRows]
  );

  // ── Group filtered rows by doctrine for the status table (item C1) ───────

  const groupedRows = useMemo(() => {
    if (sortCol === "doctrine") {
      // Preserve original flat alphabetical sort behaviour
      return null;
    }
    const groups = new Map();
    for (const r of filteredRows) {
      if (!groups.has(r.doctrine)) groups.set(r.doctrine, []);
      groups.get(r.doctrine).push(r);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tag, items]) => {
        let needed = 0, low = 0, inStock = 0, restock = 0, incomplete = 0;
        for (const r of items) {
          if (r.status === "needed") needed++;
          else if (r.status === "low") low++;
          else if (r.status === "in_stock") inStock++;
          incomplete += r.incompleteContracts?.length ?? 0;
          const deficit = Math.max(0, r.target - r.currentStock);
          const px = suggestedPrices[r.key];
          if (deficit > 0 && px != null) restock += deficit * px;
        }
        return { tag, items, needed, low, inStock, restock, incomplete };
      });
  }, [filteredRows, sortCol, suggestedPrices]);

  // ── All-contract groups (every outstanding corp contract, by title) ───────

  const allContractGroups = useMemo(() => {
    if (!contracts) return null;
    // Map normalized pattern → canonical "DOCTRINE - Name" so case-variant
    // (and stray-unicode) contract titles collapse into one row and inherit
    // the corp's blessed casing as the displayed title.
    const docPatterns = new Map(
      doctrine.map((e) => {
        const canonical = `${e.doctrine} - ${e.name}`.trim();
        return [normalizeTitle(canonical), canonical];
      })
    );
    const groups = {};
    for (const c of contracts) {
      const raw = c.title?.trim() || "(no title)";
      const key = normalizeTitle(raw) || raw;
      if (!groups[key]) {
        const canonical = docPatterns.get(key);
        groups[key] = {
          title: canonical ?? raw,
          count: 0,
          prices: [],
          isDoctrineMatch: docPatterns.has(key),
        };
      }
      groups[key].count++;
      if (c.price != null) groups[key].prices.push(c.price);
    }
    return Object.values(groups)
      .map((g) => ({
        ...g,
        avgPrice: g.prices.length > 0
          ? g.prices.reduce((s, p) => s + p, 0) / g.prices.length
          : null,
      }))
      .sort((a, b) => {
        if (a.isDoctrineMatch !== b.isDoctrineMatch) return a.isDoctrineMatch ? -1 : 1;
        return b.count - a.count;
      });
  }, [contracts, doctrine]);

  useEffect(() => {
    if (contracts == null) return;
    for (const row of rows) {
      queuePriceFit(row);
    }
  }, [rows, contracts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resolve character names for any incomplete contracts' issuers so the
  // expanded panel can show "issued by X". Best-effort — falls back to the
  // raw issuer ID if ESI fails.
  useEffect(() => {
    if (!rows.length) return;
    const ids = new Set();
    for (const r of rows) {
      for (const { contract } of r.incompleteContracts ?? []) {
        if (contract.issuer_id) ids.add(contract.issuer_id);
      }
    }
    if (ids.size > 0) resolveCharacterNames([...ids]);
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Background pass: resolve fitting type-ids + fetch contract items ────
  // Runs whenever contracts or doctrine change. Resolves doctrine fitting
  // items to type-ids (cached by a fitting hash) and fetches the items for
  // any title-matched contracts we haven't seen before. Contract items are
  // immutable post-issue, so previously cached contracts skip ESI entirely.
  useEffect(() => {
    if (contracts == null || doctrine.length === 0) return;
    let cancelled = false;

    (async () => {
      const tracked = doctrine.filter((e) => e.target > 0 && e.fitting);

      // 1) Resolve doctrine fittings → type IDs. Fully-resolved entries are
      // skipped (type IDs are immutable); entries with unresolved leftovers
      // retry on every refresh — a name that didn't exist when the fit was
      // saved (new patch item) resolves as soon as ESI knows it. Known names
      // ride the localStorage/Supabase caches, so a retry only asks ESI about
      // the still-missing names. Safe from loops: this effect doesn't depend
      // on doctrineTypeIds, so writing the result doesn't re-trigger it.
      const needsResolve = tracked.filter((entry) => {
        const existing = doctrineTypeIds[entry.id];
        return !(
          existing &&
          existing.hash === fittingHash(entry.fitting) &&
          existing.items?.length > 0 &&
          existing.unresolvedCount === 0
        );
      });
      if (needsResolve.length > 0) setResolvingTypes(true);
      let sawEsiOutage = false;
      try {
        for (const entry of needsResolve) {
          if (cancelled) return;
          const hash = fittingHash(entry.fitting);
          const parsed = parseEftFitting(entry.fitting);
          if (parsed.length === 0) continue;
          try {
            const { ids: nameToId, esiUnavailable } = await resolveTypeIds(parsed.map((p) => p.name));
            // ESI is down: whatever didn't resolve is unknown, not wrong. Skip
            // the entry entirely so nothing is stored — storing a partial
            // resolution here is what produced "⚠ N unresolved · fix typos"
            // for a whole corp during someone else's outage.
            if (esiUnavailable) { sawEsiOutage = true; continue; }
            const items = [];
            let unresolvedCount = 0;
            for (const p of parsed) {
              const id = nameToId[p.name.toLowerCase()];
              if (id != null) items.push({ type_id: id, qty: p.qty, name: p.name });
              else unresolvedCount++;
            }
            if (cancelled) return;
            // Don't pin a wholly-empty resolution to localStorage — that's what
            // made every fit show "no validation" permanently. Leave it unset so
            // the next load retries instead of caching the failure.
            if (items.length === 0) continue;
            setDoctrineTypeIds((prev) => {
              const next = { ...prev, [entry.id]: { hash, items, unresolvedCount } };
              write("doctrineTypeIds", next);
              return next;
            });
          } catch {
            // best-effort — leave entry unresolved; row falls back to title-only
          }
        }
      } finally {
        // On cancel the replacing effect run owns the flag — don't clobber it.
        if (!cancelled) {
          setResolvingTypes(false);
          setTypeLookupDown(sawEsiOutage);
        }
      }

      // 2) Fetch items for any title-matched contracts not yet cached.
      const token = await getAccessToken();
      if (!token || cancelled) return;
      const corpId = eveAuth.corporationId;

      const toFetch = new Set();
      for (const entry of tracked) {
        const matched = matchContracts(contracts, entry);
        for (const c of matched) {
          if (!contractItemsCache[c.contract_id] && !validationInFlightRef.current.has(c.contract_id)) {
            toFetch.add(c.contract_id);
          }
        }
      }
      if (toFetch.size === 0) return;

      const ids = [...toFetch];
      ids.forEach((id) => validationInFlightRef.current.add(id));

      const CONCURRENCY = 5;
      let cursor = 0;
      async function worker() {
        while (cursor < ids.length && !cancelled) {
          const id = ids[cursor++];
          try {
            const res = await fetch(
              `${ESI_BASE}/corporations/${corpId}/contracts/${id}/items/`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (res.ok) {
              const items = await res.json();
              if (!cancelled) {
                setContractItemsCache((prev) => {
                  const next = { ...prev, [id]: items };
                  write("contractItems", next);
                  return next;
                });
              }
            }
          } catch {
            // best-effort
          } finally {
            validationInFlightRef.current.delete(id);
          }
        }
      }
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    })();

    return () => { cancelled = true; };
  }, [contracts, doctrine]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Doctrines sub-tab derived state ─────────────────────────────────────

  const selectedFitEntry = useMemo(() => {
    if (!selectedFitId) return null;
    return doctrine.find((e) => e.id === selectedFitId) ?? null;
  }, [selectedFitId, doctrine]);

  // Price the opened fit on demand so the detail panel shows a value even for
  // reference-only fits, which the status table never prices.
  useEffect(() => {
    if (selectedFitEntry?.fitting) queuePriceFit(selectedFitEntry);
  }, [selectedFitEntry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Price every fit visible in the library so each card can show its cost.
  // Mirrors the card grid's visibility rules (expanded group / active filter /
  // active search) so the ESI+Fuzzwork burst stays bounded to what's on screen.
  useEffect(() => {
    if (sub !== "doctrines" || doctrineLoading) return;
    const q = docSearch.trim().toLowerCase();
    for (const entry of doctrine) {
      if (!entry.fitting) continue;
      if (docFilter && entry.doctrine !== docFilter) continue;
      const groupShown = expandedLibSet.has(entry.doctrine) || docFilter === entry.doctrine || q.length > 0;
      if (!groupShown) continue;
      if (q) {
        const ship = (parseEftHeader(entry.fitting)?.ship ?? "").toLowerCase();
        if (!entry.name.toLowerCase().includes(q) && !ship.includes(q)) continue;
      }
      queuePriceFit(entry);
    }
  }, [doctrine, expandedLibSet, docFilter, docSearch, contracts, sub, doctrineLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  // EFT-paste-first add flow: keep the fitting-name field synced to the pasted
  // EFT header until the user types their own name (junk fit names like "test"
  // must not silently become the official doctrine name).
  useEffect(() => {
    if (newNameTouched) return;
    const h = parseEftHeader(newFitting);
    setNewName(h ? (h.fitName || h.ship) : "");
  }, [newFitting, newNameTouched]);

  // ── Doctrine config helpers ──────────────────────────────────────────────

  async function refreshDoctrine() {
    setDoctrineLoading(true);
    setDoctrineSyncError(null);
    try {
      const token = await getAccessToken();
      if (!token) throw new Error("Not signed in");
      const res = await fetch("/api/inventory/doctrines", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `doctrines ${res.status}`);
      }
      const json = await res.json();
      const entries = json.entries ?? [];
      setDoctrine(entries);
      doctrineLatestRef.current = entries;
      doctrineRevRef.current = json.rev ?? null;
      const m = Number(json.markup);
      const nextMarkup = Number.isFinite(m) && m > 0 ? m : MARKUP_DEFAULT;
      setMarkup(nextMarkup);
      setMarkupDraft(String(markupPct(nextMarkup)));
      setChangeLog(json.changelog ?? []);
      setDoctrineNotes(json.notes ?? {});
      setDoctrineLastSync(Date.now());
    } catch (err) {
      setDoctrineSyncError(err.message);
    } finally {
      setDoctrineLoading(false);
    }
  }

  // Initial load — server is the source of truth, no localStorage fallback.
  useEffect(() => {
    refreshDoctrine();
    return () => {
      if (doctrineSaveTimer.current) clearTimeout(doctrineSaveTimer.current);
      if (priceFlushRef.current) clearTimeout(priceFlushRef.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Hourly contract auto-refresh ───────────────────────────────────────
  //
  // Stock used to load only when someone pressed Refresh, and each browser kept
  // its own copy — so a member on a new device saw "stock unknown" everywhere
  // and everyone else saw whatever they last fetched. Now the tab refreshes on
  // open when its copy is over an hour old, then hourly while it stays open.
  // Waits for the doctrine list: the ship-sale pass in fetchContracts reads it
  // to tell doctrine contracts from the rest. Skipped while the browser tab is
  // hidden and caught up when it's shown again, so a forgotten background tab
  // doesn't poll ESI all night.
  const fetchContractsRef = useRef(null);
  fetchContractsRef.current = fetchContracts;
  // doctrineLastSync is set only by a successful load, so a failed doctrine
  // fetch (an empty list) never lets the unattended ship-sale pass treat every
  // finished contract as off-doctrine.
  const nextRefreshAt = doctrineLoading || doctrineLastSync == null
    ? null
    : nextAutoRefreshAt(lastRefreshed, lastFailedAt);
  useEffect(() => {
    if (nextRefreshAt == null || loading) return undefined;
    let timer = null;
    // setTimeout runs on a monotonic clock and Date.now() on the wall clock,
    // so a timer can land a little early. Re-arm rather than give up, or the
    // hourly refresh would stop for the rest of the session.
    const arm = () => {
      clearTimeout(timer);
      const delay = Math.max(1000, nextRefreshAt - Date.now());
      timer = setTimeout(run, Math.min(delay, 2 ** 31 - 1));
    };
    const run = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() < nextRefreshAt) { arm(); return; }
      fetchContractsRef.current?.();
    };
    if (Date.now() >= nextRefreshAt) run(); else arm();
    document.addEventListener("visibilitychange", run);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [nextRefreshAt, loading]);

  // Optimistic local update + debounced PUT of the whole list. The server
  // guards the replace-all with a revision check, so a save made against a
  // stale list is rejected rather than quietly overwriting someone else's.
  // `opts.confirmBulkDelete` re-sends a save the server refused for removing an
  // implausible share of the library.
  function saveDoctrine(updated, opts = {}) {
    setDoctrine(updated);
    doctrineLatestRef.current = updated;
    if (doctrineSaveTimer.current) clearTimeout(doctrineSaveTimer.current);
    doctrineSaveTimer.current = setTimeout(async () => {
      setDoctrineSyncing(true);
      setDoctrineSyncError(null);
      try {
        const token = await getAccessToken();
        if (!token) throw new Error("Not signed in");
        const res = await fetch("/api/inventory/doctrines", {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            entries: doctrineLatestRef.current,
            rev: doctrineRevRef.current,
            ...(opts.confirmBulkDelete ? { confirmBulkDelete: true } : {}),
          }),
        });

        if (res.status === 409) {
          const j = await res.json().catch(() => ({}));

          // Someone else saved in between. Take the server's copy — the local
          // edit is the one that lost, and silently keeping it on screen would
          // show state that doesn't exist anywhere.
          if (j.conflict) {
            doctrineRevRef.current = j.rev ?? null;
            if (Array.isArray(j.entries)) {
              setDoctrine(j.entries);
              doctrineLatestRef.current = j.entries;
            }
            showToast("Someone else changed the doctrine list — reloaded. Re-apply your edit.", {
              duration: 8000,
            });
            return;
          }

          // A big deletion the server wants confirmed. Ask, then re-send.
          if (j.bulkDelete) {
            const { deleting, existing } = j.bulkDelete;
            showToast(
              `This removes ${deleting} of ${existing} doctrine entries.`,
              {
                actionLabel: "Delete anyway",
                onAction: () => saveDoctrine(doctrineLatestRef.current, { confirmBulkDelete: true }),
                duration: 12000,
              }
            );
            throw new Error(j.error || "Bulk delete needs confirmation");
          }
        }

        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.error || `doctrines ${res.status}`);
        }
        const json = await res.json().catch(() => ({}));
        if (json.rev != null) doctrineRevRef.current = json.rev;
        if (json.changelog) setChangeLog(json.changelog);
        setDoctrineLastSync(Date.now());
      } catch (err) {
        // The optimistic update above has already made this look saved, so a
        // silent failure leaves the member believing a change landed that
        // didn't. Toast it as well as banner it — the banner lives next to the
        // library and the edit might have happened on another sub-tab.
        setDoctrineSyncError(err.message);
        showToast(`Doctrine save failed: ${err.message}`, {
          actionLabel: "Reload",
          onAction: refreshDoctrine,
          duration: 8000,
        });
      } finally {
        setDoctrineSyncing(false);
      }
    }, 600);
  }

  function addEntry() {
    const d = newDoc.trim().toUpperCase();
    const n = newName.trim();
    const problem = entryProblem({ doctrine: d, name: n }, doctrine);
    setAddError(problem);
    if (problem) return;
    const entry = {
      id: crypto.randomUUID(),
      doctrine: d,
      name: n,
      target: newKeepOnHand ? Math.max(1, parseInt(newTarget, 10) || 1) : 0,
      fitting: newFitting.trim() || null,
    };
    saveDoctrine([...doctrine, entry]);
    setNewDoc(""); setNewName(""); setNewNameTouched(false);
    setNewTarget("1"); setNewKeepOnHand(true); setNewFitting("");
  }

  function removeEntry(id) {
    saveDoctrine(doctrine.filter((e) => e.id !== id));
    if (editFittingId === id) setEditFittingId(null);
    if (editingId === id) { setEditingId(null); setEditDraft(null); }
    setSelectedIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
  }

  function bulkDelete() {
    if (selectedIds.size === 0) return;
    saveDoctrine(doctrine.filter((e) => !selectedIds.has(e.id)));
    setSelectedIds(new Set());
  }

  function bulkSetTarget() {
    const n = parseInt(bulkTargetDraft, 10);
    if (!isFinite(n) || n < 0) return;
    saveDoctrine(doctrine.map((e) =>
      selectedIds.has(e.id) ? { ...e, target: n } : e
    ));
    setBulkTargetDraft("");
    setSelectedIds(new Set());
  }

  function selectAllVisible() {
    setSelectedIds(new Set(doctrine.map((e) => e.id)));
  }

  function startEdit(entry) {
    setEditingId(entry.id);
    setEditError(null);
    setEditDraft({ doctrine: entry.doctrine, name: entry.name, target: String(entry.target), fitting: entry.fitting ?? "" });
    setEditFittingId(null);
  }

  function saveEdit(id) {
    const old = doctrine.find((e) => e.id === id);
    const newDoc = editDraft.doctrine.trim().toUpperCase();
    const newName = editDraft.name.trim();
    const newTarget = Math.max(0, parseInt(editDraft.target, 10) || 0);
    const newFitting = editDraft.fitting.trim() || null;
    const updated = { ...old, doctrine: newDoc, name: newName, target: newTarget, fitting: newFitting };
    // The duplicate check runs only when the title changes, so a library that
    // already holds a duplicate can still have its targets and fits edited.
    const titleChanged = contractPattern(updated) !== contractPattern(old);
    const problem = titleChanged || !newDoc || !newName
      ? entryProblem(updated, doctrine.filter((e) => e.id !== id))
      : null;
    setEditError(problem);
    if (problem) return;
    saveDoctrine(doctrine.map((e) => e.id === id ? updated : e));
    setEditingId(null);
    setEditDraft(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft(null);
    setEditError(null);
  }

  // Restore a deleted entry under its ORIGINAL id where possible, so the
  // changelog threads back to the entry's own history instead of orphaning it
  // as an unrelated "added". Falls back to a fresh id if that id is somehow
  // live again — reusing it then would collide with the server's diff matcher.
  function restoreEntry(logEntry) {
    const original = logEntry.id;
    const reusable = typeof original === "string"
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(original)
      && !doctrine.some((e) => e.id === original);
    // Restoring next to a live entry with the same title would double-count
    // every contract under it.
    const problem = entryProblem(logEntry, doctrine);
    if (problem) { showToast(`Can't restore: ${problem}`); return; }
    saveDoctrine([...doctrine, {
      id: reusable ? original : crypto.randomUUID(),
      doctrine: logEntry.doctrine,
      name: logEntry.name,
      target: logEntry.target ?? 1,
      fitting: logEntry.fitting ?? null,
    }]);
  }

  function updateTarget(id, val) {
    saveDoctrine(doctrine.map((e) =>
      e.id === id ? { ...e, target: Math.max(0, parseInt(val, 10) || 0) } : e
    ));
  }

  // Keep on hand = tracked for stock (target > 0). Unchecking parks the fit as
  // library-only reference (target 0); re-checking restores a default target.
  function setKeepOnHand(id, on) {
    saveDoctrine(doctrine.map((e) =>
      e.id === id ? { ...e, target: on ? Math.max(1, e.target) : 0 } : e
    ));
  }

  // Only says "copied" once the clipboard accepted it: pasting a stale
  // clipboard into a contract title is the mistake these buttons exist to stop.
  async function copyText(key, text, doneMessage) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      showToast("Couldn't copy. Select the text and copy it by hand.");
      return;
    }
    showToast(doneMessage);
    clearTimeout(copyTimerRef.current);
    setCopiedKey(key);
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
  }

  function copyFitting(key, fitting) {
    copyText(key, fitting, "Copied to clipboard");
  }

  // What renaming `entry` to `draft` would strand. `known` is false when this
  // browser's contract copy can't be trusted (never fetched, last fetch
  // failed, or over two refresh periods old), so the editor says "may" and
  // still asks for a second click instead of claiming nothing is affected.
  function renameImpact(entry, draft) {
    const renamed = contractPattern(draft) !== contractPattern(entry);
    const known = renamed && contracts != null && !fetchError
      && lastRefreshed != null && Date.now() - lastRefreshed < 2 * AUTO_REFRESH_MS;
    const stranded = known ? matchContracts(contracts, entry).length : null;
    return { renamed, known, stranded };
  }

  // The exact contract title for a fit — the thing members most often get
  // wrong when listing one, so it's one click from every place a fit appears.
  function copyTitle(entry) {
    const title = contractTitle(entry);
    copyText(`title:${entry.id}`, title, `Copied contract title: ${title}`);
  }

  function exportRestockList() {
    const needed = restockRows(filteredRows, suggestedPrices);
    if (needed.length === 0) return;
    const lines = needed.map((r) => {
      const pxStr = r.unitPrice != null ? ` (~${fmt(r.unitPrice)} ea)` : "";
      return `[${r.doctrine}] ${r.fitting} — need ${r.need}${pxStr}`;
    });
    const text = `Restock List — ${new Date().toISOString().slice(0, 10)}\n` + lines.join("\n");
    navigator.clipboard.writeText(text).catch(() => {});
    showToast("Copied to clipboard");
    setRestockCopied(true);
    setTimeout(() => setRestockCopied(false), 2000);
  }

  // The same rows as a spreadsheet, using the app's established Blob/anchor
  // recipe (SrpTab). Exports what's on screen — the filter and sort apply.
  function exportRestockCsv() {
    const needed = restockRows(filteredRows, suggestedPrices);
    if (needed.length === 0) return;
    const csv = buildCsv(needed, [
      { key: "doctrine", label: "Doctrine" },
      { key: "fitting", label: "Fitting" },
      { key: "inStock", label: "In Stock" },
      { key: "target", label: "Target" },
      { key: "need", label: "Need" },
      { label: "Unit Price", value: (r) => (r.unitPrice != null ? Math.round(r.unitPrice) : "") },
      { label: "Total Price", value: (r) => (r.totalPrice != null ? Math.round(r.totalPrice) : "") },
    ]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `doctrine-restock-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }


  return {
    renameImpact, addError, setAddError, editError, setEditError, lastFailedAt, nextRefreshAt, copyTitle,
    addEntry,
    allContractGroups,
    bulkDelete,
    bulkSetTarget,
    bulkTargetDraft,
    burnRateByKey,
    cancelEdit,
    changeLog,
    characterNameFetchInFlightRef,
    characterNames,
    collapsedConfigGroups,
    collapsedConfigSet,
    collapsedGroups,
    collapsedSet,
    commitMarkup,
    configGroups,
    contractItemsCache,
    contracts,
    copiedKey,
    copiedPingKey,
    copyFitting,
    copyIncompletePing,
    copyTimerRef,
    docFilter,
    docSearch,
    doctrine,
    doctrineLastSync,
    doctrineLatestRef,
    doctrineLoading,
    doctrineNotes,
    doctrineRevRef,
    doctrineSaveTimer,
    doctrineSyncError,
    doctrineSyncing,
    doctrineTypeIds,
    editDraft,
    editFittingId,
    editingId,
    editingNoteTag,
    eveAuth,
    expandedFittings,
    expandedLibGroups,
    expandedLibSet,
    expandedStockRows,
    exportRestockCsv,
    exportRestockList,
    fetchContracts,
    fetchError,
    filterQ,
    filterStatuses,
    filteredRows,
    finishedContracts,
    flushPriceQueue,
    getAccessToken,
    groupedRows,
    guideExamples,
    kpi,
    lastRefreshed,
    linkedFitOpened,
    loading,
    markup,
    markupDraft,
    matchContracts,
    newDoc,
    newFitting,
    newKeepOnHand,
    newName,
    newNameTouched,
    newTarget,
    noteDraft,
    noteError,
    noteSaving,
    onSubChange,
    pendingPriceRef,
    priceFlushRef,
    priceItemsFor,
    pricesComputedAt,
    pricingInFlight,
    pruneContractCaches,
    queuePriceFit,
    rawPrices,
    recordShipSales,
    refreshAllPrices,
    refreshDoctrine,
    refreshPrice,
    removeEntry,
    resolveCharacterNames,
    resolveTypeIds,
    resolvingTypes,
    restockCopied,
    restockCost,
    restockableCount,
    restoreEntry,
    rows,
    saveDoctrine,
    saveEdit,
    selectAllVisible,
    selectedFitEntry,
    selectedFitId,
    selectedIds,
    setBulkTargetDraft,
    setChangeLog,
    setCharacterNames,
    setCollapsedConfigGroups,
    setCollapsedGroups,
    setContractItemsCache,
    setContracts,
    setCopiedKey,
    setCopiedPingKey,
    setDocFilter,
    setDocSearch,
    setDoctrine,
    setDoctrineLastSync,
    setDoctrineLoading,
    setDoctrineNotes,
    setDoctrineSyncError,
    setDoctrineSyncing,
    setDoctrineTypeIds,
    setEditDraft,
    setEditFittingId,
    setEditingId,
    setEditingNoteTag,
    setExpandedFittings,
    setExpandedLibGroups,
    setExpandedStockRows,
    setFetchError,
    setFilterQ,
    setFilterStatuses,
    setFinishedContracts,
    setKeepOnHand,
    setLastRefreshed,
    setLoading,
    setMarkup,
    setMarkupDraft,
    setNewDoc,
    setNewFitting,
    setNewKeepOnHand,
    setNewName,
    setNewNameTouched,
    setNewTarget,
    setNoteDraft,
    setNoteError,
    setNoteSaving,
    setPricesComputedAt,
    setPricingInFlight,
    setRawPrices,
    setResolvingTypes,
    setRestockCopied,
    setSelectedFitId,
    setSelectedIds,
    setShowAllContracts,
    setShowChangeLog,
    setShowConfig,
    setShowGuide,
    setShowStatusTable,
    setSortCol,
    setSortDir,
    setTypeLookupDown,
    showAllContracts,
    showChangeLog,
    showConfig,
    showGuide,
    showStatusTable,
    sortCol,
    sortDir,
    sortedDoctrine,
    startEdit,
    statusByEntryId,
    sub,
    suggestedPrices,
    toggleConfigGroup,
    toggleFilterStatus,
    toggleFittingExpand,
    toggleGroup,
    toggleLibGroup,
    toggleSelected,
    toggleSort,
    toggleStockRowExpand,
    typeLookupDown,
    updateTarget,
    validationInFlightRef,
  };
}
