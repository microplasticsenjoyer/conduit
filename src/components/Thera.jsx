import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import StatTile from "./StatTile.jsx";
import styles from "./Thera.module.css";
import { PageActions } from "./PageHeader.jsx";
import SortTh from "./SortTh.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import { showToast } from "../lib/toast.js";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { classSuffix, classShort } from "./whClasses.js";
import { timeAgo } from "../lib/format.js";
import {
  HUBS, SHIP_SIZES, EFFECTS, CLASS_CHOICES,
  sortSignatures, filterSignatures, summarize, fmtHoursLeft, ruleSummary, emptyDraft,
} from "./theraLogic.js";

// The Thera tab: EVE-Scout's live Thera/Turnur connection list, plus the watch
// rules that decide when the corp's Discord bot pings you about a new one.
//
// Two views, round-tripped through the URL like Forum/Killboard do their own
// (`&view=` / `&q=` / `&hub=`) — App.jsx owns ?tab=, so these merge in via
// writeUrlParams rather than rebuilding the query string.

const VIEWS = [
  { value: "connections", label: "Connections" },
  { value: "watches", label: "My Alerts" },
  // Leadership only, and gated on the server too — this one reads other
  // members' rules. It lives here rather than in Admin because it is about the
  // list on the next tab over, not about the site.
  { value: "health", label: "Alert health", admin: true },
];

export default function Thera({ auth, isAdmin = false }) {
  const [view, setView] = useState(() => {
    const v = readUrlParam("view");
    return v === "watches" || v === "health" ? v : "connections";
  });

  const [signatures, setSignatures] = useState(null);
  const [meta, setMeta] = useState({ fetchedAt: null, degraded: false, notificationsEnabled: true });
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const [q, setQ] = useState(() => readUrlParam("q") ?? "");
  const [hub, setHub] = useState(() => readUrlParam("hub") ?? "");
  const [sort, setSort] = useState({ col: "hoursLeft", dir: "asc" });

  const [watches, setWatches] = useState(null);
  const [maxRules, setMaxRules] = useState(20);
  const [discordLinked, setDiscordLinked] = useState(true);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [health, setHealth] = useState(null);
  const [healthBusy, setHealthBusy] = useState(false);

  const authFetch = useCallback(async (path, init = {}) => {
    const token = await auth.getAccessToken();
    const res = await fetch(path, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }, [auth]);

  // Latest-request-wins for the signature list: a ⟳ fired while the initial
  // load is still in flight must not be overwritten by that older answer.
  const sigSeq = useRef(0);
  const loadSignatures = useCallback(async (force = false) => {
    const mine = ++sigSeq.current;
    if (force) setRefreshing(true);
    try {
      const body = await authFetch(`/api/thera/signatures${force ? "?refresh=1" : ""}`);
      if (mine !== sigSeq.current) return;
      setSignatures(body.signatures ?? []);
      setMeta({
        fetchedAt: body.fetchedAt ?? null,
        degraded: !!body.degraded,
        notificationsEnabled: body.notificationsEnabled !== false,
      });
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setRefreshing(false);
    }
  }, [authFetch]);

  const loadWatches = useCallback(async () => {
    try {
      const body = await authFetch("/api/thera/watches");
      setWatches(body.watches ?? []);
      if (body.maxRules) setMaxRules(body.maxRules);
      setDiscordLinked(body.discordLinked !== false);
    } catch (err) {
      setError(err.message);
    }
  }, [authFetch]);

  const loadHealth = useCallback(async () => {
    setHealthBusy(true);
    try {
      setHealth(await authFetch("/api/thera/health"));
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setHealthBusy(false);
    }
  }, [authFetch]);

  // Removing someone else's rule from here is the same leader-gated DELETE the
  // owner's own list uses; the server audits it as THERA_WATCH_DELETE when the
  // caller isn't the owner.
  const removeRuleAsLeader = useCallback(async (id) => {
    try {
      await authFetch(`/api/thera/watches/${id}`, { method: "DELETE" });
      showToast("Rule deleted");
      await loadHealth();
    } catch (err) {
      showToast(err.message);
    }
  }, [authFetch, loadHealth]);

  // Verifies the channel ID, the bot's three channel permissions, and that the
  // caller's own mention resolves — the four ways alert setup fails silently.
  async function sendTestAlert() {
    setTesting(true);
    try {
      const body = await authFetch("/api/thera/test-alert", { method: "POST", body: "{}" });
      showToast(body.note || "Test alert sent — check the channel", { duration: 5000 });
    } catch (err) {
      showToast(err.message, { duration: 8000 });
    } finally {
      setTesting(false);
    }
  }

  useEffect(() => { loadSignatures(); }, [loadSignatures]);
  useEffect(() => { if (view === "watches" && watches === null) loadWatches(); }, [view, watches, loadWatches]);
  useEffect(() => { if (view === "health" && health === null) loadHealth(); }, [view, health, loadHealth]);

  // A ?view=health link opened by a non-leader (or one that outlived someone's
  // admin access) falls back rather than rendering a view whose fetch can only
  // 403.
  useEffect(() => {
    if (view === "health" && !isAdmin) setView("connections");
  }, [view, isAdmin]);

  useEffect(() => {
    writeUrlParams({
      view: view === "connections" ? null : view,
      q: q || null,
      hub: hub || null,
    });
  }, [view, q, hub]);

  const rows = useMemo(
    () => sortSignatures(filterSignatures(signatures ?? [], { q, hub }), sort),
    [signatures, q, hub, sort]
  );
  const stats = useMemo(() => summarize(signatures ?? []), [signatures]);

  function toggleSort(col) {
    setSort((s) => (s.col === col ? { col, dir: s.dir === "asc" ? "desc" : "asc" } : { col, dir: "asc" }));
  }

  async function saveDraft() {
    setSaving(true);
    try {
      const payload = {
        label: draft.label,
        hub: draft.hub || null,
        systems: draft.systems,
        classes: draft.classes,
        effects: draft.effects,
        statics: draft.statics,
        regions: draft.regions,
        minShipSize: draft.minShipSize || null,
        enabled: draft.enabled,
      };
      if (draft.id) {
        await authFetch(`/api/thera/watches/${draft.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        showToast("Alert updated");
      } else {
        await authFetch("/api/thera/watches", { method: "POST", body: JSON.stringify(payload) });
        showToast("Alert created");
      }
      setDraft(null);
      await loadWatches();
    } catch (err) {
      showToast(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function removeWatch(id) {
    try {
      await authFetch(`/api/thera/watches/${id}`, { method: "DELETE" });
      showToast("Alert deleted");
      await loadWatches();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function toggleWatch(w) {
    try {
      await authFetch(`/api/thera/watches/${w.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !w.enabled }),
      });
      await loadWatches();
    } catch (err) {
      showToast(err.message);
    }
  }

  return (
    <div className={styles.wrap}>
      <PageActions>
        <button
          type="button"
          className={styles.refreshBtn}
          onClick={() => loadSignatures(true)}
          disabled={refreshing}
        >
          {refreshing ? "…" : "⟳"} Refresh
        </button>
      </PageActions>
      <p className={styles.sub}>
        Thera &amp; Turnur connections scanned by{" "}
        <a href="https://www.eve-scout.com/" target="_blank" rel="noreferrer">EVE-Scout</a>
        {meta.fetchedAt && <> · updated {timeAgo(meta.fetchedAt)}</>}
      </p>

      <nav className={styles.views} role="tablist">
        {VIEWS.filter((v) => !v.admin || isAdmin).map((v) => (
          <button
            key={v.value}
            type="button"
            role="tab"
            aria-selected={view === v.value}
            className={`${styles.viewBtn} ${view === v.value ? styles.viewBtnActive : ""}`}
            onClick={() => setView(v.value)}
          >
            {v.label}
            {v.value === "watches" && watches?.length ? <span className={styles.count}>{watches.length}</span> : null}
          </button>
        ))}
      </nav>

      {error && <div className={styles.error}>{error}</div>}

      {meta.degraded && (
        <div className={styles.warn}>
          EVE-Scout is unreachable — showing the last list we fetched
          {meta.fetchedAt && <> ({timeAgo(meta.fetchedAt)})</>}. Holes may have collapsed since.
        </div>
      )}

      {view === "health" ? (
        <HealthView
          data={health}
          busy={healthBusy}
          onReload={loadHealth}
          onDelete={removeRuleAsLeader}
        />
      ) : view === "connections" ? (
        <ConnectionsView
          rows={rows}
          stats={stats}
          loading={signatures === null}
          q={q}
          onQ={setQ}
          hub={hub}
          onHub={setHub}
          sort={sort}
          onSort={toggleSort}
        />
      ) : (
        <WatchesView
          watches={watches}
          maxRules={maxRules}
          draft={draft}
          saving={saving}
          testing={testing}
          notificationsEnabled={meta.notificationsEnabled}
          discordLinked={discordLinked}
          onDraft={setDraft}
          onSave={saveDraft}
          onDelete={removeWatch}
          onToggle={toggleWatch}
          onTest={sendTestAlert}
        />
      )}
    </div>
  );
}

function ConnectionsView({ rows, stats, loading, q, onQ, hub, onHub, sort, onSort }) {
  if (loading) return <SkeletonRows rows={10} label="Loading connections" />;

  return (
    <>
      <div className={styles.stats}>
        <StatTile label="Connections" value={stats.total} />
        <StatTile label="Thera" value={stats.thera} />
        <StatTile label="Turnur" value={stats.turnur} />
        <StatTile label="J-space" value={stats.jspace} />
        <StatTile label="K-space exits" value={stats.kspace} />
      </div>

      <div className={styles.filters}>
        <input
          type="search"
          className={styles.search}
          placeholder="Filter by system, region, class, effect…"
          value={q}
          onChange={(e) => onQ(e.target.value)}
          aria-label="Filter connections"
        />
        <select className={styles.select} value={hub} onChange={(e) => onHub(e.target.value)} aria-label="Hub">
          <option value="">Both hubs</option>
          {HUBS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
        </select>
      </div>

      {rows.length === 0 ? (
        <p className={styles.empty}>
          {stats.total === 0
            ? "EVE-Scout is not reporting any connections right now."
            : "No connections match that filter."}
        </p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={`dataTable ${styles.table}`}>
            <thead>
              <tr>
                <SortTh active={sort.col === "systemName"} dir={sort.dir} onClick={() => onSort("systemName")}>System</SortTh>
                <SortTh active={sort.col === "classKey"} dir={sort.dir} onClick={() => onSort("classKey")}>Class</SortTh>
                <th scope="col">Effect</th>
                <th scope="col">Statics</th>
                <SortTh active={sort.col === "regionName"} dir={sort.dir} onClick={() => onSort("regionName")}>Region</SortTh>
                <SortTh active={sort.col === "hub"} dir={sort.dir} onClick={() => onSort("hub")}>From</SortTh>
                <SortTh active={sort.col === "shipSize"} dir={sort.dir} onClick={() => onSort("shipSize")}>Size</SortTh>
                <th scope="col">Sig</th>
                <SortTh active={sort.col === "hoursLeft"} dir={sort.dir} onClick={() => onSort("hoursLeft")}>Life</SortTh>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => <ConnectionRow key={s.id} s={s} />)}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ConnectionRow({ s }) {
  const suffix = classSuffix(s.classKey);
  // Dynamic class lookup, so every key in CLASS_ORDER needs a rule in the
  // stylesheet — a miss renders unstyled rather than erroring.
  const swatch = styles[`cls_${suffix}`] ?? styles.cls_unknown;
  const dying = s.hoursLeft != null && s.hoursLeft < 2;

  return (
    <tr>
      <td className={styles.sysCell}>
        <a
          href={`https://evemaps.dotlan.net/system/${encodeURIComponent((s.systemName ?? "").replace(/ /g, "_"))}`}
          target="_blank"
          rel="noreferrer"
          className={styles.sysLink}
        >
          {s.systemName ?? "—"}
        </a>
        {s.shattered && <span className={styles.shattered} title="Shattered system">◆</span>}
      </td>
      <td>
        <span className={`${styles.classChip} ${swatch}`}>{classShort(s.classKey)}</span>
      </td>
      <td className={styles.effectCell}>{s.effect ?? "—"}</td>
      <td className={styles.staticsCell}>
        {s.staticClasses?.length
          ? s.staticClasses.map((c) => (
              <span key={c} className={`${styles.staticChip} ${styles[`cls_${classSuffix(c)}`] ?? ""}`}>
                {classShort(c)}
              </span>
            ))
          : "—"}
      </td>
      <td className={styles.dim}>{s.regionName ?? "—"}</td>
      <td>
        <span className={styles.hub}>{s.hub === "turnur" ? "Turnur" : "Thera"}</span>
      </td>
      <td className={styles.dim}>{s.shipSize ?? "—"}</td>
      <td className={styles.sigCell}>
        <code>{s.hubSignature ?? "—"}</code>
      </td>
      <td className={dying ? styles.dying : undefined}>{fmtHoursLeft(s.hoursLeft)}</td>
    </tr>
  );
}


// Leadership view: every watch rule in the corp, judged against the live list.
//
// Framed as diagnostics rather than a roster — the columns answer "can this
// rule work" (does it match anything right now, has it ever fired, can its
// owner be pinged), not "what is this person interested in". Rules with a
// problem sort to the top server-side.
function HealthView({ data, busy, onReload, onDelete }) {
  if (!data) return <SkeletonRows rows={6} label="Checking alert health" />;

  const t = data.totals ?? {};

  return (
    <>
      <p className={styles.help}>
        Every alert rule in the corp, checked against the connections that are up right now.
        This is here so a rule that can never fire — a misspelled system, an owner with no
        Discord linked, a paused rule nobody remembers pausing — is visible without asking its
        owner to read their filters out.
      </p>

      {(data.warnings ?? []).length > 0 && (
        <ul className={styles.flags}>
          {data.warnings.map((w) => (
            <li key={w.key} className={w.level === "critical" ? styles.flagCrit : styles.flagWarn}>
              <strong>{w.text}</strong>
              {w.action && <> <span className={styles.dim}>{w.action}</span></>}
            </li>
          ))}
        </ul>
      )}

      <div className={styles.stats}>
        <StatTile label="Rules" value={t.rules ?? 0} />
        <StatTile label="Members" value={t.owners ?? 0} />
        <StatTile label="Matching now" value={t.matchingNow ?? 0} />
        <StatTile label="Need attention" value={t.needsAttention ?? 0} />
        <StatTile label="Paused" value={t.paused ?? 0} />
      </div>

      <div className={styles.healthBar}>
        <button type="button" className={styles.smallBtn} onClick={onReload} disabled={busy}>
          {busy ? "Checking…" : "↻ Re-check"}
        </button>
        <span className={styles.dim}>
          {data.snapshot?.fetchedAt
            ? <>list polled {timeAgo(data.snapshot.fetchedAt)} · {data.snapshot.signatures} live · {data.snapshot.remembered} IDs remembered</>
            : "EVE-Scout has never been polled"}
        </span>
      </div>

      {(data.rules ?? []).length === 0 ? (
        <p className={styles.empty}>Nobody in the corp has written an alert rule yet.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={`dataTable ${styles.table}`}>
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Rule</th>
                <th scope="col">Matching now</th>
                <th scope="col">Last fired</th>
                <th scope="col">Status</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {data.rules.map((r) => (
                <tr key={r.id} className={r.enabled ? undefined : styles.watchOff}>
                  <td className={styles.sysCell}>{r.characterName ?? `#${r.characterId}`}</td>
                  <td className={styles.sysCell}>
                    <span className={styles.watchLabel}>{r.label || "Untitled alert"}</span>
                    <span className={styles.ruleFilters}>{ruleSummary(r)}</span>
                  </td>
                  <td title={r.matchingSystems?.join(", ") || undefined}>
                    {r.matchesNow > 0
                      ? <span className={styles.okCount}>{r.matchesNow}</span>
                      : <span className={styles.dim}>0</span>}
                  </td>
                  {/* "never" is the diagnostic; a rule that has fired is working
                      whatever it matches this minute. */}
                  <td className={styles.dim}>
                    {r.lastMatchedAt ? timeAgo(r.lastMatchedAt) : <span className={styles.neverFired}>never</span>}
                  </td>
                  <td className={styles.flagCell}>
                    {r.flags.length === 0
                      ? <span className={styles.okChip}>ok</span>
                      : r.flags.map((f) => (
                          <span
                            key={f.key}
                            className={f.level === "warn" ? styles.warnChip : styles.infoChip}
                            title={f.text}
                          >
                            {f.key.replace(/-/g, " ")}
                          </span>
                        ))}
                  </td>
                  <td>
                    <ConfirmButton
                      className={styles.dangerBtn}
                      confirmLabel="Delete?"
                      title="Delete this member's rule (audited)"
                      onConfirm={() => onDelete(r.id)}
                    >
                      Delete
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className={styles.note}>
        &ldquo;Matching now&rdquo; runs the same matcher the alert job uses over the holes
        currently up — it is not a claim the rule would have pinged, since alerts only fire on
        connections the job has never seen before. That is what &ldquo;last fired&rdquo; is for.
        Deleting someone else&apos;s rule is recorded in Admin → Audit.
      </p>
    </>
  );
}

function WatchesView({
  watches, maxRules, draft, saving, testing, notificationsEnabled, discordLinked,
  onDraft, onSave, onDelete, onToggle, onTest,
}) {
  if (watches === null) return <SkeletonRows rows={4} label="Loading alerts" />;

  const atCap = watches.length >= maxRules;

  return (
    <>
      {!notificationsEnabled && (
        <div className={styles.warn}>
          Discord alerts aren&apos;t configured yet — rules save, but nothing will ping until a
          director sets the alert channel. The connection list above works regardless.
        </div>
      )}

      {notificationsEnabled && !discordLinked && (
        <div className={styles.warn}>
          Your alerts will post to the channel, but <strong>you won&apos;t be pinged</strong> —
          this character has no Discord account linked. Link one on the Profile tab (character
          menu, top right) and you&apos;ll be mentioned by name.
        </div>
      )}

      <p className={styles.help}>
        An alert fires when a <strong>new</strong> connection appears that matches every filter you
        set. Leave a filter empty to ignore it. Values within one filter are OR-ed — so
        Class <code>C5, C6</code> means &ldquo;a C5 or a C6&rdquo;, while adding Effect
        <code> Pulsar</code> narrows it to &ldquo;a C5-or-C6 that is also a Pulsar&rdquo;.
      </p>

      {!draft && (
        <div className={styles.watchBar}>
          <button
            type="button"
            className={styles.newBtn}
            onClick={() => onDraft(emptyDraft())}
            disabled={atCap}
            title={atCap ? `Maximum of ${maxRules} rules reached` : undefined}
          >
            + New alert
          </button>
          <button
            type="button"
            className={styles.smallBtn}
            onClick={onTest}
            disabled={testing || !notificationsEnabled}
            title={notificationsEnabled
              ? "Post a sample alert to the channel, mentioning only you"
              : "No alert channel configured"}
          >
            {testing ? "Sending…" : "Send test alert"}
          </button>
        </div>
      )}

      {draft && (
        <WatchEditor draft={draft} saving={saving} onChange={onDraft} onSave={onSave} onCancel={() => onDraft(null)} />
      )}

      {watches.length === 0 && !draft ? (
        <p className={styles.empty}>
          No alerts yet. Create one with the systems you want a route into — you&apos;ll get pinged
          on Discord when EVE-Scout scans a hole to one of them.
        </p>
      ) : (
        <ul className={styles.watchList}>
          {watches.map((w) => (
            <li key={w.id} className={`${styles.watchItem} ${w.enabled ? "" : styles.watchOff}`}>
              <div className={styles.watchMain}>
                <span className={styles.watchLabel}>{w.label || "Untitled alert"}</span>
                <span className={styles.watchSummary}>{ruleSummary(w)}</span>
              </div>
              <div className={styles.watchActions}>
                <button
                  type="button"
                  className={styles.smallBtn}
                  onClick={() => onToggle(w)}
                  aria-pressed={w.enabled}
                >
                  {w.enabled ? "Enabled" : "Paused"}
                </button>
                <button type="button" className={styles.smallBtn} onClick={() => onDraft({ ...w, minShipSize: w.minShipSize ?? "" , hub: w.hub ?? "" })}>
                  Edit
                </button>
                <ConfirmButton
                  className={styles.dangerBtn}
                  confirmLabel="Delete?"
                  title="Delete this alert"
                  onConfirm={() => onDelete(w.id)}
                >
                  Delete
                </ConfirmButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function WatchEditor({ draft, saving, onChange, onSave, onCancel }) {
  const set = (patch) => onChange({ ...draft, ...patch });

  return (
    <form
      className={styles.editor}
      onSubmit={(e) => { e.preventDefault(); onSave(); }}
    >
      <label className={styles.field}>
        <span>Name</span>
        <input
          type="text"
          value={draft.label ?? ""}
          maxLength={60}
          placeholder="Seeding targets"
          onChange={(e) => set({ label: e.target.value })}
        />
      </label>

      <label className={styles.field}>
        <span>Hub</span>
        <select value={draft.hub ?? ""} onChange={(e) => set({ hub: e.target.value })}>
          <option value="">Either</option>
          {HUBS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
        </select>
      </label>

      <ListField
        label="Systems"
        hint="Exact names, comma separated — e.g. J112709, J152820"
        value={draft.systems}
        onChange={(systems) => set({ systems })}
      />

      <ChipField
        label="Class"
        options={CLASS_CHOICES}
        value={draft.classes}
        onChange={(classes) => set({ classes })}
      />

      <ChipField
        label="Effect"
        options={EFFECTS.map((e) => ({ value: e, label: e }))}
        value={draft.effects}
        onChange={(effects) => set({ effects })}
      />

      <ChipField
        label="Has a static to"
        options={CLASS_CHOICES}
        value={draft.statics}
        onChange={(statics) => set({ statics })}
      />

      <ListField
        label="Regions"
        hint="Comma separated"
        value={draft.regions}
        onChange={(regions) => set({ regions })}
      />

      <label className={styles.field}>
        <span>Minimum hole size</span>
        <select value={draft.minShipSize ?? ""} onChange={(e) => set({ minShipSize: e.target.value })}>
          <option value="">Any</option>
          {SHIP_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>

      <div className={styles.editorActions}>
        <button type="submit" className={styles.saveBtn} disabled={saving}>
          {saving ? "Saving…" : draft.id ? "Save changes" : "Create alert"}
        </button>
        <button type="button" className={styles.smallBtn} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// Comma-separated free text in, trimmed array out. Kept as raw text while
// focused so a trailing comma mid-typing doesn't fight the user.
function ListField({ label, hint, value, onChange }) {
  const [raw, setRaw] = useState(value.join(", "));
  useEffect(() => { setRaw(value.join(", ")); }, [value]);

  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        type="text"
        value={raw}
        placeholder={hint}
        onChange={(e) => setRaw(e.target.value)}
        onBlur={() => onChange(raw.split(",").map((s) => s.trim()).filter(Boolean))}
      />
    </label>
  );
}

function ChipField({ label, options, value, onChange }) {
  const selected = new Set(value.map((v) => String(v).toLowerCase()));
  function toggle(v) {
    const key = String(v).toLowerCase();
    onChange(selected.has(key) ? value.filter((x) => String(x).toLowerCase() !== key) : [...value, v]);
  }
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <div className={styles.chipRow}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={`${styles.chip} ${selected.has(String(o.value).toLowerCase()) ? styles.chipOn : ""}`}
            aria-pressed={selected.has(String(o.value).toLowerCase())}
            onClick={() => toggle(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
