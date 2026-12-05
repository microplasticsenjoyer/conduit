import React, { useState, useEffect, useCallback, useRef } from "react";
import StatTile from "./StatTile.jsx";
import styles from "./AdminIntel.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import { timeAgo, fmtIsk } from "../lib/format.js";

// Admin → Intel sub-tab. Leader-only tools backed by /api/admin/intel/*:
//   • Recruitment Vetting — background-check one applicant by name.
//   • Roster Reconciliation — live corp roster vs. linked Discord accounts.
//   • Member Activity Audit — active/inactive split across the linked roster,
//     refreshed on demand (no background polling).
//   • Map / SDE data — is the bundled universe still what ESI serves?

const WINDOWS = [
  { v: 86400,  label: "24h" },
  { v: 604800, label: "7 days" },
  { v: 43200,  label: "12h" },
  { v: 14400,  label: "4h" },
  { v: 3600,   label: "1h" },
];

export default function AdminIntel({ auth }) {
  const api = useCallback(async (path) => {
    const token = await auth.getAccessToken();
    const r = await fetch(`/api/admin/intel${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Request failed");
    return j;
  }, [auth]);

  return (
    <div className={styles.intel}>
      <VettingTool api={api} />
      <RosterReconciliation api={api} />
      <ActivityAudit api={api} />
      <SdeDrift api={api} />
    </div>
  );
}

/* ── Map / SDE data drift ─────────────────────────────────────────────────── */
// The Map and PvP tabs read universe data that's generated from the SDE and
// compiled into the Worker, so an expansion's map changes only land on a
// regeneration + deploy. This says whether that's overdue.
function SdeDrift({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run(refresh = false) {
    setBusy(true); setError(null);
    try {
      setData(await api(`/sde${refresh ? "?refresh=1" : ""}`));
    } catch (e) {
      setError(e.message); setData(null);
    } finally {
      setBusy(false);
    }
  }

  const drifted = data ? data.drift.filter((d) => !d.inSync) : [];
  const label = (id) => data?.labels?.[id] || `#${id}`;

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Map / SDE data</h3>
      <p className={styles.blurb}>
        Compare the universe bundled into the site — the Map tab&apos;s geometry, PvP Discovery&apos;s
        stargate graph, and the wormhole classes and statics Thera matching uses — against EVE&apos;s live
        system and region lists. Run it after an expansion to see whether the map data needs
        regenerating.
      </p>
      <div className={styles.controls}>
        <button className={styles.btn} type="button" disabled={busy} onClick={() => run(data != null)}>
          {busy ? "Checking ESI…" : data ? "↻ Re-check" : "Check map data"}
        </button>
        {data && (
          <span className={styles.stamp}>
            {data.bundle.systems.toLocaleString()} systems · {data.bundle.regions} regions ·{" "}
            {data.wormholes ? `${data.wormholes.systems.toLocaleString()} wormholes · ` : ""}
            {data.bundle.generatedAt ? `built ${timeAgo(data.bundle.generatedAt)}` : "build date unknown"}
            {data.bundle.jumpData ? ` · jump data (${data.bundle.jumpData.hulls} hulls) ${data.bundle.jumpData.generatedAt ? `built ${timeAgo(data.bundle.jumpData.generatedAt)}` : "build date unknown"}` : ""}
          </span>
        )}
      </div>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && !data && <SkeletonRows rows={3} label="Checking map data" />}

      {data && (
        <>
          {data.inSync ? (
            <p className={styles.sdeOk}>
              ✓ Map data matches ESI — {data.esi.systems.toLocaleString()} k-space systems across{" "}
              {data.esi.regions} regions, no renames.
              {data.wormholes?.inSync === true && ` Wormhole data is current (v${data.wormholes.version}).`}
            </p>
          ) : (
            <>
              <ul className={styles.flags}>
                {drifted.map((d) => (
                  <li key={d.key} className={styles.flagWarn}>
                    <span className={styles.flagDot} />
                    <span>
                      <strong>{d.label}</strong>: {d.addedTotal} new, {d.removedTotal} gone
                      {d.added.length > 0 && <> — new: {d.added.map(label).join(", ")}</>}
                      {d.removed.length > 0 && <> — gone: {d.removed.map(label).join(", ")}</>}
                      {" "}<span className={styles.dim}>(run {d.script})</span>
                    </span>
                  </li>
                ))}
                {data.renamedRegions.map((r) => (
                  <li key={`rn-${r.id}`} className={styles.flagWarn}>
                    <span className={styles.flagDot} />
                    <span>
                      <strong>Region renamed</strong>: {r.bundled} → {r.live}{" "}
                      <span className={styles.dim}>(run gen-map-data.mjs)</span>
                    </span>
                  </li>
                ))}
                {data.wormholes?.inSync === false && (
                  <li className={styles.flagWarn}>
                    <span className={styles.flagDot} />
                    <span>
                      <strong>Wormhole data</strong>: bundled v{data.wormholes.version}, upstream is v
                      {data.wormholes.liveVersion} — statics or classes may have changed{" "}
                      <span className={styles.dim}>(run {data.wormholes.script})</span>
                    </span>
                  </li>
                )}
              </ul>
              <div className={styles.histHead}>To fix</div>
              <pre className={styles.sdeCmd}>
{`# SDE CSVs from fuzzwork.co.uk/dump/latest/csv/ into ./sde, then:
node scripts/gen-map-data.mjs
node scripts/gen-pvp-data.mjs
node scripts/gen-wh-data.mjs   # wormhole classes/statics (fetches anoik.is)
# commit the regenerated modules and deploy`}
              </pre>
            </>
          )}
          {data.wormholes?.inSync === null && (
            <p className={styles.note}>
              Wormhole data couldn&apos;t be version-checked ({data.wormholes.error}). It comes from
              anoik.is rather than the SDE — CCP publishes no wormhole statics — so this check is
              best-effort and its failure says nothing about the bundled data.
            </p>
          )}
          <p className={styles.note}>
            Checks which systems and regions exist, not how they connect — a new stargate between two
            existing systems can&apos;t be seen from here (that would be one ESI call per system).
            System renames aren&apos;t checked either; regions are. Cached a day, re-check forces a
            fresh read.
          </p>
        </>
      )}
    </section>
  );
}

/* ── Roster reconciliation ────────────────────────────────────────────────── */
function RosterReconciliation({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Button-triggered only — each run costs a Director ESI call, so we never
  // auto-fetch on mount.
  async function run() {
    setBusy(true); setError(null);
    try {
      setData(await api("/roster"));
    } catch (e) {
      setError(e.message); setData(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Roster Reconciliation</h3>
      <p className={styles.blurb}>Diff the live corp roster against linked Discord accounts. Surfaces members who haven&apos;t linked and stale links for pilots who have left.</p>
      <div className={styles.controls}>
        <button className={styles.btn} type="button" disabled={busy} onClick={run}>
          {busy ? "Reading roster…" : data ? "↻ Re-run" : "Run reconciliation"}
        </button>
        {data && !data.needsReauth && <span className={styles.stamp}>{data.memberCount} members · {data.linkedCount} linked</span>}
      </div>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && !data && <SkeletonRows rows={4} label="Reading corp roster" />}
      {data?.needsReauth && (
        <div className={styles.note}>⚠ {data.error || "A Director must log out and back in to grant the corp-roster permission."}</div>
      )}
      {data && !data.needsReauth && (
        <div className={styles.reconCols}>
          <ReconList
            title={`In corp, not linked (${data.unlinked.length})`}
            empty="Everyone in corp has linked Discord. 🎉"
            rows={data.unlinked}
          />
          <ReconList
            title={`Linked but left corp (${data.staleLinks.length})`}
            empty="No stale links."
            rows={data.staleLinks}
          />
        </div>
      )}
    </section>
  );
}

function ReconList({ title, empty, rows }) {
  return (
    <div className={styles.reconCol}>
      <div className={styles.histHead}>{title}</div>
      {rows.length === 0 ? (
        <p className={styles.dim}>{empty}</p>
      ) : (
        <ul className={styles.reconRows}>
          {rows.map((r) => (
            <li key={r.id} className={styles.histRow}>
              <a className={styles.charLink} href={`https://zkillboard.com/character/${r.id}/`} target="_blank" rel="noopener noreferrer">{r.name}</a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Recruitment Vetting ──────────────────────────────────────────────────── */
function VettingTool({ api }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function run(refresh = false) {
    const q = name.trim();
    if (!q) return;
    setBusy(true); setError(null);
    try {
      setResult(await api(`/vetting?name=${encodeURIComponent(q)}${refresh ? "&refresh=1" : ""}`));
    } catch (e) {
      setError(e.message); setResult(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Recruitment Vetting</h3>
      <p className={styles.blurb}>Background-check an applicant from public data — corp history, killboard, and automatic risk flags.</p>
      <form className={styles.controls} onSubmit={(e) => { e.preventDefault(); run(false); }}>
        <input
          className={styles.input}
          placeholder="Character name…"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className={styles.btn} type="submit" disabled={busy || !name.trim()}>
          {busy ? "Checking…" : "Run check"}
        </button>
        {result && (
          <button className={styles.btnGhost} type="button" disabled={busy} onClick={() => run(true)}>↻ Re-pull</button>
        )}
      </form>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && !result && <SkeletonRows rows={4} label="Checking applicant" />}
      {result && !busy && <VettingResult r={result} />}
    </section>
  );
}

function VettingResult({ r }) {
  const sec = r.character.securityStatus;
  return (
    <div className={styles.vetting}>
      <div className={styles.vetHead}>
        <a className={styles.charLink} href={r.zkillUrl} target="_blank" rel="noopener noreferrer">{r.character.name} ↗</a>
        {r.character.corporationName && <span className={styles.dim}>{r.character.corporationName}</span>}
        {sec != null && <span className={styles.dim}>sec {Number(sec).toFixed(1)}</span>}
        {r.cachedAt && <span className={styles.stamp}>data {timeAgo(r.cachedAt)}</span>}
      </div>

      <ul className={styles.flags}>
        {r.flags.map((f, i) => (
          <li key={i} className={f.level === "warn" ? styles.flagWarn : styles.flagInfo}>
            <span className={styles.flagDot} /> {f.text}
          </li>
        ))}
      </ul>

      {r.killboard && (
        <div className={styles.statGrid}>
          <StatTile label="Kills" value={r.killboard.shipsDestroyed.toLocaleString()} />
          <StatTile label="Losses" value={r.killboard.shipsLost.toLocaleString()} />
          <StatTile label="ISK destroyed" value={fmtIsk(r.killboard.iskDestroyed)} />
          <StatTile label="Danger" value={`${r.killboard.dangerRatio}%`} />
          <StatTile label="Gang" value={`${r.killboard.gangRatio}%`} />
          <StatTile label="Solo kills" value={r.killboard.soloKills.toLocaleString()} />
        </div>
      )}

      {r.timezone && r.timezone.sample > 0 && <TimezoneBlock tz={r.timezone} />}
      {r.associates && (r.associates.flewWith.length > 0 || r.associates.diedTo.length > 0) && (
        <AssociatesBlock assoc={r.associates} />
      )}

      <div className={styles.histHead}>
        Corp history · {r.summary.playerCorpCount} player corp{r.summary.playerCorpCount === 1 ? "" : "s"}
        {r.summary.recentPlayerJoins > 0 ? ` · ${r.summary.recentPlayerJoins} joined in 90d` : ""}
      </div>
      <ol className={styles.history}>
        {r.corpHistory.map((h, i) => (
          <li key={i} className={styles.histRow}>
            <span>{h.corporationName}</span>
            <span className={styles.dim}>{timeAgo(h.startDate)}</span>
          </li>
        ))}
        {r.corpHistory.length === 0 && <li className={styles.dim}>No corp history on record.</li>}
      </ol>
    </div>
  );
}

const hh = (h) => `${String(h).padStart(2, "0")}:00`;
const TZ_LABEL = { USTZ: "US TZ", EUTZ: "EU TZ", AUTZ: "AU TZ" };

// UTC hour-of-day histogram of a pilot's killmails, with the inferred prime
// window highlighted. Descriptive intel — not a risk flag.
function TimezoneBlock({ tz }) {
  const max = Math.max(1, ...tz.histogram);
  const { start, end } = tz.primeWindow || {};
  const inWindow = (h) => {
    if (start == null) return false;
    return start <= end ? h >= start && h <= end : h >= start || h <= end;
  };
  const windowText = tz.primeWindow ? `${hh(tz.primeWindow.start)}–${hh((tz.primeWindow.end + 1) % 24)} UTC` : "—";
  return (
    <div>
      <div className={styles.histHead}>
        Timezone fingerprint · {tz.tzGuess ? TZ_LABEL[tz.tzGuess] : "—"}
        <span className={styles.dim}> · prime {windowText}</span>
        {tz.confidence !== "high" && <span className={styles.dim}> · {tz.confidence}-confidence ({tz.sample} kills)</span>}
      </div>
      <div className={styles.tzChart} role="img" aria-label={`Active hours peak around ${windowText}`}>
        {tz.histogram.map((c, h) => (
          <div key={h} className={styles.tzCol} title={`${hh(h)} UTC · ${c} kill${c === 1 ? "" : "s"}`}>
            <div
              className={`${styles.tzBar} ${inWindow(h) ? styles.tzBarHot : ""}`}
              style={{ height: `${Math.round((c / max) * 100)}%` }}
            />
            {h % 6 === 0 && <span className={styles.tzTick}>{h}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

// Corp/alliance-level "who they fly with / die to" from the killmail sample.
function AssociatesBlock({ assoc }) {
  return (
    <div>
      <div className={styles.histHead}>Associations <span className={styles.dim}>· from {assoc.sample} recent kills</span></div>
      <div className={styles.reconCols}>
        <AssocList title="Flies with" empty="No repeat allies in the sample." rows={assoc.flewWith} />
        <AssocList title="Dies to" empty="No repeat killers in the sample." rows={assoc.diedTo} />
      </div>
    </div>
  );
}

function AssocList({ title, empty, rows }) {
  return (
    <div className={styles.reconCol}>
      <div className={styles.histHead}>{title}</div>
      {rows.length === 0 ? (
        <p className={styles.dim}>{empty}</p>
      ) : (
        <ul className={styles.reconRows}>
          {rows.map((e) => (
            <li key={`${e.kind}-${e.id}`} className={styles.histRow}>
              <a
                className={styles.charLink}
                href={`https://zkillboard.com/${e.kind === "alliance" ? "alliance" : "corporation"}/${e.id}/`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {e.name}{e.kind === "alliance" ? " ⟨alli⟩" : ""}
              </a>
              <span className={styles.dim}>×{e.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


/* ── Member Activity Audit ────────────────────────────────────────────────── */
function ActivityAudit({ api }) {
  const [window, setWindow] = useState(604800);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Latest-request-wins: a quick window flip must not let the slower earlier
  // answer overwrite the one on screen.
  const seq = useRef(0);
  const load = useCallback(async (win, refresh) => {
    const mine = ++seq.current;
    setBusy(true); setError(null);
    try {
      const j = await api(`/activity?window=${win}${refresh ? "&refresh=1" : ""}`);
      if (mine === seq.current) setData(j);
    } catch (e) {
      if (mine === seq.current) setError(e.message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [api]);

  // Cache-first on mount / window change — never auto-refreshes from zKill.
  useEffect(() => { load(window, false); }, [window, load]);

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Member Activity Audit</h3>
      <p className={styles.blurb}>Active vs. inactive split across the linked roster, by killboard appearances. Refreshed on demand.</p>
      <div className={styles.controls}>
        <select className={styles.input} value={window} aria-label="Activity window" onChange={(e) => setWindow(Number(e.target.value))} disabled={busy}>
          {WINDOWS.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}
        </select>
        <button className={styles.btn} type="button" disabled={busy} onClick={() => load(window, true)}>
          {busy ? "Refreshing…" : "↻ Refresh"}
        </button>
        {data?.cachedAt && <span className={styles.stamp}>updated {timeAgo(data.cachedAt)}{data.stale ? " · stale" : ""}</span>}
      </div>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {busy && !data && <SkeletonRows rows={6} label="Auditing roster" />}
      {data && (
        <>
          <div className={styles.statGrid}>
            <StatTile label="Linked" value={data.summary.total} />
            <StatTile label="Active" value={data.summary.active} />
            <StatTile label="Inactive" value={data.summary.inactive} />
          </div>
          {data.summary.capped && <div className={styles.note}>Roster capped — showing the first {data.summary.total} linked members.</div>}
          {data.members.length === 0 ? (
            <p className={styles.dim}>No linked in-corp members found.</p>
          ) : (
            <table className={`${styles.table} dataTable scrollTable`}>
              <thead>
                <tr><th>Pilot</th><th>Killmails</th><th>Status</th></tr>
              </thead>
              <tbody>
                {data.members.map((m) => (
                  <tr key={m.characterId} className={m.active ? "" : styles.inactiveRow}>
                    <td>
                      <a className={styles.charLink} href={`https://zkillboard.com/character/${m.characterId}/`} target="_blank" rel="noopener noreferrer">
                        {m.characterName}
                      </a>
                      {m.altCount > 0 && <span className={styles.altBadge} title={m.altNames?.join(", ")}>+{m.altCount}</span>}
                    </td>
                    <td>{m.involvements}</td>
                    <td>{m.active ? <span className={styles.active}>active</span> : <span className={styles.dim}>inactive</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
