import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./BuildCalculator.module.css";
import InfoTip from "./InfoTip.jsx";
import PriceHistory from "./PriceHistory.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { MyPricesBar, MyPricesPanel, PriceEditorRow, UnitCell, useMyPrices } from "./BuildMyPrices.jsx";
import { fmtIsk, timeAgo } from "../lib/format.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import {
  STRUCTURES, RIGS, DEFAULTS, MAX_RUNS, RECENT_KEY,
  computeBuild, normalizeInputs, readSettings, writeSettings, pushRecent, encodeMake, decodeMake,
  fmtPct, profitTone, adjustedPriceMap, manufacturingIndices, withEsi, parseIskInput,
  STORE_KEY, costStack, priceLadder, compareSystems, feeSummary,
  comparisonSystems, visibleComparison, QUIET_INDEX, readPins, togglePin, PINS_KEY, NEARBY_JUMPS, DEFAULT_NEARBY_JUMPS,
} from "./buildCalcLogic.js";
import { esiTable } from "./esiTables.js";

// The Build Calculator (0.152.0, Trade menu, where Market Signals was): what a
// blueprint job costs and what it makes, after material efficiency, the
// structure and rig, the job installation cost and the trading fees.
//
// One read — GET /api/build, plus ESI's adjusted prices and cost indices read
// straight from ESI — per blueprint + system; every other input is
// applied client-side by buildCalcLogic.js, so a change of runs, ME or fees
// re-prices instantly. Deep-linkable: &bp= and &sys= (merge helpers), &runs=
// and &me= when they differ from the defaults, &ask= for an asking price. The
// rest of the form is remembered per browser.

const IMG = "https://images.evetech.net/types";

// The Jump Planner's bundled universe (gates + security), for "same build
// elsewhere" — loaded once, only after a build with a system is on screen.
let universePromise = null;
function loadUniverse() {
  if (!universePromise) {
    universePromise = import("../lib/jumpUniverse.js").catch((err) => {
      universePromise = null;
      throw err;
    });
  }
  return universePromise;
}

const NEARBY_KEY = "conduit:build:nearbyJumps";

function readNearby() {
  try {
    const n = Number(localStorage.getItem(NEARBY_KEY));
    return NEARBY_JUMPS.includes(n) ? n : DEFAULT_NEARBY_JUMPS;
  } catch { return DEFAULT_NEARBY_JUMPS; }
}

function readRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") ?? []; } catch { return []; }
}

function storage() {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
}

// The fees fold (0.182.0) starts open for a member who has never saved the
// form — they should see what the numbers assume — and folded after that.
function hasSavedSettings() {
  try { return !!storage()?.getItem(STORE_KEY); } catch { return false; }
}

function initialInputs() {
  const saved = readSettings(storage());
  const runs = readUrlParam("runs");
  const me = readUrlParam("me");
  const cme = readUrlParam("cme");
  return normalizeInputs({ ...saved, runs: runs ?? saved.runs, me: me ?? saved.me, componentMe: cme ?? saved.componentMe });
}

export default function BuildCalculator({ auth }) {
  const [name, setName] = useState(() => readUrlParam("bp") ?? "");
  const [system, setSystem] = useState(() => readUrlParam("sys") ?? (() => {
    try { return localStorage.getItem("conduit:build:system") ?? ""; } catch { return ""; }
  })());
  const [inputs, setInputs] = useState(initialInputs);
  // What the numeric fields show while being typed in — applied on every
  // valid keystroke, so an emptied field doesn't snap back mid-edit.
  const [draft, setDraft] = useState(() => ({ ...initialInputs() }));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [recent, setRecent] = useState(readRecent);
  const [systems, setSystems] = useState([]);
  // Materials the member builds instead of buying (0.180.0): type ids, reset
  // with each new blueprint. Not remembered — a different hull has different parts.
  const [built, setBuilt] = useState([]);
  const reqRef = useRef(0);
  const dataBpRef = useRef(null);
  // A shared link's Build choices (&make=), applied once its blueprint loads.
  const pendingMakeRef = useRef(readUrlParam("make"));
  // The member's asking price per unit (0.181.0), as typed ("2.5b"). Page
  // state and the link (&ask=), never stored: it belongs to one item.
  const [ask, setAsk] = useState(() => readUrlParam("ask") ?? "");
  // ESI's cost index table as read for the last Calculate (null when no
  // system was named or it couldn't be read) — the system comparison's input.
  const [indices, setIndices] = useState(null);
  const [feesOpen, setFeesOpen] = useState(() => !hasSavedSettings());
  // Same build elsewhere: the gate map, how far to look, and pinned systems.
  const [universe, setUniverse] = useState(null);
  const [nearJumps, setNearJumps] = useState(readNearby);
  const [pins, setPins] = useState(() => readPins(storage()));
  // My prices (0.183.0): the member's own material prices, saved to their account.
  const mine = useMyPrices(auth);
  const resetMineSession = mine.resetSession;

  const load = useCallback(async (bpName, sysName) => {
    const n = String(bpName ?? "").trim();
    if (!n) return;
    const id = ++reqRef.current;
    setLoading(true);
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const qs = new URLSearchParams({ name: n });
      if (String(sysName ?? "").trim()) qs.set("system", String(sysName).trim());
      const [res, adjusted, indices] = await Promise.all([
        fetch(`/api/build?${qs}`, { headers: { Authorization: `Bearer ${token}` } }),
        esiTable("/markets/prices/", adjustedPriceMap),
        String(sysName ?? "").trim() ? esiTable("/industry/systems/", manufacturingIndices) : Promise.resolve(null),
      ]);
      const body = await res.json().catch(() => ({}));
      if (id !== reqRef.current) return;
      if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
      setData(withEsi(body, { adjusted, indices }));
      setIndices(indices);
      // Read the previous blueprint before the ref moves: the updater below
      // may run later, during the next render.
      const sameBlueprint = (body.blueprint?.typeId ?? null) === dataBpRef.current;
      dataBpRef.current = body.blueprint?.typeId ?? null;
      const pendingMake = pendingMakeRef.current;
      pendingMakeRef.current = null;
      if (pendingMake) setBuilt(decodeMake(body, pendingMake));
      else if (!sameBlueprint) setBuilt([]);
      // "Just this build" prices belong to the blueprint they were set on.
      if (!sameBlueprint) resetMineSession();
      const label = body.product?.name ?? n;
      setRecent((prev) => {
        const next = pushRecent(prev, label);
        try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
        return next;
      });
    } catch (err) {
      if (id === reqRef.current) { setError(err.message); setData(null); setIndices(null); }
    } finally {
      if (id === reqRef.current) setLoading(false);
    }
  }, [auth, resetMineSession]);

  // A deep link opens on its result.
  useEffect(() => {
    if (name.trim()) load(name, system);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The curated industry systems, as suggestions for the system field. Any
  // system name works; these are just one click away.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/industry/indices")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!cancelled && Array.isArray(j?.systems)) setSystems(j.systems); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    writeSettings(storage(), inputs);
    writeUrlParams({
      runs: inputs.runs !== DEFAULTS.runs ? inputs.runs : null,
      me: inputs.me !== DEFAULTS.me ? inputs.me : null,
    });
  }, [inputs]);

  // The Build choices ride in the link (&make=, plus &cme= when building at a
  // component ME other than 0), so Copy link shares the build as costed.
  useEffect(() => {
    if (!data) return;
    const make = encodeMake(data, built);
    writeUrlParams({
      make,
      cme: make && inputs.componentMe !== DEFAULTS.componentMe ? inputs.componentMe : null,
    });
  }, [data, built, inputs.componentMe]);

  const askPrice = parseIskInput(ask);
  useEffect(() => {
    writeUrlParams({ ask: askPrice !== null ? askPrice : null });
  }, [askPrice]);

  function submit(e) {
    e?.preventDefault();
    const n = name.trim();
    if (!n) return;
    pendingMakeRef.current = null; // a link's Build choices were for its own blueprint
    // An asking price belongs to one item: Calculating another clears it here,
    // before the answer lands, so a price typed meanwhile is kept.
    const shown = [data?.product?.name, data?.blueprint?.name].filter(Boolean).map((x) => x.toLowerCase());
    if (!shown.includes(n.toLowerCase())) setAsk("");
    writeUrlParams({ bp: n, sys: system.trim() || null });
    try { localStorage.setItem("conduit:build:system", system.trim()); } catch { /* private mode */ }
    load(n, system);
  }

  // A row of the system comparison: re-Calculate the same blueprint there.
  // The Build choices and asking price stay — it's the same item.
  function pickSystem(sysName) {
    // The item on screen, not whatever is half-typed in the name box: the
    // asking price and Build choices belong to it.
    const n = data?.product?.name ?? data?.blueprint?.name ?? "";
    if (!n) return;
    setName(n);
    setSystem(sysName);
    pendingMakeRef.current = null;
    writeUrlParams({ bp: n, sys: sysName });
    try { localStorage.setItem("conduit:build:system", sysName); } catch { /* private mode */ }
    load(n, sysName);
  }

  // The − / + buttons beside Runs and ME.
  function step(key, delta, min, max) {
    const next = Math.min(max, Math.max(min, (Number(inputs[key]) || 0) + delta));
    setField(key, next);
  }

  function setField(key, value) {
    setDraft((d) => ({ ...d, [key]: value }));
    if (value === "" || value === null) return;
    setInputs((cur) => normalizeInputs({ ...cur, [key]: value }));
  }

  function commitField(key) {
    // On blur: an empty or out-of-range field shows what is actually applied.
    setDraft((d) => ({ ...d, [key]: inputs[key] }));
  }

  const myPrices = mine.map;
  const result = useMemo(
    () => (data ? computeBuild(data, inputs, built, { askPrice, myPrices }) : null),
    [data, inputs, built, askPrice, myPrices],
  );
  const pricing = useMemo(() => ({ ask, setAsk }), [ask]);

  const components = useMemo(() => ({
    toggle: (typeId) => setBuilt((cur) => (cur.includes(typeId) ? cur.filter((x) => x !== typeId) : [...cur, typeId])),
    setAll: (on) => setBuilt(on ? Object.keys(data?.components ?? {}).map(Number) : []),
    me: draft.componentMe,
    setMe: (v) => setField("componentMe", v),
    commitMe: () => commitField("componentMe"),
  }), [data, draft.componentMe, inputs]); // eslint-disable-line react-hooks/exhaustive-deps
  const isStation = inputs.structure === "station";
  const hasSystem = !!data?.system;
  useEffect(() => {
    if (!hasSystem || universe) return undefined;
    let cancelled = false;
    loadUniverse().then((mod) => { if (!cancelled) setUniverse(mod); }).catch(() => {});
    return () => { cancelled = true; };
  }, [hasSystem, universe]);

  const nearby = useMemo(
    () => (universe && data?.system ? comparisonSystems(universe, data.system.id, { maxJumps: nearJumps, pins }) : []),
    [universe, data, nearJumps, pins],
  );
  const compareRows = useMemo(
    () => (data ? compareSystems(data, inputs, built, { askPrice, myPrices, systems: nearby, indices }) : []),
    [data, inputs, built, askPrice, myPrices, nearby, indices],
  );
  const compareOpts = {
    jumps: nearJumps,
    setJumps: (n) => {
      setNearJumps(n);
      try { localStorage.setItem(NEARBY_KEY, String(n)); } catch { /* private mode */ }
    },
    togglePin: (id) => setPins((cur) => {
      const next = togglePin(cur, id);
      try { localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    }),
    ready: !!universe,
  };

  return (
    <div className={styles.wrap}>
      <form className={styles.panel} onSubmit={submit}>
        <div className={styles.lookup}>
          <label className={styles.field}>
            <span className={styles.label}>Blueprint or item</span>
            <input
              className={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Caracal or Caracal Blueprint"
              list="build-recent"
              autoComplete="off"
              spellCheck={false}
              maxLength={100}
            />
            <datalist id="build-recent">
              {recent.map((r) => <option key={r} value={r} />)}
            </datalist>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>
              Build system
              <InfoTip label="About the build system">
                Its manufacturing cost index sets the job installation cost (read live from ESI). Any system works;
                the suggestions are popular industry systems. Its security also sets your rig&apos;s bonus.
              </InfoTip>
            </span>
            <input
              className={styles.input}
              value={system}
              onChange={(e) => setSystem(e.target.value)}
              placeholder="e.g. Jita"
              list="build-systems"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
            />
            <datalist id="build-systems">
              {systems.map((s) => (
                <option key={s.systemId} value={s.systemName}>{`${(s.manufacturingIndex * 100).toFixed(2)}%`}</option>
              ))}
            </datalist>
          </label>
          <button type="submit" className={styles.go} disabled={!name.trim() || loading}>
            {loading ? "Loading…" : "Calculate"}
          </button>
        </div>

        <div className={styles.jobRow}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="build-runs">Runs</label>
            <span className={styles.stepper}>
              <button type="button" className={styles.stepBtn} aria-label="One run fewer"
                disabled={inputs.runs <= 1} onClick={() => step("runs", -1, 1, MAX_RUNS)}>−</button>
              <input
                id="build-runs" className={styles.input} type="number" inputMode="numeric" min={1} max={MAX_RUNS} step={1}
                value={draft.runs} onChange={(e) => setField("runs", e.target.value)} onBlur={() => commitField("runs")}
              />
              <button type="button" className={styles.stepBtn} aria-label="One run more"
                disabled={inputs.runs >= MAX_RUNS} onClick={() => step("runs", 1, 1, MAX_RUNS)}>+</button>
            </span>
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="build-me">Material efficiency</label>
            <span className={styles.stepper}>
              <button type="button" className={styles.stepBtn} aria-label="ME one lower"
                disabled={inputs.me <= 0} onClick={() => step("me", -1, 0, 10)}>−</button>
              <input
                id="build-me" className={styles.input} type="number" inputMode="numeric" min={0} max={10} step={1}
                value={draft.me} onChange={(e) => setField("me", e.target.value)} onBlur={() => commitField("me")}
              />
              <button type="button" className={styles.stepBtn} aria-label="ME one higher"
                disabled={inputs.me >= 10} onClick={() => step("me", 1, 0, 10)}>+</button>
            </span>
          </div>
          <label className={styles.field}>
            <span className={styles.label}>Structure</span>
            <select className={styles.input} value={inputs.structure} onChange={(e) => setField("structure", e.target.value)}>
              {STRUCTURES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>
              Rig
              <InfoTip label="About rigs">
                A material rig&apos;s bonus is ×1 in high-sec, ×1.9 in low-sec and ×2.1 in null-sec and
                wormholes, from the build system&apos;s security. NPC stations take no rigs.
              </InfoTip>
            </span>
            <select
              className={styles.input} value={isStation ? "none" : inputs.rig} disabled={isStation}
              onChange={(e) => setField("rig", e.target.value)}
            >
              {RIGS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
        </div>

        <details className={styles.fees} open={feesOpen} onToggle={(e) => setFeesOpen(e.currentTarget.open)}>
          <summary className={styles.feesSummary}>
            <span className={styles.label}>Fees and trading</span>
            <span className={styles.feesLine}>{feeSummary(inputs)}</span>
            <span className={styles.feesToggle} aria-hidden="true">{feesOpen ? "Hide" : "Change"}</span>
          </summary>
          <div className={styles.grid}>
            <label className={styles.field}>
              <span className={styles.label}>
                Facility tax %
                <InfoTip label="About facility tax">
                  0.25% at an NPC station. A player structure&apos;s owner sets its own rate — check the
                  industry window.
                </InfoTip>
              </span>
              <input
                className={styles.input} type="number" inputMode="decimal" min={0} max={50} step={0.01}
                value={draft.facilityTaxPct} onChange={(e) => setField("facilityTaxPct", e.target.value)}
                onBlur={() => commitField("facilityTaxPct")}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>
                SCC surcharge %
                <InfoTip label="About the SCC surcharge">
                  CCP&apos;s surcharge on every industry job, charged on the estimated item value. 4% unless CCP
                  changes it.
                </InfoTip>
              </span>
              <input
                className={styles.input} type="number" inputMode="decimal" min={0} max={50} step={0.1}
                value={draft.sccPct} onChange={(e) => setField("sccPct", e.target.value)} onBlur={() => commitField("sccPct")}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Materials bought</span>
              <select className={styles.input} value={inputs.buyFrom} onChange={(e) => setField("buyFrom", e.target.value)}>
                <option value="sell">Sell orders</option>
                <option value="buy">Buy orders + broker</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>
                Product sold
                <InfoTip label="About selling">
                  A sell order pays the broker fee and sales tax; selling straight into buy orders pays sales tax only;
                  an item exchange contract pays neither — how capitals are sold, since they can&apos;t enter high-sec.
                  Buying materials with buy orders adds the broker fee on them too.
                </InfoTip>
              </span>
              <select className={styles.input} value={inputs.sellTo} onChange={(e) => setField("sellTo", e.target.value)}>
                <option value="sell">Sell order</option>
                <option value="buy">Into buy orders</option>
                <option value="contract">Contract (no fees)</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Broker fee %</span>
              <input
                className={styles.input} type="number" inputMode="decimal" min={0} max={100} step={0.01}
                value={draft.brokerFeePct} onChange={(e) => setField("brokerFeePct", e.target.value)}
                onBlur={() => commitField("brokerFeePct")}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Sales tax %</span>
              <input
                className={styles.input} type="number" inputMode="decimal" min={0} max={100} step={0.01}
                value={draft.salesTaxPct} onChange={(e) => setField("salesTaxPct", e.target.value)}
                onBlur={() => commitField("salesTaxPct")}
              />
            </label>
          </div>
        </details>
      </form>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {loading && !data && <SkeletonRows rows={6} label="Loading blueprint" />}
      {!data && !loading && !error && (
        <div className={styles.empty}>
          Name a blueprint — or the item it builds — and press Calculate. Tech II blueprints work too
          (invention isn&apos;t costed); reactions aren&apos;t covered.
        </div>
      )}
      {result && <BuildResult data={data} result={result} components={components} pricing={pricing} mine={mine} compare={{ rows: compareRows, pick: pickSystem, loading, ...compareOpts }} />}
    </div>
  );
}

/** Everything under the form. Exported for buildCalcRender.test.js. */
export function BuildResult({ data, result, components = null, pricing = null, compare = null, mine = null }) {
  const r = result;
  // The material whose price editor is open ("<typeId>" or "<parent>-<typeId>").
  const [editKey, setEditKey] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const editRow = (key, line) => (mine && editKey === key
    ? <PriceEditorRow key={`edit-${key}`} line={line} mine={mine} onClose={() => setEditKey(null)} />
    : null);
  const unit = (key, line, unpricedLabel) => (
    <UnitCell line={line} mine={mine} unpricedLabel={unpricedLabel} editing={editKey === key}
      onEdit={() => setEditKey(editKey === key ? null : key)} />
  );
  const product = data.product ?? {};
  const sys = data.system;
  const buildable = r.lines.filter((l) => l.buildable).length;
  const jitaSide = r.inputs.sellTo === "buy" ? "Jita buy" : "Jita sell";
  const saleLabel = r.saleSource === "ask" ? "your asking price"
    : r.saleSource === "average" ? "EVE-wide average"
    : jitaSide;
  const profitSub = r.profit === null ? "not stated"
    : !r.jobIncluded ? "job cost not included"
    : r.saleSource === "average" ? "at the EVE-wide average"
    : r.saleSource === "ask" ? "at your asking price"
    : "after every cost and fee";

  return (
    <div className={styles.result}>
      <Verdict data={data} r={r} profitSub={profitSub} />

      {r.notes.length > 0 && (
        <ul className={styles.notes}>
          {r.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}

      <SalePrice r={r} pricing={pricing} jitaSide={jitaSide} />

      <div className={styles.columns}>
        <section className={`${styles.card} ${styles.stickyCard}`}>
          <h3 className={styles.cardTitle}>Breakdown</h3>
          <Breakdown r={r} sys={sys} saleLabel={saleLabel} />
          <p className={styles.basis}>
            Jita 4-4 prices from Fuzzwork{data.pricedAt ? `, ${timeAgo(data.pricedAt)}` : ""}.
            {r.bonuses.structurePct || r.bonuses.rigPct
              ? ` Materials −${r.bonuses.structurePct}% structure, −${+r.bonuses.rigPct.toFixed(2)}% rig.`
              : ""}
            {r.myPriced.count > 0 ? " Materials in orange use your prices." : ""}
            {" "}Invention, copying and hauling aren&apos;t included.
          </p>
        </section>

        <section className={styles.card}>
          <h3 className={styles.cardTitle}>Materials</h3>
          {mine && <MyPricesBar mine={mine} open={panelOpen} setOpen={setPanelOpen} />}
          {mine && panelOpen && <MyPricesPanel mine={mine} />}
          {buildable > 0 && components && (
            <div className={styles.makeBar}>
              <span className={styles.makeHint}>
                {buildable === 1 ? "1 component" : `${buildable} components`} you can build yourself
                <InfoTip label="About building components">
                  Switch a component to Build to cost it from its own blueprint: its materials at Jita (bought the
                  same way as the rest), in the same structure, rig and system, plus that job&apos;s installation
                  cost. Spare units from a whole run aren&apos;t credited. One level deep — a component&apos;s own
                  parts are always bought.
                </InfoTip>
              </span>
              <span className="segNav" role="group" aria-label="Build or buy every component">
                <button type="button" className={`segBtn ${r.builtCount === 0 ? "segOn" : ""}`} aria-pressed={r.builtCount === 0}
                  onClick={() => components.setAll(false)}>Buy all</button>
                <button type="button" className={`segBtn ${r.builtCount === buildable ? "segOn" : ""}`} aria-pressed={r.builtCount === buildable}
                  onClick={() => components.setAll(true)}>Build all</button>
              </span>
              <label className={styles.meField}>
                <span>Component ME</span>
                <input
                  className={styles.input} type="number" inputMode="numeric" min={0} max={10} step={1}
                  value={components.me} onChange={(e) => components.setMe(e.target.value)} onBlur={components.commitMe}
                />
              </label>
            </div>
          )}
          {data.componentsChecked === false && (
            <p className={styles.recheck}>
              Some materials weren&apos;t checked for a blueprint yet — press Calculate again to see if you can build them.
            </p>
          )}
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.left}>Material</th>
                  <th className={styles.perRun}>Per run</th>
                  <th>Needed</th>
                  <th>Unit</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {r.lines.map((l) => (
                  <React.Fragment key={l.typeId}>
                    <tr className={l.built ? styles.builtRow : l.mine ? styles.mineRow : undefined}>
                      <td className={styles.left}>
                        <span className={styles.matName}>
                          <img src={`${IMG}/${l.typeId}/icon?size=32`} alt="" width={20} height={20} loading="lazy" />
                          {l.name ?? `Type ${l.typeId}`}
                        </span>
                        {l.buildable && components && (
                          <span className={styles.makeRow}>
                            <span className="segNav" role="group" aria-label={`Buy or build ${l.name ?? "this component"}`}>
                              <button type="button" className={`segBtn ${l.built ? "" : "segOn"}`} aria-pressed={!l.built}
                                onClick={() => l.built && components.toggle(l.typeId)}>Buy</button>
                              <button type="button" className={`segBtn ${l.built ? "segOn" : ""}`} aria-pressed={l.built}
                                onClick={() => !l.built && components.toggle(l.typeId)}>Build</button>
                            </span>
                            {l.built && <Saving line={l} />}
                          </span>
                        )}
                      </td>
                      <td className={styles.perRun}>{l.baseQuantity.toLocaleString()}</td>
                      <td>{l.quantity.toLocaleString()}</td>
                      <td>{unit(String(l.typeId), l, l.built ? "—" : "no price")}</td>
                      <td>{l.value === null ? "—" : fmtIsk(l.value)}</td>
                    </tr>
                    {!l.built && editRow(String(l.typeId), l)}
                    {l.built && l.build.lines.map((s) => (
                      <React.Fragment key={`${l.typeId}-${s.typeId}`}>
                      <tr className={`${styles.subLine} ${s.mine ? styles.mineRow : ""}`}>
                        <td className={styles.left}>
                          <span className={styles.matName}>
                            <img src={`${IMG}/${s.typeId}/icon?size=32`} alt="" width={16} height={16} loading="lazy" />
                            {s.name ?? `Type ${s.typeId}`}
                          </span>
                        </td>
                        <td className={styles.perRun}>{s.baseQuantity.toLocaleString()}</td>
                        <td>{s.quantity.toLocaleString()}</td>
                        <td>{unit(`${l.typeId}-${s.typeId}`, s)}</td>
                        <td>{s.value === null ? "—" : fmtIsk(s.value)}</td>
                      </tr>
                      {editRow(`${l.typeId}-${s.typeId}`, s)}
                      </React.Fragment>
                    ))}
                    {l.built && (
                      <tr className={styles.subLine}>
                        <td className={styles.left}>
                          Job · {l.build.runs.toLocaleString()} run{l.build.runs === 1 ? "" : "s"}
                          {l.build.spare > 0 ? ` · ${l.build.spare.toLocaleString()} spare` : ""}
                        </td>
                        <td className={styles.perRun} /><td /><td />
                        <td>{l.build.job ? fmtIsk(l.build.job.total) : "not included"}</td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {compare && data.system && data.indicesAvailable && <CompareSystems compare={compare} />}

      {product.typeId ? <PriceHistory typeId={product.typeId} name={product.name} /> : null}
    </div>
  );
}

/**
 * The Breakdown (0.182.0): costs, then the sale, then the profit — one line
 * each, with the colored dots of the verdict's cost bar. The job cost's parts
 * (EIV, system cost, facility tax, SCC, component jobs) and the sale fees'
 * parts fold under their line, so the card reads in five lines and the detail
 * is one tap away.
 */
function Breakdown({ r, sys, saleLabel }) {
  const job = r.job;
  const isk = (v) => (v === null || v === undefined ? "—" : `${fmtIsk(v)} ISK`);
  const compJobs = r.builtCount > 0 && r.componentJobGaps.length < r.builtCount ? r.componentJobs : null;
  const jobValue = job || compJobs !== null ? (job?.total ?? 0) + (compJobs ?? 0) : null;
  const fees = r.inputs.sellTo === "contract" || r.gross === null ? null : (r.saleBroker ?? 0) + (r.salesTax ?? 0);
  const jobNote = !job && compJobs !== null ? "component jobs only"
    : r.componentJobGaps.length > 0 && r.builtCount > 0 ? "some component jobs not included" : null;
  return (
    <div className={styles.flow}>
      <div className={styles.flowRow}>
        <span className={styles.flowName}><i className={styles.dot} data-key="materials" />Materials{r.builtCount > 0 ? " bought" : ""}</span>
        <span className={styles.flowValue}>{r.materialCost === null ? `${fmtIsk(r.materialPartial)} + ${r.missing} unpriced` : isk(r.materialCost + (r.materialBroker ?? 0))}</span>
        {r.inputs.buyFrom === "buy" && r.materialBroker !== null && r.materialBroker > 0 && (
          <span className={styles.flowNote}>incl. {fmtIsk(r.materialBroker)} broker fee on buy orders</span>
        )}
        {r.myPriced.count > 0 && (
          <span className={styles.flowNote}>{r.myPriced.count} of {r.myPriced.of} at your prices</span>
        )}
      </div>

      <details className={styles.flowFold}>
        <summary className={styles.flowRow}>
          <span className={styles.flowName}>
            <i className={styles.dot} data-key="job" />Job cost<span className={styles.chev} aria-hidden="true" />
          </span>
          <span className={styles.flowValue}>{jobValue === null ? "not included" : isk(jobValue)}</span>
          {jobNote && <span className={styles.flowNote}>{jobNote}</span>}
        </summary>
        <div className={styles.flowDetail}>
          {job ? (
            <>
              <div><span>Item value (EIV{job.estimated?.length ? ", estimated" : ""})</span><span>{isk(job.eiv)}</span></div>
              <div><span>System cost · {((sys?.costIndex ?? 0) * 100).toFixed(2)}% index</span><span>{isk(job.systemCost)}</span></div>
              <div><span>Facility tax</span><span>{isk(job.facilityTax)}</span></div>
              <div><span>SCC surcharge</span><span>{isk(job.scc)}</span></div>
            </>
          ) : (
            <div><span>Main job</span><span>not included</span></div>
          )}
          {r.builtCount > 0 && (
            <div><span>Component jobs</span><span>{compJobs === null ? "not included" : isk(compJobs)}</span></div>
          )}
          <p className={styles.flowHelp}>
            CCP charges the job on the estimated item value: the blueprint&apos;s ME0 materials at CCP&apos;s adjusted
            prices (ME, structures and rigs don&apos;t lower it), times the system&apos;s cost index less the
            structure&apos;s bonus, plus facility tax and the SCC surcharge.
            {job?.estimated?.length ? " A material with no adjusted price is valued at ESI's average, else Jita sell." : ""}
            {r.builtCount > 0 ? " Each component you build is its own job, costed the same way." : ""}
          </p>
        </div>
      </details>

      <div className={`${styles.flowRow} ${styles.flowTotal}`}>
        <span className={styles.flowName}>Total cost</span>
        <span className={styles.flowValue}>{isk(r.totalCost)}</span>
      </div>

      <div className={styles.flowRow}>
        <span className={styles.flowName}>{r.inputs.sellTo === "contract" ? "Contract" : "Sale"} at {saleLabel}</span>
        <span className={styles.flowValue}>{isk(r.gross)}</span>
      </div>

      {fees !== null && (
        <details className={styles.flowFold}>
          <summary className={styles.flowRow}>
            <span className={styles.flowName}>
              <i className={styles.dot} data-key="fees" />Sale fees<span className={styles.chev} aria-hidden="true" />
            </span>
            <span className={styles.flowValue}>−{fmtIsk(fees)} ISK</span>
          </summary>
          <div className={styles.flowDetail}>
            {r.inputs.sellTo === "sell" && <div><span>Broker fee · {+r.inputs.brokerFeePct}%</span><span>−{fmtIsk(r.saleBroker)} ISK</span></div>}
            <div><span>Sales tax · {+r.inputs.salesTaxPct}%</span><span>−{fmtIsk(r.salesTax)} ISK</span></div>
            <div><span>You receive</span><span>{isk(r.net)}</span></div>
          </div>
        </details>
      )}

      <div className={`${styles.flowRow} ${styles.flowProfit}`}>
        <span className={styles.flowName}>Profit</span>
        <span className={styles.flowValue} data-tone={profitTone(r.profit)}>{isk(r.profit)}</span>
      </div>
    </div>
  );
}

const STACK_LABELS = { materials: "Materials", job: "Job cost", fees: "Sale fees", profit: "Profit", loss: "Loss" };

/**
 * The verdict card (0.182.0): the item, the profit or loss in large type, and
 * a bar of where the sale goes. It replaced the item header and the four
 * StatTiles, which on a phone took two rows and said Profit twice for one unit.
 */
function Verdict({ data, r, profitSub }) {
  const product = data.product ?? {};
  const sys = data.system;
  const tone = profitTone(r.profit);
  const isk = (v) => (v === null || v === undefined ? "—" : `${fmtIsk(v)} ISK`);
  const noJob = r.jobIncluded ? "" : ", no job cost";
  return (
    <section className={styles.verdict} aria-label="Result">
      <div className={styles.verdictTop}>
        <div className={styles.productHead}>
          {product.typeId ? (
            <img className={styles.icon} src={`${IMG}/${product.typeId}/icon?size=64`} alt="" width={48} height={48} loading="lazy" />
          ) : null}
          <div className={styles.productText}>
            <div className={styles.productName}>{product.name ?? data.blueprint?.name ?? "Unknown item"}</div>
            <div className={styles.meta}>
              {r.inputs.runs} run{r.inputs.runs === 1 ? "" : "s"} · {r.units.toLocaleString()} unit{r.units === 1 ? "" : "s"} ·
              ME {r.inputs.me}
              {sys ? ` · ${sys.name} (${sys.security === null ? "?" : sys.security.toFixed(1)})` : ""}
            </div>
          </div>
        </div>
        <div className={styles.verdictMain}>
          <span className={styles.label}>Profit</span>
          <span className={styles.verdictValue} data-tone={tone}>{isk(r.profit)}</span>
          <span className={styles.verdictSub}>{profitSub}</span>
          {r.myPriced.count > 0 && (
            <span className={styles.mineTag}>
              {r.myPriced.count} of {r.myPriced.of} materials at your prices
              {r.myPriced.free > 0 ? `, ${r.myPriced.free} free` : ""}
            </span>
          )}
        </div>
      </div>

      <CostBar r={r} />

      <dl className={styles.verdictFigs}>
        <div>
          <dt className={styles.label}>Margin</dt>
          <dd data-tone={profitTone(r.margin)}>{fmtPct(r.margin)}</dd>
          <dd className={styles.figSub}>{r.returnOnCost === null ? "of revenue" : `${fmtPct(r.returnOnCost)} on cost${noJob}`}</dd>
        </div>
        <div>
          <dt className={styles.label}>Cost per unit</dt>
          <dd>{isk(r.costPerUnit)}</dd>
          <dd className={styles.figSub}>{r.costPerUnit !== null && !r.jobIncluded ? "job cost not included" : "materials, job and fees"}</dd>
        </div>
        {r.units > 1 && (
          <div>
            <dt className={styles.label}>Profit per unit</dt>
            <dd data-tone={profitTone(r.profitPerUnit)}>{isk(r.profitPerUnit)}</dd>
            <dd className={styles.figSub}>{r.units.toLocaleString()} units</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** Where the sale goes: costs stacked, then the profit, or the loss past the sale line. */
function CostBar({ r }) {
  const st = costStack(r);
  if (!st) return null;
  const tail = st.profit ?? st.loss;
  const legend = [...st.parts, ...(tail ? [tail] : [])];
  return (
    <figure className={styles.costBar}>
      <div className={styles.stack} role="img"
        aria-label={legend.map((p) => `${STACK_LABELS[p.key]} ${fmtIsk(p.value)} ISK`).join(", ") + `, sale ${fmtIsk(st.gross)} ISK${st.jobMissing ? ", job cost not included" : ""}`}>
        {st.parts.map((p) => (
          <span key={p.key} className={styles.seg} data-key={p.key} style={{ width: `${p.pct}%` }} />
        ))}
        {st.profit && <span className={styles.seg} data-key="profit" style={{ width: `${st.profit.pct}%` }} />}
        {st.loss && <span className={styles.lossTail} style={{ left: `${st.salePct}%` }} />}
        <span className={styles.saleLine} style={{ left: `${st.salePct}%` }} data-edge={st.salePct > 70 ? "right" : "left"}>
          <span>Sale {fmtIsk(st.gross)}</span>
        </span>
      </div>
      <figcaption className={styles.legend}>
        {legend.map((p) => (
          <span key={p.key}><i data-key={p.key} />{STACK_LABELS[p.key]} {fmtIsk(p.value)}</span>
        ))}
        {st.jobMissing && <span className={styles.legendGap}>Job cost not included</span>}
      </figcaption>
    </figure>
  );
}

const LADDER_LABELS = { breakEven: "Break-even", ask: "Your price", average: "EVE-wide avg" };

/**
 * What the product is valued at (0.181.0; a number line since 0.182.0): the
 * break-even, the Jita price, CCP's EVE-wide average and the member's asking
 * price as markers, red below break-even and green above, with the one in use
 * marked. Tapping a market marker fills the asking price with it. Capitals
 * have no Jita market, so the average (or an asking price) is what gives them
 * a profit at all.
 */
function SalePrice({ r, pricing, jitaSide }) {
  const per = r.units === 1 ? "" : " per unit";
  const invalid = !!pricing && pricing.ask.trim() !== "" && r.saleSource !== "ask";
  const ladder = priceLadder(r);
  const label = (k) => (k === "jita" ? jitaSide : LADDER_LABELS[k]);
  const missing = [
    r.jitaSale === null ? `no ${jitaSide} orders` : null,
    r.referencePrice === null ? "no EVE-wide average" : null,
    r.breakEven === null ? "no break-even (cost not stated)" : null,
  ].filter(Boolean);
  return (
    <section className={styles.priceBar} aria-label="Sale price">
      <div className={styles.priceHead}>
        <span className={styles.label}>
          Sale price{per}
          <InfoTip label="About the sale price">
            Break-even is the lowest price that covers the total cost after this sale&apos;s fees (broker fee and sales
            tax for a sell order, sales tax into buy orders, none on a contract) — below it, in red, the build loses
            ISK. The EVE-wide average is CCP&apos;s price from real trades in every region (ESI&apos;s market prices):
            the reference for what Jita doesn&apos;t sell, like capitals. A guide, not an order you can fill, and
            hull only — a killmail&apos;s value also counts the fit and cargo. Tap a price under the line to use it as your asking price.
          </InfoTip>
        </span>
        <span className={styles.priceUse}>
          {r.saleSource === null ? "no sale price" : `using ${r.saleSource === "jita" ? jitaSide : r.saleSource === "ask" ? "your asking price" : "the EVE-wide average"}`}
        </span>
      </div>

      {ladder && (
        <>
          {/* The line carries only shapes; the names and prices sit in the key
              under it, so close prices (an asking price a hair above Jita) can
              never print over each other (0.182.1). */}
          <div className={styles.ladder} aria-hidden="true">
            <div className={styles.axis}
              style={ladder.breakEvenPct === null ? undefined : { "--be": `${ladder.breakEvenPct}%` }}
              data-zones={ladder.breakEvenPct === null ? undefined : "1"} />
            {ladder.marks.map((m) => (
              <span key={m.key} className={styles.pin} data-key={m.key} data-in-use={m.inUse ? "1" : undefined}
                style={{ left: `${m.pct}%` }} />
            ))}
          </div>
          <ul className={styles.ladderKey}>
            {ladder.marks.map((m) => {
              const canUse = pricing && (m.key === "breakEven" || ((m.key === "jita" || m.key === "average") && !m.inUse));
              const body = (
                <>
                  <i className={styles.keyMark} data-key={m.key} data-in-use={m.inUse ? "1" : undefined} />
                  <span className={styles.keyName}>{label(m.key)}</span>
                  <span className={styles.keyValue}>{fmtIsk(m.value)}</span>
                  {m.inUse ? <span className={styles.inUse}>in use</span> : null}
                </>
              );
              return (
                <li key={m.key}>
                  {canUse ? (
                    <button type="button" className={styles.keyItem}
                      onClick={() => pricing.setAsk(fmtIsk(m.value).toLowerCase())}
                      aria-label={`Use ${label(m.key)}, ${fmtIsk(m.value)} ISK, as your asking price`}>
                      {body}
                    </button>
                  ) : (
                    <span className={styles.keyItem} data-in-use={m.inUse ? "1" : undefined}>{body}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {missing.length > 0 && <p className={styles.priceMissing}>{missing.join(" · ")}</p>}

      {pricing && (
        <label className={`${styles.field} ${styles.askField}`}>
          <span className={styles.label}>
            Your asking price{per}
            <InfoTip label="About the asking price">
              What you&apos;d sell one for — on a contract, in a low-sec market, to a buyer you know. It overrides the
              Jita and EVE-wide prices for profit and margin. Takes 2.5b, 2450m or a plain number. Leave it empty to
              use the market.
            </InfoTip>
          </span>
          <span className={styles.askRow}>
            <input
              className={styles.input}
              value={pricing.ask}
              onChange={(e) => pricing.setAsk(e.target.value)}
              placeholder={r.referencePrice ? `e.g. ${fmtIsk(r.referencePrice).toLowerCase()}` : "e.g. 2.5b"}
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              maxLength={24}
              aria-invalid={invalid || undefined}
            />
            {pricing.ask !== "" && (
              <button type="button" className={styles.clearAsk} onClick={() => pricing.setAsk("")}>Clear</button>
            )}
          </span>
          {invalid && <span className={styles.askError}>Not a price — try 2.5b or 2450m.</span>}
        </label>
      )}
    </section>
  );
}

/**
 * The same build in nearby systems (0.182.0): every system within a few gate
 * jumps of the build system, any security, plus the member's pinned systems,
 * re-costed in the browser from ESI's cost index table the page already read
 * — no request of its own. A row switches the build to that system; the star
 * pins it (per browser) so it is always compared, however far.
 */
function CompareSystems({ compare }) {
  const [showQuiet, setShowQuiet] = useState(false);
  const { shown, hiddenQuiet } = visibleComparison(compare.rows, { showQuiet });
  return (
    <section className={styles.card} aria-label="Same build elsewhere">
      <div className={styles.compareHead}>
        <h3 className={styles.cardTitle}>
          Same build elsewhere
          <InfoTip label="About the system comparison">
            This build — same blueprint, runs, ME, structure, rig and fees — in every system within the jumps you pick
            of your build system, any security, plus the systems you pin with the star. Each uses its own manufacturing
            cost index from ESI, and low- and null-sec get the bigger rig bonus, so a pricier job can still come out
            ahead. ESI can&apos;t tell us which systems have a public structure you can use, so pin the ones where you
            do. Tap a system to build there.
          </InfoTip>
        </h3>
        <span className="segNav" role="group" aria-label="How far to look">
          {NEARBY_JUMPS.map((n) => (
            <button key={n} type="button" className={`segBtn ${compare.jumps === n ? "segOn" : ""}`} aria-pressed={compare.jumps === n}
              onClick={() => compare.setJumps(n)}>{n} jumps</button>
          ))}
        </span>
      </div>
      {!compare.ready ? (
        <SkeletonRows rows={4} label="Loading nearby systems" />
      ) : (
        <>
          {/* Your system pinned on top, about five more in view, the rest a scroll away. */}
          <div className={styles.compareScroll}>
            <table className={styles.compare}>
              <thead>
                <tr>
                  <th className={styles.left}>System</th>
                  <th>Index</th>
                  <th>Job cost</th>
                  <th>Profit</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.id} data-current={row.current ? "1" : undefined} data-quiet={row.quiet ? "1" : undefined}>
                    <td className={styles.left}>
                      <span className={styles.sysCell}>
                        <button type="button" className={styles.pinBtn} data-on={row.pinned ? "1" : undefined}
                          aria-pressed={row.pinned} aria-label={`${row.pinned ? "Unpin" : "Pin"} ${row.name}`}
                          onClick={() => compare.togglePin(row.id)}>{row.pinned ? "★" : "☆"}</button>
                        <span className={styles.sysText}>
                          {row.current ? (
                            <span className={styles.curSys}>{row.name} <span className={styles.inUse}>now</span></span>
                          ) : (
                            <button type="button" className={styles.sysBtn} disabled={compare.loading}
                              onClick={() => compare.pick(row.name)}>{row.name}</button>
                          )}
                          <span className={styles.sysMeta}>
                            <span data-band={secBand(row.security)}>{row.security === null ? "?" : row.security.toFixed(1)}</span>
                            {" · "}
                            {row.current ? "here" : row.jumps === null ? "far" : `${row.jumps} jump${row.jumps === 1 ? "" : "s"}`}
                            {row.quiet ? " · quiet" : ""}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td>{row.costIndex === null ? "—" : `${(row.costIndex * 100).toFixed(2)}%`}</td>
                    <td>{row.jobCost === null ? "—" : fmtIsk(row.jobCost)}</td>
                    <td data-tone={profitTone(row.profit)}>{row.profit === null ? "not stated" : fmtIsk(row.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={styles.compareFoot}>
            {shown.length > 6 && <span className={styles.quietNote}>Best profit first · scroll for {shown.length - 6} more</span>}
            {(hiddenQuiet > 0 || showQuiet) && (
              <span className={styles.quietNote}>
                {showQuiet ? "Showing quiet systems." : `${hiddenQuiet} quiet system${hiddenQuiet === 1 ? "" : "s"} hidden.`}
                <InfoTip label="About quiet systems">
                  A system whose cost index is under {QUIET_INDEX * 100}% has had almost no industry over the last month,
                  which usually means there&apos;s no structure there anyone builds in. Its job is cheap, but you may have
                  nowhere to install it. Pin a quiet system you do build in and it always shows.
                </InfoTip>
                <button type="button" className={styles.linkBtn} onClick={() => setShowQuiet((v) => !v)}>
                  {showQuiet ? "Hide them" : "Show them"}
                </button>
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** "high" / "low" / "null" from a security status, as EVE rounds it; unknown → undefined. */
function secBand(sec) {
  if (sec === null || sec === undefined) return undefined;
  const shown = Math.round(sec * 10) / 10;
  return shown >= 0.5 ? "high" : shown > 0 ? "low" : "null";
}

/** A built component against buying it: "saves 1.2M" / "+0.4M vs buying". */
function Saving({ line }) {
  const s = line.saving;
  if (s === null) return <span className={styles.saving}>{line.buyValue === null ? "no Jita price to compare" : "cost not stated"}</span>;
  const preJob = !line.build.job ? " before job cost" : "";
  if (s >= 0) return <span className={styles.saving} data-tone="sell">saves {fmtIsk(s)}{preJob}</span>;
  return <span className={styles.saving} data-tone="loss">{fmtIsk(-s)} more than buying{preJob}</span>;
}
