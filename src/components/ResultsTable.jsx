import React, { useState, useEffect } from "react";
import styles from "./ResultsTable.module.css";
import Sparkline from "./Sparkline.jsx";
import SortTh from "./SortTh.jsx";
import InfoTip from "./InfoTip.jsx";
import { STATION_SHORT_NAMES, STATION_FULL_NAMES } from "../lib/stations.js";
import { fmtIsk } from "../lib/format.js";

const fmt = (v) => fmtIsk(v, { zeroDash: true, maxFractionDigits: 2 });

function fmtCount(n) {
  if (n == null) return "—";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return n.toLocaleString("en-US");
}

function fmtVol(m3) {
  if (m3 == null) return "—";
  if (m3 >= 1e6) return (m3 / 1e6).toFixed(2) + "M m³";
  if (m3 >= 1e3) return (m3 / 1e3).toFixed(2) + "k m³";
  return m3.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " m³";
}

// True if the user is trying to value more units than the market has listed
// at the sell-min depth. The headline quote is fiction past that point.
function isVolumeLight(item) {
  return (
    item.sellVolume != null &&
    item.sellVolume > 0 &&
    item.quantity > item.sellVolume
  );
}

export default function ResultsTable({ items, fees, stationId }) {
  const salesTax  = fees?.salesTax  ?? 0;
  const brokerFee = fees?.brokerFee ?? 0;
  const stationShort = STATION_SHORT_NAMES[stationId] ?? "Jita";
  const stationFull  = STATION_FULL_NAMES[stationId]  ?? "Jita 4-4";
  const [sortKey, setSortKey] = useState("sellTotal");
  const [sortDir, setSortDir] = useState("desc");
  const [history, setHistory] = useState({});
  const [hideUnknown, setHideUnknown] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    const typeIds = [...new Set(items.map((i) => i.typeID).filter(Boolean))];
    if (typeIds.length === 0) return;
    let cancelled = false;
    fetch("/api/lp/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ typeIds }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (!cancelled && data?.history) setHistory(data.history); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [items]);

  function handleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir("desc"); }
  }

  // Copy a single row as `Qty<TAB>Name` — the format EVE's multibuy accepts.
  function copyRow(item, key) {
    const text = `${item.quantity}\t${item.name}`;
    const done = () => { setCopiedKey(key); setTimeout(() => setCopiedKey(null), 1200); };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {});
    } else {
      try {
        const ta = document.createElement("textarea");
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand("copy"); document.body.removeChild(ta); done();
      } catch { /* clipboard unavailable */ }
    }
  }

  const sellFeesMult = 1 - (salesTax + brokerFee) / 100;
  const buyFeesMult  = 1 - salesTax / 100;

  const withVolume = items.map((item) => ({
    ...item,
    volumeTotal: item.volumeEach != null ? item.volumeEach * item.quantity : null,
    netSellEach: item.sellEach > 0 ? item.sellEach * sellFeesMult : null,
    netBuyEach:  item.buyEach  > 0 ? item.buyEach  * buyFeesMult  : null,
  }));

  const sorted = [...withVolume].sort((a, b) => {
    let av = a[sortKey], bv = b[sortKey];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === "string") av = av.toLowerCase();
    if (typeof bv === "string") bv = bv.toLowerCase();
    if (av < bv) return sortDir === "asc" ? -1 : 1;
    if (av > bv) return sortDir === "asc" ? 1 : -1;
    return 0;
  });

  const arr = (key) => sortKey === key ? (sortDir === "asc" ? " ▲" : " ▼") : "";
  const lightCount = withVolume.filter(isVolumeLight).length;
  const unknownCount = sorted.filter(i => i.unknown).length;
  const displayed = hideUnknown ? sorted.filter(i => !i.unknown) : sorted;

  function handleExportCsv() {
    const header = ["Name","Qty","On Market","Sell/Unit","Net Sell/Unit","Buy/Unit","Net Buy/Unit","Sell Total","Buy Total"];
    const rows = sorted.map(item => [
      `"${item.name.replace(/"/g, '""')}"`,
      item.quantity,
      item.sellVolume ?? "",
      item.sellEach > 0 ? item.sellEach.toFixed(2) : "",
      item.netSellEach != null ? item.netSellEach.toFixed(2) : "",
      item.buyEach > 0 ? item.buyEach.toFixed(2) : "",
      item.netBuyEach != null ? item.netBuyEach.toFixed(2) : "",
      item.sellTotal > 0 ? item.sellTotal.toFixed(2) : "",
      item.buyTotal > 0 ? item.buyTotal.toFixed(2) : "",
    ]);
    const csv = [header, ...rows].map(r => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "appraisal.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      {lightCount > 0 && (
        <div className={styles.warnBanner}>
          ⚠ {lightCount} item{lightCount !== 1 ? "s" : ""} request more units than the {stationShort}
          {" "}sell-side currently has listed — those quotes assume depth that isn't there.
        </div>
      )}
      {items.length > 0 && (
        <div className={styles.toolbar}>
          <button
            className={`${styles.toolbarBtn} ${hideUnknown ? styles.toolbarBtnActive : ""}`}
            onClick={() => setHideUnknown(v => !v)}
          >
            {hideUnknown ? "SHOW ALL" : `HIDE UNRESOLVED${unknownCount > 0 ? ` (${unknownCount})` : ""}`}
          </button>
          <button className={styles.toolbarBtn} onClick={handleExportCsv}>
            EXPORT CSV
          </button>
        </div>
      )}
      <div className={styles.wrapper}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <SortTh className={styles.thName} onClick={() => handleSort("name")} active={sortKey === "name"} dir={sortDir}>ITEM{arr("name")}</SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("quantity")} active={sortKey === "quantity"} dir={sortDir}>QTY{arr("quantity")}</SortTh>
              <SortTh
                className={styles.thNum}
                onClick={() => handleSort("sellVolume")}
                info={`Total units currently listed on ${stationFull} sell orders — market depth, not daily sales.`}
                active={sortKey === "sellVolume"}
                dir={sortDir}
              >
                ON MARKET{arr("sellVolume")}
              </SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("volumeTotal")} active={sortKey === "volumeTotal"} dir={sortDir}>VOLUME{arr("volumeTotal")}</SortTh>
              <th className={styles.thSpark}>30D<InfoTip>Average price over the last 30 days in Jita (The Forge). Green rising, red falling; the dots mark the high and the low.</InfoTip></th>
              <SortTh className={styles.thNum} onClick={() => handleSort("sellEach")} active={sortKey === "sellEach"} dir={sortDir}>SELL / UNIT{arr("sellEach")}</SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("netSellEach")} info={`What you keep per unit listing it yourself: sell price after ${salesTax}% sales tax + ${brokerFee}% broker fee.`} infoAlign="right" active={sortKey === "netSellEach"} dir={sortDir}>NET SELL{arr("netSellEach")}</SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("buyEach")} active={sortKey === "buyEach"} dir={sortDir}>BUY / UNIT{arr("buyEach")}</SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("netBuyEach")} info={`What you keep per unit selling straight to buy orders: buy price after ${salesTax}% sales tax. No broker fee on an instant sale.`} infoAlign="right" active={sortKey === "netBuyEach"} dir={sortDir}>NET BUY{arr("netBuyEach")}</SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("sellTotal")} active={sortKey === "sellTotal"} dir={sortDir}>SELL TOTAL{arr("sellTotal")}</SortTh>
              <SortTh className={styles.thNum} onClick={() => handleSort("buyTotal")} active={sortKey === "buyTotal"} dir={sortDir}>BUY TOTAL{arr("buyTotal")}</SortTh>
            </tr>
          </thead>
          <tbody>
            {displayed.map((item, i) => {
              const light = isVolumeLight(item);
              const rowKey = `${item.typeID ?? item.name}-${i}`;
              return (
                <tr key={`${item.name}-${i}`} className={[
                  item.unknown ? styles.unknown : "",
                  light ? styles.rowLight : "",
                ].filter(Boolean).join(" ")}>
                  <td className={styles.tdName}>
                    {item.typeID ? (
                      <a href={`https://www.everef.net/type/${item.typeID}`} target="_blank" rel="noopener noreferrer" className={styles.link}>
                        {item.name}
                      </a>
                    ) : (
                      <span className={styles.unknownName}>{item.name} <span className={styles.unknownTag}>?</span></span>
                    )}
                    {light && <span className={styles.lightTag} title={`Quantity exceeds ${stationShort} sell-side depth`}>low depth</span>}
                    <button
                      type="button"
                      className={styles.copyBtn}
                      onClick={() => copyRow(item, rowKey)}
                      title="Copy as Qty⇥Name for in-game multibuy"
                    >
                      {copiedKey === rowKey ? "✓" : "copy"}
                    </button>
                  </td>
                  <td className={styles.tdNum}>{item.quantity.toLocaleString()}</td>
                  <td className={`${styles.tdNum} ${light ? styles.danger : ""}`}>{fmtCount(item.sellVolume)}</td>
                  <td className={`${styles.tdNum} ${styles.volCell}`}>{fmtVol(item.volumeTotal)}</td>
                  <td className={styles.tdSpark}>
                    {(() => {
                      const h = item.typeID ? history[item.typeID] : null;
                      const values = h?.avg && h.avg.length > 1 ? h.avg : null;
                      if (!values) return <span className={styles.dim}>—</span>;
                      const lo = Math.min(...values), hi = Math.max(...values);
                      return <Sparkline values={values} width={72} height={20} title={`30-day avg price · low ${fmt(lo)} · high ${fmt(hi)}`} />;
                    })()}
                  </td>
                  <td className={`${styles.tdNum} ${styles.sell}`}>{fmt(item.sellEach)}</td>
                  <td className={`${styles.tdNum} ${styles.sell}`}>{item.netSellEach != null ? fmt(item.netSellEach) : "—"}</td>
                  <td className={`${styles.tdNum} ${styles.buy}`}>{fmt(item.buyEach)}</td>
                  <td className={`${styles.tdNum} ${styles.buy}`}>{item.netBuyEach != null ? fmt(item.netBuyEach) : "—"}</td>
                  <td className={`${styles.tdNum} ${styles.sell}`}>{fmt(item.sellTotal)}</td>
                  <td className={`${styles.tdNum} ${styles.buy}`}>{fmt(item.buyTotal)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
