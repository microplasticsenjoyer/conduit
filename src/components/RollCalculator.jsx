import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import InfoTip from "./InfoTip.jsx";
import SortTh from "./SortTh.jsx";
import StatTile from "./StatTile.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { fmtIsk, timeAgo } from "../lib/format.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { rollVerdict, MIN_ROLLS_FOR_ODDS } from "./abyssalLogic.js";
import {
  mutaGrade, metaFamily, facetValues, typicalProfit, averageProfit, filterCombos, sortCombos,
  SORT_KEYS, defaultDir, rangeDomain, logPos, histogram, shareAbove,
  groupTypes, quickPicks, shortTypeName,
} from "./rollLogic.js";
import styles from "./RollCalculator.module.css";

// Appraise → Abyssal modules → Should I roll? (design pass, 0.168.0).
//
// One row per base module × mutaplasmid: what the roll costs at Jita against
// what recent rolls of that combination are worth on MutaMarket
// (GET /api/abyssal/roll). The table filters by mutaplasmid grade and base
// module family, sorts on any figure, and draws each row's spread on ONE
// shared log scale so rows compare by eye. A row opens to a distribution chart
// of every sampled roll, split at the roll's cost, with the odds spelled out.
//
// Colors: the range bar and the "worth less" bars are neutral; "worth more
// than the roll cost" is aqua #199e70 — checked with the dataviz skill's
// validate_palette.js against --bg-panel (#1b1510): CVD ΔE 12.6, normal 18.4
// vs the neutral #6b5f52. The neutral is below 3:1 contrast on purpose, so
// the chart always carries text: the legend, the cost label and the tiles.

const SORT_DEFAULT = "rolls";
// Phones hide the table header (rows become cards), so sorting moves to a picker.
const SORT_CHOICES = [
  ["rolls", "desc", "Most rolls"],
  ["odds", "desc", "Best odds"],
  ["avg", "desc", "Best average profit"],
  ["profit", "desc", "Best typical profit"],
  ["typical", "desc", "Highest typical value"],
  ["cost", "asc", "Cheapest roll"],
  ["base", "asc", "Base module A–Z"],
];
const PERCENT = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);

export default function RollCalculator({ auth }) {
  const [types, setTypes] = useState(null);
  const [typeId, setTypeId] = useState(() => readUrlParam("rollType") ?? "");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function get(qs) {
    const token = await auth.getAccessToken();
    if (!token) throw new Error("Log in again to use the roll calculator.");
    const res = await fetch(`/api/abyssal/roll${qs}`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }

  useEffect(() => {
    let live = true;
    get("").then((b) => live && setTypes(b.types ?? [])).catch((e) => live && setError(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth]);

  useEffect(() => {
    if (!typeId) { setData(null); setLoading(false); setError(null); return undefined; }
    let live = true;
    setLoading(true);
    setError(null);
    setData(null);
    get(`?type=${encodeURIComponent(typeId)}`)
      .then((b) => live && setData(b))
      .catch((e) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeId, auth]);

  function pick(v) {
    setTypeId(v);
    writeUrlParams({ rollType: v || null });
  }

  return (
    <div className={styles.wrap}>
      <ModulePicker types={types} value={typeId} onPick={pick} />

      {error && <div className="errorBanner">⚠ {error}</div>}
      {loading && <SkeletonRows rows={6} label="Loading rolls" />}

      {data && !loading && (data.combos?.length ? (
        // Keyed by type: a new module starts with every filter on and no row open.
        <RollResults key={typeId} data={data} />
      ) : (
        <div className="emptyState">MutaMarket hasn&apos;t seen enough recent rolls of this module to say.</div>
      ))}
    </div>
  );
}

/**
 * Pick an abyssal module: one-tap buttons for the ones the corp rolls most,
 * a search box, and a dropdown grouped by module family. Exported for the
 * render test.
 */
export function ModulePicker({ types, value, onPick }) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupTypes(types ?? [], query, value), [types, query, value]);
  const quick = useMemo(() => quickPicks(types ?? []), [types]);
  const matches = groups.reduce((n, g) => n + g.types.length, 0);
  return (
    <div className={styles.picker}>
      {quick.length > 0 && (
        <div className={styles.facet}>
          <span className={styles.label}>QUICK PICK</span>
          <div className="segNav" role="group" aria-label="Common modules">
            {quick.map((q) => {
              const on = String(q.id) === String(value);
              return (
                <button key={q.id} type="button" aria-pressed={on} className={`segBtn${on ? " segOn" : ""}`} onClick={() => onPick(String(q.id))}>
                  {q.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className={styles.facet}>
        <span className={styles.label}>MODULE</span>
        <div className={styles.pickRow}>
          <input type="search" className={styles.search} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search…" aria-label="Search abyssal modules" disabled={!types} />
          <select className={styles.select} value={value} onChange={(e) => onPick(e.target.value)} disabled={!types} aria-label="Abyssal module">
            <option value="">{!types ? "Loading…" : query && matches === 0 ? "No module matches" : `Pick one of ${matches} module${matches === 1 ? "" : "s"}…`}</option>
            {groups.map((g) => (
              <optgroup key={g.family} label={g.family}>
                {g.types.map((t) => <option key={t.id} value={t.id}>{shortTypeName(t.name)}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}

/**
 * The sampled rolls of one module: filters, the sortable table and the
 * expandable rows. Exported for the render test; `data` is the roll API's
 * answer for one type (with at least one combo).
 */
export function RollResults({ data, initialOpen = null }) {
  const [sortKey, setSortKey] = useState(() => (Object.hasOwn(SORT_KEYS, readUrlParam("rollSort") ?? "") ? readUrlParam("rollSort") : SORT_DEFAULT));
  const [sortDir, setSortDir] = useState(() => {
    const d = readUrlParam("rollDir");
    return d === "asc" || d === "desc" ? d : defaultDir(sortKey);
  });
  const [hiddenGrades, setHiddenGrades] = useState(() => new Set());
  const [hiddenFamilies, setHiddenFamilies] = useState(() => new Set());
  const [hideFew, setHideFew] = useState(false);
  const [open, setOpen] = useState(initialOpen); // "sourceId:mutaplasmidId"

  function sortBy(key) {
    sortTo(key, key === sortKey ? (sortDir === "asc" ? "desc" : "asc") : defaultDir(key));
  }

  function sortTo(key, dir) {
    setSortKey(key);
    setSortDir(dir);
    writeUrlParams({
      rollSort: key === SORT_DEFAULT ? null : key,
      rollDir: dir === defaultDir(key) ? null : dir,
    });
  }

  const combos = useMemo(() => data?.combos ?? [], [data]);
  const grades = useMemo(() => facetValues(combos, (c) => mutaGrade(c.mutaplasmidName)), [combos]);
  const families = useMemo(() => facetValues(combos, (c) => metaFamily(c.metaGroup)), [combos]);
  const shown = useMemo(
    () => sortCombos(filterCombos(combos, { hiddenGrades, hiddenFamilies, hideFew, minRolls: MIN_ROLLS_FOR_ODDS }), sortKey, sortDir),
    [combos, hiddenGrades, hiddenFamilies, hideFew, sortKey, sortDir],
  );
  const domain = useMemo(() => rangeDomain(shown), [shown]);

  const toggle = (set, setter, v) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v); else next.add(v);
    setter(next);
  };
  const th = (key, label, info, align) => (
    <SortTh className={align === "left" ? styles.left : undefined} onClick={() => sortBy(key)} active={sortKey === key} dir={sortDir} info={info}>
      {label}
    </SortTh>
  );

  return (
    <>
      <p className={styles.note}>
        {data.sampled} recent {data.typeName ?? "module"} rolls from MutaMarket
        {data.sampledAt ? `, checked ${timeAgo(data.sampledAt)}` : ""}. Costs are Jita sell prices.
        {data.partial ? " MutaMarket stopped answering partway, so this sample is smaller than usual." : ""}
        <InfoTip label="How to read this" align="start">
          Each row is one base module rolled with one mutaplasmid, valued by MutaMarket&apos;s estimates. It&apos;s
          a sample of recent rolls, not every roll ever made: bad rolls are often trashed instead of sold or
          looked up, so real odds are likely a bit worse than shown.
        </InfoTip>
      </p>

      <div className={styles.filters}>
        <Facet label="Mutaplasmid" values={grades} hidden={hiddenGrades} onToggle={(v) => toggle(hiddenGrades, setHiddenGrades, v)} />
        {families.length > 1 && (
          <Facet label="Base module" values={families} hidden={hiddenFamilies} onToggle={(v) => toggle(hiddenFamilies, setHiddenFamilies, v)} />
        )}
        <div className={styles.facet}>
          <span className={styles.label}>ROLLS</span>
          <div className="segNav" role="group" aria-label="Sample size">
            <button type="button" aria-pressed={hideFew} className={`segBtn${hideFew ? " segOn" : ""}`} onClick={() => setHideFew(!hideFew)}>
              {MIN_ROLLS_FOR_ODDS}+ only
            </button>
          </div>
        </div>
      </div>

      <label className={styles.sortPhone}>
        <span className={styles.label}>SORT BY</span>
        <select className={styles.select} value={`${sortKey}:${sortDir}`} onChange={(e) => { const [k, d] = e.target.value.split(":"); sortTo(k, d); }}>
          {(SORT_CHOICES.some(([k, d]) => k === sortKey && d === sortDir) ? SORT_CHOICES : [[sortKey, sortDir, "Column order"], ...SORT_CHOICES]).map(([k, d, text]) => <option key={`${k}:${d}`} value={`${k}:${d}`}>{text}</option>)}
        </select>
      </label>

      <RangeLegend domain={domain} />

      {shown.length === 0 ? (
        <div className="emptyState">Every row is filtered out. Turn a filter back on to see it.</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={`uiTable ${styles.table}`}>
            <thead>
              <tr>
                {th("base", "Base module", null, "left")}
                {th("muta", "Mutaplasmid", null, "left")}
                {th("cost", "Cost", "Base module plus mutaplasmid, at the Jita sell price.")}
                {th("rolls", "Rolls", "How many recent rolls of this combination MutaMarket has valued.")}
                <th className={styles.rangeTh} scope="col">Spread</th>
                {th("typical", "Typical", "The median roll: half came out worth more, half less.")}
                {th("odds", "Beat cost", "Share of rolls now valued above what the roll cost.")}
                {th("profit", "Profit", "The typical roll's value minus the cost. Negative means the typical roll loses ISK.")}
                {th("avg", "Avg profit", "The average roll's value minus the cost: what each roll makes over many rolls. Rare jackpots pull it above the typical profit, so it can be positive even when most rolls lose.")}
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const key = `${c.sourceId}:${c.mutaplasmidId}`;
                const isOpen = open === key;
                const v = rollVerdict(c);
                const profit = typicalProfit(c);
                const avg = c.sampled < MIN_ROLLS_FOR_ODDS ? null : averageProfit(c);
                return (
                  <Fragment key={key}>
                    <tr className={isOpen ? styles.rowOpen : styles.row} onClick={() => setOpen(isOpen ? null : key)}>
                      <td className={`${styles.left} ${styles.baseTd}`} data-label="Base module">
                        <button
                          type="button"
                          className={styles.expand}
                          aria-expanded={isOpen}
                          aria-controls={`roll-${key}`}
                          onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : key); }}
                        >
                          <span className={styles.caret} aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
                          <span className={styles.baseName}>
                            {c.sourceName}
                            {c.metaGroup && <span className={styles.meta}>{c.metaGroup}</span>}
                          </span>
                        </button>
                      </td>
                      <td className={`${styles.left} ${styles.mutaTd}`} data-label="Mutaplasmid">{mutaGrade(c.mutaplasmidName)}</td>
                      <td className={styles.costTd} data-label="Cost">{c.cost == null ? <span className={styles.unknown}>No price</span> : fmtIsk(c.cost)}</td>
                      <td className={styles.rollsTd} data-label="Rolls">{c.sampled}</td>
                      <td className={styles.rangeTd} data-label="Spread"><RangeBar c={c} domain={domain} /></td>
                      <td className={styles.typTd} data-label="Typical">{fmtIsk(c.median)}</td>
                      <td className={`${styles.oddsTd} ${styles[`tone_${v.tone}`]}`} data-label="Beat cost">{v.text}</td>
                      <td className={`${styles.profitTd} ${profit == null ? styles.unknown : profit >= 0 ? styles.tone_good : styles.tone_poor}`} data-label="Profit">
                        {profit == null ? "—" : `${profit > 0 ? "+" : ""}${fmtIsk(profit)}`}
                      </td>
                      <td className={`${styles.avgTd} ${avg == null ? styles.unknown : avg >= 0 ? styles.tone_good : styles.tone_poor}`} data-label="Avg profit">
                        {avg == null ? "—" : `${avg > 0 ? "+" : ""}${fmtIsk(avg)}`}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className={styles.detailRow}>
                        <td colSpan={9} id={`roll-${key}`}>
                          <RollDetail c={c} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Facet({ label, values, hidden, onToggle }) {
  if (values.length < 2) return null;
  return (
    <div className={styles.facet}>
      <span className={styles.label}>{label.toUpperCase()}</span>
      <div className="segNav" role="group" aria-label={`${label} filter`}>
        {values.map((v) => {
          const on = !hidden.has(v);
          return (
            <button key={v} type="button" aria-pressed={on} className={`segBtn${on ? " segOn" : ""}`} onClick={() => onToggle(v)}>
              {v}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// The marks the Spread column uses, explained once above the table.
function RangeLegend({ domain }) {
  if (!domain) return null;
  return (
    <div className={styles.legend} aria-hidden="true">
      <span><svg width="22" height="10"><line x1="1" y1="5" x2="21" y2="5" className={styles.whisker} /></svg> 10th–90th percentile</span>
      <span><svg width="22" height="10"><rect x="1" y="1" width="20" height="8" rx="2" className={styles.box} /></svg> middle half</span>
      <span><svg width="10" height="12"><line x1="5" y1="0" x2="5" y2="12" className={styles.median} /></svg> typical</span>
      <span><svg width="12" height="12"><path d="M6 1 L11 6 L6 11 L1 6 Z" className={styles.costMark} /></svg> roll cost</span>
      <span className={styles.scale}>log scale, {fmtIsk(domain.lo)} – {fmtIsk(domain.hi)}</span>
    </div>
  );
}

// One row's spread on the table's shared log scale. Drawn in a 0..100 viewBox
// that stretches with the column; the marks are lines and a box, so the
// stretch never distorts text (there is none inside).
function RangeBar({ c, domain }) {
  const x = (v) => {
    const p = logPos(v, domain);
    return p == null ? null : 2 + p * 96;
  };
  const p10 = x(c.p10 ?? c.low);
  const p90 = x(c.p90 ?? c.high);
  const lo = x(c.low);
  const hi = x(c.high);
  const med = x(c.median);
  const cost = x(c.cost);
  const label = `Middle half ${fmtIsk(c.low)} to ${fmtIsk(c.high)}, typical ${fmtIsk(c.median)}${c.cost != null ? `, cost ${fmtIsk(c.cost)}` : ""}`;
  return (
    <svg className={styles.range} viewBox="0 0 100 16" preserveAspectRatio="none" role="img" aria-label={label}>
      <title>{label}</title>
      {p10 != null && p90 != null && <line x1={p10} y1="8" x2={p90} y2="8" className={styles.whisker} vectorEffect="non-scaling-stroke" />}
      {lo != null && hi != null && <rect x={lo} y="3" width={Math.max(0.8, hi - lo)} height="10" rx="1.5" className={styles.box} vectorEffect="non-scaling-stroke" />}
      {med != null && <line x1={med} y1="1" x2={med} y2="15" className={styles.median} vectorEffect="non-scaling-stroke" />}
      {cost != null && <line x1={cost} y1="0" x2={cost} y2="16" className={styles.costLine} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

const CHART_H = 150;
const PAD = { l: 8, r: 8, t: 14, b: 26 };

function RollDetail({ c }) {
  const ref = useRef(null);
  const [w, setW] = useState(560);
  const [hover, setHover] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0]?.contentRect?.width;
      if (cw) setW(Math.max(220, Math.round(cw)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const bins = useMemo(() => histogram(c.values, c.cost), [c.values, c.cost]);
  const few = c.sampled < MIN_ROLLS_FOR_ODDS;
  const doubled = c.cost == null ? null : shareAbove(c.values, c.cost * 2);
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const lo = bins[0]?.lo;
  const hi = bins[bins.length - 1]?.hi;
  const plotW = w - PAD.l - PAD.r;
  const plotH = CHART_H - PAD.t - PAD.b;
  const xOf = (v) => PAD.l + ((Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo) || 1)) * plotW;
  const costX = c.cost != null && lo != null && c.cost >= lo && c.cost <= hi ? xOf(c.cost) : null;
  const tip = hover != null ? bins[hover] : null;

  return (
    <div className={styles.detail}>
      <div className={styles.tiles}>
        <StatTile label="Roll cost" value={c.cost == null ? "—" : `${fmtIsk(c.cost)} ISK`}
          sub={c.basePrice != null && c.mutaplasmidPrice != null ? `${fmtIsk(c.basePrice)} module + ${fmtIsk(c.mutaplasmidPrice)} mutaplasmid` : "a Jita price is missing"} />
        <StatTile label="Beat the cost" value={few ? "few rolls" : PERCENT(c.shareAboveCost)}
          tone={few || c.shareAboveCost == null ? undefined : c.shareAboveCost >= 0.5 ? "sell" : "loss"}
          sub={few ? `only ${c.sampled}, too few to call odds` : `of ${c.sampled} rolls`} />
        <StatTile label="Doubled the cost" value={few ? "few rolls" : PERCENT(doubled)} sub="worth 2× what the roll cost" />
        <StatTile label="Typical" value={fmtIsk(c.median)} sub={`middle half ${fmtIsk(c.low)} – ${fmtIsk(c.high)}`} />
        <StatTile label="Average roll" value={fmtIsk(c.mean)}
          sub={few || c.cost == null || c.mean == null ? "what a roll is worth on average" : `${c.mean >= c.cost ? "+" : ""}${fmtIsk(c.mean - c.cost)} per roll after the cost`} />
        <StatTile label="Best seen" value={fmtIsk(c.best)} sub={`top 10% start at ${fmtIsk(c.p90)}`} />
      </div>

      <div className={styles.chartHead}>
        <span className={styles.label}>WHAT {c.sampled} ROLLS ARE WORTH</span>
        <span className={styles.chartLegend}>
          <span><i className={styles.swAbove} /> worth more than the roll cost</span>
          <span><i className={styles.swBelow} /> worth less</span>
        </span>
      </div>
      <div className={styles.tip} aria-live="polite">
        {tip
          ? `${fmtIsk(tip.lo)} – ${fmtIsk(tip.hi)} ISK: ${tip.count} roll${tip.count === 1 ? "" : "s"}${tip.above == null ? "" : tip.above ? ", worth more than the cost" : ", worth less than the cost"}`
          : "Hover or tap a bar for its range."}
      </div>
      <div ref={ref} className={styles.chartBox}>
        {bins.length > 0 && (
          <svg width={w} height={CHART_H} role="img"
            aria-label={`Distribution of ${c.sampled} roll values from ${fmtIsk(lo)} to ${fmtIsk(hi)} ISK${c.cost != null ? `; ${PERCENT(c.shareAboveCost)} above the ${fmtIsk(c.cost)} cost` : ""}`}
            onMouseLeave={() => setHover(null)}>
            <line x1={PAD.l} x2={w - PAD.r} y1={CHART_H - PAD.b} y2={CHART_H - PAD.b} className={styles.axis} />
            {bins.map((b, i) => {
              const x0 = xOf(b.lo) + 1;
              const x1 = xOf(b.hi) - 1;
              const h = (b.count / maxCount) * plotH;
              const y = CHART_H - PAD.b - h;
              const bw = Math.max(1, x1 - x0);
              const cls = b.above ? styles.barAbove : styles.barBelow;
              return (
                <g key={i} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                  {/* hit target: the whole column, bigger than the bar */}
                  <rect x={x0 - 1} y={PAD.t} width={bw + 2} height={plotH} fill="transparent" />
                  {b.count > 0 && (
                    <path className={`${cls} ${hover === i ? styles.barHover : ""}`}
                      d={`M${x0},${CHART_H - PAD.b} V${y + Math.min(4, h)} Q${x0},${y} ${x0 + Math.min(4, bw / 2)},${y} H${x1 - Math.min(4, bw / 2)} Q${x1},${y} ${x1},${y + Math.min(4, h)} V${CHART_H - PAD.b} Z`} />
                  )}
                </g>
              );
            })}
            {costX != null && (
              <g>
                <line x1={costX} x2={costX} y1={PAD.t - 6} y2={CHART_H - PAD.b} className={styles.costRule} />
                <text x={costX} y={PAD.t - 4} className={styles.costText} textAnchor={costX > w * 0.75 ? "end" : "start"} dx={costX > w * 0.75 ? -4 : 4}>
                  cost {fmtIsk(c.cost)}
                </text>
              </g>
            )}
            <text x={PAD.l} y={CHART_H - 8} className={styles.tick}>{fmtIsk(lo)}</text>
            <text x={w - PAD.r} y={CHART_H - 8} className={styles.tick} textAnchor="end">{fmtIsk(hi)}</text>
          </svg>
        )}
      </div>
    </div>
  );
}
