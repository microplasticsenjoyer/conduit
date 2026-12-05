import React, { useState, useEffect, useCallback, useMemo } from "react";
import styles from "./Admin.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import AdminIntel from "./AdminIntel.jsx";
import AdminOutflow from "./AdminOutflow.jsx";
import AdminUsage from "./AdminUsage.jsx";
import AdminHealth from "./AdminHealth.jsx";
import AdminAudit from "./AdminAudit.jsx";
import { showToast } from "../lib/toast.js";
import { guestTabsSentence } from "../lib/guestFeatures.js";
import { MILITIAS } from "../lib/militias.js";
import { fmtDate } from "../lib/format.js";
import { guestRowStatus, sortGuestRows, roleIsMissing } from "./adminGuestsLogic.js";

const MILITIA_OPTIONS = Object.entries(MILITIAS).map(([id, name]) => ({ id: Number(id), name }));

// Leadership-only control panel.
//
//   Members   browse every linked account; force-sync, add/remove Discord
//             roles on the fly for an in-flight override.
//   Role Map  edit the title→Discord-role table that drives auto-sync.
//   Admins    list / add / remove who has this access, plus the Fleet Comp
//             editors (0.125.0 — may fix fittings, not admins) (env-listed admins
//             come from wrangler.jsonc and aren't removable here).
//   Usage     how close the two free tiers are to their ceilings, and which
//             retention knob to turn if one is filling up.
//   Health    is the site working — did the background jobs run, is anything
//             throwing, and how slow is it in members' browsers.
//
// Everything funnels through /api/admin/overview for reads and the three
// action endpoints for writes — see functions/api/admin/*.

const SUBTABS = [
  { value: "members", label: "Members" },
  { value: "roles",   label: "Role Map" },
  { value: "admins",  label: "Admins" },
  { value: "guests",  label: "Guests" },
  { value: "intel",   label: "Intel" },
  { value: "outflow", label: "Outflow" },
  { value: "health",  label: "Health" },
  { value: "usage",   label: "Usage" },
  { value: "audit",   label: "Audit" },
];

export default function Admin({ auth, sub, onSubChange }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/overview", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load admin data");
      setData(j);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [auth]);

  useEffect(() => { load(); }, [load]);

  if (loading && !data) {
    return (
      <div className={styles.admin}>
        <SkeletonRows rows={10} label="Loading admin panel" />
      </div>
    );
  }
  if (error) {
    return (
      <div className={styles.admin}>
        <div className={styles.error}>⚠ {error}</div>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className={styles.admin}>
      <div className={styles.subtabs}>
        <div className={styles.subtabTrack} role="tablist">
        {SUBTABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={sub === t.value}
            className={`${styles.subtab} ${sub === t.value ? styles.subtabActive : ""}`}
            onClick={() => onSubChange(t.value)}
          >
            {t.label}
          </button>
        ))}
        </div>
        <span className={styles.subtabSpacer} />
        <BackupButton auth={auth} />
      </div>
      {sub === "members" && <MembersPanel auth={auth} data={data} onReload={load} />}
      {sub === "roles"   && <RolesPanel   auth={auth} data={data} onReload={load} />}
      {sub === "admins"  && <AdminsPanel  auth={auth} data={data} onReload={load} />}
      {sub === "guests"  && <GuestsPanel  auth={auth} />}
      {sub === "intel"   && <AdminIntel   auth={auth} />}
      {sub === "outflow" && <AdminOutflow auth={auth} />}
      {sub === "health"  && <AdminHealth  auth={auth} />}
      {sub === "usage"   && <AdminUsage   auth={auth} />}
      {sub === "audit"   && <AdminAudit   auth={auth} />}
    </div>
  );
}

// ── Backup ─────────────────────────────────────────────────────────────────
// One-click disaster-recovery export: walks /api/admin/backup's manifest,
// pages through each table (one request per table/page — same fan-out shape
// as Sync All, so no single Worker invocation nears its subrequest budget),
// and downloads everything as one timestamped JSON file. Restore is manual.

function BackupButton({ auth }) {
  const [progress, setProgress] = useState(null); // null = idle, string = running

  async function run() {
    setProgress("starting…");
    try {
      const token = await auth.getAccessToken();
      const headers = { Authorization: `Bearer ${token}` };
      const mr = await fetch("/api/admin/backup", { headers });
      const manifest = await mr.json().catch(() => ({}));
      if (!mr.ok) throw new Error(manifest.error || "Failed to start backup");

      const tables = {};
      for (let i = 0; i < manifest.tables.length; i++) {
        const t = manifest.tables[i];
        setProgress(`${i + 1}/${manifest.tables.length} ${t}`);
        const rows = [];
        for (let offset = 0; ; offset += manifest.page) {
          const r = await fetch(`/api/admin/backup?table=${t}&offset=${offset}`, { headers });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || `Failed to export ${t}`);
          rows.push(...j.rows);
          if (!j.hasMore) break;
        }
        tables[t] = rows;
      }

      const stamp = new Date().toISOString().slice(0, 10);
      const payload = {
        app: "conduit",
        version: __APP_VERSION__,
        exportedAt: new Date().toISOString(),
        tables,
      };
      const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `conduit-backup-${stamp}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast("Backup downloaded — stash it somewhere safe.");
    } catch (e) {
      showToast(`Backup failed: ${e.message}`);
    } finally {
      setProgress(null);
    }
  }

  return (
    <button
      type="button"
      className={styles.backupBtn}
      disabled={progress != null}
      onClick={run}
      title="Download a JSON export of all irreplaceable data (forum, SRP, finances, doctrines, links)"
    >
      {progress ? `⏳ ${progress}` : "💾 Backup"}
    </button>
  );
}

// ── Killboard backfill ─────────────────────────────────────────────────────
// One-time seed of the killboard from zKillboard's corp history. Loops the
// bounded /api/admin/killboard/backfill endpoint (following `nextPage` until
// `done`), same client-fan shape as Backup so no single call nears the
// subrequest budget. Idempotent — safe to re-run; already-stored kills skip.

function KillboardBackfillButton({ auth }) {
  const [progress, setProgress] = useState(null);

  async function run() {
    setProgress("starting…");
    try {
      const token = await auth.getAccessToken();
      const headers = { Authorization: `Bearer ${token}` };
      let page = 1;
      let total = 0;
      for (let guard = 0; guard < 5000; guard++) {
        const r = await fetch(`/api/admin/killboard/backfill?page=${page}`, { headers });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || "Backfill failed");
        total += j.ingested || 0;
        setProgress(`page ${page} · ${total} imported`);
        if (j.done || j.nextPage == null) break;
        page = j.nextPage;
      }
      showToast(`Killboard backfill complete — ${total} killmails imported.`);
    } catch (e) {
      showToast(`Backfill failed: ${e.message}`);
    } finally {
      setProgress(null);
    }
  }

  return (
    <button
      type="button"
      className={styles.btnSm}
      disabled={progress != null}
      onClick={run}
      title="Import the corp's killmail history from zKillboard into the killboard (one-time; safe to re-run)"
    >
      {progress ? `⏳ ${progress}` : "Backfill killboard from zKillboard"}
    </button>
  );
}

// ── Members ────────────────────────────────────────────────────────────────

// Status chips for the Members list — cleanup sweeps target the rows worth
// deleting: characters who never/no-longer link Discord, or who left corp.
const STATUS_FILTERS = [
  { value: "all",       label: "All" },
  { value: "unlinked",  label: "Unlinked" },
  { value: "outofcorp", label: "Out of corp" },
];

// Background title sync: manage the stored Director "service" token that lets
// the automatic role-sync sweep read in-game titles unattended. "Enable"
// launches a dedicated EVE authorization (auth.authorizeDirectorToken) that
// hands an independent refresh token to /api/admin/director-token — see
// src/lib/eveAuth.js. App.jsx shows the result toast after the round-trip and
// the panel re-reads status on next mount.
// What the stored Director grant can actually do, one chip per background job.
// A grant is not all-or-nothing: each capability depends on an in-game role the
// authorizing character may or may not hold, so "enabled" alone would hide the
// half that silently is not running.
const CAPABILITY_LABELS = {
  titles: "titles",
  killboard: "killboard",
  wallet: "wallet",
  assets: "assets",
  containers: "container logs",
  roles: "role history",
};

function CapabilityChips({ granted }) {
  const have = new Set(granted ?? []);
  return (
    <>
      {Object.entries(CAPABILITY_LABELS).map(([key, label], i) => (
        <span key={key}>
          {i > 0 ? " " : ""}
          <span className={have.has(key) ? styles.ok : styles.muted}>
            {have.has(key) ? "✓" : "✗"} {label}
          </span>
        </span>
      ))}
      {have.size < Object.keys(CAPABILITY_LABELS).length && (
        <span className={styles.muted}> — Re-authorize to enable the rest</span>
      )}
    </>
  );
}

function DirectorTokenPanel({ auth }) {
  const [state, setState] = useState(null); // { configured, characterName, lastUsedAt, lastError }
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/director-token", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setState(j);
    } catch {
      /* leave state null — the panel falls back to the enable prompt */
    } finally {
      setLoading(false);
    }
  }, [auth]);

  useEffect(() => { load(); }, [load]);

  const disable = async () => {
    setBusy(true);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/director-token", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Failed to disable");
      showToast("Background corp sync disabled");
      await load();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.titleSync}>
      <div className={styles.titleSyncInfo}>
        <span className={styles.sectionHead}>Background corp sync</span>
        {loading ? (
          <span className={styles.muted}>Checking…</span>
        ) : state?.configured ? (
          <span className={styles.muted}>
            Enabled — reading as{" "}
            <span className={styles.ok}>{state.characterName ?? "a Director"}</span>
            {" · "}
            <CapabilityChips granted={state.capabilities ?? (state.killboard ? ["titles", "killboard"] : ["titles"])} />
            {state.lastUsedAt ? ` · last refresh ${fmtDate(state.lastUsedAt)}` : ""}
            {state.lastError ? ` · last error: ${state.lastError}` : ""}
          </span>
        ) : (
          <span className={styles.muted}>
            Off — the auto-sync applies title changes only after a manual Sync all,
            the Killboard tab stays empty and Admin → Outflow has nothing to read.
            Authorize a Director to let it read in-game titles, ingest the
            corp&apos;s killmails, and archive the corp wallet, hangar and role
            history on its own.
          </span>
        )}
      </div>
      <div className={styles.titleSyncActions}>
        <button
          type="button"
          className={styles.btnSm}
          disabled={busy}
          onClick={() => auth.authorizeDirectorToken?.()}
          title="Authorize a Director's EVE login so the background jobs can read in-game titles, ingest killmails, and archive the corp wallet, hangar and role history"
        >
          {state?.configured ? "Re-authorize" : "Enable"}
        </button>
        {state?.configured && (
          <ConfirmButton
            className={styles.btnGhost}
            onConfirm={disable}
            disabled={busy}
            title="Stop the background title refresh and delete the stored token"
          >
            Disable
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}

function MembersPanel({ auth, data, onReload }) {
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("all");
  const [busyId, setBusyId] = useState(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncProgress, setSyncProgress] = useState(null); // { done, total, failed }

  const roleById = useMemo(() => {
    const m = new Map();
    for (const r of data.guildRoles) m.set(r.id, r);
    return m;
  }, [data.guildRoles]);
  const roleName = (id) => roleById.get(id)?.name ?? id;

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return data.members.filter((m) => {
      if (status === "unlinked" && m.discordUserId) return false;
      if (status === "outofcorp" && m.inCorp) return false;
      if (!q) return true;
      // A main's name also finds the characters filed under it, so checking
      // one person's filings is one search rather than a scan of the roster.
      return (m.characterName ?? "").toLowerCase().includes(q) ||
        (m.discordUsername ?? "").toLowerCase().includes(q) ||
        (m.mainCharacterName ?? "").toLowerCase().includes(q);
    });
  }, [data.members, filter, status]);

  // How many characters are filed under each main — for the "main · N alts"
  // chip and the Delete confirmation, which now releases them too.
  const altCounts = useMemo(() => {
    const counts = new Map();
    for (const m of data.members) {
      const main = m.mainCharacterId == null ? null : Number(m.mainCharacterId);
      if (main === null || main === Number(m.characterId)) continue;
      counts.set(main, (counts.get(main) ?? 0) + 1);
    }
    return counts;
  }, [data.members]);

  // Bare request — POSTs one member action and throws on a non-ok response.
  // No toast/reload so it can be reused by both the per-row buttons and Sync All.
  const postMemberAction = async (characterId, action, extra = {}) => {
    const token = await auth.getAccessToken();
    const r = await fetch(`/api/admin/members/${characterId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, ...extra }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Action failed");
    return j;
  };

  // Pull fresh in-game titles for the whole roster via a Director token before
  // syncing — otherwise syncDiscordUser reconciles against stale cached titles
  // and never picks up newly-granted titles. Returns silently on success; on a
  // missing-scope response it toasts guidance but lets the sync proceed against
  // cached titles (best-effort, never blocks the sync).
  const refreshTitles = async () => {
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/refresh-titles", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (j?.needsReauth) showToast(j.error);
    } catch {
      /* best-effort — fall through to sync against cached titles */
    }
  };

  const callAction = async (characterId, action, extra = {}) => {
    setBusyId(characterId);
    try {
      if (action === "sync") await refreshTitles();
      await postMemberAction(characterId, action, extra);
      showToast(
        action === "sync" ? "Synced"
          : action === "addRole" ? "Role added"
          : action === "unfile" ? "Unfiled — its owner can now claim it from their Profile"
          : "Role removed"
      );
      await onReload();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  // Delete a member from the site: the server strips the app-managed Discord
  // roles (unless alts keep the account linked) and drops the discord_links
  // row. The character can always re-link from the Profile tab later.
  const deleteMember = async (characterId) => {
    setBusyId(characterId);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/admin/members/${characterId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Delete failed");
      showToast(
        j.altsRemain
          ? "Deleted — account re-synced against remaining characters"
          : j.revokeErrors?.length
            ? `Deleted, but ${j.revokeErrors.length} role removal(s) failed — check Discord`
            : j.rolesRevoked
              ? `Deleted — ${j.rolesRevoked} Discord role${j.rolesRevoked === 1 ? "" : "s"} revoked`
              : "Deleted"
      );
      if (j.altsUnfiled) {
        showToast(`${j.altsUnfiled} character${j.altsUnfiled === 1 ? "" : "s"} filed under it ${j.altsUnfiled === 1 ? "was" : "were"} unfiled.`);
      }
      await onReload();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  // Sync All — fan out the per-member force-sync across every linked Discord
  // account. Members are deduped by discordUserId (main + alts share one Discord
  // account, and the endpoint syncs the whole account from any one of its
  // characters), then run through a small concurrency pool so each sync keeps
  // its own Cloudflare subrequest budget rather than blowing the per-invocation
  // cap in one server-side loop.
  const handleSyncAll = async () => {
    if (syncingAll) return;
    const seen = new Set();
    const targets = [];
    for (const m of data.members) {
      if (!m.discordUserId || seen.has(m.discordUserId)) continue;
      seen.add(m.discordUserId);
      targets.push(m.characterId);
    }
    if (!targets.length) { showToast("No linked accounts to sync"); return; }

    setSyncingAll(true);
    setSyncProgress({ done: 0, total: targets.length, failed: 0 });

    // Refresh every member's titles once up front (one Director-token ESI call)
    // so the per-member syncs below reconcile against fresh data.
    await refreshTitles();

    let failed = 0;
    let next = 0;
    const POOL = 4;
    const worker = async () => {
      while (next < targets.length) {
        const characterId = targets[next++];
        try {
          await postMemberAction(characterId, "sync");
        } catch {
          failed++;
        }
        setSyncProgress((p) => ({ ...p, done: p.done + 1, failed }));
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(POOL, targets.length) }, worker)
      );
      const ok = targets.length - failed;
      showToast(
        failed
          ? `Synced ${ok}/${targets.length} accounts (${failed} failed)`
          : `Synced ${ok} account${ok === 1 ? "" : "s"}`
      );
      await onReload();
    } finally {
      setSyncingAll(false);
      setSyncProgress(null);
    }
  };

  return (
    <div className={styles.panel}>
      <DirectorTokenPanel auth={auth} />
      <div className={styles.titleSyncActions}>
        <KillboardBackfillButton auth={auth} />
      </div>
      <div className={styles.toolbar}>
        <input
          className={styles.input}
          placeholder="Filter by character or Discord username..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className={styles.statusChips} role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`${styles.statusChip} ${status === f.value ? styles.statusChipActive : ""}`}
              aria-pressed={status === f.value}
              onClick={() => setStatus(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className={styles.muted}>
          {filtered.length} of {data.members.length}
        </span>
        <button
          className={styles.btn}
          disabled={syncingAll}
          onClick={handleSyncAll}
          title="Force a Discord role sync for every linked account"
        >
          {syncingAll
            ? `Syncing ${syncProgress?.done ?? 0}/${syncProgress?.total ?? 0}…`
            : "Sync all"}
        </button>
      </div>

      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th>Character</th>
              <th>Discord</th>
              <th>Corp</th>
              <th>Militia</th>
              <th>Roles applied</th>
              <th>Last sync</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((m) => (
              <MemberRow
                key={m.characterId}
                m={m}
                altCount={altCounts.get(Number(m.characterId)) ?? 0}
                busy={busyId === m.characterId || syncingAll}
                guildRoles={data.guildRoles}
                roleName={roleName}
                onAction={callAction}
                onDelete={deleteMember}
              />
            ))}
            {!filtered.length && (
              <tr>
                <td colSpan={7} className={styles.muted}>No members match that filter.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MemberRow({ m, altCount, busy, guildRoles, roleName, onAction, onDelete }) {
  const [pickerOpen, setPickerOpen] = useState(false);

  const pickableRoles = useMemo(() => {
    const applied = new Set(m.appliedRoles ?? []);
    return guildRoles
      .filter((r) => r.name !== "@everyone" && !applied.has(r.id))
      .sort((a, b) => b.position - a.position);
  }, [guildRoles, m.appliedRoles]);

  return (
    <tr>
      <td>
        <div className={styles.charCell}>
          <img
            className={styles.portraitSm}
            src={`https://images.evetech.net/characters/${m.characterId}/portrait?size=32`}
            alt=""
          />
          <span>{m.characterName}</span>
          {/* The human check on the alt->main seed. That mapping stopped being
              a mere projection detail in 0.105.0 and became an access-control
              decision — a mistyped id lets one member read another's assets —
              so it is rendered where leadership already looks rather than
              living only in a migration nobody re-reads. */}
          {m.mainCharacterName && (
            <span className={styles.altChip} title="Alts fold onto this main for SRP, the killboard and member data">
              alt of {m.mainCharacterName}
            </span>
          )}
          {altCount > 0 && (
            <span className={styles.mainChip} title="Search this name to list the characters filed under it">
              main · {altCount} alt{altCount === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </td>
      <td>{m.discordUsername ?? <span className={styles.muted}>—</span>}</td>
      <td>
        {m.inCorp
          ? <span className={styles.ok}>✓</span>
          : <span className={styles.muted}>—</span>}
      </td>
      <td>
        {m.factionId
          ? MILITIAS[m.factionId] ?? `Faction ${m.factionId}`
          : <span className={styles.muted}>—</span>}
      </td>
      <td>
        <div className={styles.chips}>
          {(m.appliedRoles ?? []).map((id) => {
            const manual = (m.manualRoles ?? []).includes(id);
            return (
            <span
              key={id}
              className={manual ? `${styles.chip} ${styles.chipManual}` : styles.chip}
              title={manual ? "Manually granted — kept across syncs until removed here" : undefined}
            >
              {manual && <span aria-hidden="true">✎ </span>}
              {roleName(id)}
              {m.discordUserId && (
                <button
                  className={styles.chipX}
                  disabled={busy}
                  title="Remove role"
                  onClick={() => onAction(m.characterId, "removeRole", { roleId: id })}
                >×</button>
              )}
            </span>
            );
          })}
          {m.discordUserId && (
            <span className={styles.pickerRoot}>
              <button
                className={styles.btnSm}
                disabled={busy}
                onClick={() => setPickerOpen((o) => !o)}
              >+ role</button>
              {pickerOpen && (
                <div className={styles.picker} role="menu">
                  {pickableRoles.length ? (
                    pickableRoles.map((r) => (
                      <button
                        key={r.id}
                        role="menuitem"
                        className={styles.pickerItem}
                        onClick={() => {
                          setPickerOpen(false);
                          onAction(m.characterId, "addRole", { roleId: r.id });
                        }}
                      >
                        {r.name}
                      </button>
                    ))
                  ) : (
                    <div className={styles.pickerEmpty}>No more roles to add.</div>
                  )}
                </div>
              )}
            </span>
          )}
          {!m.appliedRoles?.length && !m.discordUserId && (
            <span className={styles.muted}>not linked</span>
          )}
        </div>
      </td>
      <td className={styles.muted}>
        {m.lastSyncedAt ? new Date(m.lastSyncedAt).toLocaleString() : "—"}
      </td>
      <td>
        <div className={styles.rowActions}>
          {m.discordUserId && (
            <button
              className={styles.btnSm}
              disabled={busy}
              onClick={() => onAction(m.characterId, "sync")}
            >{busy ? "..." : "Sync"}</button>
          )}
          {/* The dispute path (0.107.0): a character filed under the wrong
              person is unfiled here, and its owner then claims it normally.
              Releases the stored grant and anything read for it, since that
              was read on behalf of the cluster it is leaving. */}
          {m.mainCharacterName && (
            <ConfirmButton
              className={styles.btnGhost}
              disabled={busy}
              confirmLabel="Unfile?"
              title={`Take this character out of ${m.mainCharacterName}'s characters. Stops tracking it and deletes what was read for it; its owner can then add it from their own Profile.`}
              onConfirm={() => onAction(m.characterId, "unfile")}
            >
              Unfile
            </ConfirmButton>
          )}
          <ConfirmButton
            className={styles.btnGhost}
            disabled={busy}
            confirmLabel={altCount ? `Delete + unfile ${altCount} alt${altCount === 1 ? "" : "s"}?` : "Delete + revoke?"}
            title={altCount
              ? "Remove this character from the site, revoke their app-managed Discord roles, and unfile every character filed under it"
              : "Remove this character from the site and revoke their app-managed Discord roles"}
            onConfirm={() => onDelete(m.characterId)}
          >
            Delete
          </ConfirmButton>
        </div>
      </td>
    </tr>
  );
}

// ── Role Map ───────────────────────────────────────────────────────────────

function RolesPanel({ auth, data, onReload }) {
  // Title mappings: granted to corp members holding the named in-game title.
  const [titleName, setTitleName] = useState("");
  const [titleRoleId, setTitleRoleId] = useState("");
  const [titleBusy, setTitleBusy] = useState(false);
  // Militia mappings: granted to non-corp linked characters enlisted in the
  // selected militia. Corp members never receive militia roles.
  const [factionId, setFactionId] = useState("");
  const [militiaRoleId, setMilitiaRoleId] = useState("");
  const [militiaBusy, setMilitiaBusy] = useState(false);
  // Guest role: stored as a sentinel row in title_role_map with
  // title_name === "__guest__". Granted to every linked non-corp character,
  // stacking with any militia role they may also receive.
  const existingGuest = (data.titleRoleMap ?? []).find((m) => m.titleName === "__guest__");
  const [guestRoleId, setGuestRoleId] = useState(existingGuest?.discordRoleId ?? "");
  const [guestBusy, setGuestBusy] = useState(false);

  const roleById = useMemo(() => {
    const m = new Map();
    for (const r of data.guildRoles) m.set(r.id, r);
    return m;
  }, [data.guildRoles]);

  const sortedRoles = useMemo(() =>
    data.guildRoles
      .filter((r) => r.name !== "@everyone")
      .sort((a, b) => b.position - a.position),
    [data.guildRoles]);

  // Shared request helper — every form here just POSTs/DELETEs and reloads.
  const apiCall = async (url, init, okMsg, onSuccess) => {
    try {
      const token = await auth.getAccessToken();
      const headers = { ...(init.headers ?? {}), Authorization: `Bearer ${token}` };
      const r = await fetch(url, { ...init, headers });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || "Request failed");
      }
      if (onSuccess) onSuccess();
      showToast(okMsg);
      await onReload();
    } catch (e) {
      showToast(e.message);
    }
  };

  const saveTitle = async () => {
    if (!titleRoleId) { showToast("Pick a Discord role"); return; }
    setTitleBusy(true);
    await apiCall(
      "/api/admin/role-map",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titleName: titleName.trim() || null,
          discordRoleId: titleRoleId,
        }),
      },
      "Saved",
      () => { setTitleName(""); setTitleRoleId(""); }
    );
    setTitleBusy(false);
  };

  const removeTitle = async (id) => {
    await apiCall(
      `/api/admin/role-map?id=${encodeURIComponent(id)}`,
      { method: "DELETE" },
      "Removed"
    );
  };

  const saveMilitia = async () => {
    if (!factionId) { showToast("Pick a militia"); return; }
    if (!militiaRoleId) { showToast("Pick a Discord role"); return; }
    setMilitiaBusy(true);
    await apiCall(
      "/api/admin/militia-map",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          factionId: Number(factionId),
          discordRoleId: militiaRoleId,
        }),
      },
      "Saved",
      () => { setFactionId(""); setMilitiaRoleId(""); }
    );
    setMilitiaBusy(false);
  };

  const saveGuest = async () => {
    if (!guestRoleId) { showToast("Pick a Discord role"); return; }
    setGuestBusy(true);
    await apiCall(
      "/api/admin/role-map",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titleName: "__guest__",
          discordRoleId: guestRoleId,
        }),
      },
      "Saved"
    );
    setGuestBusy(false);
  };

  const removeGuest = async () => {
    if (!existingGuest) return;
    setGuestBusy(true);
    await apiCall(
      `/api/admin/role-map?id=${encodeURIComponent(existingGuest.id)}`,
      { method: "DELETE" },
      "Removed",
      () => setGuestRoleId("")
    );
    setGuestBusy(false);
  };

  const removeMilitia = async (id) => {
    await apiCall(
      `/api/admin/militia-map?id=${encodeURIComponent(id)}`,
      { method: "DELETE" },
      "Removed"
    );
  };

  return (
    <div className={styles.panel}>
      <div className={styles.sectionHead}>Title mappings</div>
      <div className={styles.helpText}>
        Granted to corp members holding the named in-game title.
        Leave the title blank to set the base "verified member" role.
      </div>
      <div className={styles.formRow}>
        <input
          className={styles.input}
          placeholder="Title name — blank for base 'verified member' role"
          value={titleName}
          onChange={(e) => setTitleName(e.target.value)}
        />
        <select
          className={styles.input}
          value={titleRoleId}
          aria-label="Discord role for this title"
          onChange={(e) => setTitleRoleId(e.target.value)}
        >
          <option value="">Pick a Discord role...</option>
          {sortedRoles.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <button className={styles.btn} disabled={titleBusy} onClick={saveTitle}>
          {titleBusy ? "Saving..." : "Save mapping"}
        </button>
      </div>

      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr><th>Title</th><th>Discord role</th><th></th></tr>
          </thead>
          <tbody>
            {data.titleRoleMap.map((m) => (
              <tr key={m.id}>
                <td>
                  {m.titleName == null ? (
                    <em className={styles.muted}>(base "verified member")</em>
                  ) : m.titleName === "__guest__" ? (
                    <em className={styles.muted}>(guest)</em>
                  ) : (
                    m.titleName
                  )}
                </td>
                <td>
                  {roleById.get(m.discordRoleId)?.name ?? m.discordRoleId}
                  {roleIsMissing(m.discordRoleId, data.guildRoles) && <MissingRole />}
                </td>
                <td>
                  <ConfirmButton className={styles.btnGhost} confirmLabel="Remove?" onConfirm={() => removeTitle(m.id)}>
                    Remove
                  </ConfirmButton>
                </td>
              </tr>
            ))}
            {!data.titleRoleMap.length && (
              <tr>
                <td colSpan={3} className={styles.muted}>
                  No title mappings yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className={styles.sectionHead}>Guest role</div>
      <div className={styles.helpText}>
        Granted to every linked non-corp character so they can reach
        guest-only Discord channels. Stacks with any matching militia role
        below. Leave unset to grant no role at all to non-corp users.
      </div>
      <div className={styles.formRow}>
        <select
          className={styles.input}
          value={guestRoleId}
          aria-label="Discord role for guests"
          onChange={(e) => setGuestRoleId(e.target.value)}
        >
          <option value="">Pick a Discord role...</option>
          {sortedRoles.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <button className={styles.btn} disabled={guestBusy} onClick={saveGuest}>
          {guestBusy ? "Saving..." : existingGuest ? "Update role" : "Save mapping"}
        </button>
        {existingGuest && (
          <ConfirmButton className={styles.btnGhost} disabled={guestBusy} confirmLabel="Remove?" onConfirm={removeGuest}>
            Remove
          </ConfirmButton>
        )}
      </div>

      <div className={styles.sectionHead}>Militia mappings</div>
      <div className={styles.helpText}>
        Granted to linked non-corp characters enlisted in the selected militia.
        Corp members never receive militia roles, even if their EVE character
        is enlisted.
      </div>
      <div className={styles.formRow}>
        <select
          className={styles.input}
          value={factionId}
          aria-label="Militia"
          onChange={(e) => setFactionId(e.target.value)}
        >
          <option value="">Pick a militia...</option>
          {MILITIA_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </select>
        <select
          className={styles.input}
          value={militiaRoleId}
          aria-label="Discord role for this militia"
          onChange={(e) => setMilitiaRoleId(e.target.value)}
        >
          <option value="">Pick a Discord role...</option>
          {sortedRoles.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <button className={styles.btn} disabled={militiaBusy} onClick={saveMilitia}>
          {militiaBusy ? "Saving..." : "Save mapping"}
        </button>
      </div>

      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr><th>Militia</th><th>Discord role</th><th></th></tr>
          </thead>
          <tbody>
            {(data.militiaRoleMap ?? []).map((m) => (
              <tr key={m.id}>
                <td>{MILITIAS[m.factionId] ?? `Faction ${m.factionId}`}</td>
                <td>
                  {roleById.get(m.discordRoleId)?.name ?? m.discordRoleId}
                  {roleIsMissing(m.discordRoleId, data.guildRoles) && <MissingRole />}
                </td>
                <td>
                  <ConfirmButton className={styles.btnGhost} confirmLabel="Remove?" onConfirm={() => removeMilitia(m.id)}>
                    Remove
                  </ConfirmButton>
                </td>
              </tr>
            ))}
            {!(data.militiaRoleMap?.length) && (
              <tr>
                <td colSpan={3} className={styles.muted}>
                  No militia mappings yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// A mapping whose Discord role no longer exists on the server. Every sync of
// an account that should hold it fails that one role, quietly, forever.
function MissingRole() {
  return (
    <div className={styles.warn} title="This role is not on the Discord server any more (deleted, or the bot can no longer see it). Syncs cannot grant it. Remove this mapping, or save it again with a role that exists.">
      ⚠ role no longer on the server — remove or re-map
    </div>
  );
}

// ── Admins ─────────────────────────────────────────────────────────────────

function AdminsPanel({ auth, data, onReload }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/admins", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ characterName: name.trim() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Add failed");
      setName("");
      showToast(`Added ${j.admin.characterName}`);
      await onReload();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a) => {
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/admin/admins/${a.characterId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || "Delete failed");
      }
      showToast("Removed");
      await onReload();
    } catch (e) {
      showToast(e.message);
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.formRow}>
        <input
          className={styles.input}
          placeholder="EVE character name to add as admin"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
        />
        <button className={styles.btn} disabled={busy || !name.trim()} onClick={add}>
          {busy ? "Adding..." : "Add admin"}
        </button>
      </div>

      <div className={styles.tableWrap}>
        <table className={`uiTable ${styles.table}`}>
          <thead>
            <tr>
              <th>Character</th><th>Source</th><th>Granted</th><th></th>
            </tr>
          </thead>
          <tbody>
            {data.admins.map((a) => (
              <tr key={a.characterId}>
                <td>
                  <div className={styles.charCell}>
                    <img
                      className={styles.portraitSm}
                      src={`https://images.evetech.net/characters/${a.characterId}/portrait?size=32`}
                      alt=""
                    />
                    <span>{a.characterName}</span>
                  </div>
                </td>
                <td>
                  {a.source === "env"
                    ? <span className={styles.muted}>env (wrangler.jsonc)</span>
                    : <span className={styles.ok}>db</span>}
                </td>
                <td className={styles.muted}>
                  {a.source === "db" && a.grantedAt
                    ? `${new Date(a.grantedAt).toLocaleDateString()} by ${a.grantedByName ?? "?"}`
                    : "—"}
                </td>
                <td>
                  {a.source === "db" && (
                    <ConfirmButton className={styles.btnGhost} confirmLabel="Remove admin?" onConfirm={() => remove(a)}>
                      Remove
                    </ConfirmButton>
                  )}
                </td>
              </tr>
            ))}
            {!data.admins.length && (
              <tr>
                <td colSpan={4} className={styles.muted}>No admins listed.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <FleetEditorsPanel auth={auth} />
    </div>
  );
}

// ── Fleet Comp editors (0.125.0) ─────────────────────────────────────────────
// Members who may change the FITTINGS on any fleet comp — a theory comp's rows
// and any pilot's ship/fit on a scheduled fleet — without being admins. They
// can't rename, re-knob, close or delete someone else's sheet. Exported for
// the render test.
export function FleetEditorsPanel({ auth, initial = null }) {
  const [state, setState] = useState(() => initial ?? { loading: true, editors: [], error: null, notReady: null });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/fleet-editors", { headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Couldn't load");
      setState({ loading: false, editors: j.editors ?? [], error: null, notReady: j.notReady ?? null });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e.message }));
    }
  }, [auth]);

  useEffect(() => { if (!initial) load(); }, [load, initial]);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/fleet-editors", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ characterName: name.trim() }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Add failed");
      setName("");
      showToast(`${j.editor.characterName} can now edit fleet comp fittings`);
      await load();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (ed) => {
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/admin/fleet-editors/${ed.characterId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || "Remove failed");
      }
      showToast("Removed");
      await load();
    } catch (e) {
      showToast(e.message);
    }
  };

  return (
    <div className={styles.fleetEditors}>
      <h3 className={styles.fleetEditorsTitle}>Fleet Comp editors</h3>
      <p className={styles.muted}>
        Not admins. They can change the fittings on any fleet comp — a theory comp&apos;s rows, and any
        pilot&apos;s ship or fit on a scheduled fleet (the pilot sees who changed it). They can&apos;t rename,
        re-knob, close or delete someone else&apos;s fleet.
      </p>
      {state.notReady && <div className="errorBanner">{state.notReady}</div>}
      {state.error && <div className="errorBanner">{state.error}</div>}
      <div className={styles.formRow}>
        <input
          className={styles.input}
          placeholder="EVE character name to make a Fleet Comp editor"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
        />
        <button className={styles.btn} disabled={busy || !name.trim() || !!state.notReady} onClick={add}>
          {busy ? "Adding..." : "Add editor"}
        </button>
      </div>
      {state.loading ? <SkeletonRows rows={2} label="Loading editors" /> : (
        <div className={styles.tableWrap}>
          <table className={`uiTable ${styles.table}`}>
            <thead>
              <tr><th>Character</th><th>Granted</th><th></th></tr>
            </thead>
            <tbody>
              {state.editors.map((ed) => (
                <tr key={ed.characterId}>
                  <td>
                    <div className={styles.charCell}>
                      <img
                        className={styles.portraitSm}
                        src={`https://images.evetech.net/characters/${ed.characterId}/portrait?size=32`}
                        alt=""
                      />
                      <span>{ed.characterName}</span>
                    </div>
                  </td>
                  <td className={styles.muted}>
                    {ed.grantedAt ? `${new Date(ed.grantedAt).toLocaleDateString()} by ${ed.grantedByName ?? "?"}` : "—"}
                  </td>
                  <td>
                    <ConfirmButton className={styles.btnGhost} confirmLabel="Remove editor?" onConfirm={() => remove(ed)}>
                      Remove
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
              {!state.editors.length && (
                <tr><td colSpan={3} className={styles.muted}>No Fleet Comp editors yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Guests ─────────────────────────────────────────────────────────────────
// Paid guest access: time-boxed grants that let a non-corp character reach the
// guest-scoped tabs (Appraise / LP Store / PvP Discovery / Hunter / Warzone /
// Map), plus
// hand-picked ADD-ONS per guest (0.108.0 — Industry first). Manual model — a
// guest pays ISK in-game, a leader grants or extends days here and ticks the
// add-ons they paid for. The add-on list is served by the API (`available`),
// so this panel can never offer a key the server would drop.
// Self-fetching (its own /api/admin/guests reads), like AdminIntel/AdminAudit.

/** Toggle chips for a set of add-on keys. Shared by the grant form and each row. */
function FeatureChips({ available, value, onToggle, disabled, label }) {
  if (!available?.length) return null;
  return (
    <div className={styles.statusChips} role="group" aria-label={label}>
      {available.map((f) => {
        const on = value.includes(f.key);
        return (
          <button
            key={f.key}
            type="button"
            className={`${styles.statusChip} ${on ? styles.statusChipActive : ""}`}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(f.key)}
            title={on ? `Remove ${f.label}` : `Add ${f.label}`}
          >
            {on ? "✓ " : "+ "}{f.label}
          </button>
        );
      })}
    </div>
  );
}

const toggleKey = (list, key) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

function GuestsPanel({ auth }) {
  const [guests, setGuests] = useState(null);
  const [available, setAvailable] = useState([]);
  const [error, setError] = useState(null);
  const [name, setName] = useState("");
  const [days, setDays] = useState("30");
  const [note, setNote] = useState("");
  // Add-ons for the grant being typed. Sent only when non-empty, so extending
  // an existing guest without touching these never takes an add-on away (the
  // endpoint leaves `features` alone when the body omits it).
  const [features, setFeatures] = useState([]);
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/guests", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Failed to load guests");
      setGuests(j.guests);
      setAvailable(j.available ?? []);
    } catch (e) {
      setError(e.message);
    }
  }, [auth]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    const d = parseInt(days, 10);
    if (!name.trim()) { showToast("Enter a character name"); return; }
    if (!Number.isFinite(d) || d < 1) { showToast("Enter a positive number of days"); return; }
    setBusy(true);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch("/api/admin/guests", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          characterName: name.trim(), days: d, note: note.trim() || undefined,
          features: features.length ? features : undefined,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Grant failed");
      setName(""); setNote(""); setFeatures([]);
      showToast(`Guest access set for ${j.guest.characterName}`);
      await load();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Per-row add-on toggle: PATCH the whole list, expiry untouched.
  const setRowFeatures = async (g, next) => {
    setRowBusy(g.characterId);
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/admin/guests/${g.characterId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ features: next }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not change add-ons");
      setGuests((list) => list.map((x) => (x.characterId === g.characterId ? { ...x, ...j.guest } : x)));
      showToast(`Add-ons updated for ${g.characterName}`);
    } catch (e) {
      showToast(e.message);
    } finally {
      setRowBusy(null);
    }
  };

  const revoke = async (g) => {
    try {
      const token = await auth.getAccessToken();
      const r = await fetch(`/api/admin/guests/${g.characterId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || "Revoke failed");
      }
      showToast("Revoked");
      await load();
    } catch (e) {
      showToast(e.message);
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.helpText}>
        Time-boxed access for non-corp guests to the {guestTabsSentence()} tabs. Guests pay in ISK in-game; grant or
        extend their days below — extending adds to any time remaining. Access is
        a hard gate: once it lapses they're back to Profile only.
        <br />
        <strong>Add-ons</strong> are picked per guest. <strong>Industry</strong>{" "}
        lets them add their own characters under Profile → My Characters and use
        the Industry tab for them — net worth, assets, blueprints, jobs. Only
        they can see that data (the same rule as members: no admin view of it);
        they do not get the corp&rsquo;s shared blueprint pool. When the grant
        lapses or Industry is unchecked, the site stops reading their characters
        and resumes when it is renewed.
      </div>
      <div className={styles.formRow}>
        <input
          className={styles.input}
          placeholder="EVE character name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
        />
        <input
          className={styles.input}
          type="number"
          min="1"
          style={{ maxWidth: "6rem" }}
          placeholder="Days"
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
        <input
          className={styles.input}
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <FeatureChips
          available={available}
          value={features}
          onToggle={(k) => setFeatures((f) => toggleKey(f, k))}
          disabled={busy}
          label="Add-ons for this grant"
        />
        <button className={styles.btn} disabled={busy || !name.trim()} onClick={add}>
          {busy ? "Saving..." : "Grant / extend"}
        </button>
      </div>

      {error && <div className={styles.error}>⚠ {error}</div>}
      {!guests && !error && <SkeletonRows rows={6} label="Loading guests" />}
      {guests && (
        <div className={styles.tableWrap}>
          <table className={`uiTable ${styles.table}`}>
            <thead>
              <tr>
                <th>Character</th>
                <th>Status</th>
                <th>Access until</th>
                <th>Add-ons</th>
                <th>Note</th>
                <th>Granted by</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sortGuestRows(guests, Date.now()).map((g) => {
                const st = guestRowStatus(g, Date.now());
                return (
                <tr key={g.characterId}>
                  <td>
                    <div className={styles.charCell}>
                      <img
                        className={styles.portraitSm}
                        src={`https://images.evetech.net/characters/${g.characterId}/portrait?size=32`}
                        alt=""
                      />
                      <span>{g.characterName}</span>
                    </div>
                  </td>
                  <td>
                    <span className={st.kind === "active" ? styles.ok : st.kind === "expiring" ? styles.warn : styles.muted}>
                      {st.label}
                    </span>
                    {/* A guest who has since joined the corp: the grant is
                        moot, and it should not read as a paying outsider. */}
                    {g.nowMember && st.kind !== "expired" && st.kind !== "unknown" && (
                      <div className={styles.muted} title="This character is in the corp now, so they have full access as a member and no longer need the grant.">
                        now a member
                      </div>
                    )}
                  </td>
                  <td>
                    {fmtDate(g.accessUntil)}
                    {st.detail && <div className={st.kind === "expiring" ? styles.warn : styles.muted}>{st.detail}</div>}
                  </td>
                  <td>
                    <FeatureChips
                      available={available}
                      value={g.features ?? []}
                      onToggle={(k) => setRowFeatures(g, toggleKey(g.features ?? [], k))}
                      disabled={rowBusy === g.characterId}
                      label={`Add-ons for ${g.characterName}`}
                    />
                  </td>
                  <td className={styles.muted}>{g.note || "—"}</td>
                  <td className={styles.muted}>{g.grantedByName || "—"}</td>
                  <td>
                    <ConfirmButton className={styles.btnGhost} confirmLabel="Revoke?" onConfirm={() => revoke(g)}>
                      Revoke
                    </ConfirmButton>
                  </td>
                </tr>
                );
              })}
              {!guests.length && (
                <tr>
                  <td colSpan={7} className={styles.muted}>No guest grants yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
