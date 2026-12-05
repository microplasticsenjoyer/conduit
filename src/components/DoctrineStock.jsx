import React, { useState } from "react";
import styles from "./Inventory.module.css";
import { fmtIsk as fmt, timeAgo as timeAgoBase } from "../lib/format.js";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import InfoTip from "./InfoTip.jsx";
import DoctrineRefreshBar from "./DoctrineRefreshBar.jsx";
import {
  docColor, burnLabel, markupPct, contractTitle,
} from "./doctrineLogic.js";

const timeAgo = (ts) => timeAgoBase(ts) ?? "—";
const PRICE_STALE_MS = 30 * 60 * 1000;
const BURN_RATE_DAYS = 30;

// The Stock Status sub-tab: live corp contracts against each fit's target.
export default function DoctrineStock({ d }) {
  const {
    allContractGroups, burnRateByKey, characterNames, collapsedSet, commitMarkup, contracts, copiedKey, copiedPingKey, copyFitting, copyIncompletePing, copyTitle, doctrine, doctrineLoading, expandedStockRows, exportRestockCsv, exportRestockList, fetchContracts, fetchError, filterQ, filterStatuses, filteredRows, groupedRows, kpi, lastRefreshed, loading, markup, markupDraft, nextRefreshAt, onSubChange, pricesComputedAt, pricingInFlight, refreshAllPrices, refreshPrice, resolvingTypes, restockCopied, restockCost, restockableCount, rows, setFilterQ, setFilterStatuses, setMarkupDraft, setShowAllContracts, setShowStatusTable, showAllContracts, showStatusTable, sortCol, sortDir, suggestedPrices, toggleFilterStatus, toggleGroup, toggleSort, toggleStockRowExpand, typeLookupDown,
  } = d;

  // The corp-wide markup sits behind a Pricing button instead of among the
  // filters, where it was one stray keystroke from changing every member's
  // suggested price.
  const [showPricing, setShowPricing] = useState(false);

  function renderStatusRow(row) {
    const stamp = pricesComputedAt[row.key];
    const isStale = stamp != null && Date.now() - stamp > PRICE_STALE_MS;
    const incompleteCount = row.incompleteContracts?.length ?? 0;
    const expanded = expandedStockRows.has(row.id);
    const canExpand = incompleteCount > 0 || row.unresolvedCount > 0;
    const burn = burnRateByKey.get(row.key);
    const burnInfo = burnLabel(burn, row.currentStock);
    return (
      <React.Fragment key={row.id}>
      <tr data-status={row.status}>
        <td><span className={styles.docTag} style={docColor(row.doctrine)}>{row.doctrine}</span></td>
        <td>
          <span className={styles.fittingName}>{row.name}</span>
          <button
            type="button"
            className={copiedKey === `title:${row.id}` ? styles.btnCopied : styles.btnCopyTitle}
            onClick={() => copyTitle(row)}
            title={`Copy the contract title: ${contractTitle(row)}`}
            aria-label={`Copy contract title ${contractTitle(row)}`}
          >
            {copiedKey === `title:${row.id}` ? "✓ Copied" : "Copy title"}
          </button>
          {row.fitting && (
            <button
              type="button"
              className={copiedKey === row.key ? styles.btnCopied : styles.btnCopyFit}
              onClick={() => copyFitting(row.key, row.fitting)}
              title="Copy EFT fitting to clipboard"
            >
              {copiedKey === row.key ? "✓ Copied" : "Copy fit"}
            </button>
          )}
        </td>
        <td className={styles.num}>
          {contracts == null ? (
            <span className={styles.dim}>—</span>
          ) : (
            <div className={styles.stockCell}>
              <span className={
                row.status === "needed" ? styles.stockRed :
                row.status === "low"    ? styles.stockWarn :
                                          styles.stockGreen
              }>
                {row.currentStock}
              </span>
              {/* Everything qualifying the count sits in its own row beneath
                  it, so the count itself keeps the column's centre line no
                  matter how wide the badges get. */}
              <div className={styles.stockMeta}>
                {incompleteCount > 0 && (
                  <button
                    type="button"
                    className={styles.incompleteBadge}
                    onClick={() => toggleStockRowExpand(row.id)}
                    title="Show which contracts are missing items"
                  >
                    ⚠ {incompleteCount} incomplete
                  </button>
                )}
                {incompleteCount === 0 && row.unresolvedCount > 0 && (
                  <button
                    type="button"
                    className={styles.unresolvedBadge}
                    onClick={() => toggleStockRowExpand(row.id)}
                    title="Some fitting items couldn't be resolved to an EVE type"
                  >
                    ⚠ {row.unresolvedCount} unresolved
                  </button>
                )}
                {row.validationPending && incompleteCount === 0 && (
                  <span className={styles.validationPending} title="Fetching contract items…">…</span>
                )}
                {!row.validationAvailable && row.fitting && (
                  <span className={styles.validationUnavailable}>
                    no validation
                    <InfoTip label="What does no validation mean?">
                      The fit's items aren't resolved yet, so contracts are counted by title alone and not checked for missing modules.
                    </InfoTip>
                  </span>
                )}
                {burnInfo && (
                  <span className={burnInfo.urgent ? styles.burnUrgent : styles.burn}>
                    {burnInfo.label}
                    <InfoTip label="How is this worked out?">
                      Sold {burn.sold} in the last {BURN_RATE_DAYS} days. At that pace, this is how long the current stock lasts.
                    </InfoTip>
                  </span>
                )}
              </div>
            </div>
          )}
        </td>
        <td className={styles.num}>{row.target}</td>
        <td className={styles.num}>
          {row.avgListed == null ? (
            <span className={styles.dim}>—</span>
          ) : (() => {
            const sp = suggestedPrices[row.key];
            const spiked = sp != null && row.avgListed > sp * 1.5;
            return (
              <span style={spiked ? { color: "var(--danger)" } : undefined}>
                {spiked && "⚠ "}
                {fmt(row.avgListed)}
                {spiked && (
                  <InfoTip label="Why is this flagged?">
                    Listed 50% or more above the suggested price. Either the contracts are overpriced or the market has spiked.
                  </InfoTip>
                )}
              </span>
            );
          })()}
        </td>
        <td className={styles.num}>
          {suggestedPrices[row.key] != null ? (
            <div className={styles.priceCell}>
              <span>{fmt(suggestedPrices[row.key])}</span>
              <button
                className={styles.priceRefresh}
                onClick={() => refreshPrice(row.key)}
                title="Recalculate this price"
                aria-label="Recalculate the suggested price for this fitting"
              >↻</button>
              {stamp != null && (
                <span className={isStale ? styles.priceStale : styles.priceStamp}>
                  {timeAgo(stamp)}
                </span>
              )}
            </div>
          ) : pricingInFlight.has(row.key) ? (
            <span className={styles.dim}>calculating…</span>
          ) : (
            <span className={styles.dim}>—</span>
          )}
        </td>
        <td>
          {row.status === "in_stock" && <span className={styles.pillGreen}>In stock</span>}
          {row.status === "low"      && <span className={styles.pillWarn}>Low stock</span>}
          {row.status === "needed"   && <span className={styles.pillRed}>Restock needed</span>}
          {row.status == null        && <span className={styles.dim}>—</span>}
        </td>
      </tr>
      {expanded && canExpand && (
        <tr className={styles.incompleteDetailRow}>
          <td colSpan={7}>
            <div className={styles.incompleteDetail}>
              {row.unresolvedCount > 0 && (
                <div className={styles.incompleteWarn}>
                  ⚠ {row.unresolvedCount} fitting item{row.unresolvedCount === 1 ? "" : "s"} could not be resolved to an EVE type — those items are not checked against contracts.{" "}
                  {typeLookupDown
                    ? "EVE's item lookup (ESI) is currently unavailable, so this is most likely temporary — it will retry on the next refresh."
                    : "Fix typos in the EFT to enable full validation."}
                </div>
              )}
              {incompleteCount > 0 && (
                <>
                  <div className={styles.incompleteHeader}>
                    Incomplete contracts ({incompleteCount}) — contain extra items but are missing required fitting items:
                  </div>
                  {row.incompleteContracts.map(({ contract, missing }) => {
                    const issuer = contract.issuer_id ? characterNames[contract.issuer_id] : null;
                    const pingKey = `${row.id}:${contract.contract_id}`;
                    return (
                      <div key={contract.contract_id} className={styles.incompleteContract}>
                        <div className={styles.incompleteContractTitle}>
                          <span className={styles.incompleteContractName}>{contract.title || "(no title)"}</span>
                          <span className={styles.incompleteContractId}>#{contract.contract_id}</span>
                          {issuer ? (
                            <span className={styles.incompleteIssuer}>by <strong>{issuer}</strong></span>
                          ) : contract.issuer_id ? (
                            <span className={styles.incompleteIssuer}>by #{contract.issuer_id}</span>
                          ) : null}
                          <button
                            type="button"
                            className={copiedPingKey === pingKey ? styles.btnCopied : styles.btnPing}
                            onClick={() => copyIncompletePing(row, contract, missing)}
                            title="Copy a Discord-ready ping with issuer + missing items"
                          >
                            {copiedPingKey === pingKey ? "✓ Copied" : "📋 Copy ping"}
                          </button>
                        </div>
                        <ul className={styles.missingList}>
                          {missing.map((m) => (
                            <li key={m.type_id}>
                              <span className={styles.missingName}>{m.name}</span>
                              <span className={styles.missingQty}>
                                need {m.need}, have {m.have}
                                <span className={styles.missingShortfall}> (short {m.need - m.have})</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </td>
        </tr>
      )}
      </React.Fragment>
    );
  }

  function sortIndicator(col) {
    if (sortCol !== col) return <span className={styles.sortNeutral}>⇅</span>;
    return <span className={styles.sortActive}>{sortDir === "asc" ? "▲" : "▼"}</span>;
  }

  return (
    <>

      {/* Top bar */}
      <DoctrineRefreshBar
        lastRefreshed={lastRefreshed}
        nextRefreshAt={nextRefreshAt}
        loading={loading}
        onRefresh={fetchContracts}
        extra={resolvingTypes && <span className={styles.dim}> · resolving item types…</span>}
      />

      {fetchError && (
        <div className={styles.errBar}>
          <span>⚠ {fetchError}</span>
          <button className={styles.btnSm} onClick={fetchContracts} disabled={loading}>
            {loading ? "Retrying…" : "↻ Retry"}
          </button>
        </div>
      )}

      {/* An ESI outage is not a fitting problem — say which it is. */}
      {typeLookupDown && (
        <div className={styles.noticeBar}>
          ⚠ Item type lookup is unavailable (ESI). Fitting contents can't be
          validated right now — stock counts fall back to matching contract
          titles, and validation retries on the next refresh.
        </div>
      )}

      {/* Genuinely-new-corp panel. Gated on !doctrineLoading for the same
          reason as the status table below — an empty `doctrine` mid-fetch is
          "not yet known", not "never configured". */}
      {contracts == null && !doctrineLoading && doctrine.length === 0 && !fetchError && (
        <div className={styles.firstRun}>
          <div className={styles.firstRunTitle}>WELCOME TO DOCTRINES</div>
          <div className={styles.firstRunBody}>
            Track corp doctrine stock against live contracts in Jita.
            <ol className={styles.firstRunSteps}>
              <li>Add doctrines in the <strong>Fittings</strong> tab — paste an EFT fitting and set a target stock.</li>
              <li>Corp contracts load automatically, then refresh every hour. <strong>↻ Refresh now</strong> pulls them straight away.</li>
              <li>The status table will show what's stocked, low, or needs restocking.</li>
            </ol>
          </div>
        </div>
      )}

      {/* ── Sticky KPI bar ──────────────────────────────────────────────── */}
      <div className={styles.kpiBarSticky}>
        <button
          className={`${styles.kpiTile} ${styles.kpiNeeded} ${filterStatuses.has("needed") ? styles.kpiActive : ""}`}
          aria-pressed={filterStatuses.has("needed")}
          onClick={() => toggleFilterStatus("needed")}
          title="Filter to NEEDED rows"
        >
          <span className={styles.kpiVal}>{contracts == null ? "—" : kpi.needed}</span>
          <span className={styles.kpiLabel}>Needed</span>
        </button>
        <button
          className={`${styles.kpiTile} ${styles.kpiLow} ${filterStatuses.has("low") ? styles.kpiActive : ""}`}
          aria-pressed={filterStatuses.has("low")}
          onClick={() => toggleFilterStatus("low")}
          title="Filter to LOW rows"
        >
          <span className={styles.kpiVal}>{contracts == null ? "—" : kpi.low}</span>
          <span className={styles.kpiLabel}>Low</span>
        </button>
        <button
          className={`${styles.kpiTile} ${styles.kpiInStock} ${filterStatuses.has("in_stock") ? styles.kpiActive : ""}`}
          aria-pressed={filterStatuses.has("in_stock")}
          onClick={() => toggleFilterStatus("in_stock")}
          title="Filter to IN STOCK rows"
        >
          <span className={styles.kpiVal}>{contracts == null ? "—" : kpi.inStock}</span>
          <span className={styles.kpiLabel}>In Stock</span>
        </button>
        <div className={`${styles.kpiTile} ${styles.kpiIncomplete}`}>
          <span className={styles.kpiVal}>
            {contracts == null ? "—" : kpi.incomplete}
          </span>
          <span className={styles.kpiLabel}>
            Incomplete
            <InfoTip label="What counts as incomplete?">
              Contracts with the right title that are missing items the fit needs. They don't count as stock. Open a row's ⚠ badge to see what's missing.
            </InfoTip>
          </span>
        </div>
        <div className={`${styles.kpiTile} ${styles.kpiCost}`}>
          <span className={styles.kpiVal}>
            {contracts == null ? "—" : restockCost.total > 0 ? fmt(restockCost.total) : "0"}
          </span>
          <span className={styles.kpiLabel}>
            Restock Cost
            {restockCost.unknown > 0 && (
              <span className={styles.kpiPending}> · {restockCost.unknown} pending</span>
            )}
            <InfoTip label="How is restock cost worked out?" align="end">
              What it costs to bring every fit up to its target at the suggested price (Jita sell +{markupPct(markup)}%). Pending fits aren't priced yet and aren't included.
            </InfoTip>
          </span>
        </div>
      </div>

      {/* ── Doctrine contract status table ───────────────────────────────── */}
      <div className={styles.collapsible}>
        <button className={styles.collapseToggle} aria-expanded={showStatusTable} onClick={() => setShowStatusTable((v) => !v)}>
          <span className={styles.caret}>{showStatusTable ? "▾" : "▸"}</span>
          Doctrine status
          {contracts != null && rows.length > 0 && (
            <span className={styles.configCount}>
              <span className={styles.stockRed}>{kpi.needed} needed</span>
              {" · "}
              <span className={styles.stockWarn}>{kpi.low} low</span>
              {" · "}
              <span className={styles.stockGreen}>{kpi.inStock} in stock</span>
              {kpi.incomplete > 0 && (
                <>
                  {" · "}
                  <span className={styles.incompleteSummary}>⚠ {kpi.incomplete} incomplete</span>
                </>
              )}
              {restockCost.total > 0 && (
                <>
                  {" · Restock: "}
                  <span className={styles.stockRed}>{fmt(restockCost.total)}</span>
                  {" "}
                  <span className={styles.dim}>
                    ({restockCost.known} priced{restockCost.unknown > 0 ? `, ${restockCost.unknown} pending` : ""})
                  </span>
                </>
              )}
            </span>
          )}
        </button>
        {showStatusTable && (
          // Loading is checked *before* emptiness: `doctrine` is [] until the
          // fetch lands, so testing length alone told every cold visitor their
          // library was empty when it merely hadn't arrived.
          doctrineLoading ? (
            <SkeletonRows rows={8} label="Loading doctrine stock" />
          ) : doctrine.length === 0 ? (
            <div className={styles.empty}>
              No doctrines configured yet.{" "}
              <button className={styles.linkBtn} onClick={() => onSubChange?.("doctrines")}>
                Add fittings
              </button>{" "}
              to start tracking contracts.
            </div>
          ) : (
            <>
              <div className={styles.filterBar}>
                <input
                  type="search"
                  className={styles.filterInput}
                  aria-label="Filter stock rows by doctrine or fitting name"
                  placeholder="Filter by doctrine or fitting name…"
                  value={filterQ}
                  onChange={(e) => setFilterQ(e.target.value)}
                />
                <div className={styles.filterPills}>
                  {[
                    { key: "needed", label: "Needed", cls: styles.pillRed },
                    { key: "low", label: "Low", cls: styles.pillWarn },
                    { key: "in_stock", label: "In stock", cls: styles.pillGreen },
                  ].map((p) => (
                    <button
                      key={p.key}
                      className={`${styles.filterPill} ${p.cls} ${filterStatuses.has(p.key) ? styles.filterPillActive : ""}`}
                      aria-pressed={filterStatuses.has(p.key)}
                      onClick={() => toggleFilterStatus(p.key)}
                    >
                      {p.label}
                    </button>
                  ))}
                  {(filterStatuses.size > 0 || filterQ.trim()) && (
                    <button
                      className={styles.clearFilters}
                      onClick={() => { setFilterStatuses(new Set()); setFilterQ(""); }}
                      title="Clear all filters"
                    >
                      ✕ Clear
                    </button>
                  )}
                </div>
                <span className={styles.filterCount}>
                  Showing {filteredRows.length} of {rows.length}
                </span>
                <button
                  type="button"
                  className={styles.btnSm}
                  aria-expanded={showPricing}
                  onClick={() => setShowPricing((v) => !v)}
                >
                  {showPricing ? "▾" : "▸"} Pricing · +{markupPct(markup)}%
                </button>
                <button
                  className={styles.btnSm}
                  onClick={exportRestockList}
                  disabled={restockableCount === 0}
                  title="Copy restock list to clipboard"
                >
                  {restockCopied ? "✓ Copied" : "⬇ Shopping list"}
                </button>
                <button
                  className={styles.btnSm}
                  onClick={exportRestockCsv}
                  disabled={restockableCount === 0}
                  title="Download the restock list as CSV (respects the current filter)"
                >
                  ⬇ CSV
                </button>
              </div>
              {showPricing && (
              <div className={styles.pricingPanel}>
                <label className={styles.markupCtl}>
                  Corp markup
                  <input
                    type="number"
                    min={markupPct(1)}
                    max={markupPct(2)}
                    step="1"
                    inputMode="numeric"
                    aria-label="Corp-wide markup percentage over Jita sell"
                    value={markupDraft}
                    onChange={(e) => setMarkupDraft(e.target.value)}
                    onBlur={commitMarkup}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setMarkupDraft(String(markupPct(markup)));
                    }}
                  />
                  %
                </label>
                <span className={styles.pricingNote}>
                  Suggested price is Jita sell plus this markup. It's a corp-wide setting: changing it changes the price for everyone.
                </span>
                <button className={styles.btnSm} onClick={refreshAllPrices} title="Recalculate all prices">
                  ↻ Refresh prices
                </button>
              </div>
              )}
              <div className={styles.tableScroll}>
              <table className={`${styles.table} ${styles.statusTable}`}>
                <thead>
                  <tr>
                    <SortTh className={styles.sortable} onClick={() => toggleSort("doctrine")} active={sortCol === "doctrine"} dir={sortDir}>
                      Doctrine {sortIndicator("doctrine")}
                    </SortTh>
                    <SortTh className={styles.sortable} onClick={() => toggleSort("fitting")} active={sortCol === "fitting"} dir={sortDir}>
                      Fitting {sortIndicator("fitting")}
                    </SortTh>
                    <SortTh className={`${styles.num} ${styles.sortable}`} onClick={() => toggleSort("current")} active={sortCol === "current"} dir={sortDir}>
                      Current {sortIndicator("current")}
                    </SortTh>
                    <SortTh className={`${styles.num} ${styles.sortable}`} onClick={() => toggleSort("target")} active={sortCol === "target"} dir={sortDir}>
                      Target {sortIndicator("target")}
                    </SortTh>
                    <SortTh className={`${styles.num} ${styles.sortable}`} onClick={() => toggleSort("avg")} active={sortCol === "avg"} dir={sortDir}
                      info="The average asking price of this fit's live corp contracts.">
                      Avg Listed {sortIndicator("avg")}
                    </SortTh>
                    <SortTh className={`${styles.num} ${styles.sortable}`} onClick={() => toggleSort("suggested")} active={sortCol === "suggested"} dir={sortDir}
                      info={`What the fit costs at Jita sell, plus the corp's ${markupPct(markup)}% markup. Change it under Pricing.`} infoAlign="end">
                      Suggested (+{markupPct(markup)}%) {sortIndicator("suggested")}
                    </SortTh>
                    <SortTh className={styles.sortable} onClick={() => toggleSort("status")} active={sortCol === "status"} dir={sortDir}>
                      Status {sortIndicator("status")}
                    </SortTh>
                  </tr>
                </thead>
                {groupedRows == null ? (
                  <tbody>
                    {filteredRows.map(renderStatusRow)}
                  </tbody>
                ) : (
                  groupedRows.map((g) => (
                    <tbody key={g.tag}>
                      <tr className={styles.groupHeader}>
                        <td colSpan={7}>
                          <button
                            className={styles.groupToggle}
                            aria-expanded={!collapsedSet.has(g.tag)}
                            onClick={() => toggleGroup(g.tag)}
                          >
                            <span className={styles.caret}>
                              {collapsedSet.has(g.tag) ? "▸" : "▾"}
                            </span>
                            <span className={styles.docTag} style={docColor(g.tag)}>{g.tag}</span>
                            <span className={styles.groupSummary}>
                              {g.needed > 0 && <span className={styles.stockRed}>{g.needed} needed</span>}
                              {g.needed > 0 && (g.low > 0 || g.inStock > 0) && " · "}
                              {g.low > 0 && <span className={styles.stockWarn}>{g.low} low</span>}
                              {g.low > 0 && g.inStock > 0 && " · "}
                              {g.inStock > 0 && <span className={styles.stockGreen}>{g.inStock} in stock</span>}
                              {g.incomplete > 0 && (
                                <>
                                  {(g.needed > 0 || g.low > 0 || g.inStock > 0) && " · "}
                                  <span className={styles.incompleteSummary}>⚠ {g.incomplete} incomplete</span>
                                </>
                              )}
                              {g.restock > 0 && (
                                <>
                                  {" · Restock: "}
                                  <span className={styles.stockRed}>{fmt(g.restock)}</span>
                                </>
                              )}
                            </span>
                          </button>
                        </td>
                      </tr>
                      {!collapsedSet.has(g.tag) && g.items.map(renderStatusRow)}
                    </tbody>
                  ))
                )}
              </table>
              </div>
            </>
          )
        )}
      </div>

      {/* ── All corp contracts (grouped by title) ────────────────────────── */}
      <div className={styles.collapsible}>
        <button className={styles.collapseToggle} aria-expanded={showAllContracts} onClick={() => setShowAllContracts((v) => !v)}>
          <span className={styles.caret}>{showAllContracts ? "▾" : "▸"}</span>
          All corp contracts
          {contracts != null && (
            <span className={styles.configCount}>
              {contracts.length} outstanding · {allContractGroups?.length ?? 0} unique titles
            </span>
          )}
        </button>
        {showAllContracts && (
          <div className={styles.allContractsPanel}>
            {contracts == null ? (
              <div className={styles.allContractsEmpty}>
                Refresh contracts to see all corp listings.
              </div>
            ) : contracts.length === 0 ? (
              <div className={styles.allContractsEmpty}>No outstanding contracts found.</div>
            ) : (
              <table className={styles.allContractsTable}>
                <thead>
                  <tr>
                    <th>Contract Title</th>
                    <th className={styles.num}>Count</th>
                    <th className={styles.num}>Avg Price</th>
                    <th>Doctrine</th>
                  </tr>
                </thead>
                <tbody>
                  {allContractGroups.map((g) => (
                    <tr key={g.title} data-doctrine={g.isDoctrineMatch ? "true" : undefined}>
                      <td className={styles.contractTitle}>{g.title}</td>
                      <td className={styles.num}>
                        <span className={g.count > 1 ? styles.countBadge : styles.countSingle}>
                          {g.count}
                        </span>
                      </td>
                      <td className={styles.num}>
                        {g.avgPrice != null ? fmt(g.avgPrice) : <span className={styles.dim}>—</span>}
                      </td>
                      <td>
                        {g.isDoctrineMatch
                          ? <span className={styles.pillGreen}>Doctrine</span>
                          : <span className={styles.dim}>—</span>
                        }
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

    </>
  );
}
