import React, { useState } from "react";
import styles from "./RegionMap.module.css";
import { bubbleRadius, regionViewBox, killShare } from "./chartGeom.js";

// Where the corp fights, on the New Eden region map. Every k-space region is a
// faint dot on the region jump graph (the backdrop — `base`, bundled SDE); each
// region we fought in is a bubble sized by engagements and colored by how they
// went: green where we mostly killed, red where we mostly died, neutral gray at
// an even split. The busiest few are labeled, the rest name themselves on
// hover/focus, and a click opens that region in the Map tab.
//
// The view frames the regions we actually fought in rather than all of New
// Eden: a corp that lives in three regions would otherwise get three specks in
// a sea of empty map.

const LABELED = 6;

// Diverging color: two poles through a neutral midpoint (never a hue there).
export function shareColor(share) {
  if (share == null) return "var(--text-faint)";
  const t = Math.round(Math.abs(share - 0.5) * 2 * 100);
  return `color-mix(in srgb, ${share >= 0.5 ? "var(--sell)" : "var(--danger)"} ${t}%, var(--text-dim))`;
}

export default function RegionMap({ regions, base, onRegion }) {
  const [active, setActive] = useState(null);
  const placed = (regions || []).filter((r) => Number.isFinite(r.x) && Number.isFinite(r.y) && r.kills + r.losses > 0);
  if (placed.length === 0) return null;

  const max = Math.max(...placed.map((r) => r.kills + r.losses));
  const vb = regionViewBox(placed);
  // Map units per CSS pixel is roughly vb.w / panel width (~560px); sizes below
  // are in map units and scaled so marks hold a steady on-screen size.
  const u = vb.w / 560;
  const nodes = base?.nodes || [];
  const pos = new Map(nodes.map(([id, , x, y]) => [id, [x, y]]));
  const ours = new Set(placed.map((r) => r.regionId));
  // Biggest first in the DOM would hide small bubbles under large ones — draw
  // large first, small on top.
  const ordered = [...placed].sort((a, b) => (b.kills + b.losses) - (a.kills + a.losses));
  const labeled = new Set(ordered.slice(0, LABELED).map((r) => r.region));
  const offMap = (regions || []).filter((r) => !Number.isFinite(r.x) && r.kills + r.losses > 0);
  const a = active ? placed.find((r) => r.region === active) : null;

  return (
    <div className={styles.wrap}>
      <svg
        className={styles.map}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        role="group"
        aria-label={`Regions we fought in: ${ordered.slice(0, 5).map((r) => `${r.region} ${r.kills} kills ${r.losses} losses`).join("; ")}`}
      >
        {(base?.jumps || []).map(([f, t]) => {
          const p = pos.get(f);
          const q = pos.get(t);
          return p && q ? <line key={`${f}-${t}`} className={styles.jump} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} strokeWidth={u} /> : null;
        })}
        {nodes.map(([id, , x, y]) => (ours.has(id) ? null : <circle key={id} className={styles.bgDot} cx={x} cy={y} r={2.5 * u} />))}
        {ordered.map((r) => {
          const n = r.kills + r.losses;
          const rad = bubbleRadius(n, max) * u;
          const label = `${r.region}: ${r.kills} kill${r.kills === 1 ? "" : "s"}, ${r.losses} loss${r.losses === 1 ? "" : "es"}`;
          return (
            <g
              key={r.region}
              className={styles.node}
              tabIndex={0}
              role="button"
              aria-label={`${label}. Open in Map.`}
              onClick={() => onRegion?.(r.region)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRegion?.(r.region); } }}
              onPointerEnter={() => setActive(r.region)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(r.region)}
              onBlur={() => setActive(null)}
            >
              {/* Surface ring so overlapping bubbles stay separate marks. */}
              <circle cx={r.x} cy={r.y} r={rad} fill={shareColor(killShare(r.kills, r.losses))} className={styles.bubble} strokeWidth={2 * u} />
              {(labeled.has(r.region) || active === r.region) && (
                <text className={styles.label} x={r.x} y={r.y + rad + 13 * u} fontSize={11.5 * u} strokeWidth={3 * u}>{r.region}</text>
              )}
            </g>
          );
        })}
      </svg>

      <div className={styles.foot}>
        <span className={styles.legend} aria-hidden="true">
          mostly losses
          <span className={styles.ramp} />
          mostly kills
          <span className={styles.sizeKey}><span className={styles.sizeDotS} /><span className={styles.sizeDotL} /> more fights</span>
        </span>
        <span className={styles.readout}>
          {a ? (
            <><b>{a.region}</b> · {a.kills} kill{a.kills === 1 ? "" : "s"} · {a.losses} loss{a.losses === 1 ? "" : "es"} · click to open in Map</>
          ) : (
            <>Hover a region for its tally; click to open it in the Map.</>
          )}
        </span>
      </div>
      {offMap.length > 0 && (
        <p className={styles.off}>
          Not on the map (W-space and the like): {offMap.map((r) => `${r.region} ${r.kills}/${r.losses}`).slice(0, 4).join(" · ")}{offMap.length > 4 ? ` · +${offMap.length - 4} more` : ""}
        </p>
      )}
    </div>
  );
}
