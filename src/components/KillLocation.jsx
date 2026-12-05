import React from "react";
import styles from "./KillLocation.module.css";
import { layoutNeighbours, mapBox, secBand, fmtSec } from "./killboardMap.js";
import { polar } from "./killboardFit.js";

// Where a kill happened — the constellation/region text plus a one-jump
// stargate map of the system's neighbourhood, and the cross-links a pilot
// actually wants from a kill mail (scan the area, open the region map, Dotlan).
//
// Every part of this is drawn from the bundled SDE, so a kill mail carrying a
// map costs no upstream call. Neighbours we have real region-local geometry for
// keep their true bearing (see killboardMap.js); a gate that leaves the region
// is placed in a free arc, because two regions' coordinate boxes don't compose
// and a made-up direction would be worse than an arbitrary one.

export default function KillLocation({ system, onNavigate }) {
  if (!system?.id) return null;
  const nodes = layoutNeighbours(system.neighbours);
  const region = system.regionName || system.region;
  // The box is wider than it is tall, and sized to the names on it: a system
  // name is ~10x wider than it is tall, so the east/west labels are what decide
  // how much room the map needs (see mapBox).
  const { w: W, h: H, cx: CX, cy: CY, r: R, labelGap: LABEL_GAP } = mapBox(nodes, system.name);

  return (
    <section className={styles.wrap}>
      <h3 className={styles.head}>Location</h3>

      <dl className={styles.rows}>
        <div className={styles.row}>
          <dt>System</dt>
          <dd>
            <span className={styles.sysName}>{system.name || "—"}</span>
            {system.security != null && (
              <span className={`${styles.sec} ${styles[`sec_${secBand(system.security)}`]}`}>
                {fmtSec(system.security)}
              </span>
            )}
          </dd>
        </div>
        {system.constellation && (
          <div className={styles.row}><dt>Constellation</dt><dd>{system.constellation}</dd></div>
        )}
        <div className={styles.row}><dt>Region</dt><dd>{region || "—"}</dd></div>
        <div className={styles.row}>
          <dt>Gates</dt>
          <dd>{system.neighbours?.length ? `${system.neighbours.length} jump${system.neighbours.length === 1 ? "" : "s"} out` : "—"}</dd>
        </div>
      </dl>

      {nodes.length > 0 && (
        <div className={styles.mapWrap}>
          <svg
            className={styles.map}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Stargate map: ${system.name} connects to ${nodes.map((n) => n.name).filter(Boolean).join(", ")}`}
          >
            {nodes.map((n) => {
              const p = polar(CX, CY, R, n.angle);
              const label = polar(CX, CY, R + LABEL_GAP, n.angle);
              const right = p.x >= CX;
              return (
                <g key={n.id} className={styles.node}>
                  <line className={styles.gate} x1={CX} y1={CY} x2={p.x} y2={p.y} />
                  <circle
                    className={`${styles.dot} ${styles[`dot_${secBand(n.security)}`]}`}
                    cx={p.x} cy={p.y} r={5}
                  >
                    <title>{`${n.name || n.id} · ${fmtSec(n.security)}${n.region && n.region !== region ? ` · ${n.region}` : ""}${n.known ? "" : " (bearing unknown — cross-region gate)"}`}</title>
                  </circle>
                  <text
                    className={styles.nodeLabel}
                    x={label.x} y={label.y}
                    textAnchor={right ? "start" : "end"}
                    dominantBaseline="middle"
                  >
                    {n.name || n.id}
                  </text>
                </g>
              );
            })}
            <circle className={styles.homeHalo} cx={CX} cy={CY} r={13} />
            <circle className={`${styles.home} ${styles[`dot_${secBand(system.security)}`]}`} cx={CX} cy={CY} r={7} />
            <text className={styles.homeLabel} x={CX} y={CY + 27} textAnchor="middle">{system.name}</text>
          </svg>
        </div>
      )}

      <div className={styles.links}>
        {/* In-app hops go through App's navigateTo so they push one history
            entry and remount the target tab — a plain ?tab= href would reload
            the whole SPA to reach a view it already has the code for. */}
        {onNavigate && system.name && (
          <button type="button" className={styles.linkBtn} onClick={() => onNavigate("pvp", { sys: system.name })}>
            ⌖ Scan this area
          </button>
        )}
        {onNavigate && system.name && region && (
          <button type="button" className={styles.linkBtn} onClick={() => onNavigate("map", { reg: system.name, msys: system.name })}>
            🗺 Region map
          </button>
        )}
        {system.name && (
          <a
            className={styles.linkBtn}
            href={`https://evemaps.dotlan.net/system/${encodeURIComponent(system.name.replace(/ /g, "_"))}`}
            target="_blank" rel="noopener noreferrer"
          >
            Dotlan ↗
          </a>
        )}
        <a
          className={styles.linkBtn}
          href={`https://zkillboard.com/system/${system.id}/`}
          target="_blank" rel="noopener noreferrer"
        >
          zKill ↗
        </a>
      </div>
    </section>
  );
}
