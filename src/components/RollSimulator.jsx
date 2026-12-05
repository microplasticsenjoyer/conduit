import React, { useEffect, useMemo, useRef, useState } from "react";
import InfoTip from "./InfoTip.jsx";
import StatTile from "./StatTile.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { fmtIsk } from "../lib/format.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { fmtAttr } from "./abyssalLogic.js";
import {
  families, mutasFor, basesFor, defaultBase, rollModule, percentile, verdict,
  valueBallpark, findCombo, rollTimeline, rollStage, scrambleStat,
  TIERS, tierOf, statChange, summarizeRun, lootTable, streaks, netSeries, appendRolls, RUN_CAP,
} from "./simLogic.js";
import styles from "./RollSimulator.module.css";

// Appraise → Abyssal modules → Roll simulator (0.170.0): a mini-game.
//
// Pick an abyssal type, a mutaplasmid and a base module, then roll. The stats
// are exact — each one is the base value times a multiplier drawn between the
// mutaplasmid's min and max, from the SDE (src/lib/mutaData.js, its own lazy
// chunk). Nothing is stored and nothing is rolled server-side. The only call
// is the existing GET /api/abyssal/roll for the type, for what a real roll
// costs at Jita and a ballpark of what one this good sells for.
//
// Design pass (0.172.0): rolls and stats are graded in five rarity tiers
// (simLogic.js's TIERS; the odds are exact because a roll's percentile is
// uniform). Tier colors, weakest first — gray #6f6357, pale #cfc6ba, blue
// #3f8fe0, green #4fcf9a, orange #ff8b4a (the brand accent) — were checked
// with the dataviz skill's validate_palette.js against --bg-panel (#1b1510):
// adjacent pairs pass CVD (worst ΔE 9.7, deutan) and normal vision (worst
// 23.7); every pair passes normal vision (worst 15.1). The two neutrals sit
// outside the categorical lightness/chroma bands on purpose — junk tiers read
// as gray, as loot rarity does — and every tier mark carries its name, so
// color is never the only cue.

const PCT = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const HISTORY = 12;
const SIGNED_ISK = (v) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${fmtIsk(v)} ISK`);

export default function RollSimulator({ auth }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    let live = true;
    import("../lib/mutaData.js")
      .then((m) => live && setData(m))
      .catch(() => live && setLoadError("Couldn't load the mutaplasmid data. Reload the page to try again."));
    return () => { live = false; };
  }, []);

  if (loadError) return <div className="errorBanner">⚠ {loadError}</div>;
  if (!data) return <SkeletonRows rows={5} label="Loading mutaplasmids" />;
  return <Simulator data={data} auth={auth} />;
}

/** The game itself, once the data is in. Exported for the render test. */
export function Simulator({ data, auth, rng = Math.random, initialRoll = null, initialLog = [] }) {
  const fams = useMemo(() => families(data), [data]);
  const defaultFam = fams.find((f) => f.name === "Abyssal Warp Scrambler")?.id ?? fams[0]?.id;
  const [famId, setFamId] = useState(() => {
    const id = Number(readUrlParam("simType"));
    return data.BASES[id] ? id : defaultFam;
  });
  const mutas = useMemo(() => mutasFor(data, famId), [data, famId]);
  const bases = useMemo(() => basesFor(data, famId), [data, famId]);
  const [mutaId, setMutaId] = useState(() => {
    const id = Number(readUrlParam("simMuta"));
    return mutas.some((m) => m.id === id) ? id : pickMuta(mutas)?.id;
  });
  const [baseId, setBaseId] = useState(() => {
    const id = Number(readUrlParam("simBase"));
    return bases.some((b) => b.id === id) ? id : defaultBase(bases)?.id;
  });
  const muta = mutas.find((m) => m.id === mutaId) ?? mutas[0];
  const base = bases.find((b) => b.id === baseId) ?? bases[0];

  const prices = useTypePrices(auth, famId);
  const combo = prices.combos ? findCombo(prices.combos, base?.id, muta?.id) : null;
  const cost = combo?.cost ?? null;
  // Why there is no cost or ballpark, said truthfully (see priceStatus).
  const status = priceStatus(prices, combo);

  const [roll, setRoll] = useState(initialRoll);
  // Every roll of the run (capped), oldest first: the charts and tiles read it.
  const [log, setLog] = useState(initialLog);
  const [spin, setSpin] = useState(0);
  const [pending, setPending] = useState(null);
  const seq = useRef(initialLog.length ? initialLog[initialLog.length - 1].n : 0);

  function resetRun() {
    setRoll(null);
    setLog([]);
  }

  function pickFamily(id) {
    const ms = mutasFor(data, id);
    const bs = basesFor(data, id);
    setFamId(id);
    setMutaId(pickMuta(ms)?.id);
    setBaseId(defaultBase(bs)?.id);
    resetRun();
    writeUrlParams({ simType: id === defaultFam ? null : id, simMuta: null, simBase: null });
  }
  function pickMutaId(id) {
    setMutaId(id);
    setRoll(null);
    writeUrlParams({ simMuta: id === pickMuta(mutas)?.id ? null : id });
  }
  function pickBaseId(id) {
    setBaseId(id);
    setRoll(null);
    writeUrlParams({ simBase: id === defaultBase(bases)?.id ? null : id });
  }

  function doRoll(times = 1) {
    if (!muta || !base) return;
    const made = [];
    for (let i = 0; i < times; i++) {
      const r = rollModule(data, muta, base.id, rng);
      const pct = percentile(r);
      seq.current += 1;
      made.push({
        ...r, pct, verdict: verdict(pct), value: valueBallpark(combo, pct), cost, status,
        sampled: combo?.values?.length ?? 0, n: seq.current, mutaName: muta.name, baseName: base.name,
      });
    }
    // A batch shows its best roll — the one you'd keep.
    const shown = made.reduce((a, b) => ((b.pct ?? -1) > (a.pct ?? -1) ? b : a));
    const result = { shown, made, batch: times > 1 };
    // The roll is already decided; the animation only builds suspense. Reduced
    // motion skips it.
    if (prefersReducedMotion()) commit(result);
    else setPending(result);
  }

  function commit({ shown, made }) {
    setPending(null);
    setRoll(shown);
    setLog((l) => appendRolls(l, made));
    setSpin((x) => x + 1);
  }

  const busy = !muta || !base || prices.loading || !!pending;
  return (
    <div className={styles.wrap}>
      <p className={styles.intro}>
        Burn mutaplasmids for free. Each stat is rolled the way the game does it, between the mutaplasmid&apos;s
        real limits; the ISK figures come from Jita and MutaMarket.
      </p>

      <div className={styles.pickers}>
        <label className={styles.pick}>
          <span className={styles.label}>MODULE</span>
          <select className={styles.select} value={famId} onChange={(e) => pickFamily(Number(e.target.value))}>
            {fams.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label className={styles.pick}>
          <span className={styles.label}>MUTAPLASMID</span>
          <select className={styles.select} value={muta?.id} onChange={(e) => pickMutaId(Number(e.target.value))}>
            {mutas.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className={styles.pick}>
          <span className={styles.label}>BASE MODULE</span>
          <select className={styles.select} value={base?.id} onChange={(e) => pickBaseId(Number(e.target.value))}>
            {bases.map((b) => <option key={b.id} value={b.id}>{b.name}{b.metaGroup ? ` · ${b.metaGroup}` : ""}</option>)}
          </select>
        </label>
      </div>

      <div className={styles.rollBar}>
        <button type="button" className={styles.rollBtn} onClick={() => doRoll(1)} disabled={busy}>
          <span className={styles.dice} data-rolling={pending ? "1" : undefined} aria-hidden="true">⬢</span> {pending ? "Rolling…" : "Roll"}
        </button>
        <button type="button" className="uiBtn" onClick={() => doRoll(10)} disabled={busy}>Roll ×10</button>
        <span className={styles.costLine}>
          {prices.loading ? "Pricing at Jita…" : cost != null
            ? <>Each roll costs <b>{fmtIsk(cost)} ISK</b> at Jita ({fmtIsk(combo.basePrice)} base + {fmtIsk(combo.mutaplasmidPrice)} mutaplasmid)</>
            : <span className={styles.dim}>{STATUS_TEXT[status]}</span>}
        </span>
      </div>

      {pending ? <RollingCard key={pending.shown.n} pending={pending} onDone={() => commit(pending)} />
        : roll ? <RollCard roll={roll} spin={spin} />
        : <EmptyCard baseName={base?.name} />}

      {log.length > 0 && <RunPanel log={log} current={roll} onPick={setRoll} onReset={resetRun} />}
    </div>
  );
}

/** Before the first roll: what's at stake, so the tiers mean something. */
function EmptyCard({ baseName }) {
  return (
    <div className={styles.empty}>
      <p>Hit <b>Roll</b> to mutate a {baseName ?? "module"}. Every roll lands in one of five tiers:</p>
      <TierLegend />
    </div>
  );
}

function TierLegend() {
  return (
    <ul className={styles.tierLegend} aria-label="Roll tiers and their odds">
      {[...TIERS].reverse().map((t) => (
        <li key={t.key}><span className={styles.swatch} data-tier={t.key} aria-hidden="true" />{t.label} <span className={styles.dim}>{Math.round(t.odds * 100)}%</span></li>
      ))}
    </ul>
  );
}

// Why a roll has no cost or ballpark. Each reason is what actually happened:
// a failed read is never told as "no price" or "too few rolls".
const STATUS_TEXT = {
  failed: "Couldn't reach the price data just now, so this run isn't costed. Pick the module again to retry.",
  unlisted: "MutaMarket doesn't track this module, so there's no cost or ballpark.",
  unsampled: "MutaMarket hasn't seen recent rolls of this combination, so there's no cost or ballpark.",
  noPrice: "Jita has no sell orders for the base module or the mutaplasmid, so this run isn't costed.",
  ok: "",
};

function priceStatus(prices, combo) {
  if (prices.loading) return "loading";
  if (prices.combos == null) return "failed";
  if (!prices.combos.length && prices.unlisted) return "unlisted";
  if (!combo) return "unsampled";
  return combo.cost == null ? "noPrice" : "ok";
}

// The grade most players reach for first: Unstable when there is one.
function pickMuta(ms) {
  return ms.find((m) => /^Unstable /.test(m.name)) ?? ms[ms.length - 1] ?? null;
}

/**
 * The suspense before a roll lands: every stat spins through random values,
 * then they lock one by one and the verdict appears. The result was decided
 * before this mounted; clicking the card skips to it.
 */
function RollingCard({ pending, onDone }) {
  const { shown, batch } = pending;
  const timeline = useMemo(() => rollTimeline(shown.stats.length, { batch }), [shown, batch]);
  const [elapsed, setElapsed] = useState(0);
  const done = useRef(false);
  const finish = useRef(onDone);
  finish.current = onDone;

  useEffect(() => {
    const start = performance.now();
    const id = setInterval(() => {
      const e = performance.now() - start;
      setElapsed(e);
      if (e >= timeline.reveal && !done.current) {
        done.current = true;
        clearInterval(id);
        finish.current();
      }
    }, 70);
    return () => clearInterval(id);
  }, [timeline]);

  function skip() {
    if (done.current) return;
    done.current = true;
    finish.current();
  }

  const locked = timeline.locks.map((t) => elapsed >= t);
  const stats = shown.stats.map((s, i) => (locked[i] ? s : scrambleStat(s, Math.random())));
  const qs = stats.map((s) => s.quality).filter((q) => q != null);
  const quality = qs.length ? qs.reduce((a, q) => a + q, 0) / qs.length : null;
  // The ring spins up with the scrambled stats too, then lands on the real share.
  const shownRoll = { ...shown, stats, quality, pct: quality };
  return (
    <RollCard roll={shownRoll} onSkip={skip}
      rolling={{ stage: rollStage(elapsed, timeline.reveal), locked, batch }} />
  );
}

function prefersReducedMotion() {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

/** The ballpark's explanation: why there is none, or what it is. */
export function ballparkNote(roll) {
  const sampled = roll.sampled ?? 0;
  if (roll.value == null && roll.status !== "ok" && roll.status !== "noPrice") return STATUS_TEXT[roll.status] ?? STATUS_TEXT.failed;
  if (roll.value == null) return `MutaMarket needs at least 5 recent rolls of this base module and mutaplasmid to give a ballpark${sampled ? ` (it has ${sampled})` : ""}.`;
  return `What a real roll ranked the same is estimated at, among the ${sampled} recent rolls of this combination on MutaMarket. Rough, and it leans high: bad rolls are rarely listed, and buyers care about some stats more than others.`;
}

/** The headline: a ring filled to the share of rolls this one beats, in its tier's color. */
function ScoreRing({ pct, tier, rolling }) {
  const R = 52;
  const C = 2 * Math.PI * R;
  const f = pct == null ? 0 : Math.min(1, Math.max(0, pct));
  return (
    <div className={styles.ring} data-tier={rolling ? "rolling" : tier?.key ?? "unknown"}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className={styles.ringTrack} cx="60" cy="60" r={R} />
        {/* Tier boundaries as small ticks, so the ring reads as a scale. */}
        {TIERS.slice(1).map((t) => {
          const a = t.min * 2 * Math.PI - Math.PI / 2;
          return <line key={t.key} className={styles.ringTick} x1={60 + (R - 9) * Math.cos(a)} y1={60 + (R - 9) * Math.sin(a)} x2={60 + (R - 4) * Math.cos(a)} y2={60 + (R - 4) * Math.sin(a)} />;
        })}
        <circle className={styles.ringFill} cx="60" cy="60" r={R} strokeDasharray={`${f * C} ${C}`} transform="rotate(-90 60 60)" />
      </svg>
      <div className={styles.ringText}>
        <span>{rolling ? "rolling" : "beats"}</span>
        <b>{pct == null ? "—" : `${Math.round(f * 100)}%`}</b>
        <span>{rolling ? "" : "of rolls"}</span>
      </div>
    </div>
  );
}

/** One rolled module: the tier and score ring, every stat graded on its own bar, and the ISK read. */
export function RollCard({ roll, spin = 0, rolling = null, onSkip }) {
  const tier = tierOf(roll.pct);
  const profit = roll.value != null && roll.cost != null ? roll.value - roll.cost : null;
  return (
    <article className={styles.card} data-tier={rolling ? "rolling" : tier?.key ?? "unknown"}
      aria-live="polite" aria-busy={rolling ? "true" : undefined}
      onClick={rolling ? onSkip : undefined} title={rolling ? "Click to skip" : undefined}>
      <div className={styles.hero}>
        <ScoreRing pct={roll.pct} tier={tier} rolling={!!rolling} />
        <div className={styles.heroText}>
          {rolling
            ? <div className={styles.verdict} data-tier="rolling">{rolling.stage}</div>
            : <div className={styles.verdict} key={`v${spin}`} data-tier={tier?.key ?? "unknown"}>
                {tier?.label ?? "—"}
                {tier && <span className={styles.odds}>{Math.round(tier.odds * 100)}% of rolls</span>}
              </div>}
          <div className={styles.cardSub}>
            <span>{rolling?.batch ? "Rolling 10, keeping the best" : `Roll #${roll.n}`}</span>
            <span>{roll.baseName} + {roll.mutaName}</span>
            {rolling
              ? <span className={styles.dim}>click to skip</span>
              : <span>
                  Overall roll <b>{PCT(roll.quality)}</b>
                  <InfoTip>Each stat lands somewhere between its worst (0%) and best (100%) possible roll; the overall roll is their average. Every stat is an even draw, so the ring&apos;s share of rolls beaten is exact, and so are the tier odds. On each bar, the dashed tick is the unrolled base module.</InfoTip>
                </span>}
          </div>
          <div className={styles.iskLine}>
            {rolling ? (
              <span>Ballpark value <b className={styles.calc}>calculating<span className={styles.dots} aria-hidden="true" /></b></span>
            ) : (
              <>
                <span>
                  Ballpark value <b>{roll.value == null ? "—" : `${fmtIsk(roll.value)} ISK`}</b>
                  <InfoTip>{ballparkNote(roll)}</InfoTip>
                </span>
                {profit != null && (
                  <span className={profit >= 0 ? styles.up : styles.down}>{SIGNED_ISK(profit)} vs the roll&apos;s cost</span>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className={styles.stats}>
        {roll.stats.map((s, i) => <StatBar key={s.id} s={s} spinning={rolling ? !rolling.locked[i] : false} />)}
      </div>
    </article>
  );
}

function StatBar({ s, spinning = false }) {
  const known = s.quality != null;
  const tier = tierOf(s.quality);
  const pos = known ? s.quality : 0;
  const basePos = s.max > s.min
    ? (s.better === "down" ? (s.max - 1) / (s.max - s.min) : (1 - s.min) / (s.max - s.min))
    : null;
  const change = statChange(s);
  return (
    <div className={styles.stat} data-spinning={spinning ? "1" : undefined}>
      <div className={styles.statHead}>
        <span className={styles.statName}>{s.name}</span>
        {known
          ? <span className={styles.grade} data-tier={spinning ? "rolling" : tier.key}>{spinning ? "…" : tier.label.replace(" roll", "")} <b>{Math.round(s.quality * 100)}%</b></span>
          : <span className={styles.dim}>no effect</span>}
      </div>
      <div className={styles.track} role="img"
        aria-label={known ? `${s.name}: ${Math.round(s.quality * 100)}% of the way from worst to best, ${tier.label}` : `${s.name}: no effect on this base module`}>
        {TIERS.slice(1).map((t) => <span key={t.key} className={styles.bandTick} style={{ left: `${t.min * 100}%` }} aria-hidden="true" />)}
        {basePos != null && basePos > 0 && basePos < 1 && (
          <span className={styles.baseTick} style={{ left: `${basePos * 100}%` }} aria-hidden="true" />
        )}
        <span className={styles.fill} data-tier={known ? tier.key : "unknown"} style={{ width: `${pos * 100}%` }} />
        {known && <span className={styles.marker} style={{ left: `${pos * 100}%` }} />}
      </div>
      <div className={styles.statVals}>
        <span><span className={styles.dim}>{fmtAttr(s.base, s.unit)} →</span> <b>{fmtAttr(s.value, s.unit)}</b></span>
        {change && change.dir !== "same" && (
          <span className={change.dir === "better" ? styles.up : styles.down}>
            {change.pct == null ? "" : `${change.pct > 0 ? "+" : "−"}${Math.abs(change.pct * 100).toFixed(1)}% · `}{change.dir}
          </span>
        )}
      </div>
    </div>
  );
}

/** Everything about the run so far: tiles, the loot table, where rolls landed, net ISK, recent rolls. */
export function RunPanel({ log, current, onPick, onReset }) {
  const run = summarizeRun(log);
  const loot = lootTable(log);
  const streak = streaks(log);
  const series = netSeries(log);
  const recent = log.slice(-HISTORY).reverse();
  const luckDelta = run.luck == null ? null : run.luck - 0.5;
  return (
    <section className={styles.session} aria-label="This run">
      <div className={styles.sessionHead}>
        <h3 className="sectionTitle">This run</h3>
        {streak.run >= 2 && (
          <span className={styles.streak} data-tier={streak.tier.key}>
            {streak.run} {streak.tier.key === "brick" ? "bricks" : `${streak.tier.label.replace(" roll", "")}s`} in a row
          </span>
        )}
        {streak.sinceGreat >= 8 && <span className={styles.streak}>{streak.sinceGreat} rolls since a Great</span>}
        <button type="button" className="uiBtnGhost" onClick={onReset}>New run</button>
      </div>

      <div className={styles.tiles}>
        <StatTile label="Rolls" value={run.rolls.toLocaleString("en-US")}
          sub={run.counts.god ? `${run.counts.god} God roll${run.counts.god === 1 ? "" : "s"}` : "no God roll yet"} />
        <StatTile label="ISK burned" value={run.spent == null ? "—" : `${fmtIsk(run.spent)} ISK`}
          sub={run.spent == null ? "a roll wasn't costed" : "at today's Jita prices"} />
        <StatTile label="Ballpark value" value={run.value == null ? "—" : `${fmtIsk(run.value)} ISK`}
          sub={run.valued === run.rolls ? "every roll, rough" : `${run.valued} of ${run.rolls} rolls had a ballpark`} />
        <StatTile label="Net" value={SIGNED_ISK(run.net)}
          tone={run.net == null ? undefined : run.net >= 0 ? "sell" : "loss"} sub="ballpark minus burned" />
        <StatTile label="Luck" value={run.luck == null ? "—" : `${Math.round(run.luck * 100)}%`}
          tone={luckDelta == null || Math.abs(luckDelta) < 0.05 ? undefined : luckDelta > 0 ? "sell" : "loss"}
          sub={luckDelta == null ? "" : Math.abs(luckDelta) < 0.05 ? "right on the odds (50%)" : luckDelta > 0 ? "luckier than the odds (50%)" : "unluckier than the odds (50%)"} />
      </div>

      <div className={styles.charts}>
        <LootTable rows={loot} known={log.filter((r) => r.pct != null).length} />
        <RollStrip log={log} current={current} onPick={onPick} />
      </div>
      {series && series.length > 1 && <NetChart series={series} />}

      <div>
        <div className={styles.chartTitle}>Recent rolls</div>
        <ol className={styles.history} aria-label="Recent rolls">
          {recent.map((h) => {
            const t = tierOf(h.pct);
            return (
              <li key={h.n}>
                <button type="button" className={h.n === current?.n ? `${styles.chip} ${styles.chipOn}` : styles.chip}
                  onClick={() => onPick(h)} aria-label={`Roll #${h.n}: ${t?.label ?? "unknown"}, beat ${PCT(h.pct)} of rolls`}>
                  <span className={styles.swatch} data-tier={t?.key ?? "unknown"} aria-hidden="true" />
                  <span className={styles.dim}>#{h.n}</span> {t?.label ?? "—"} <span className={styles.dim}>{PCT(h.pct)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/** Each tier: your share of rolls as a bar, the exact odds as a tick, and the counts in words. */
function LootTable({ rows, known }) {
  return (
    <div className={styles.loot}>
      <div className={styles.chartTitle}>
        Loot table
        <InfoTip>Each bar is the share of this run&apos;s rolls that landed in that tier; the tick is the tier&apos;s exact odds. Over many rolls the bars settle on the ticks.</InfoTip>
      </div>
      <ul className={styles.lootRows}>
        {rows.map((t) => (
          <li key={t.key} className={styles.lootRow}>
            <span className={styles.lootName}><span className={styles.swatch} data-tier={t.key} aria-hidden="true" />{t.label}</span>
            <span className={styles.lootTrack} role="img"
              aria-label={`${t.label}: ${t.count} of ${known} rolls (${Math.round(t.share * 100)}%), odds ${Math.round(t.odds * 100)}%`}>
              <span className={styles.lootFill} data-tier={t.key} style={{ width: `${t.share * 100}%` }} />
              <span className={styles.lootOdds} style={{ left: `${t.odds * 100}%` }} />
            </span>
            <span className={styles.lootCount}>
              <b>{t.count}</b> <span className={styles.dim}>/ {t.expected < 10 ? t.expected.toFixed(1) : Math.round(t.expected)} expected</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Every roll of the run as a dot on a 0–100% "rolls beaten" axis, over the
 * tier bands. Dots stack upward where they crowd. Hover or focus one for its
 * details; click to open it.
 */
function RollStrip({ log, current, onPick }) {
  const [hover, setHover] = useState(null);
  // The strip draws the rolls kept in full; the totals above cover every roll.
  const trimmed = log.length > RUN_CAP;
  const dots = useMemo(() => {
    const rows = [];
    const out = [];
    for (const r of log.slice(-RUN_CAP)) {
      if (r.pct == null) continue;
      // Stack a dot above any earlier one within 2.2% of it.
      let row = 0;
      while ((rows[row] ?? []).some((x) => Math.abs(x - r.pct) < 0.022)) row++;
      (rows[row] ||= []).push(r.pct);
      out.push({ r, row: Math.min(row, 5) });
    }
    return out;
  }, [log]);
  const hovered = hover != null ? dots.find((d) => d.r.n === hover) : null;
  return (
    <div className={styles.stripWrap}>
      <div className={styles.chartTitle}>{trimmed ? `Where your last ${RUN_CAP} rolls landed` : "Where your rolls landed"}</div>
      <div className={styles.strip} onMouseLeave={() => setHover(null)}>
        {TIERS.map((t, i) => (
          <span key={t.key} className={styles.band} data-tier={t.key}
            style={{ left: `${t.min * 100}%`, width: `${((TIERS[i + 1]?.min ?? 1) - t.min) * 100}%` }}>
            <span className={styles.bandLabel}>{t.label.replace(" roll", "")}</span>
          </span>
        ))}
        {dots.map(({ r, row }) => {
          const t = tierOf(r.pct);
          return (
            <button key={r.n} type="button" className={r.n === current?.n ? `${styles.dot} ${styles.dotOn}` : styles.dot}
              data-tier={t.key} style={{ left: `${r.pct * 100}%`, bottom: `${6 + row * 9}px` }}
              onMouseEnter={() => setHover(r.n)} onFocus={() => setHover(r.n)} onBlur={() => setHover(null)}
              onClick={() => onPick(r)} aria-label={`Roll #${r.n}: ${t.label}, beat ${PCT(r.pct)} of rolls`} />
          );
        })}
        {hovered && (
          <div className={styles.tip} style={{ left: `${Math.min(88, Math.max(12, hovered.r.pct * 100))}%` }} role="status">
            <b>#{hovered.r.n} · {tierOf(hovered.r.pct).label}</b>
            <span>beat {PCT(hovered.r.pct)} of rolls</span>
            {hovered.r.value != null && <span>≈ {fmtIsk(hovered.r.value)} ISK</span>}
          </div>
        )}
      </div>
      <div className={styles.axis}><span>0%</span><span>rolls beaten</span><span>100%</span></div>
    </div>
  );
}

/** Running net ISK after each roll, against a zero line, with a crosshair readout. */
function NetChart({ series }) {
  const [hover, setHover] = useState(null);
  const W = 600;
  const H = 120;
  const lo = Math.min(0, ...series.map((p) => p.net));
  const hi = Math.max(0, ...series.map((p) => p.net));
  const span = hi - lo || 1;
  const x = (i) => (series.length === 1 ? W / 2 : (i / (series.length - 1)) * W);
  const y = (v) => 6 + (1 - (v - lo) / span) * (H - 12);
  const path = series.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.net).toFixed(1)}`).join("");
  const last = series[series.length - 1];
  const h = hover != null ? series[hover] : null;
  function move(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - rect.left) / rect.width;
    setHover(Math.max(0, Math.min(series.length - 1, Math.round(f * (series.length - 1)))));
  }
  return (
    <div className={styles.netWrap}>
      <div className={styles.chartTitle}>
        Net ISK over the run <span className={last.net >= 0 ? styles.up : styles.down}>{SIGNED_ISK(last.net)}</span>
      </div>
      <div className={styles.net} onMouseMove={move} onMouseLeave={() => setHover(null)}
        role="img" aria-label={`Net ISK after ${series.length} rolls: ${SIGNED_ISK(last.net)}`}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <line className={styles.zero} x1="0" x2={W} y1={y(0)} y2={y(0)} vectorEffect="non-scaling-stroke" />
          <path className={styles.netLine} d={path} vectorEffect="non-scaling-stroke" />
          {h && <line className={styles.cross} x1={x(hover)} x2={x(hover)} y1="0" y2={H} vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className={styles.zeroLabel} style={{ top: `${(y(0) / H) * 100}%` }}>0</span>
        {h && (
          <div className={styles.tip} style={{ left: `${Math.min(85, Math.max(15, (x(hover) / W) * 100))}%`, top: 4 }} role="status">
            <b>After roll #{h.n}</b>
            <span className={h.net >= 0 ? styles.up : styles.down}>{SIGNED_ISK(h.net)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// The roll API's answer for one abyssal type, fetched once per type per visit.
// A type MutaMarket has no ranges for is a 400 there — then nothing is costed,
// and the game still plays.
const priceMemo = new Map();
const PRICE_DEBOUNCE_MS = 400;
function useTypePrices(auth, typeId) {
  const [state, setState] = useState(() => priceMemo.get(typeId) ?? { loading: !!auth, combos: null });
  useEffect(() => {
    if (!auth || !typeId) return undefined;
    if (priceMemo.has(typeId)) { setState(priceMemo.get(typeId)); return undefined; }
    let live = true;
    setState({ loading: true, combos: null });
    // Debounced: arrowing through the type list must not spend the roll
    // endpoint's shared 30-per-5-minutes bucket on types nobody stopped on.
    const timer = setTimeout(async () => {
      try {
        const token = await auth.getAccessToken();
        if (!token) throw new Error("no token");
        const res = await fetch(`/api/abyssal/roll?type=${encodeURIComponent(typeId)}`, { headers: { Authorization: `Bearer ${token}` } });
        const body = await res.json().catch(() => ({}));
        // Only a definite answer is remembered; a failure is retried on the next pick.
        const next = { loading: false, combos: res.ok ? body.combos ?? [] : res.status === 400 ? [] : null, unlisted: res.status === 400 };
        if (res.ok || res.status === 400) priceMemo.set(typeId, next);
        if (live) setState(next);
      } catch {
        if (live) setState({ loading: false, combos: null });
      }
    }, PRICE_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [auth, typeId]);
  return state;
}
