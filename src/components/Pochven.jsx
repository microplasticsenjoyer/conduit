import React, { useEffect, useMemo, useRef, useState } from "react";
import styles from "./Pochven.module.css";
import InfoTip from "./InfoTip.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import StatTile from "./StatTile.jsx";
import { loadJumpData, SystemField } from "./JumpPlanner.jsx";
import { secColor, fmtSec } from "./hunterLogic.js";
import {
  planPochven, normalizeFilament, fmtJumps, exitBand, FILAMENTS, HUBS, KRAI, KIND_LABELS, LAYOUT, EXIT_LY,
  DEFAULT_FILAMENT, DEFAULT_TO,
} from "./pochven.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";

// Pochven (0.176.0) — the Triglavian region as a logistics short cut: a
// filament in, the internal gates across, and a C729 wormhole or Proximity
// filament out near the destination. The fourth inner tab of Routes
// (Routes.jsx). All static: computed in the browser from the bundled universe
// by pochven.js, no endpoint, no polling. See docs/features/pochven.md.

export default function Pochven() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let off = false;
    setLoadError(null);
    loadJumpData()
      .then((d) => !off && setData(d))
      .catch(() => !off && setLoadError("Couldn't load the map data — check your connection and try again."));
    return () => {
      off = true;
    };
  }, [attempt]);

  return (
    <div className={styles.page}>
      <p className={styles.pageNote}>Filament in · cross the triangle · exit near your destination · for small haulers and fleets</p>
      {loadError ? (
        <div className="errorBanner">
          {loadError}{" "}
          <button type="button" className={styles.btnGhost} onClick={() => setAttempt((n) => n + 1)}>
            ↻ Try again
          </button>
        </div>
      ) : !data ? (
        <SkeletonRows rows={8} label="Loading the map of New Eden" />
      ) : (
        <PochvenView u={data.u} />
      )}
    </div>
  );
}

/** The caution line — the Route Planner's warning notice, always shown under the controls. */
export function RiskNote() {
  return (
    <div className={styles.notice} data-warn="1" role="note">
      <b>⚠ Pochven is null-sec.</b> Triglavian and EDENCOM fleets shoot anyone without standing, bubbles work, local
      is delayed and warp speed is 30% slower. <b>Subcapitals only</b>: filaments carry 5 or 15 ships, exit holes take
      up to battleships — no freighters or capitals. Scout the exit before the hauler commits.
    </div>
  );
}

function initialState() {
  return {
    to: readUrlParam("to") ?? DEFAULT_TO,
    from: readUrlParam("from") ?? "",
    filament: normalizeFilament(readUrlParam("fil") ?? DEFAULT_FILAMENT),
  };
}

/** The page proper, once the universe is loaded. `initial` seeds the render test. */
export function PochvenView({ u, initial = null }) {
  const [state, setState] = useState(() => initial ?? initialState());
  const set = (patch) => setState((s) => ({ ...s, ...patch }));

  useEffect(() => {
    if (initial) return;
    writeUrlParams({
      to: state.to && state.to !== DEFAULT_TO ? state.to : null,
      from: state.from || null,
      fil: state.filament !== DEFAULT_FILAMENT ? state.filament : null,
    });
  }, [state, initial]);

  const plan = useMemo(() => planPochven(u, state), [u, state]);
  const fil = FILAMENTS.find((f) => f.value === state.filament);

  return (
    <div className={styles.body}>
      <div className={styles.bar}>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>Destination</span>
          <span className={styles.row}>
            <SystemField u={u} value={state.to} onCommit={(v) => set({ to: v || DEFAULT_TO })} placeholder="Destination" label="Destination" />
          </span>
          <span className={styles.hubs} role="group" aria-label="Trade hubs">
            {HUBS.map((h) => (
              <button
                key={h}
                type="button"
                className={state.to.toLowerCase() === h.toLowerCase() ? styles.segOn : styles.segBtn}
                aria-pressed={state.to.toLowerCase() === h.toLowerCase()}
                onClick={() => set({ to: h })}
              >
                {h}
              </button>
            ))}
          </span>
        </label>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>
            Coming from{" "}
            <InfoTip label="About the start">
              Optional. A filament works from anywhere in k-space, so where you start only matters for the gate route
              it&apos;s compared with.
            </InfoTip>
          </span>
          <span className={styles.row}>
            <SystemField u={u} value={state.from} onCommit={(v) => set({ from: v })} placeholder="Start (optional)" label="Coming from" />
          </span>
        </label>
        <label className={styles.cell}>
          <span className={styles.cellLabel}>Filament in</span>
          <select className={styles.select} value={state.filament} onChange={(e) => set({ filament: normalizeFilament(e.target.value) })}>
            {FILAMENTS.map((f) => <option key={f.value} value={f.value}>{f.label}{f.note ? ` (${f.note})` : ""}</option>)}
          </select>
          <span className={styles.hint}>{fil.items}</span>
        </label>
      </div>

      <RiskNote />

      {plan.error ? <div className="errorBanner">{plan.error}</div> : (
        <>
          {plan.fromError ? <div className={styles.notice} data-warn="1">{plan.fromError} Showing Pochven alone.</div> : null}
          <Summary plan={plan} filament={fil} from={state.from} />
          <TriangleMap plan={plan} filament={fil} />
          <ExitHints plan={plan} u={u} />
          <Landings plan={plan} filament={fil} />
          <FilamentTable plan={plan} onPick={(v) => set({ filament: v })} />
          <ModelNote />
        </>
      )}
    </div>
  );
}

/** Pure. The summary's one-sentence answer, in the Route Planner's verdict voice. */
export function pochvenVerdict(plan, filament) {
  const p = plan.plan;
  if (!p) return { tone: "bad", text: `No Pochven exit reaches ${plan.dest.name}.` };
  if (plan.saved == null) return { tone: "flat", text: `About ${fmtJumps(p.expected)} jumps to ${plan.dest.name} with a ${filament.label} filament — add a start to compare with the gates.` };
  if (plan.saved <= 0) return { tone: "flat", text: "Pochven doesn't beat the gates on this trip — fly the gate route." };
  return { tone: "good", text: `Pochven saves about ${fmtJumps(plan.saved)} jumps (${plan.gates} → ≈ ${fmtJumps(p.expected)}) with a ${filament.label} filament.` };
}

export function Summary({ plan, filament, from }) {
  const p = plan.plan;
  const dest = plan.dest.name;
  const v = pochvenVerdict(plan, filament);
  return (
    <section className={styles.summary}>
      <div className={styles.verdict} data-tone={v.tone}>{v.text}</div>
      <div className={styles.tiles}>
      <StatTile
        label="Gates only"
        tone={plan.gates != null ? "buy" : undefined}
        value={plan.gates != null ? `${plan.gates} jumps` : "—"}
        sub={plan.gates != null ? `${from} → ${dest}` : plan.fromError ? "start not recognized" : from ? "no gate route" : "add a start to compare"}
      />
      <StatTile
        label={`Via Pochven · ${filament.label}`}
        big
        value={p ? `≈ ${fmtJumps(p.expected)} jumps` : "No route"}
        sub={p ? `${fmtJumps(p.best)} if lucky · ${fmtJumps(p.worst)} worst landing` : `no exit reaches ${dest}`}
      />
      <StatTile
        label="Saved"
        tone={plan.saved > 0 ? "sell" : undefined}
        value={plan.saved == null ? "—" : plan.saved > 0 ? `≈ ${fmtJumps(plan.saved)} jumps` : "None"}
        sub={plan.saved == null ? null : plan.saved > 0 ? "on average, before scanning time" : "the gates are shorter"}
      />
      </div>
    </section>
  );
}

const SHAPE = 30; // half a node's width in map units

/** The triangle, as in the doc: each system tinted by how close its exit lands to the destination. */
export function TriangleMap({ plan, filament }) {
  const top = new Set(plan.hints.slice(0, 3).filter((s) => s.avg != null).map((s) => s.name));
  const lands = new Set(plan.landings.map((l) => l.name));
  // On a phone the map is wider than the screen: open it centered on the
  // triangle rather than at its left edge.
  const wrap = useRef(null);
  useEffect(() => {
    const el = wrap.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>Pochven to {plan.dest.name}</h2>
        <span className={styles.meta}>average jumps from each system&apos;s exit<span className={styles.swipe}> · swipe to see it all</span></span>
      </div>
      <div className={styles.mapWrap} ref={wrap}>
        <svg className={styles.map} viewBox="0 0 1080 780" role="img" aria-label={`Pochven's 27 systems with the average jumps from each one's exit to ${plan.dest.name}`}>
          {KRAI.map((k, n) => (
            <text key={k.value} className={styles.kraiLabel} x={[553, 330, 800][n]} y={[340, 610, 610][n]} textAnchor="middle">{k.label}</text>
          ))}
          {plan.edges.map(([a, b]) => (
            <line key={`${a}-${b}`} className={styles.edge} x1={LAYOUT[a][0] + 20} y1={LAYOUT[a][1] + 20} x2={LAYOUT[b][0] + 20} y2={LAYOUT[b][1] + 20} />
          ))}
          {plan.systems.map((s) => {
            const [x0, y0] = LAYOUT[s.name];
            const x = x0 + 20;
            const y = y0 + 20;
            const band = exitBand(s.avg);
            return (
              <g key={s.name} className={styles.node} data-band={band ?? "none"} data-land={lands.has(s.name) ? "1" : undefined}>
                <title>{`${s.name} · ${KIND_LABELS[s.kind]} · exit ≈ ${fmtJumps(s.avg)} jumps to ${plan.dest.name} (best ${fmtJumps(s.best)})`}</title>
                {s.kind === "home" ? (
                  <polygon className={styles.shape} points={`${x},${y - SHAPE - 3} ${x + SHAPE + 3},${y} ${x},${y + SHAPE + 3} ${x - SHAPE - 3},${y}`} />
                ) : s.kind === "border" ? (
                  <circle className={styles.shape} cx={x} cy={y} r={SHAPE} />
                ) : (
                  <rect className={styles.shape} x={x - SHAPE} y={y - SHAPE + 4} width={SHAPE * 2} height={(SHAPE - 4) * 2} rx="3" />
                )}
                <text className={styles.nodeName} x={x} y={y - 4} textAnchor="middle">{s.name.length > 9 ? `${s.name.slice(0, 8)}…` : s.name}</text>
                <text className={styles.nodeVal} x={x} y={y + 15} textAnchor="middle">{top.has(s.name) ? "★ " : ""}{fmtJumps(s.avg)}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className={styles.legend}>
        <span><span className={styles.key} data-band="0" /> ≤3</span>
        <span><span className={styles.key} data-band="1" /> ≤6</span>
        <span><span className={styles.key} data-band="2" /> ≤10</span>
        <span><span className={styles.key} data-band="3" /> ≤15</span>
        <span><span className={styles.key} data-band="4" /> 15+ jumps</span>
        <span>◆ home · ● border · ■ internal</span>
        <span><span className={styles.keyLand} /> lands with {filament.label}</span>
        <span>★ best exits</span>
      </div>
    </section>
  );
}

/** Where to scan for an exit: the Pochven systems whose exits land closest. */
export function ExitHints({ plan, u }) {
  const rows = plan.hints.slice(0, 6);
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>Where to look for an exit</h2>
        <span className={styles.meta}>scan the C729, or wait out the timer and use a Proximity filament</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th className={styles.left}>Exit from</th>
              <th>Avg</th>
              <th>Best</th>
              <th>
                High-sec{" "}
                <InfoTip label="About the high-sec share">Share of the systems an exit can land in that are high-sec (0.5 and up).</InfoTip>
              </th>
              <th className={styles.left}>Closest landing</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.name}>
                <td className={styles.left}>
                  <b className={styles.sysName}>{s.name}</b> <span className={styles.dim}>{KIND_LABELS[s.kind]}</span>
                </td>
                <td>{fmtJumps(s.avg)}</td>
                <td>{s.best ?? "—"}</td>
                <td>{s.highsec == null ? "—" : `${Math.round(s.highsec * 100)}%`}</td>
                <td className={styles.left}>
                  {s.bestExit == null ? <span className={styles.dim}>—</span> : (
                    <>
                      {u.name[s.bestExit]}{" "}
                      <span style={{ color: secColor(u.sec[s.bestExit]) }}>{fmtSec(u.sec[s.bestExit])}</span>
                      <span className={styles.dim}> · {s.best} j</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Each place the chosen filament can drop you, and the crossing from there. */
export function Landings({ plan, filament }) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>If you land in…</h2>
        <span className={styles.meta}>{filament.label} filament · {plan.landings.length} possible systems, each as likely</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th className={styles.left}>Land in</th>
              <th className={styles.left}>Cross to</th>
              <th>Gates</th>
              <th>Exit ≈</th>
              <th>Total ≈</th>
            </tr>
          </thead>
          <tbody>
            {plan.landings.map((l) => (
              <tr key={l.name}>
                <td className={styles.left}><b className={styles.sysName}>{l.name}</b></td>
                <td className={styles.left}>
                  {l.exitAt == null ? <span className={styles.dim}>no exit reaches it</span>
                    : l.inside === 0 ? <span className={styles.dim}>exit right here</span>
                      : <span className={styles.path}>{l.path.slice(1).join(" → ")}</span>}
                </td>
                <td>{l.inside ?? "—"}</td>
                <td>{l.total == null ? "—" : fmtJumps(l.total - l.inside - 1)}</td>
                <td><b>{fmtJumps(l.total)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The filament cheat sheet: what each one is called, where it lands, and how it does for this trip. */
export function FilamentTable({ plan, onPick }) {
  const best = Math.min(...plan.filaments.filter((f) => f.expected != null && f.value !== "home").map((f) => f.expected));
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>Filaments in</h2>
        <span className={styles.meta}>each lands in a random system of its set</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th className={styles.left}>Filament</th>
              <th className={styles.left}>Items</th>
              <th>To {plan.dest.name} ≈</th>
              <th>Range</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {plan.filaments.map((f) => (
              <tr key={f.value} data-on={plan.filament === f.value ? "1" : undefined}>
                <td className={styles.left}>
                  <b className={styles.sysName}>{f.label}</b>
                  {f.note ? <span className={styles.dim}> · {f.note}</span> : null}
                </td>
                <td className={styles.left}><span className={styles.items}>{f.items}</span></td>
                <td>{f.expected === best ? <b className={styles.bestVal}>{fmtJumps(f.expected)}</b> : fmtJumps(f.expected)}</td>
                <td>{f.best == null ? "—" : `${fmtJumps(f.best)}–${fmtJumps(f.worst)}`}</td>
                <td>
                  {plan.filament === f.value ? <span className={styles.dim}>shown</span> : (
                    <button type="button" className={styles.btnGhost} onClick={() => onPick(f.value)}>Show</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ModelNote() {
  return (
    <div className={styles.foot}>
      How these are worked out{" "}
      <InfoTip label="About the jump estimates">
        Each Pochven system&apos;s exit can land in any k-space system within {EXIT_LY} ly of it — exactly where a
        Proximity &apos;Extraction&apos; filament throws you, and the neighborhood its static C729 wormhole opens into.
        Every landing counts as equally likely, and the exit counts as one jump. Inside, the crossing never goes through
        a home system (its conduit gate needs 6.0 Triglavian standing). Scanning time isn&apos;t included.
      </InfoTip>{" "}
      · Pochven&apos;s layout never changes, so nothing here is live — check kills on the Map before you go.
    </div>
  );
}
