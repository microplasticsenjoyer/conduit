import React, { useEffect, useMemo, useRef, useState } from "react";
import styles from "./CommandPalette.module.css";
import { scoreTab } from "./paletteLogic.js";

// Ctrl/⌘+K command palette: jump to a tab, a system (PvP scan / Map), a forum
// topic or an SRP fleet from anywhere. Lazy-loaded by App on first open so it
// costs the entry chunk nothing.
//
// Sources: tabs come from the caller (already filtered to what this member
// may see); systems from /api/pvp/systems (corp+guest, bundled SDE, no
// upstream call); topics from /api/forum/topics?q= and fleets from
// /api/srp/fleets (corp only — a guest simply never sees those rows). The
// remote lookups are debounced and the latest-request-wins guard means a slow
// early answer can never overwrite a fast later one.
//
// `onNavigate(tab, params)` is App's deep-link navigator: it sets the URL and
// remounts the tab so components re-read their state from the query string.

const MIN_Q = 2;
const DEBOUNCE_MS = 150;


export default function CommandPalette({ open, onClose, auth, tabs, isCorp, onNavigate }) {
  const [q, setQ] = useState("");
  const [systems, setSystems] = useState([]);
  const [topics, setTopics] = useState([]);
  const [fleets, setFleets] = useState(null); // loaded once per open, filtered locally
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQ(""); setSystems([]); setTopics([]); setActive(0);
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  // Fleets are a short list — fetch once per open and filter in memory.
  useEffect(() => {
    if (!open || !isCorp || fleets !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const r = await fetch("/api/srp/fleets", { headers: { Authorization: `Bearer ${token}` } });
        const j = await r.json().catch(() => ({}));
        if (!cancelled && r.ok) setFleets(j.fleets ?? []);
      } catch { if (!cancelled) setFleets([]); }
    })();
    return () => { cancelled = true; };
  }, [open, isCorp, auth, fleets]);

  // Remote lookups, debounced, latest wins.
  useEffect(() => {
    if (!open) return;
    const term = q.trim();
    if (term.length < MIN_Q) { setSystems([]); setTopics([]); return; }
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const token = await auth.getAccessToken();
        const headers = { Authorization: `Bearer ${token}` };
        const reqs = [fetch(`/api/pvp/systems?q=${encodeURIComponent(term)}`, { headers })];
        if (isCorp) reqs.push(fetch(`/api/forum/topics?q=${encodeURIComponent(term)}`, { headers }));
        const res = await Promise.all(reqs);
        if (mine !== seq.current) return;
        const sys = await res[0].json().catch(() => ({}));
        setSystems(res[0].ok ? (sys.systems ?? sys.results ?? []).slice(0, 6) : []);
        if (res[1]) {
          const tp = await res[1].json().catch(() => ({}));
          if (mine !== seq.current) return;
          setTopics(res[1].ok ? (tp.topics ?? []).slice(0, 5) : []);
        }
      } catch {
        if (mine === seq.current) { setSystems([]); setTopics([]); }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q, open, auth, isCorp]);

  const items = useMemo(() => {
    const term = q.trim().toLowerCase();
    const out = [];
    const tabHits = (tabs || [])
      .map((t) => ({ t, s: scoreTab(t, term) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, term ? 4 : 12);
    for (const { t } of tabHits) {
      out.push({ kind: "tab", key: `tab:${t.value}`, label: t.label, hint: "Open tab", run: () => onNavigate(t.value) });
    }
    for (const s of systems) {
      out.push({ kind: "system", key: `sys:${s.id}`, label: s.name, hint: "PvP scan", run: () => onNavigate("pvp", { sys: s.name }) });
      out.push({ kind: "system", key: `map:${s.id}`, label: s.name, hint: "Show on map", run: () => onNavigate("map", { reg: s.name }) });
    }
    for (const tp of topics) {
      out.push({ kind: "topic", key: `topic:${tp.id}`, label: tp.title, hint: tp.categoryName ? `Forum · ${tp.categoryName}` : "Forum topic", run: () => onNavigate("forum", { topic: tp.id }) });
    }
    if (term && Array.isArray(fleets)) {
      const hits = fleets.filter((f) => `${f.fleetName ?? f.name ?? ""} ${f.fcName ?? ""}`.toLowerCase().includes(term)).slice(0, 4);
      for (const f of hits) {
        out.push({ kind: "fleet", key: `fleet:${f.slug ?? f.id}`, label: f.fleetName ?? f.name, hint: `SRP fleet${f.fleetDate ? ` · ${String(f.fleetDate).slice(0, 10)}` : ""}`, run: () => onNavigate("srp", { fleet: f.slug ?? f.id }) });
      }
    }
    return out;
  }, [q, tabs, systems, topics, fleets, onNavigate]);

  useEffect(() => { setActive(0); }, [items.length, q]);

  if (!open) return null;

  function pick(item) {
    onClose();
    item.run();
  }

  function onKeyDown(e) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (items[active]) pick(items[active]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  }

  return (
    <div className={styles.backdrop} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.palette} role="dialog" aria-modal="true" aria-label="Command palette">
        <input
          ref={inputRef}
          className={styles.input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Jump to a tab, system, topic or fleet…"
          aria-label="Search"
          spellCheck={false}
          autoComplete="off"
        />
        <ul className={styles.list} role="listbox">
          {items.length === 0 && (
            <li className={styles.empty}>{q.trim().length < MIN_Q ? "Type to search systems, topics and fleets" : "No matches"}</li>
          )}
          {items.map((item, i) => (
            <li
              key={item.key}
              role="option"
              aria-selected={i === active}
              className={`${styles.item} ${i === active ? styles.active : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); pick(item); }}
            >
              <span className={`${styles.kind} ${styles[`kind_${item.kind}`]}`}>{item.kind}</span>
              <span className={styles.label}>{item.label}</span>
              <span className={styles.hint}>{item.hint}</span>
            </li>
          ))}
        </ul>
        <div className={styles.foot}>
          <span>↑↓ move</span><span>↵ open</span><span>esc close</span>
        </div>
      </div>
    </div>
  );
}
