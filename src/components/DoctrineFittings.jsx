import React, { useEffect, useRef } from "react";
import styles from "./Inventory.module.css";
import { fmtIsk as fmt, timeAgo as timeAgoBase, fmtDate } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import MarkdownText from "./MarkdownText.jsx";
import InfoTip from "./InfoTip.jsx";
import DoctrineRefreshBar from "./DoctrineRefreshBar.jsx";
import {
  docColor, hexToRgba, parseEftHeader, parseEftFitting, markupPct, contractTitle,
} from "./doctrineLogic.js";

const timeAgo = (ts) => timeAgoBase(ts) ?? "—";
// Mirrors CHANGELOG_LIMIT in functions/api/inventory/doctrines.js — only used
// to say "latest 100" when the log is truncated.
const CHANGELOG_LIMIT = 100;

// The Fittings sub-tab: the doctrine library, its bulletins, and the editor.
export default function DoctrineFittings({ d }) {
  const {
    addEntry, addError, bulkDelete, bulkSetTarget, bulkTargetDraft, cancelEdit, changeLog, collapsedConfigSet, configGroups, copiedKey, copyFitting, copyTitle, docFilter, docSearch, doctrine, doctrineLastSync, doctrineLoading, doctrineNotes, doctrineSyncError, doctrineSyncing, editDraft, editError, editingId, editingNoteTag, expandedFittings, expandedLibSet, fetchContracts, getAccessToken, guideExamples, lastRefreshed, loading, markup, newDoc, newFitting, newKeepOnHand, newName, newTarget, nextRefreshAt, noteDraft, noteError, noteSaving, pricingInFlight, refreshDoctrine, removeEntry, renameImpact, restoreEntry, saveEdit, selectAllVisible, selectedFitEntry, selectedFitId, selectedIds, setAddError, setBulkTargetDraft, setCollapsedConfigGroups, setDocFilter, setDocSearch, setDoctrineNotes, setEditDraft, setEditError, setEditingNoteTag, setExpandedLibGroups, setKeepOnHand, setNewDoc, setNewFitting, setNewKeepOnHand, setNewName, setNewNameTouched, setNewTarget, setNoteDraft, setNoteError, setNoteSaving, setSelectedFitId, setSelectedIds, setShowChangeLog, setShowConfig, setShowGuide, showChangeLog, showConfig, showGuide, sortedDoctrine, startEdit, statusByEntryId, suggestedPrices, toggleConfigGroup, toggleFittingExpand, toggleLibGroup, toggleSelected, updateTarget,
  } = d;

  // Edit a fit from its detail panel: open the editor, unfold its group, start
  // the edit and bring the row into view. Before this, fixing a fit meant
  // leaving the library and hunting for the row in a collapsed table.
  const scrollToEditRef = useRef(null);
  function editFromDetail(entry) {
    setShowConfig(true);
    setCollapsedConfigGroups((prev) => (prev ?? []).filter((t) => t !== entry.doctrine));
    startEdit(entry);
    scrollToEditRef.current = entry.id;
  }
  useEffect(() => {
    const id = scrollToEditRef.current;
    if (!id || editingId !== id) return;
    scrollToEditRef.current = null;
    requestAnimationFrame(() => {
      document.getElementById(`doctrine-edit-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [editingId, showConfig]);

  // ── Doctrine bulletin notes ──────────────────────────────────────────────

  function startEditNote(tag) {
    setEditingNoteTag(tag);
    setNoteDraft(doctrineNotes[tag]?.notes ?? "");
    setNoteError(null);
  }

  function cancelEditNote() {
    setEditingNoteTag(null);
    setNoteDraft("");
    setNoteError(null);
  }

  // Notes are saved one doctrine at a time via PATCH, so concurrent edits to
  // different doctrines don't clobber each other (unlike the replace-all PUT).
  async function saveNote(tag) {
    setNoteSaving(true);
    setNoteError(null);
    try {
      const token = await getAccessToken();
      if (!token) throw new Error("Not signed in");
      const res = await fetch("/api/inventory/doctrines", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ doctrine: tag, notes: noteDraft }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `notes ${res.status}`);
      }
      const json = await res.json().catch(() => ({}));
      if (json.notes) setDoctrineNotes(json.notes);
      setEditingNoteTag(null);
      setNoteDraft("");
    } catch (err) {
      setNoteError(err.message);
    } finally {
      setNoteSaving(false);
    }
  }

  // The fit detail. Rendered *inside* the doctrine group it belongs to, not
  // below the whole library — with several groups open, a card in the first
  // one used to scroll its own detail off-screen with no sign anything had
  // happened.
  function renderFitDetail() {
    if (!selectedFitEntry) return null;
    return (
            <div className={styles.fitDetailPanel}>
              <div className={styles.fitDetailHeader}>
                <span className={styles.docTag} style={docColor(selectedFitEntry.doctrine)}>
                  {selectedFitEntry.doctrine}
                </span>
                {(() => {
                  const h = parseEftHeader(selectedFitEntry.fitting);
                  return h ? <span className={styles.fitDetailShip}>{h.ship}</span> : null;
                })()}
                <span className={styles.fitDetailFitName}>{selectedFitEntry.name}</span>
                {(() => {
                  const key = `${selectedFitEntry.doctrine}|${selectedFitEntry.name}`;
                  const price = suggestedPrices[key];
                  if (price != null) {
                    return (
                      <span className={styles.fitDetailPrice} title={`Suggested contract price (Jita sell +${markupPct(markup)}%)`}>
                        ≈ {fmt(price)} ISK
                      </span>
                    );
                  }
                  if (pricingInFlight.has(key)) {
                    return <span className={styles.fitDetailPriceDim}>calculating…</span>;
                  }
                  if (!selectedFitEntry.fitting) return null;
                  return <span className={styles.fitDetailPriceDim}>price pending</span>;
                })()}
                <div className={styles.fitDetailActions}>
                  <button
                    type="button"
                    className={copiedKey === `title:${selectedFitEntry.id}` ? styles.btnCopied : styles.btnCopyTitle}
                    style={{ marginLeft: 0 }}
                    onClick={() => copyTitle(selectedFitEntry)}
                    title={`Copy the contract title: ${contractTitle(selectedFitEntry)}`}
                  >
                    {copiedKey === `title:${selectedFitEntry.id}` ? "✓ Copied" : "Copy contract title"}
                  </button>
                  {selectedFitEntry.fitting && (
                    <button
                      type="button"
                      className={copiedKey === selectedFitEntry.id ? styles.btnCopied : styles.btnCopyFit}
                      style={{ marginLeft: 0 }}
                      onClick={() => copyFitting(selectedFitEntry.id, selectedFitEntry.fitting)}
                    >
                      {copiedKey === selectedFitEntry.id ? "✓ Copied" : "Copy EFT"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.btnSm}
                    onClick={() => editFromDetail(selectedFitEntry)}
                  >
                    Edit
                  </button>
                  <button
                    className={styles.fitDetailClose}
                    onClick={() => setSelectedFitId(null)}
                    title="Close fitting detail"
                    aria-label="Close fitting detail"
                  >✕</button>
                </div>
              </div>

              <div className={styles.fitDetailTitleLine}>
                Contract title: <code>{contractTitle(selectedFitEntry)}</code>
              </div>
              {selectedFitEntry.updatedBy && (
                <div className={styles.fitDetailProvenance} title={fmtDate(selectedFitEntry.updatedAt)}>
                  Last edited by {selectedFitEntry.updatedBy}
                  {selectedFitEntry.updatedAt ? ` · ${timeAgo(selectedFitEntry.updatedAt)}` : ""}
                </div>
              )}

              {selectedFitEntry.fitting ? (
                <pre className={styles.fitEftBlock}>{selectedFitEntry.fitting}</pre>
              ) : (
                <div className={styles.fitNoData}>
                  No fitting data yet.{" "}
                  <button type="button" className={styles.linkBtn} onClick={() => editFromDetail(selectedFitEntry)}>
                    Edit this entry
                  </button>{" "}
                  to paste an EFT fitting.
                </div>
              )}
            </div>
    );
  }

  // The bulletin block shown under each doctrine heading in the library.
  function renderDoctrineNote(tag) {
    const note = doctrineNotes[tag];
    const text = note?.notes ?? "";

    // Tint the bulletin with the doctrine's own hue so it reads as part of
    // that doctrine and stands out from the dark page.
    const dc = docColor(tag);
    const noteStyle = {
      background: hexToRgba(dc.color, 0.13),
      borderColor: dc.borderColor,
      borderLeftColor: dc.color,
      boxShadow: `0 2px 14px ${hexToRgba(dc.color, 0.12)}`,
    };

    if (editingNoteTag === tag) {
      return (
        <div className={styles.docNotes} style={noteStyle}>
          <div className={styles.docNotesBar}>
            <span className={styles.docNotesLabel} style={{ color: dc.color }}>BULLETIN</span>
          </div>
          <textarea
            className={styles.fittingTextarea}
            value={noteDraft}
            rows={5}
            aria-label={`Bulletin notes for ${tag}`}
            placeholder={"Game plan, tips & tricks, doctrine notes…"}
            onChange={(e) => setNoteDraft(e.target.value)}
            autoFocus
          />
          <div className={styles.docNotesHint}>
            Markdown supported — **bold**, *italic*, `- lists`, [links](url).
          </div>
          {noteError && <div className={styles.docNotesError}>{noteError}</div>}
          <div className={styles.docNotesActions}>
            <button className={styles.btnSm} onClick={() => saveNote(tag)} disabled={noteSaving}>
              {noteSaving ? "Saving…" : "✓ Save"}
            </button>
            <button className={styles.btnSm} onClick={cancelEditNote} disabled={noteSaving}>
              Cancel
            </button>
          </div>
        </div>
      );
    }

    if (!text.trim()) {
      return (
        <button
          className={styles.docNotesAdd}
          style={{ borderColor: dc.borderColor, color: dc.color, background: hexToRgba(dc.color, 0.07) }}
          onClick={() => startEditNote(tag)}
          title={`Add bulletin notes for ${tag}`}
        >
          + bulletin note
        </button>
      );
    }

    return (
      <div className={styles.docNotes} style={noteStyle}>
        <div className={styles.docNotesBar}>
          <span className={styles.docNotesLabel} style={{ color: dc.color }}>BULLETIN</span>
          {note?.updatedBy && (
            <span className={styles.docNotesMeta}>
              {note.updatedBy}
              {note.updatedAt ? ` · ${timeAgo(new Date(note.updatedAt).getTime())}` : ""}
            </span>
          )}
          <button className={styles.docNotesEdit} onClick={() => startEditNote(tag)}>
            Edit
          </button>
        </div>
        {/* Bulletins are prose the corp writes for itself — game plan, tips,
            links — and the backend already allows 10,000 characters of it.
            MarkdownText disables raw HTML, so this adds no XSS surface. */}
        <div className={styles.docNotesBody}><MarkdownText>{text}</MarkdownText></div>
      </div>
    );
  }

  return (
    <>

      {/* A failed save used to surface only as the words "sync error" in 11px
          inside a collapsed section header, while the optimistic update had
          already made the change look applied. */}
      {doctrineSyncError && (
        <div className={styles.errBar}>
          <span>⚠ Doctrine changes could not be saved: {doctrineSyncError}</span>
          <button className={styles.btnSm} onClick={refreshDoctrine} disabled={doctrineLoading}>
            {doctrineLoading ? "Reloading…" : "↻ Reload from server"}
          </button>
        </div>
      )}

      {/* ── Fitting Library ──────────────────────────────────────────────── */}
      {doctrineLoading ? (
        <SkeletonRows rows={8} label="Loading doctrine fittings" />
      ) : doctrine.length === 0 ? (
        <div className={styles.fitLibraryEmpty}>
          No doctrines configured yet. Use <strong>Doctrine configuration</strong> below to add fittings.
        </div>
      ) : (
        <>
          {/* Doctrine filter pills + text search */}
          <div className={styles.docSearchRow}>
            <input
              type="search"
              className={styles.docSearchInput}
              aria-label="Search doctrine fittings by ship or fitting name"
              placeholder="Search ship or fitting name…"
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
            />
            <div className={styles.docGroupCtl}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => setExpandedLibGroups([...new Set(doctrine.map((e) => e.doctrine))])}
              >Expand all</button>
              <span className={styles.dim} aria-hidden="true">·</span>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => setExpandedLibGroups([])}
              >Collapse all</button>
            </div>
            <DoctrineRefreshBar
              compact
              lastRefreshed={lastRefreshed}
              nextRefreshAt={nextRefreshAt}
              loading={loading}
              onRefresh={fetchContracts}
            />
          </div>
          <div className={styles.docFilterBar} role="group" aria-label="Filter by doctrine">
            <span className={styles.docFilterLabel}>DOCTRINE</span>
            <button
              className={`${styles.docFilterPill} ${!docFilter ? styles.docFilterPillActive : ""}`}
              aria-pressed={!docFilter}
              onClick={() => { setDocFilter(null); setSelectedFitId(null); }}
            >All</button>
            {[...new Set(doctrine.map((e) => e.doctrine))].sort().map((tag) => (
              <button
                key={tag}
                className={`${styles.docFilterPill} ${docFilter === tag ? styles.docFilterPillActive : ""}`}
                aria-pressed={docFilter === tag}
                style={docFilter === tag ? docColor(tag) : undefined}
                onClick={() => { setDocFilter(docFilter === tag ? null : tag); setSelectedFitId(null); }}
              >{tag}</button>
            ))}
          </div>

          {/* Fitting card grid — grouped by doctrine ticker */}
          <div className={styles.fitCardGroups}>
            {(() => {
              const q = docSearch.trim().toLowerCase();
              const visible = sortedDoctrine.filter((e) => {
                if (docFilter && e.doctrine !== docFilter) return false;
                if (!q) return true;
                const ship = (parseEftHeader(e.fitting)?.ship ?? "").toLowerCase();
                return e.name.toLowerCase().includes(q) || ship.includes(q);
              });
              if (visible.length === 0) {
                return (
                  <div className={styles.fitLibraryEmpty}>
                    No fittings match the current filter or search.
                  </div>
                );
              }
              const groups = new Map();
              for (const entry of visible) {
                if (!groups.has(entry.doctrine)) groups.set(entry.doctrine, []);
                groups.get(entry.doctrine).push(entry);
              }
              return [...groups.entries()].map(([tag, entries]) => {
                // Force-expand when filtering/searching so results stay visible.
                const expanded = expandedLibSet.has(tag) || docFilter === tag || q.length > 0;
                const needRestock = entries.reduce((n, e) => {
                  const s = statusByEntryId.get(e.id);
                  return n + (s && (s.status === "low" || s.status === "needed") ? 1 : 0);
                }, 0);
                return (
                <div key={tag} className={styles.fitCardGroup}>
                  <button
                    type="button"
                    className={styles.fitCardGroupHeader}
                    style={{ borderColor: docColor(tag).borderColor }}
                    onClick={() => toggleLibGroup(tag)}
                    aria-expanded={expanded}
                  >
                    <span className={styles.libCaret} aria-hidden="true">{expanded ? "▾" : "▸"}</span>
                    <span className={styles.docTag} style={docColor(tag)}>{tag}</span>
                    <span className={styles.fitCardGroupCount}>
                      {entries.length} {entries.length === 1 ? "fit" : "fits"}
                    </span>
                    {needRestock > 0 && (
                      <span className={styles.fitCardGroupAlert}>
                        {needRestock} need restock
                      </span>
                    )}
                  </button>
                  {renderDoctrineNote(tag)}
                  {expanded && (
                  <div className={styles.fitCardGrid}>
                    {entries.map((entry) => {
                      const header = parseEftHeader(entry.fitting);
                      const isSelected = selectedFitId === entry.id;
                      const referenceOnly = !(entry.target > 0);
                      const stockRow = statusByEntryId.get(entry.id);
                      const select = () => setSelectedFitId(isSelected ? null : entry.id);
                      return (
                        // The card was a div[role=button] wrapping a real
                        // <button> (COPY EFT) — invalid ARIA, and the keydown
                        // guard `e.target === e.currentTarget` meant Space and
                        // Enter did nothing whenever focus was inside. Now the
                        // card is a plain container and the fit *title* is the
                        // button that opens the detail, so COPY EFT is an
                        // ordinary sibling needing no stopPropagation.
                        <div
                          key={entry.id}
                          className={`${styles.fitCard} ${isSelected ? styles.fitCardSelected : ""}`}
                        >
                          <div className={styles.fitCardTop}>
                            <span className={styles.docTag} style={docColor(entry.doctrine)}>{entry.doctrine}</span>
                            {!entry.fitting ? (
                              <span className={styles.fitCardNoEft}>no fit</span>
                            ) : (() => {
                              const priceKey = `${entry.doctrine}|${entry.name}`;
                              const price = suggestedPrices[priceKey];
                              if (price != null) {
                                return (
                                  <span className={styles.fitCardPrice} title={`Estimated fit cost — Jita sell +${markupPct(markup)}%`}>
                                    ≈ {fmt(price)}
                                  </span>
                                );
                              }
                              return (
                                <span className={styles.fitCardPriceDim}>
                                  {pricingInFlight.has(priceKey) ? "pricing…" : "≈ —"}
                                </span>
                              );
                            })()}
                          </div>
                          <button
                            type="button"
                            className={styles.fitCardOpen}
                            aria-expanded={isSelected}
                            aria-label={`${isSelected ? "Hide" : "Show"} fitting ${entry.doctrine} - ${entry.name}`}
                            onClick={select}
                          >
                            <span className={styles.fitCardShip}>
                              {header?.ship ?? <span className={styles.dim}>—</span>}
                            </span>
                            <span className={styles.fitCardName}>{entry.name}</span>
                          </button>
                          <div className={styles.fitCardMeta}>
                            {referenceOnly ? (
                              <span className={styles.fitCardReference}>
                                Reference
                                <InfoTip label="What does reference mean?">
                                  Kept in the library for pilots to fly, but not tracked for stock: no target, no restock alerts.
                                </InfoTip>
                              </span>
                            ) : stockRow?.status === "in_stock" ? (
                              <span className={styles.pillGreen}>In Stock {stockRow.currentStock}/{stockRow.target}</span>
                            ) : stockRow?.status === "low" ? (
                              <span className={styles.pillWarn}>Low {stockRow.currentStock}/{stockRow.target}</span>
                            ) : stockRow?.status === "needed" ? (
                              <span className={styles.pillRed}>Restock {stockRow.currentStock}/{stockRow.target}</span>
                            ) : (
                              <span className={styles.dim}>stock unknown</span>
                            )}
                          </div>
                          <div className={styles.fitCardActions}>
                            <button
                              type="button"
                              className={copiedKey === `title:${entry.id}` ? styles.btnCopied : styles.btnCopyTitle}
                              onClick={() => copyTitle(entry)}
                              title={`Copy the contract title: ${contractTitle(entry)}`}
                              aria-label={`Copy contract title ${contractTitle(entry)}`}
                            >
                              {copiedKey === `title:${entry.id}` ? "✓ Copied" : "Copy title"}
                            </button>
                            {entry.fitting && (
                              <button
                                type="button"
                                className={copiedKey === entry.id ? styles.btnCopied : styles.btnCopyFit}
                                onClick={() => copyFitting(entry.id, entry.fitting)}
                                title="Copy EFT fitting to clipboard"
                              >
                                {copiedKey === entry.id ? "✓ Copied" : "Copy EFT"}
                              </button>
                            )}
                          </div>
                          {/* Who last touched this fit, and when. The API has
                              always returned both; the bulletin note showed its
                              own provenance while the fitting — the thing people
                              check before undocking — showed none. */}
                          {entry.updatedBy && (
                            <div className={styles.fitCardProvenance} title={fmtDate(entry.updatedAt)}>
                              edited by {entry.updatedBy}
                              {entry.updatedAt ? ` · ${timeAgo(entry.updatedAt)}` : ""}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  )}
                  {/* Opens under the cards it belongs to, not under the library. */}
                  {selectedFitEntry?.doctrine === tag && renderFitDetail()}
                </div>
                );
              });
            })()}
          </div>

        </>
      )}

      {/* ── Manage & history — secondary tooling, set apart from the library ─ */}
      <div className={styles.manageSection}>
      <div className={styles.manageSectionHeader}>Manage &amp; history</div>

      {/* ── Doctrine config ──────────────────────────────────────────────── */}
      <div className={styles.collapsible}>
        {/* The refresh button sits beside the toggle, not inside it: a button
            nested in a button is invalid HTML and a click on it also toggled. */}
        <div className={styles.collapseHeaderRow}>
        <button className={styles.collapseToggle} aria-expanded={showConfig} onClick={() => setShowConfig((v) => !v)}>
          <span className={styles.caret}>{showConfig ? "▾" : "▸"}</span>
          Doctrine configuration
          <span className={styles.configCount}>{doctrine.length} {doctrine.length === 1 ? "entry" : "entries"}</span>
        </button>
          <span className={`${styles.configCount} ${styles.collapseHeaderAside}`}>
            {doctrineLoading ? "loading…"
              : doctrineSyncing ? "syncing…"
              : doctrineSyncError ? <span style={{ color: "var(--danger)" }}>sync error</span>
              : doctrineLastSync ? <>shared with corp · synced {timeAgo(doctrineLastSync)}</>
              : "shared with corp"}
            <button
              type="button"
              onClick={refreshDoctrine}
              className={styles.refreshSm}
              title="Refresh doctrine list from the server"
              aria-label="Refresh doctrine list from the server"
            >↻</button>
          </span>
        </div>
        {showConfig && (
          <div className={styles.configPanel}>
            {doctrine.length > 0 && (
              <div className={styles.tableScroll}>
              <table className={styles.configTable}>
                <thead>
                  <tr>
                    <th style={{ width: 28 }}>
                      <input
                        type="checkbox"
                        checked={selectedIds.size > 0 && selectedIds.size === doctrine.length}
                        onChange={(e) => {
                          if (e.target.checked) selectAllVisible();
                          else setSelectedIds(new Set());
                        }}
                        title="Select all"
                        aria-label="Select all doctrine entries"
                      />
                    </th>
                    <th>Doctrine</th>
                    <th>Fitting Name</th>
                    <th>Contract Title Pattern</th>
                    <th>Keep on hand</th>
                    <th>Ship Fitting</th>
                    <th></th>
                  </tr>
                </thead>
                {configGroups.map((g) => (
                  <tbody key={g.tag}>
                    <tr className={styles.configGroupHeader}>
                      <td colSpan={7}>
                        <button
                          className={styles.groupToggle}
                          aria-expanded={!collapsedConfigSet.has(g.tag)}
                          onClick={() => toggleConfigGroup(g.tag)}
                        >
                          <span className={styles.caret}>
                            {collapsedConfigSet.has(g.tag) ? "▸" : "▾"}
                          </span>
                          <span className={styles.docTag} style={docColor(g.tag)}>{g.tag}</span>
                          <span className={styles.groupSummary}>
                            {g.entries.length} {g.entries.length === 1 ? "entry" : "entries"}
                          </span>
                        </button>
                      </td>
                    </tr>
                    {!collapsedConfigSet.has(g.tag) && g.entries.map((entry) => (
                      editingId === entry.id ? (
                        <React.Fragment key={entry.id}>
                          <tr className={styles.editRow} id={`doctrine-edit-${entry.id}`}>
                            <td></td>
                            <td>
                              <input
                                className={styles.addInput}
                                value={editDraft.doctrine}
                                aria-label="Doctrine tag"
                                onChange={(e) => { setEditError(null); setEditDraft((d) => ({ ...d, doctrine: e.target.value.toUpperCase() })); }}
                                style={{ width: 90 }}
                              />
                            </td>
                            <td>
                              <input
                                className={styles.addInput}
                                value={editDraft.name}
                                aria-label="Fitting name"
                                onChange={(e) => { setEditError(null); setEditDraft((d) => ({ ...d, name: e.target.value })); }}
                                style={{ width: "100%" }}
                              />
                            </td>
                            <td className={styles.patternCell}>
                              <code>{editDraft.doctrine} - {editDraft.name}</code>
                            </td>
                            <td>
                              <label className={styles.keepLabel} title="Keep on hand — track this fit in Stock Status">
                                <input
                                  type="checkbox"
                                  checked={Number(editDraft.target) > 0}
                                  onChange={(e) => setEditDraft((d) => ({
                                    ...d,
                                    target: e.target.checked ? String(Math.max(1, parseInt(d.target, 10) || 0)) : "0",
                                  }))}
                                />
                                {Number(editDraft.target) > 0 ? (
                                  <input
                                    type="number"
                                    className={styles.targetInput}
                                    value={editDraft.target}
                                    min="1"
                                    onChange={(e) => setEditDraft((d) => ({ ...d, target: e.target.value }))}
                                  />
                                ) : (
                                  <span className={styles.keepRef}>reference</span>
                                )}
                              </label>
                            </td>
                            <td></td>
                            <td className={styles.editActions}>
                              {(() => {
                                // A rename changes the title contracts must
                                // carry. Live contracts can't be retitled in
                                // game, so they'd silently drop out of stock —
                                // make the save say so first.
                                const { renamed, stranded } = renameImpact(entry, editDraft);
                                return renamed && stranded !== 0 ? (
                                  <ConfirmButton
                                    className={styles.btnSm}
                                    confirmLabel={stranded == null
                                      ? "Save new title?"
                                      : `Save, ${stranded} contract${stranded === 1 ? "" : "s"} stop matching?`}
                                    onConfirm={() => saveEdit(entry.id)}
                                  >
                                    ✓ Save
                                  </ConfirmButton>
                                ) : (
                                  <button className={styles.btnSm} onClick={() => saveEdit(entry.id)}>✓ Save</button>
                                );
                              })()}
                              <button className={styles.btnSm} onClick={cancelEdit}>Cancel</button>
                              {/* Deleting lives here, in the editor, behind a
                                  second click: it removes the fit for the
                                  whole corp. */}
                              <ConfirmButton
                                className={styles.btnDanger}
                                title={`Delete ${entry.doctrine} - ${entry.name}`}
                                aria-label={`Delete doctrine entry ${entry.doctrine} - ${entry.name}`}
                                confirmLabel="Delete for everyone?"
                                onConfirm={() => removeEntry(entry.id)}
                              >
                                Delete
                              </ConfirmButton>
                            </td>
                          </tr>
                          {(() => {
                            const { renamed, stranded } = renameImpact(entry, editDraft);
                            if (!editError && !renamed) return null;
                            return (
                              <tr className={styles.editNoticeRow}>
                                <td colSpan={7}>
                                  {editError ? (
                                    <div className={styles.editError} role="alert">⚠ {editError}</div>
                                  ) : (
                                    <div className={styles.editWarn}>
                                      ⚠ This changes the contract title from <code>{contractTitle(entry)}</code> to{" "}
                                      <code>{contractTitle(editDraft)}</code>.{" "}
                                      {stranded == null
                                        ? "Any contracts listed under the old title will stop matching this fit until relisted (contract data here isn't current, so the count is unknown)."
                                        : stranded > 0
                                          ? `${stranded} live contract${stranded === 1 ? "" : "s"} still use${stranded === 1 ? "s" : ""} the old title and will stop matching this fit until relisted.`
                                          : `No live contracts use the old title (contracts updated ${timeAgo(lastRefreshed)}).`}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })()}
                          <tr className={styles.fittingRow}>
                            <td colSpan={7} className={styles.fittingCell}>
                              <div className={styles.fittingEditor}>
                                <div className={styles.fittingLabel}>Ship Fitting (EFT format — paste from in-game fitting tool)</div>
                                <textarea
                                  className={styles.fittingTextarea}
                                  value={editDraft.fitting}
                                  placeholder={"[Ship Name, Fit Name]\n\nHigh slot 1\nHigh slot 2\n..."}
                                  rows={8}
                                  onChange={(e) => setEditDraft((d) => ({ ...d, fitting: e.target.value }))}
                                />
                              </div>
                            </td>
                          </tr>
                        </React.Fragment>
                      ) : (
                        <React.Fragment key={entry.id}>
                          <tr>
                            <td>
                              <input
                                type="checkbox"
                                checked={selectedIds.has(entry.id)}
                                onChange={() => toggleSelected(entry.id)}
                              />
                            </td>
                            <td><span className={styles.docTag} style={docColor(entry.doctrine)}>{entry.doctrine}</span></td>
                            <td>{entry.name}</td>
                            <td className={styles.patternCell}>
                              <code>{contractTitle(entry)}</code>
                              <button
                                type="button"
                                className={copiedKey === `title:${entry.id}` ? styles.btnCopied : styles.btnCopyTitle}
                                onClick={() => copyTitle(entry)}
                                aria-label={`Copy contract title ${contractTitle(entry)}`}
                              >
                                {copiedKey === `title:${entry.id}` ? "✓ Copied" : "Copy"}
                              </button>
                            </td>
                            <td>
                              <label className={styles.keepLabel} title="Keep on hand — track this fit in Stock Status">
                                <input
                                  type="checkbox"
                                  checked={entry.target > 0}
                                  onChange={(e) => setKeepOnHand(entry.id, e.target.checked)}
                                />
                                {entry.target > 0 ? (
                                  <input
                                    type="number"
                                    className={styles.targetInput}
                                    value={entry.target}
                                    min="1"
                                    onChange={(e) => updateTarget(entry.id, e.target.value)}
                                  />
                                ) : (
                                  <span className={styles.keepRef}>reference</span>
                                )}
                              </label>
                            </td>
                            <td>
                              {entry.fitting ? (
                                <button
                                  className={styles.fittingToggle}
                                  aria-expanded={expandedFittings.has(entry.id)}
                                  onClick={() => toggleFittingExpand(entry.id)}
                                >
                                  <span className={styles.caret}>{expandedFittings.has(entry.id) ? "▾" : "▸"}</span>
                                  {" Fitting"}
                                </button>
                              ) : (
                                <span className={styles.dim}>—</span>
                              )}
                            </td>
                            <td className={styles.editActions}>
                              <button className={styles.btnSm} onClick={() => startEdit(entry)}>Edit</button>
                            </td>
                          </tr>
                          {expandedFittings.has(entry.id) && entry.fitting && (() => {
                            const header = parseEftHeader(entry.fitting);
                            const items = parseEftFitting(entry.fitting).filter(
                              (it) => !header || it.name !== header.ship
                            );
                            return (
                              <tr className={styles.fittingDropRow}>
                                <td colSpan={7} className={styles.fittingDropCell}>
                                  <div className={styles.fittingPreview}>
                                    {header && (
                                      <div className={styles.fittingPreviewHeader}>
                                        <span className={styles.fittingPreviewShip}>{header.ship}</span>
                                        {header.fitName && (
                                          <span className={styles.fittingPreviewFitName}>{header.fitName}</span>
                                        )}
                                      </div>
                                    )}
                                    <div className={styles.fittingPreviewItems}>
                                      {items.map((item, i) => (
                                        <span key={i} className={styles.fittingPreviewItem}>
                                          {item.qty > 1 && <span className={styles.fittingPreviewQty}>{item.qty}×</span>}
                                          {item.name}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            );
                          })()}
                        </React.Fragment>
                      )
                    ))}
                  </tbody>
                ))}
              </table>
              </div>
            )}
            {selectedIds.size > 0 && (
              <div className={styles.bulkBar}>
                <span className={styles.bulkLabel}>{selectedIds.size} selected</span>
                <ConfirmButton
                  className={styles.btnDanger}
                  onConfirm={bulkDelete}
                  confirmLabel={`Delete ${selectedIds.size} entries?`}
                  title="Deleted entries can be restored from Recent Changes"
                >
                  🗑 Delete {selectedIds.size}
                </ConfirmButton>
                <div className={styles.bulkTargetBlock}>
                  <input
                    type="number"
                    className={styles.targetInput}
                    placeholder="N"
                    value={bulkTargetDraft}
                    min="0"
                    onChange={(e) => setBulkTargetDraft(e.target.value)}
                    style={{ width: 60 }}
                  />
                  <button
                    className={styles.btnSm}
                    onClick={bulkSetTarget}
                    disabled={bulkTargetDraft === ""}
                  >
                    Set target
                  </button>
                </div>
                <button className={styles.btnSm} onClick={() => setSelectedIds(new Set())}>
                  Deselect all
                </button>
              </div>
            )}
            {/* EFT-paste-first add flow — paste a fit, the ship & name are
                detected from the EFT header; the name stays editable. */}
            <div className={styles.addPanel}>
              <div className={styles.addPanelTitle}>Add a fitting</div>
              <textarea
                className={styles.fittingTextarea}
                value={newFitting}
                placeholder={"Paste an EFT fitting here — ship & name are detected automatically\n\n[Ship Name, Fit Name]\nHigh slot 1\n..."}
                rows={5}
                onChange={(e) => setNewFitting(e.target.value)}
              />
              {(() => {
                const h = parseEftHeader(newFitting);
                if (h) {
                  return (
                    <div className={styles.addDetected}>
                      detected: <strong>{h.ship}</strong>
                      {h.fitName ? <> — {h.fitName}</> : null}
                    </div>
                  );
                }
                if (newFitting.trim()) {
                  return (
                    <div className={styles.addDetectedDim}>
                      no valid EFT header found — enter a fitting name manually below
                    </div>
                  );
                }
                return (
                  <div className={styles.addDetectedDim}>
                    optional — leave blank for a reference-only entry, or type a name below
                  </div>
                );
              })()}
              <datalist id="doctrine-tags">
                {[...new Set(doctrine.map((e) => e.doctrine))].sort().map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <div className={styles.addRow}>
                <input
                  className={`${styles.addInput} ${styles.addInputTag}`}
                  placeholder="DOCTRINE"
                  aria-label="Doctrine tag"
                  list="doctrine-tags"
                  value={newDoc}
                  onChange={(e) => { setAddError(null); setNewDoc(e.target.value.toUpperCase()); }}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.nextElementSibling?.focus(); }}
                />
                <input
                  className={`${styles.addInput} ${styles.addInputName}`}
                  placeholder="Fitting name"
                  aria-label="Fitting name"
                  value={newName}
                  onChange={(e) => { setAddError(null); setNewName(e.target.value); setNewNameTouched(true); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && newDoc.trim() && newName.trim()) addEntry(); }}
                />
                <label className={styles.keepLabel} title="Keep on hand — track this fit in Stock Status">
                  <input
                    type="checkbox"
                    checked={newKeepOnHand}
                    onChange={(e) => setNewKeepOnHand(e.target.checked)}
                  />
                  Keep on hand
                </label>
                {newKeepOnHand && (
                  <input
                    type="number"
                    className={styles.targetInput}
                    placeholder="Target"
                    value={newTarget}
                    min="1"
                    onChange={(e) => setNewTarget(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && newDoc.trim() && newName.trim()) addEntry(); }}
                    style={{ width: 72 }}
                  />
                )}
                <button
                  className={styles.btn}
                  onClick={addEntry}
                  disabled={!newDoc.trim() || !newName.trim()}
                >
                  + Add
                </button>
              </div>
              {(newDoc.trim() || newName.trim()) && (
                <div className={addError ? styles.editError : styles.addDetectedDim} role={addError ? "alert" : undefined}>
                  {addError
                    ? <>⚠ {addError}</>
                    : <>Contract title: <code>{contractTitle({ doctrine: newDoc, name: newName })}</code></>}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Contract Naming Guide ────────────────────────────────────────── */}
      <div className={styles.collapsible}>
        <button className={styles.collapseToggle} aria-expanded={showGuide} onClick={() => setShowGuide((v) => !v)}>
          <span className={styles.caret}>{showGuide ? "▾" : "▸"}</span>
          Contract naming guide
        </button>
        {showGuide && (
          <div className={styles.guide}>
            <p>
              Contracts are matched by their <strong>title</strong> using the pattern below.
              Capitalization, extra spaces and the style of dash don't matter, but the words
              must be the same as the fit's configured name. The easiest way to get it right is the{" "}
              <strong>Copy title</strong> button on each fit.
            </p>
            <pre className={styles.guidePattern}>DOCTRINE - Fitting Name</pre>
            <table className={styles.guideTable}>
              <thead>
                <tr><th>Doctrine tag</th><th>Fitting name</th><th>Required contract title</th></tr>
              </thead>
              {/* Examples come from the corp's own library where it has one, so
                  the required title is copy-pasteable rather than illustrative.
                  The invented rows only show for a corp with no doctrines yet. */}
              <tbody>
                {guideExamples.map((e) => (
                  <tr key={`${e.doctrine}|${e.name}`}>
                    <td>{e.doctrine}</td>
                    <td>{e.name}</td>
                    <td><code>{e.doctrine} - {e.name}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className={styles.guideRules}>
              <li>Contract type must be <strong>Item Exchange</strong></li>
              <li>Contract status must be <strong>Outstanding</strong></li>
              <li>Availability must be <strong>My Corporation</strong></li>
              <li>Nothing else in the title: no prices, notes or extra words</li>
            </ul>
          </div>
        )}
      </div>

      {/* ── Recent Changes ──────────────────────────────────────────────── */}
      <div className={styles.collapsible}>
        <button className={styles.collapseToggle} aria-expanded={showChangeLog} onClick={() => setShowChangeLog((v) => !v)}>
          <span className={styles.caret}>{showChangeLog ? "▾" : "▸"}</span>
          Recent changes
          <span className={styles.configCount}>
            {changeLog.length} {changeLog.length === 1 ? "entry" : "entries"}
            {/* The endpoint caps the log at 100 rows; without this a truncated
                log reads as a complete one. */}
            {changeLog.length >= CHANGELOG_LIMIT && " (latest 100)"}
          </span>
        </button>
        {showChangeLog && (
          <div className={styles.deletionLogPanel}>
            {changeLog.length === 0 ? (
              <div className={styles.allContractsEmpty}>No changes recorded yet.</div>
            ) : (
                <table className={styles.allContractsTable}>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>By</th>
                      <th>Action</th>
                      <th>Doctrine</th>
                      <th>Fitting</th>
                      <th>Changes</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {changeLog.map((entry) => {
                      const eftToMap = (text) => {
                        if (!text) return new Map();
                        const m = new Map();
                        for (const { name, qty } of parseEftFitting(text)) m.set(name, (m.get(name) ?? 0) + qty);
                        return m;
                      };
                      return (
                        <tr key={entry.logId}>
                          <td className={styles.logTime}>{timeAgo(entry.at)}</td>
                          <td className={styles.logBy}>{entry.by}</td>
                          <td>
                            <span className={`${styles.changeTypeBadge} ${styles["changeType_" + entry.type]}`}>
                              {entry.type.toUpperCase()}
                            </span>
                          </td>
                          <td><span className={styles.docTag} style={docColor(entry.doctrine)}>{entry.doctrine}</span></td>
                          <td>{entry.name}</td>
                          <td className={styles.changesCell}>
                            {entry.type !== "edited" ? (
                              <span className={styles.dim}>
                                target {entry.target}
                                {/* The log row carries the whole EFT and only
                                    said "fit ✓" — so a deleted fit's fitting was
                                    unreachable even though RESTORE depends on it
                                    being there. */}
                                {entry.fitting && (
                                  <>
                                    {" · "}
                                    <button
                                      className={copiedKey === entry.logId ? styles.btnCopied : styles.btnCopyFit}
                                      style={{ marginLeft: 0 }}
                                      onClick={() => copyFitting(entry.logId, entry.fitting)}
                                      title="Copy this version's EFT fitting to clipboard"
                                    >
                                      {copiedKey === entry.logId ? "✓ Copied" : "Copy EFT"}
                                    </button>
                                  </>
                                )}
                              </span>
                            ) : (
                              (entry.changes ?? []).map((c, i) => {
                                if (c.field === "fitting") {
                                  const oldMap = eftToMap(c.from);
                                  const newMap = eftToMap(c.to);
                                  const added = [], removed = [];
                                  for (const [name, qty] of newMap) {
                                    const diff = qty - (oldMap.get(name) ?? 0);
                                    if (diff > 0) added.push(`${name} ×${diff}`);
                                  }
                                  for (const [name, qty] of oldMap) {
                                    const after = newMap.get(name) ?? 0;
                                    if (qty > after) removed.push(`${name} ×${qty - after}`);
                                  }
                                  if (added.length === 0 && removed.length === 0) {
                                    return <div key={i} className={styles.dim}>fitting updated</div>;
                                  }
                                  return (
                                    <div key={i} className={styles.fittingDiff}>
                                      {added.map((s, j) => <span key={"a" + j} className={styles.diffAdded}>+{s}</span>)}
                                      {removed.map((s, j) => <span key={"r" + j} className={styles.diffRemoved}>−{s}</span>)}
                                    </div>
                                  );
                                }
                                return (
                                  <div key={i} className={styles.changeField}>
                                    <span className={styles.changeFieldName}>{c.field}</span>
                                    <span className={styles.dim}>{String(c.from ?? "—")} → {String(c.to ?? "—")}</span>
                                  </div>
                                );
                              })
                            )}
                          </td>
                          <td>
                            {entry.type === "deleted" && (
                              <button className={styles.btnSm} onClick={() => restoreEntry(entry)}>
                                ↩ Restore
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
            )}
          </div>
        )}
      </div>
      </div>{/* end .manageSection */}

    </>
  );
}
