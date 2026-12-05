import React, { useState, useEffect, useCallback } from "react";
import styles from "./Profile.module.css";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import MyCharacters from "./MyCharacters.jsx";
import { formatSyncResult, formatLinkResult } from "../lib/syncMessage.js";
import { hasGuestFeature, guestTabsSentence } from "../lib/guestFeatures.js";
import { fmtDate, timeAgo } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import { visibleRoleRows, roleKindLabel, historyLine, nicknameLine } from "./profileLogic.js";
import { timeLeftPhrase } from "../lib/accessRecheck.js";

// Self-service account view: confirms the site recognizes the member's EVE
// character and titles, links their Discord account, and shows whether their
// Discord roles match their in-game titles.
//
// Layout (0.126.0): a header card with the character and one row of status
// chips (corp, militia, Discord, roles) — the page's answer at a glance — then
// two columns on a wide screen: My Characters on the left, the account cards
// (guest access, titles, Discord) on the right. Discord used to be three cards
// stacked under everything (link, roles, recent changes); it is one now, with
// the change history folded. A member with many alts no longer scrolls past
// all of them to reach Discord, and vice versa. One column under 960px of page.
export default function Profile({ auth, discord, guest }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState(null);
  // Mapped roles that neither apply to this member nor sit on their Discord
  // account are folded away by default — see visibleRoleRows.
  const [showAllRoles, setShowAllRoles] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await auth.getAccessToken();
      if (!token) throw new Error("Your EVE session expired — log in again.");
      const res = await fetch("/api/profile", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load profile");
      setData(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [auth]);

  // Reload on mount and whenever a Discord link just completed.
  useEffect(() => { load(); }, [load, discord?.linkedJustNow]);

  // Say what linking just did (0.109.0). The first role sync runs server-side
  // inside the link request, and its result used to be dropped on the floor —
  // the member got a role table to interpret instead of "Linked — 2 roles
  // added". Keyed on the result object, which is new on every link.
  const lastLink = discord?.lastLink;
  useEffect(() => {
    if (lastLink) setSyncMsg(formatLinkResult(lastLink));
  }, [lastLink]);

  const resync = useCallback(async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/profile/sync", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Sync failed");
      // Reflect what actually happened rather than a blanket "synced" — partial
      // failures (e.g. bot can't manage a role) come back in json.sync.errors,
      // and a titles read that could not run comes back as titlesWarning (the
      // sync still ran, against the titles on file).
      setSyncMsg(formatSyncResult(json.sync, { titlesWarning: json.titlesWarning }));
      await load();
    } catch (e) {
      setSyncMsg({ text: e.message, tone: "warn" });
    } finally {
      setSyncing(false);
    }
  }, [auth, load]);

  const unlink = useCallback(async () => {
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/discord/link", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || "Unlink failed");
      }
      // The card simply flips to "not linked" otherwise, which is easy to miss
      // — and the roles the app gave that account have just been removed.
      showToast("Discord unlinked.");
      setSyncMsg(null);
      await load();
    } catch (e) {
      setSyncMsg({ text: e.message, tone: "warn" });
    }
  }, [auth, load]);

  if (loading && !data) {
    return (
      <div className={styles.profile}>
        <SkeletonRows rows={8} label="Loading profile" />
      </div>
    );
  }
  // A failure used to REPLACE the whole page with one line and no way back
  // short of a reload — including a failed refresh after Re-sync or Unlink,
  // which threw away a profile that had loaded fine a second earlier. Now the
  // error is a banner with Retry, and whatever was loaded stays on screen.
  const errorBanner = error && (
    <div className={styles.error} role="alert">
      <span>⚠ {error}</span>
      <button type="button" className={styles.btn} onClick={load} disabled={loading}>
        {loading ? "Retrying…" : "Retry"}
      </button>
    </div>
  );
  if (!data) return <div className={styles.profile}>{errorBanner}</div>;

  return (
    <ProfileView
      data={data}
      auth={auth}
      discord={discord}
      guest={guest}
      errorBanner={errorBanner}
      showAllRoles={showAllRoles}
      onToggleRoles={() => setShowAllRoles((v) => !v)}
      syncing={syncing}
      syncMsg={syncMsg}
      onResync={resync}
      onUnlink={unlink}
    />
  );
}

/** A status chip in the header. `tone`: ok | warn | bad | undefined (neutral). */
function Chip({ tone, children, title }) {
  return <span className={styles.chip} data-tone={tone} title={title}>{children}</span>;
}

/**
 * The loaded page. Split from Profile (which owns the fetches) so
 * profileRender.test.js can mount it with data — under renderToString the
 * default export only ever shows its skeleton.
 */
export function ProfileView({
  data, auth, discord, guest, errorBanner = null, showAllRoles = false, onToggleRoles,
  syncing = false, syncMsg = null, onResync, onUnlink,
}) {
  const { character, titles = [], titlesError, discord: link = {}, roles, lastSyncedAt } = data;
  // Industry is a hand-picked add-on on a guest's grant (Admin → Guests).
  const guestIndustry = !character.inCorp && !!guest?.guestAccess && hasGuestFeature(guest.features, "industry");
  const showCharacters = character.inCorp || guestIndustry;

  const roleView = roles ? visibleRoleRows(roles.roles, { showAll: showAllRoles }) : null;
  const nickLine = roles ? nicknameLine(roles.nickname) : null;
  const history = roles?.history ?? [];
  const historyLines = history.map((item) => ({ item, line: historyLine(item) })).filter((h) => h.line);
  const rolesKnown = link.linked && roles && !roles.lookupFailed && roles.memberFound;
  // In sync and not asked for the table: roles as chips (see the roles block).
  const compactRoles = rolesKnown && roles.inSync && !showAllRoles;
  // Nothing for Re-sync to fix: roles match and so does the nickname.
  const allGood = rolesKnown && roles.inSync && (!nickLine || nickLine.tone === "ok");

  const account = (
    <>
      {/* Only shown once leadership has actually granted website access — a
          pilot who only wants Discord roles (no grant) never sees this card. */}
      {!character.inCorp && guest?.accessUntil && (
        <section className={styles.card}>
          <h2 className={styles.cardHead}>Guest Access</h2>
          {guest.guestAccess ? (
            <>
              <div className={styles.ok}>
                ✓ Active until {fmtDate(guest.accessUntil)}
                {timeLeftPhrase(guest.accessUntil, Date.now()) && ` — ${timeLeftPhrase(guest.accessUntil, Date.now())}`}
              </div>
              {/* What the grant covers, so a guest who paid for an add-on can
                  see it landed — and one who did not knows it exists. */}
              <div className={`${styles.muted} ${styles.spaced}`}>
                Includes {guestTabsSentence()}
                {guestIndustry ? ", plus Industry — add your characters in My Characters." : "."}
              </div>
            </>
          ) : (
            <div className={styles.bad}>
              ✗ Expired on {fmtDate(guest.accessUntil)} — contact leadership to renew.
              {/* Conditional wording on purpose: a lapsed grant reports no
                  add-ons, so the page cannot tell whether this guest ever had
                  Industry — and it is the one thing they can no longer see. */}
              {" "}If you added characters for Industry, the site has stopped
              reading them; renewing picks them back up.
            </div>
          )}
        </section>
      )}

      {/* Discord — the link, the roles and the change history, one card. */}
      <section className={styles.card}>
        <h2 className={styles.cardHead}>Discord</h2>
        {discord?.linkError && <div className={styles.bad}>{discord.linkError}</div>}
        {link.linked ? (
          <div className={styles.notice}>
            <span className={styles.ok}>
              ✓ Linked to <strong>{link.username}</strong>
            </span>
            <ConfirmButton className={styles.btnGhost} confirmLabel="Unlink Discord?" onConfirm={onUnlink}>Unlink</ConfirmButton>
          </div>
        ) : (
          <div className={styles.notice}>
            <span>Discord is not linked yet.</span>
            <button
              className={styles.btnSolid}
              onClick={discord?.linkDiscord}
              disabled={discord?.linking}
            >
              {discord?.linking ? "Linking..." : "Link Discord"}
            </button>
          </div>
        )}

        {link.linked && (
          <div className={styles.section}>
            <div className={styles.subHead}>Roles</div>
            {!roles ? (
              <div className={styles.muted}>No role data.</div>
            ) : roles.lookupFailed ? (
              // Checked BEFORE memberFound: an outage used to be reported as
              // "the bot can't find you — make sure you've joined", sending a
              // member who was already in the server off to join it.
              <div className={styles.warn}>
                ⚠ Couldn&rsquo;t reach Discord just now, so your current roles
                are unknown. Try again in a moment.
              </div>
            ) : !roles.memberFound ? (
              <div className={styles.bad}>
                You're linked, but the bot can't find you in the Discord server —
                make sure you've joined it.
              </div>
            ) : (
              <>
                <div className={roles.inSync ? styles.ok : styles.warn}>
                  {roles.inSync
                    ? "✓ Discord matches your titles"
                    : "⚠ Out of sync — hit Re-sync below"}
                </div>
                {/* What the next sync names you, against what you're called now
                    (0.109.0). Computed by the sync's own nickname logic, so it is
                    a prediction rather than a guess. */}
                {nickLine && (
                  <div className={`${styles[nickLine.tone] ?? styles.muted} ${styles.nickLine}`}>
                    {nickLine.text}
                  </div>
                )}
                {/* In sync, the table was a column of "yes / yes" (0.156.0):
                    what a member needs then is which roles they hold, so it is
                    a row of chips, the table one click away. Out of sync — or
                    asked for — it is the table, since then the two columns
                    disagreeing is the information. */}
                {compactRoles ? (
                  <div className={styles.roleChips}>
                    {roleView.rows.length ? roleView.rows.map((r) => (
                      <span key={r.roleId} className={styles.roleChip} title={r.manual && r.kind !== "manual" ? "Granted by leadership" : undefined}>
                        <span className={styles.kindBadge} data-kind={r.kind}>{roleKindLabel(r.kind)}</span>
                        {r.label}
                      </span>
                    )) : (
                      <span className={styles.muted}>
                        {roles.roles.length ? "No managed roles apply to you." : "No roles configured yet."}
                      </span>
                    )}
                  </div>
                ) : (
                <div className={styles.roleTableWrap}>
                <table className={`uiTable ${styles.roleTable}`}>
                  <thead>
                    <tr>
                      <th>Title / Role</th>
                      <th>Should have</th>
                      <th>On Discord</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roleView.rows.length ? (
                      roleView.rows.map((r) => (
                        <tr key={r.roleId}>
                          <td>
                            <span className={styles.kindBadge} data-kind={r.kind}>
                              {roleKindLabel(r.kind)}
                            </span>
                            {" "}{r.label}
                            {/* Says why a role with no title behind it is
                                "should have: yes" — otherwise it reads as a bug. */}
                            {r.manual && r.kind !== "manual" && (
                              <span className={styles.muted}> · granted by leadership</span>
                            )}
                          </td>
                          <td className={styles.yn} data-yes={r.desired || undefined}>{r.desired ? "yes" : "—"}</td>
                          <td className={styles.yn} data-yes={r.onDiscord || undefined}>{r.onDiscord == null ? "?" : r.onDiscord ? "yes" : "—"}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={3} className={styles.muted}>
                          {roles.roles.length ? "No managed roles apply to you." : "No roles configured yet."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
                )}
                {/* Every mapped role used to be listed, so a guest saw each corp
                    title as a row of dashes. The ones that matter come first;
                    the rest are one click away rather than gone. */}
                {/* Keyed on inSync, not compactRoles: once the table is open the
                    same button has to be there to fold it again. */}
                {(roles.inSync ? roleView.rows.length > 0 || roleView.hidden > 0 : roleView.hidden > 0) && (
                  <button
                    type="button"
                    className={styles.linkBtn}
                    aria-expanded={showAllRoles}
                    onClick={onToggleRoles}
                  >
                    {showAllRoles
                      ? (roles.inSync ? "Hide the role table" : "Hide roles that don't apply to you")
                      : roles.inSync
                        ? `Show the role table${roleView.hidden > 0 ? ` (+${roleView.hidden} that don't apply)` : ""}`
                        : `Show ${roleView.hidden} other managed role${roleView.hidden === 1 ? "" : "s"}`}
                  </button>
                )}
              </>
            )}
            <div className={styles.syncRow}>
              {/* Quiet when there is nothing to fix (0.156.0) — a loud button
                  beside "✓ Discord matches your titles" reads as a to-do. */}
              <button className={allGood ? styles.btnQuiet : styles.btn} onClick={onResync} disabled={syncing}>
                {syncing ? "Syncing..." : "Re-sync now"}
              </button>
              {lastSyncedAt && (
                <span className={styles.muted} title={fmtDate(lastSyncedAt)}>
                  Last synced {timeAgo(lastSyncedAt)}
                </span>
              )}
              {syncMsg && (
                <span className={syncMsg.tone === "warn" ? styles.syncWarn : styles.syncOk} role="status">
                  {syncMsg.text}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Recent Discord changes (0.109.0), from discord_sync_log — the daily
            sync's no-op runs filtered out server-side, so what is left is what
            actually happened to this account and why. Folded since 0.126.0:
            it answers "why did my roles change", which is asked rarely. */}
        {link.linked && roles && (
          <details className={styles.historyBox}>
            <summary>
              Recent changes
              <span className={styles.count}>{historyLines.length}</span>
            </summary>
            {historyLines.length ? (
              <ul className={styles.history}>
                {historyLines.map(({ item, line }, i) => (
                  <li key={`${item.at}-${i}`} className={styles.historyItem}>
                    <span className={line.tone === "warn" ? styles.warn : styles.ok}>{line.text}</span>
                    {item.at && (
                      <time className={styles.historyTime} dateTime={item.at} title={fmtDate(item.at)}>
                        {timeAgo(item.at)}
                      </time>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.muted}>
                No role changes in the last 90 days — the daily sync has had nothing to fix.
              </div>
            )}
          </details>
        )}
      </section>
    </>
  );

  return (
    <div className={styles.profile}>
      {errorBanner}
      <section className={styles.hero} aria-label="EVE character">
        <img
          className={styles.portrait}
          src={`https://images.evetech.net/characters/${character.id}/portrait?size=128`}
          alt=""
        />
        <div className={styles.heroBody}>
          <h1 className={styles.charName}>{character.name}</h1>
          {/* The corp by name and ticker (0.109.0) — the ticker is the one the
              Discord nickname carries, so this is where it comes from. */}
          {character.corporationName && (
            <div className={styles.corpLine}>
              {character.corporationName}
              {character.corporationTicker && (
                <span className={styles.ticker}> [{character.corporationTicker}]</span>
              )}
            </div>
          )}
          {/* Status chips. Discord's link and role sync used to be chips here
              too, repeating the Discord card beside them; since 0.156.0 they
              appear only when there is something to do about them. */}
          <div className={styles.chips}>
            <Chip tone={character.inCorp ? "ok" : "bad"}>
              {character.inCorp ? "✓ Verified corp member" : "✗ Not in corp"}
            </Chip>
            {character.militiaName && <Chip>Militia: {character.militiaName}</Chip>}
            {!link.linked && <Chip tone="warn">Discord not linked</Chip>}
            {rolesKnown && !roles.inSync && <Chip tone="warn">Roles out of sync</Chip>}
          </div>
          {/* In-game titles (0.156.0: moved here from a card of their own).
              Corp members only — titles exist inside a corp, so for anyone
              else this could only ever say "none", which reads as a finding
              about them rather than a fact about titles. */}
          {character.inCorp && (
            <div className={styles.titles} aria-label="In-game titles">
              <span className={styles.titlesLabel}>Titles</span>
              {titlesError === "reauth" ? (
                <span className={styles.titlesNote}>
                  {/* Not "predates": a member who came in through the guest
                      door holds a brand-new login that simply never asked. */}
                  This login can&rsquo;t read your titles — Discord roles use the
                  ones last on file.{" "}
                  <button type="button" className={styles.linkBtn} onClick={() => auth.login("member")}>
                    Log in with full access
                  </button>
                </span>
              ) : titlesError ? (
                <span className={styles.titlesNote}>Could not read titles from EVE right now.</span>
              ) : titles.length ? (
                titles.map((t) => <span key={t.title_id} className={styles.tag}>{t.name}</span>)
              ) : (
                <span className={styles.titlesNote}>None assigned in-game</span>
              )}
            </div>
          )}
        </div>
        {!character.inCorp && (
          <div className={styles.guestBanner}>
            You're recognized as a <strong>guest</strong> account.
            Corp tabs and in-game titles don't apply here, but you can still link
            Discord to receive your{character.militiaName ? " militia" : ""}{" "}
            roles.
          </div>
        )}
        {/* A corp member who came in through the guest door holds a session with
            no ESI permissions, so the corp tools will 403 at the first ESI call.
            Offer the upgrade rather than bouncing them straight back to EVE —
            an automatic redirect here is a login loop waiting to happen. */}
        {character.inCorp && (auth.scopeTier === "guest" || auth.scopeTier === "hunter") && (
          <div className={styles.guestBanner}>
            You logged in as a <strong>guest</strong>, so this session carries{" "}
            {auth.scopeTier === "hunter"
              ? "only the two permissions the Hunter tab's tracking uses (your location and waypoints)"
              : "no EVE permissions"}.
            Corp tools that read from EVE — Doctrines, the Killboard sync,
            title-based Discord roles — need the member login.
            <button
              className={styles.btn}
              style={{ marginTop: 8 }}
              onClick={() => auth.login("member")}
            >
              Grant full access
            </button>
          </div>
        )}
      </section>

      {/* My Characters comes first in reading order (left on a wide screen,
          first on a narrow one): titles and Discord roles are account-wide
          unions across every linked character, so reading them without first
          knowing which characters contribute is reading a union with no
          visible operands. Corp members, plus a guest leadership granted the
          Industry add-on (0.108.0) — anyone else has no member-data tab to use
          any of it on, and the endpoints behind it would 403. */}
      {showCharacters ? (
        <div className={styles.grid}>
          <div className={styles.mainCol}>
            <MyCharacters auth={auth} guest={!character.inCorp} />
          </div>
          <div className={styles.side}>{account}</div>
        </div>
      ) : (
        <div className={styles.single}>{account}</div>
      )}
    </div>
  );
}
