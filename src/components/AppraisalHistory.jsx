import React, { useEffect, useMemo, useState } from "react";
import styles from "./AppraisalHistory.module.css";
import { listHistory, removeHistoryEntry, setHistoryTitle, clearHistory } from "../lib/history.js";
import { timeAgo, fmtIsk } from "../lib/format.js";
import ConfirmButton from "./ConfirmButton.jsx";
import { STATION_SHORT_NAMES as STATION_SHORT } from "../lib/stations.js";

// Recent appraisals: the browser-local list (lib/history.js) merged with the
// caller's server-side list (/api/appraisal/mine, 0.97.0) when logged in.
// Local entries carry the member's own titles and survive logout; server rows
// are what make the list follow them across devices. Merged by slug — a slug
// present in both keeps the local title and the server's createdAt.
export function mergeHistory(local, remote) {
  const bySlug = new Map();
  for (const e of local ?? []) bySlug.set(e.slug, { ...e, local: true });
  for (const r of remote ?? []) {
    const prev = bySlug.get(r.slug);
    bySlug.set(r.slug, {
      slug: r.slug,
      title: prev?.title ?? null,
      itemCount: r.itemCount ?? prev?.itemCount ?? 0,
      stationId: r.stationId ?? prev?.stationId ?? null,
      totalSell: r.totalSell ?? prev?.totalSell ?? 0,
      totalBuy: r.totalBuy ?? prev?.totalBuy ?? 0,
      createdAt: r.createdAt ?? prev?.createdAt ?? null,
      viewedAt: prev?.viewedAt ?? null,
      local: !!prev,
      remote: true,
    });
  }
  return [...bySlug.values()].sort((a, b) => {
    const ta = Date.parse(a.viewedAt ?? a.createdAt ?? 0) || 0;
    const tb = Date.parse(b.viewedAt ?? b.createdAt ?? 0) || 0;
    return tb - ta;
  });
}

export default function AppraisalHistory({ onOpen, refreshKey, auth }) {
  const [local, setLocal] = useState(() => listHistory());
  const [remote, setRemote] = useState(null);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState("");

  useEffect(() => {
    setLocal(listHistory());
  }, [refreshKey]);

  // Server list, only when logged in. Best-effort: a failure just leaves the
  // local list, which is what every visitor had before.
  const characterId = auth?.eveAuth?.characterId ?? null;
  useEffect(() => {
    if (!characterId || !auth?.getAccessToken) { setRemote(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.getAccessToken();
        const res = await fetch("/api/appraisal/mine", { headers: { Authorization: `Bearer ${token}` } });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setRemote(data.appraisals ?? []);
      } catch { /* local only */ }
    })();
    return () => { cancelled = true; };
  }, [characterId, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(() => mergeHistory(local, remote), [local, remote]);

  if (entries.length === 0) return null;

  const q = filter.trim().toLowerCase();
  const shown = q
    ? entries.filter(
        (e) =>
          e.slug.toLowerCase().includes(q) ||
          (e.title ?? "").toLowerCase().includes(q)
      )
    : entries;

  function startEdit(slug, current) {
    setEditing(slug);
    setDraft(current ?? "");
  }
  function commitEdit() {
    if (editing) {
      setHistoryTitle(editing, draft.trim());
      setLocal(listHistory());
    }
    setEditing(null);
    setDraft("");
  }
  function remove(slug) {
    removeHistoryEntry(slug);
    setLocal(listHistory());
    // A server row can't be deleted from here (it's the appraisal itself);
    // hide it for this session so the × does what it looks like it does.
    setRemote((prev) => (prev ? prev.filter((r) => r.slug !== slug) : prev));
  }
  function clearAll() {
    clearHistory();
    setLocal([]);
    setRemote((prev) => (prev ? [] : prev));
  }

  const synced = Array.isArray(remote);

  return (
    <div className={styles.box}>
      <div className={styles.header}>
        <span className={styles.title}>
          RECENT APPRAISALS — {synced ? "synced to your character" : "local to this browser"}
        </span>
        {entries.length > 5 && (
          <input
            className={styles.filterInput}
            type="text"
            value={filter}
            placeholder="filter…"
            onChange={(ev) => setFilter(ev.target.value)}
            aria-label="Filter saved appraisals"
          />
        )}
        <ConfirmButton className={styles.clearBtn} onConfirm={clearAll} confirmLabel="CLEAR ALL?">CLEAR ALL</ConfirmButton>
      </div>
      {shown.length === 0 ? (
        <div className={styles.empty}>No appraisals match “{filter.trim()}”.</div>
      ) : (
      <ul className={styles.list}>
        {shown.map((e) => {
          const hub = STATION_SHORT[e.stationId];
          const isEdit = editing === e.slug;
          return (
            <li key={e.slug} className={styles.entry}>
              <a
                href={`?a=${e.slug}`}
                className={styles.slug}
                onClick={(ev) => {
                  ev.preventDefault();
                  if (onOpen) onOpen(e.slug);
                }}
                title="Open this appraisal"
              >
                {e.slug}
              </a>
              {isEdit ? (
                <input
                  className={styles.titleInput}
                  value={draft}
                  autoFocus
                  onChange={(ev) => setDraft(ev.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") commitEdit();
                    if (ev.key === "Escape") { setEditing(null); setDraft(""); }
                  }}
                  placeholder="add a title…"
                  maxLength={60}
                />
              ) : (
                <button
                  type="button"
                  className={styles.titleBtn}
                  onClick={() => startEdit(e.slug, e.title)}
                  title="Click to set a title"
                >
                  {e.title || <span className={styles.untitled}>(click to title)</span>}
                </button>
              )}
              <span className={styles.meta}>{e.itemCount} item{e.itemCount !== 1 ? "s" : ""}</span>
              {hub && <span className={styles.meta}>{hub}</span>}
              <span className={`${styles.value} ${styles.sell}`}>{fmtIsk(e.totalSell)} sell</span>
              <span className={`${styles.value} ${styles.buy}`}>{fmtIsk(e.totalBuy)} buy</span>
              <span className={styles.age}>{timeAgo(e.viewedAt ?? e.createdAt)}</span>
              <button className={styles.removeBtn} onClick={() => remove(e.slug)} title="Remove from history">×</button>
            </li>
          );
        })}
      </ul>
      )}
    </div>
  );
}
