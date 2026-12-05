import React, { useCallback, useEffect, useRef, useState } from "react";
import styles from "./KillShowcase.module.css";
import { fmtIsk, timeAgo } from "../lib/format.js";

// A row of ship-render cards, each clicking through to its kill mail. Used for
// the Overview's "Highlights" (the window's most valuable kills in green, then
// its worst losses in red) and for the Records view's all-time cards.
//
// Each card says what died, what it was worth, who was flying it, and where and
// when — a render and a number alone left "which Typhoon was that?" unanswered.
// EVE image server is fine in the app (CSP only gates artifacts).
const IMG = "https://images.evetech.net";
const shipRender = (id, s = 256) => `${IMG}/types/${id}/render?size=${s}`;

export default function KillShowcase({ kills, losses, loss, onKill, title = "Highlights", note = "biggest kills & worst losses", killTag = "kill", lossTag = "loss" }) {
  // `loss` (one card) is what payloads cached before `topLosses` existed carry.
  const lossList = losses?.length ? losses : loss ? [loss] : [];
  const items = [
    ...(kills || []).map((k) => ({ ...k, kind: "kill" })),
    ...lossList.map((l) => ({ ...l, kind: "loss" })),
  ].filter((it) => it.killId);
  const { ref, more, onScroll, step } = useScrollEdges(items.length);
  if (items.length === 0) return null;

  return (
    <div className={styles.showcase}>
      {title && <div className={styles.head}>{title} {note && <span className={styles.dim}>· {note}</span>}</div>}
      <div className={styles.scrollWrap} data-more={more || undefined}>
      <div className={styles.scroll} ref={ref} onScroll={onScroll}>
        <div className={styles.row}>
          {items.map((it, i) => (
            <button
              key={`${it.kind}-${it.killId}`}
              type="button"
              className={`${styles.card} ${it.kind === "loss" ? styles.cardLoss : styles.cardKill}`}
              onClick={() => onKill?.(it.killId)}
              title={`${it.victimShipName || "Ship"} — ${fmtIsk(it.iskValue)}`}
            >
              <span className={styles.tag}>
                <span>{it.kind === "loss" ? lossTag : killTag}{items.filter((x) => x.kind === it.kind).length > 1 ? ` #${items.slice(0, i + 1).filter((x) => x.kind === it.kind).length}` : ""}</span>
                {it.solo && <span className={styles.solo} title="Solo — one player on the mail">⚔ solo</span>}
              </span>
              {it.victimShipTypeId
                ? <img className={styles.render} src={shipRender(it.victimShipTypeId)} alt={it.victimShipName || "ship"} loading="lazy" />
                : <span className={styles.render} />}
              <span className={styles.ship}>{it.victimShipName || "Unknown ship"}</span>
              <span className={`${styles.value} ${it.kind === "loss" ? styles.valLoss : styles.valKill}`}>{fmtIsk(it.iskValue)}</span>
              {it.victimName && <span className={styles.pilot}>{it.victimName}</span>}
              {(it.systemName || it.time) && (
                <span className={styles.where}>
                  {it.systemName}{it.systemName && it.time ? " · " : ""}{it.time ? timeAgo(it.time) : ""}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      {more === "right" || more === "both" ? (
        <button type="button" className={styles.more} aria-label="Show more highlights" onClick={() => step(1)}>›</button>
      ) : null}
      </div>
    </div>
  );
}

/** Pure. Which edges of a scroller have content past them: "right", "left",
 *  "both" or null (4px of slack, so a subpixel remainder isn't "more"). */
export function scrollEdges(scrollLeft, clientWidth, scrollWidth) {
  const left = scrollLeft > 4;
  const right = scrollLeft + clientWidth < scrollWidth - 4;
  return left && right ? "both" : right ? "right" : left ? "left" : null;
}

// Which edges have cards past them (0.162.0): "right", "left", "both" or null.
// Drives the edge fade and the "›" button, so a row cut at the screen's edge
// says it scrolls.
function useScrollEdges(count) {
  const ref = useRef(null);
  const [more, setMore] = useState(null);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMore(scrollEdges(el.scrollLeft, el.clientWidth, el.scrollWidth));
  }, []);
  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, count]);
  const step = useCallback((dir) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  }, []);
  return { ref, more, onScroll: measure, step };
}
