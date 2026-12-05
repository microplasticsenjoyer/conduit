import React, { useEffect, useMemo, useState } from "react";
import styles from "./JumpRouteMap.module.css";
import { secColor, fmtSec } from "./hunterLogic.js";
import { fmtLy, fmtInt, lastHourStale, jumpDeltaLabel } from "./jumpLogic.js";
import {
  projectUniverse, regionCentroids, regionLabels, secBandPaths, dotRadius, gatePaths, routeFrame, framePad, dangerDots, dangerRadius, killScale,
  pathPoints, arcFor, arcPath, polyline,
} from "./jumpMap.js";
import { placeLabels } from "./mapOverlays.js";
import { usePanZoom } from "../lib/usePanZoom.js";
import { useUnitsPerPixel } from "../lib/useUnitsPerPixel.js";

// The Jump Planner's route map (0.118.0) — Dotlan's jump-route map in the
// site's look (the stargate web, region names, each jump an arc over it,
// framed tight on the route), plus what Dotlan doesn't draw: each launch point's range circle,
// a stop's swap-in alternatives on hover (click one to use it), 24h kills
// around the route, the first quieter route dashed, Lancer sightings on the
// trip, and the corp's cyno spots.
//
// Geometry is jumpMap.js's (real light years, north up); this file is drawing
// only. Everything drawn at a constant on-screen size divides by
// useUnitsPerPixel, the Universe Map's rule.

/**
 * The background — the stargates, every system by security colour, and the
 * region names that fit — drawn once per universe and zoom. The gate lines
 * hold their width on screen with non-scaling-stroke rather than `unit`; the
 * system dots are filled circles sized by dotRadius (see secBandPaths for why
 * they are no longer round-capped zero-length strokes).
 */
const Background = React.memo(function Background({ bands, gates, regions, unit }) {
  return (
    <>
      <g aria-hidden="true">
        <path d={gates.inner} className={styles.gate} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        <path d={gates.cross} className={styles.gateCross} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      </g>
      <g className={styles.regions} aria-hidden="true">
        {regions.map((r) => (
          <text key={r.name} x={r.x} y={r.y} fontSize={10 * unit} textAnchor="middle" className={styles.regionName}>
            {r.name}
          </text>
        ))}
      </g>
      <g aria-hidden="true">
        {bands.map((b) => (
          <path key={b.color} d={b.d} fill={b.color} className={styles.bgDots} />
        ))}
      </g>
    </>
  );
});

export default function RouteMap({ u, plan, range, activity, spots, onUse }) {
  const proj = useMemo(() => projectUniverse(u), [u]);
  const gates = useMemo(() => gatePaths(u, proj), [u, proj]);
  const regions = useMemo(() => regionCentroids(u, proj), [u, proj]);

  const route = useMemo(() => plan.stops.map((s) => u.index.get(s.id)), [plan.stops, u]);
  // The stargate stretch into a high-sec destination (0.119.0): the landing
  // system, then every system the gates pass through.
  const gateStops = plan.gateEnd?.stops ?? null;
  const gatePath = useMemo(
    () => (gateStops ? [route[route.length - 1], ...gateStops.map((s) => u.index.get(s.id))] : null),
    [gateStops, route, u],
  );
  const routeKey = [...route, ...(gatePath ?? [])].join(",");
  // Keyed on the route's systems, not the plan object: the plan is rebuilt on
  // every fatigue edit, price or spot load, and a re-fit then would throw away
  // the pilot's pan and zoom.
  const frame = useMemo(
    () => routeFrame(proj, routeKey ? routeKey.split(",").map(Number) : [], framePad(range), { minSize: 8 }),
    [proj, routeKey, range],
  );

  const { vb, setVb, svgRef, handlers, zoomBy, reset } = usePanZoom(proj.bounds);
  // Open on the route, and re-fit whenever the route changes. Declared after
  // usePanZoom, so this runs after its own reset-to-world on mount.
  useEffect(() => {
    setVb({ ...frame });
  }, [frame, setVb]);

  const unit = useUnitsPerPixel(svgRef, vb) ?? vb.w / 900;
  const dotR = dotRadius(unit);
  const bands = useMemo(() => secBandPaths(u, proj, dotR), [u, proj, dotR]);
  const shownRegions = useMemo(() => regionLabels(regions, 10 * unit), [regions, unit]);
  const killR = unit * killScale(frame.w, vb.w);

  const [focus, setFocus] = useState(null); // a stop index that has alternatives
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    setFocus(null);
    setPinned(false);
  }, [routeKey]);

  const altsByK = useMemo(() => new Map(plan.alternatives.map((g) => [g.k, g])), [plan.alternatives]);
  const group = focus != null ? altsByK.get(focus) : null;

  const danger = useMemo(
    () => dangerDots(u, proj, activity, frame, { margin: range, lastHourStale: lastHourStale(activity) }),
    [u, proj, activity, frame, range],
  );
  const spotIdx = useMemo(
    () => [...(spots || [])].map((id) => u.index.get(id)).filter((i) => i != null),
    [spots, u],
  );
  const safer = plan.safer?.status === "shown" ? plan.safer.route.stops.map((s) => u.index.get(s.id)) : null;
  // Every system on the trip a Lancer was seen in (0.120.0): stops and gates.
  const lancerMarks = [...plan.stops, ...(gateStops ?? [])]
    .filter((s) => s.lancer)
    .map((s) => ({ i: u.index.get(s.id), name: s.name }))
    .filter((m) => m.i != null);

  const pts = useMemo(() => pathPoints(proj, route), [proj, route]);
  const arcs = useMemo(() => pts.slice(1).map((q, k) => arcFor(pts[k], q)), [pts]);
  const launch = route.slice(0, -1);
  const stopR = 5.5 * unit;

  // Labels: every stop always; a focused stop's alternatives; LY on each hop.
  const labelNodes = useMemo(() => {
    const nodes = plan.stops.map((s, k) => ({
      id: `s${k}`,
      x: pts[k].x,
      y: pts[k].y,
      r: stopR,
      text: k === 0 ? s.name : `${k} · ${s.name}`,
      priority: 100 - k,
      must: k === 0 || k === plan.stops.length - 1,
    }));
    if (gatePath) {
      const end = gatePath[gatePath.length - 1];
      nodes.push({ id: "gEnd", x: proj.px[end], y: proj.py[end], r: stopR, text: u.name[end], priority: 99, must: true });
    }
    if (group) {
      for (const a of group.list) {
        if (a.current) continue;
        const i = u.index.get(a.id);
        nodes.push({ id: `a${a.id}`, x: proj.px[i], y: proj.py[i], r: stopR * 0.65, text: a.name, priority: 10 });
      }
    }
    return nodes;
  }, [plan.stops, pts, stopR, group, u, proj, gatePath]);
  const labelSize = 11 * unit;
  const labels = useMemo(() => placeLabels(labelNodes, labelSize), [labelNodes, labelSize]);

  const focusStop = (k, { pin = false } = {}) => {
    if (!altsByK.has(k)) return;
    if (pin) {
      const same = pinned && focus === k;
      setPinned(!same);
      setFocus(same ? null : k);
    } else if (!pinned) {
      setFocus(k);
    }
  };
  const blurStop = () => {
    if (!pinned) setFocus(null);
  };

  const summary = `Route map: ${plan.stops.map((s) => s.name).join(" → ")}, ${plan.totals.jumps} jump${plan.totals.jumps === 1 ? "" : "s"}, ${fmtLy(plan.totals.ly)} light years.`;
  const neighbours = focus != null ? new Set([focus - 1, focus + 1]) : null;

  return (
    <div className={styles.wrap}>
      <div className={styles.mapBox}>
        <svg
          ref={svgRef}
          className={styles.map}
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          role="img"
          aria-label={summary}
          {...handlers}
        >
          <Background bands={bands} gates={gates} regions={shownRegions} unit={unit} />

          {/* Range circles around every launch point; a focused stop's neighbours stand out. */}
          <g aria-hidden="true">
            {launch.map((i, k) => (
              <circle
                key={`r${k}`}
                cx={proj.px[i]}
                cy={proj.py[i]}
                r={range}
                className={neighbours?.has(k) ? styles.rangeOn : styles.range}
                strokeWidth={1.5 * unit}
                strokeDasharray={neighbours?.has(k) ? undefined : `${5 * unit} ${3 * unit}`}
              />
            ))}
          </g>

          {/* 24h ship kills around the route: red rings (filled dots are the null-sec background), under the route, stops and labels. */}
          <g aria-hidden="true">
            {danger.dots.map((d) => (
              <circle
                key={`d${d.index}`}
                cx={proj.px[d.index]}
                cy={proj.py[d.index]}
                r={dangerRadius(d.kills) * killR}
                className={styles.danger}
                strokeWidth={1.3 * unit}
              >
                <title>{`${u.name[d.index]}: ${fmtInt(d.kills)} ship kills in 24 h`}</title>
              </circle>
            ))}
          </g>

          {safer ? (
            <path d={arcPath(pathPoints(proj, safer))} className={styles.saferLine} strokeWidth={2 * unit} strokeDasharray={`${6 * unit} ${4 * unit}`} />
          ) : null}
          {/* Each jump an arc, as on Dotlan — a straight line would read as one more stargate. */}
          <path d={arcPath(pts)} className={styles.routeLine} strokeWidth={2.6 * unit} />
          {/* The gates into a high-sec destination: straight, like the stargates under them, dotted. */}
          {gatePath ? (
            <g aria-hidden="true">
              <polyline
                points={polyline(pathPoints(proj, gatePath))}
                className={styles.gatePathLine}
                strokeWidth={2 * unit}
                strokeDasharray={`${1.5 * unit} ${3 * unit}`}
              />
              {gatePath.slice(1).map((i, k) => (
                <circle key={`gp${k}`} cx={proj.px[i]} cy={proj.py[i]} r={k === gatePath.length - 2 ? stopR * 1.1 : stopR * 0.5} fill={secColor(u.sec[i])} className={k === gatePath.length - 2 ? styles.stopEnd : styles.stop} strokeWidth={1.4 * unit}>
                  <title>{`${u.name[i]} ${fmtSec(u.sec[i])} — gate ${k + 1} of ${gatePath.length - 1}`}</title>
                </circle>
              ))}
            </g>
          ) : null}

          {/* Light years on each jump, just outside the top of its arc. */}
          <g aria-hidden="true" className={styles.legLabels}>
            {plan.legs.map((leg, k) => (
              <text
                key={`l${k}`}
                x={arcs[k].apex.x + arcs[k].nx * 9 * unit}
                y={arcs[k].apex.y + arcs[k].ny * 9 * unit + 3 * unit}
                fontSize={9 * unit}
                textAnchor="middle"
                className={leg.borderline ? styles.legTight : styles.legLy}
                strokeWidth={2.5 * unit}
              >
                {fmtLy(leg.ly)}
              </text>
            ))}
          </g>

          {/* The corp's cyno spots. */}
          <g aria-hidden="true">
            {spotIdx.map((i) => (
              <rect
                key={`sp${i}`}
                x={proj.px[i] - 4 * unit}
                y={proj.py[i] - 4 * unit}
                width={8 * unit}
                height={8 * unit}
                transform={`rotate(45 ${proj.px[i]} ${proj.py[i]})`}
                className={styles.spot}
                strokeWidth={1.4 * unit}
              >
                <title>{`${u.name[i]} — one of the corp's cyno spots`}</title>
              </rect>
            ))}
          </g>

          {/* A focused stop's swap-in alternatives: click one to use it. */}
          {group ? (
            <g>
              {group.list
                .filter((a) => !a.current)
                .map((a) => {
                  const i = u.index.get(a.id);
                  return (
                    <circle
                      key={`alt${a.id}`}
                      cx={proj.px[i]}
                      cy={proj.py[i]}
                      r={stopR * 0.65}
                      className={styles.alt}
                      strokeWidth={1.6 * unit}
                      role="button"
                      tabIndex={0}
                      aria-label={`Stop at ${a.name} instead`}
                      onClick={() => onUse(a.name, group.leg)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onUse(a.name, group.leg);
                        }
                      }}
                    >
                      <title>{`${a.name} — ${fmtLy(a.lyIn)} in, ${fmtLy(a.lyOut)} out${a.activity.kills24 != null ? `, ⚔ ${a.activity.kills24} in 24 h` : ""}. Click to stop here instead.`}</title>
                    </circle>
                  );
                })}
            </g>
          ) : null}

          {/* The stops. */}
          <g>
            {plan.stops.map((s, k) => {
              const end = k === 0 || k === plan.stops.length - 1;
              const canFocus = altsByK.has(k);
              return (
                <g
                  key={`s${k}`}
                  className={canFocus ? styles.stopFocusable : undefined}
                  onMouseEnter={canFocus ? () => focusStop(k) : undefined}
                  onMouseLeave={canFocus ? blurStop : undefined}
                  onClick={canFocus ? () => focusStop(k, { pin: true }) : undefined}
                  onFocus={canFocus ? () => focusStop(k) : undefined}
                  onBlur={canFocus ? blurStop : undefined}
                  tabIndex={canFocus ? 0 : undefined}
                  role={canFocus ? "button" : undefined}
                  aria-label={canFocus ? `Show alternatives for ${s.name}` : undefined}
                >
                  {s.hot ? <circle cx={pts[k].x} cy={pts[k].y} r={stopR * 2.1} className={styles.hotRing} strokeWidth={1.6 * unit} /> : null}
                  <circle
                    cx={pts[k].x}
                    cy={pts[k].y}
                    r={end ? stopR * 1.25 : stopR}
                    fill={secColor(s.sec)}
                    className={end ? styles.stopEnd : focus === k ? styles.stopOn : styles.stop}
                    strokeWidth={1.6 * unit}
                  >
                    <title>{`${s.name} ${fmtSec(s.sec)} · ${s.region}${s.activity.kills24 != null ? ` · ⚔ ${s.activity.kills24} in 24 h` : ""}`}</title>
                  </circle>
                </g>
              );
            })}
          </g>

          {/* Lancer sightings: a red triangle over the system, a ⚠ in its title. */}
          <g aria-hidden="true">
            {lancerMarks.map((m) => {
              const x = proj.px[m.i];
              const y = proj.py[m.i] - stopR * 2.3;
              const h = stopR * 1.5;
              return (
                <path key={`lc${m.i}`} d={`M ${x} ${y - h} L ${x + h * 0.9} ${y + h * 0.55} L ${x - h * 0.9} ${y + h * 0.55} Z`} className={styles.lancerMark} strokeWidth={1.2 * unit}>
                  <title>{`⚠ ${m.name}: a Lancer dreadnought was seen here in the last week`}</title>
                </path>
              );
            })}
          </g>

          {/* Names, placed so none overlap. */}
          <g aria-hidden="true" className={styles.labels}>
            {labelNodes.map((n) => {
              const p = labels.get(n.id);
              if (!p) return null;
              return (
                <text
                  key={n.id}
                  x={p.x}
                  y={p.y}
                  textAnchor={p.anchor}
                  fontSize={labelSize}
                  className={n.id.startsWith("a") ? styles.altLabel : styles.stopLabel}
                  strokeWidth={3 * unit}
                >
                  {n.text}
                </text>
              );
            })}
          </g>
        </svg>
        <div className={styles.controls}>
          <button type="button" className={styles.ctrl} onClick={() => setVb({ ...frame })} title="Fit the route">
            ⌖ Route
          </button>
          <button type="button" className={styles.ctrl} onClick={reset} title="Show all of New Eden">
            ⤢ New Eden
          </button>
          <button type="button" className={styles.ctrl} onClick={() => zoomBy(0.7)} aria-label="Zoom in">
            +
          </button>
          <button type="button" className={styles.ctrl} onClick={() => zoomBy(1.4)} aria-label="Zoom out">
            −
          </button>
        </div>
      </div>
      <Legend
        danger={danger}
        safer={!!safer}
        spots={spotIdx.length > 0}
        hasAlternatives={plan.alternatives.length > 0}
        gateInto={gatePath ? u.name[gatePath[gatePath.length - 1]] : null}
        highsecKills={activity?.covers === "kspace"}
        saferDelta={plan.safer?.delta ?? 1}
        lancers={lancerMarks.length > 0}
      />
    </div>
  );
}

// The legend's security key: a dot each for high, low and null-sec, the colours the background uses.
const SEC_KEY = [1.0, 0.7, 0.5, 0.3, 0.1, 0.0];

export function Legend({ danger, safer, spots, hasAlternatives, gateInto = null, highsecKills = false, saferDelta = 1, lancers = false }) {
  return (
    <div className={styles.legend}>
      <span className={styles.key}>
        <span className={styles.swRoute} aria-hidden="true" /> route — each arc is one jump
      </span>
      {gateInto ? (
        <span className={styles.key}>
          <span className={styles.swGatePath} aria-hidden="true" /> by stargate into {gateInto}
        </span>
      ) : null}
      {safer ? (
        <span className={styles.key}>
          <span className={styles.swSafer} aria-hidden="true" /> quieter route ({jumpDeltaLabel(saferDelta)})
        </span>
      ) : null}
      <span className={styles.key}>
        <span className={styles.swSec} aria-hidden="true">
          {SEC_KEY.map((sec) => (
            <span key={sec} className={styles.swSecDot} style={{ background: secColor(sec) }} />
          ))}
        </span>{" "}
        systems by security, high → null
      </span>
      <span className={styles.key}>
        <span className={styles.swGate} aria-hidden="true" /> stargates (brighter across a region border)
      </span>
      <span className={styles.key}>
        <span className={styles.swRange} aria-hidden="true" /> jump range from each stop
      </span>
      {danger.known ? (
        <span className={styles.key}>
          <span className={styles.swDanger} aria-hidden="true" /> ship kills, 24 h{highsecKills ? "" : ", low & null-sec"} (bigger = more)
        </span>
      ) : (
        <span className={styles.key}>no kill reading — kills aren't drawn</span>
      )}
      <span className={styles.key}>
        <span className={styles.swHot} aria-hidden="true" /> ⚔ kill in the last hour
      </span>
      {spots ? (
        <span className={styles.key}>
          <span className={styles.swSpot} aria-hidden="true" /> our cyno spot
        </span>
      ) : null}
      {lancers ? (
        <span className={styles.key}>
          <span className={styles.swLancer} aria-hidden="true" /> ⚠ Lancer seen in the last week
        </span>
      ) : null}
      <p className={styles.caption}>
        {hasAlternatives ? "Hover or tap a stop to see what you could stop at instead; click one to use it. " : ""}
        Range circles are drawn flat, from above: a system inside one can still be out of reach above or below. The
        alternatives list is exact.
      </p>
    </div>
  );
}
