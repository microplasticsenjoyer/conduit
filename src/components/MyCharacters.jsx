import React, { useState, useEffect, useCallback, useMemo } from "react";
import styles from "./MyCharacters.module.css";
import ConfirmButton from "./ConfirmButton.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import { showToast } from "../lib/toast.js";
import { timeAgo } from "../lib/format.js";
import { invalidateApiCache } from "../lib/apiCache.js";
import { missingCapabilities, pollErrorLabel, corpWalletState } from "./industryLogic.js";
import {
  needsAttention, characterSummary, characterFilterOptions, sortCharacters, filterCharacters, CHARACTER_FILTER_MIN,
} from "./profileLogic.js";

// Profile → My Characters.
//
// POSITION MATTERS: this card comes after the character header and before
// Discord (the left column on a wide screen).
// Titles and Discord roles are account-wide UNIONS across every linked
// character, so reading them without first knowing which characters contribute
// is reading a union with no visible operands.
//
// THE COPY LEADS WITH WHO CAN SEE THIS, BEFORE THE BUTTON, and that ordering is
// the point rather than a style choice. A member is about to be shown a consent
// screen asking for their assets, wallet, blueprints, jobs and market orders —
// one month after the corp got nervous enough about who was taking what to
// build an audit panel. Adoption depends on the answer arriving before the ask,
// not after it.

// THE LIST IS COMPACT (0.126.0). A member with a lot of alts used to scroll
// past one tall row per character, each carrying every switch and caveat. Now
// each character is one line — portrait, name, status, the Tracking switch and
// a ▾ that opens the rest (sharing, corp wallet, Make main, Remove) — sorted so
// the main and anything needing attention come first, laid out two to a row
// where the card is wide enough, and searchable once there are more than
// CHARACTER_FILTER_MIN. A problem (a revoked grant, a missing permission, a
// failing feed) is never hidden behind the ▾: its line stays on the row.

// `guest` (0.108.0): the viewer is a paid guest with the Industry add-on, not a
// corp member. Same card, same privacy rule, minus the one control that is corp
// capability — the shared blueprint pool — and minus copy about SRP and kills,
// which do not apply to them.
export default function MyCharacters({ auth, guest = false }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [q, setQ] = useState("");
  const [view, setView] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/characters", { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed to load your characters");
      setData(json);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [auth]);

  useEffect(() => { load(); }, [load]);

  // The dedicated grant's result lands back in the hook (GRANT_KINDS.character),
  // the same path the Director token capture uses. When it arrives, reload.
  const linkResult = auth.characterLinkResult;
  useEffect(() => {
    if (!linkResult) return;
    if (linkResult.ok) {
      showToast(`${linkResult.characterName} added.`);
      load();
    } else {
      showToast(linkResult.error || "Could not add that character.");
    }
    auth.clearCharacterLinkResult?.();
  }, [linkResult, auth, load]);

  const remove = async (c) => {
    setBusyId(c.characterId);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/characters/${c.characterId}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not remove that character.");
      showToast(`${c.characterName} removed.`);
      load();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const patch = async (c, body, fallbackError) => {
    setBusyId(c.characterId);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch(`/api/characters/${c.characterId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || fallbackError);
      return json;
    } catch (e) {
      showToast(e.message);
      return null;
    } finally {
      setBusyId(null);
    }
  };

  // Make main (0.107.0). The main used to be whoever claimed first, so a
  // member whose first login was an alt had their real main filed under it.
  // Re-points the whole cluster server-side in one statement.
  const makeMain = async (c) => {
    setBusyId(c.characterId);
    try {
      const token = await auth.getAccessToken();
      const res = await fetch("/api/characters/main", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: c.characterId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not change your main.");
      // SRP and killboard GETs are cached for a minute, folded the old way.
      invalidateApiCache();
      showToast(`${c.characterName} is now your main.`);
      load();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  // The main is the only row that can have others filed under it, and the
  // list is the caller's whole cluster — so "main, and not alone" is exact.
  const mainWithAlts = (c) => c.isMain && (data?.characters?.length ?? 0) > 1;

  // A re-authorize asks for the corp wallet again if the character had it —
  // the plain grant would otherwise quietly take it away (link.js stores what
  // the new token covers, and nothing else).
  const reauthorize = (c) => {
    showToast(`EVE will ask which character to authorize — log in as ${c.characterName}.`);
    auth.authorizeCharacterToken({ corpWallet: (c.capabilities ?? []).includes("corp_funds") });
  };

  // The opt-in corp wallet grant (0.111.0) — the same EVE round trip as adding
  // the character, plus one permission. ESI also wants the in-game role, and
  // saying so BEFORE the consent screen saves a member a pointless trip.
  const enableCorpWallet = (c) => {
    showToast(`EVE will ask which character to authorize — log in as ${c.characterName}. ` +
      "It needs the Accountant (or Director) role in its corp.");
    auth.authorizeCharacterToken({ corpWallet: true });
  };

  const toggleCountCorp = async (c) => {
    const ok = await patch(c, { countCorpWallet: !c.countCorpWallet }, "Could not change that.");
    if (ok) load();
  };

  const toggleShare = async (c) => {
    const ok = await patch(c, { shareBlueprints: !c.shareBlueprints }, "Could not change sharing.");
    if (ok) load();
  };

  // ONE CONTROL, FOUR STATES — and two of them are not a toggle at all.
  //
  // `untracked` and `revoked` cannot be switched on from here: there is no
  // stored EVE authorization to resume, so both send the member to the consent
  // screen. That is the same button as "+ Add a character" — EVE asks WHICH
  // character at its own login screen, which is why the toast names the one to
  // pick rather than pretending we can preselect it. This is also the answer to
  // the question the card kept being asked: a main shows "Not tracked" because
  // adding a character and logging in as it is the only way a grant exists, and
  // being the account you are signed in as is not that.
  const toggleTracking = async (c) => {
    if (c.status === "untracked" || c.status === "revoked") {
      reauthorize(c);
      return;
    }
    // Not a switch the member holds. Falling through would send tracking:false
    // — a PAUSE, which deletes what was read — for a character that is only
    // waiting on a renewal.
    if (c.status === "suspended") {
      showToast("Guest access to Industry has lapsed — ask leadership to renew it.");
      return;
    }
    const resume = c.status === "paused";
    const ok = await patch(
      c, { tracking: resume },
      resume ? "Could not resume tracking." : "Could not pause tracking.",
    );
    // A refused resume (409 needsGrant / revoked) means the card's idea of this
    // character is already out of date — reload so the row says so instead of
    // offering the same switch again.
    if (!ok) { load(); return; }
    showToast(resume
      ? `Tracking ${c.characterName} again — first read within half an hour.`
      : `Stopped reading ${c.characterName}. It stays filed under your main.`);
    load();
  };

  const characters = useMemo(() => data?.characters ?? [], [data]);
  const summary = characterSummary(characters);
  const sorted = useMemo(() => sortCharacters(characters), [characters]);
  const showFilter = characters.length > CHARACTER_FILTER_MIN;
  // The Attention option disappears once nothing needs attention (fixed or
  // paused under it), so a view still set to it falls back to All rather than
  // stranding the member on an empty list with no option checked.
  const activeView = view === "attention" && !summary.attention ? "all" : view;
  const shown = showFilter ? filterCharacters(sorted, { q, view: activeView }) : sorted;
  // Compact once the member has characters — see the copy block below.
  const compact = !!data && characters.length > 0;
  const privacyText = (
    <>
      <strong>Only you can see any of it.</strong> Leadership has no view of
      your assets, your wallet or your net worth — there is no admin page for
      it and no leader override in the code. What leadership can see is which
      characters are yours{guest
        ? "."
        : ", which is what already folds your alts' kills and SRP claims onto one line."}
    </>
  );
  const addNoteText = (
    <>
      EVE will ask you to approve reading that character&rsquo;s assets, wallet,
      blueprints, industry jobs and market orders — read-only, and removable
      here at any time.
    </>
  );
  const handlers = {
    toggleTracking, toggleShare, toggleCountCorp, enableCorpWallet, reauthorize, makeMain, remove,
  };

  return (
    <section className={styles.card} id="my-characters" aria-labelledby="my-characters-head">
      <div className={styles.head}>
        <h2 className={styles.cardHead} id="my-characters-head">My Characters</h2>
        {/* The counts, when there is no filter to carry them (0.156.0): with
            the filter showing, its buttons ARE the counts — saying them twice
            was half of what made this card read as wordy. */}
        {data && characters.length > 0 && !showFilter && (
          <div className={styles.summary} aria-label="Character summary">
            <span className={styles.stat}><b>{summary.total}</b> character{summary.total === 1 ? "" : "s"}</span>
            <span className={styles.stat} data-tone={summary.tracked > 0 ? "ok" : undefined}><b>{summary.tracked}</b> tracked</span>
            {summary.off > 0 && <span className={styles.stat}><b>{summary.off}</b> off</span>}
            {summary.attention > 0 && (
              <span className={styles.stat} data-tone="warn"><b>{summary.attention}</b> need{summary.attention === 1 ? "s" : ""} attention</span>
            )}
          </div>
        )}
      </div>

      {/* Before the button, deliberately. A member with no characters yet is
          deciding whether to press it, so they get the whole pitch and the
          whole privacy answer. Once they have characters (0.156.0) they have
          already decided — the pitch is gone and the privacy answer is one
          line, still before the button; the long form is in the help below. */}
      {compact ? (
        <p className={styles.privacyLine}>
          <span aria-hidden="true">🔒 </span>
          <strong>Only you can see your assets, wallet and net worth.</strong>{" "}
          Leadership sees only which characters are yours.
        </p>
      ) : (
        <>
          <p className={styles.pitch}>
            Add your alts and the site can show your <strong>net worth</strong>,
            search <strong>all your hangars at once</strong> and track your{" "}
            <strong>industry jobs</strong> across every character.
          </p>
          <p className={styles.privacy}>
            {privacyText}
          </p>
        </>
      )}

      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.addBtn}
          onClick={() => auth.authorizeCharacterToken()}
          disabled={auth.grantPending === "character"}
          title="EVE asks you to approve read-only access to that character's assets, wallet, blueprints, industry jobs and market orders."
        >
          + Add a character
        </button>
        {/* The member has just been routed back here mid-grant (App.jsx's
            grantPending effect). Two round trips still have to finish before
            the row appears, and an empty list under a button they just pressed
            reads as failure. */}
        {auth.grantPending === "character" && (
          <span className={styles.pending}>Finishing authorization…</span>
        )}
      </div>
      {!compact && <p className={styles.addNote}>{addNoteText}</p>}
      {data && showFilter && (
        <div className={styles.filters}>
          <input
            type="search"
            className={styles.search}
            placeholder="Find a character"
            aria-label="Find a character"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className={styles.seg} role="radiogroup" aria-label="Show">
            {characterFilterOptions(summary).map(({ key: k, label, count: n }) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={activeView === k}
                className={styles.segBtn}
                data-tone={k === "attention" ? "warn" : undefined}
                onClick={() => setView(k)}
              >
                {label} <b className={styles.segCount}>{n}</b>
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <div className={styles.error}>{error}</div>}
      {/* Only the LIST waits on the load. The add button and the note saying
          what EVE will ask for are the whole point of the card for someone with
          no characters yet — putting them behind the fetch shows that member a
          skeleton and nothing to click. */}
      {loading && !data ? <SkeletonRows rows={3} label="Loading characters" /> : (
        <ul className={styles.list}>
          {shown.map((c) => (
            <CharacterRow
              key={c.characterId}
              c={c}
              guest={guest}
              busy={busyId === c.characterId}
              open={openId === c.characterId}
              onToggleOpen={() => setOpenId((id) => (id === c.characterId ? null : c.characterId))}
              // Nobody has declared a main yet: offer it on your own row only,
              // since the cluster is just you until you do.
              canMakeMain={!c.isMain && (data?.mainCharacterId != null || c.isSelf)}
              mainWithAlts={mainWithAlts(c)}
              {...handlers}
            />
          ))}
          {!characters.length && (
            <li className={styles.empty}>No characters added yet.</li>
          )}
          {characters.length > 0 && !shown.length && (
            <li className={styles.empty}>No character matches.</li>
          )}
        </ul>
      )}

      {/* The long-form rules, one click away rather than a wall under the list.
          A privacy answer always comes before the button — folded copy is not
          read. Once the card is compact that answer is the one-liner, and the
          full privacy text joins the rules here as the long form. */}
      <details className={styles.help}>
        <summary>How tracking, privacy, your main and sharing work</summary>
        {compact && (
          <>
            <p className={styles.shareNote}>{privacyText}</p>
            <p className={styles.shareNote}>{addNoteText}</p>
          </>
        )}
        <p className={styles.shareNote}>
          Nothing can be changed with the permissions EVE asks for, and you can
          remove a character here at any time — which deletes what was read for
          it. Keep ISK in a corp of your own? Once a character is added,{" "}
          <strong>Count its corp wallet</strong> (under its ▾) asks for one more
          permission to read that corp&rsquo;s wallet.
        </p>
        {/* The two switches do different things to different audiences, and the
            distinction is the whole design: Tracking is about what the SITE
            reads; Share blueprints is about what other MEMBERS see. */}
        <p className={styles.shareNote}>
          <strong>Tracking</strong> turns reading on or off per character. Switch
          it off and the site stops reading that character and deletes the assets,
          blueprints and jobs it had — your EVE authorization is kept so you can
          switch it back on without approving again, and the character stays filed
          under your main{guest ? "" : <>, so your alts&rsquo; kills and SRP claims keep folding
          onto one line for leadership</>}. <strong>Remove</strong> is the stronger
          one: it deletes the authorization and the history too, and unfiles the
          character.
        </p>
        <p className={styles.shareNote}>
          Your <strong>main</strong> is the character your Discord nickname is
          named after and the one your alts fold onto. It starts as whichever
          character you first added from — <strong>Make main</strong> moves it.
        </p>
        {guest ? (
          <p className={styles.shareNote}>
            As a guest, what you add here is read only while your guest access
            includes Industry. If it lapses the site stops reading these
            characters and keeps what it had; renewing picks them back up, and
            Remove deletes them at any time.
          </p>
        ) : (
          <p className={styles.shareNote}>
            Sharing your blueprint list makes it visible to every corp member,
            including leadership. Your assets, wallet and net worth are never
            shared.
          </p>
        )}
      </details>
    </section>
  );
}

/** The one-line status a collapsed row shows. */
function StatusLine({ c }) {
  if (c.status === "tracked") {
    return (
      // The green switch beside it already says "tracking" (0.156.0); the line
      // carries only what the switch cannot — how fresh the read is.
      <span className={styles.ok}>
        {c.lastPolledAt ? `Read ${timeAgo(c.lastPolledAt)}` : "First read pending"}
      </span>
    );
  }
  // Distinct from "not tracked" on purpose: the fix is different, and
  // re-adding is the fix.
  if (c.status === "revoked") return <span className={styles.warn}>⚠ Re-authorize — EVE ended this permission</span>;
  // Says what was done with the data, not only that reading stopped. "Paused"
  // alone leaves the member wondering whether last month's assets are still here.
  if (c.status === "paused") return <span className={styles.dim}>Tracking off — nothing read, data cleared</span>;
  if (c.status === "untracked") return <span className={styles.dim}>Not tracked — turn on to authorize</span>;
  // A guest-added character whose grant stopped covering Industry. Not the
  // member's switch, so not "paused" — and nothing was deleted.
  if (c.status === "suspended") {
    return <span className={styles.warn}>Not being read — guest access to Industry lapsed. Kept for when it is renewed.</span>;
  }
  return null;
}

/**
 * One character: a compact line, and a drawer (▾) with everything else.
 * Exported for industryRender.test.js, which mounts it with data.
 */
export function CharacterRow({
  c, guest = false, busy = false, open = false, onToggleOpen, canMakeMain = false, mainWithAlts = false,
  toggleTracking, toggleShare, toggleCountCorp, enableCorpWallet, reauthorize, makeMain, remove,
}) {
  // Only for a live grant: an untracked or revoked row already says what is
  // wrong, and a paused one is not being read at all.
  const missing = c.status === "tracked" ? missingCapabilities(c.capabilities) : [];
  const pollError = c.status === "tracked" ? pollErrorLabel(c.lastError) : null;
  const corpWallet = corpWalletState(c);
  const attention = needsAttention(c);
  const drawerId = `char-more-${c.characterId}`;
  return (
    <li className={styles.row} data-attention={attention || undefined} data-open={open || undefined}>
      <div className={styles.line}>
        <img
          className={styles.portrait}
          src={`https://images.evetech.net/characters/${c.characterId}/portrait?size=64`}
          alt=""
          loading="lazy"
        />
        <div className={styles.who}>
          <div className={styles.name}>
            <span className={styles.nameText}>{c.characterName}</span>
            {c.isMain && <span className={styles.mainTag}>main</span>}
            {c.isSelf && !c.isMain && <span className={styles.selfTag}>you</span>}
            {/* `inCorp` is TRI-STATE — true / false / null, where null is "the
                site has never read this character's corp". Only an explicit
                false earns the tag: `!c.inCorp` also catches null, which is how
                every claimed alt came to be labelled an outsider. */}
            {c.inCorp === false && <span className={styles.outTag}>out of corp</span>}
            {!guest && c.shareBlueprints && <span className={styles.outTag} title="Its blueprint list is shared with the corp">BPs shared</span>}
          </div>
          <div className={styles.status}><StatusLine c={c} /></div>
        </div>
        <button
          type="button"
          className={c.status === "tracked" ? styles.switchOn : styles.switchOff}
          role="switch"
          aria-checked={c.status === "tracked"}
          disabled={busy}
          onClick={() => toggleTracking?.(c)}
          title={c.status === "tracked"
            ? "Stop reading this character. It stays filed under your main."
            : "Read this character's assets, wallet, blueprints and jobs."}
        >
          <span className={styles.knob} aria-hidden="true" />
          <span className={styles.switchLabel}>Tracking</span>
        </button>
        <button
          type="button"
          className={styles.moreBtn}
          aria-expanded={open}
          aria-controls={drawerId}
          aria-label={`More for ${c.characterName}`}
          title="Sharing, corp wallet, main and remove"
          onClick={onToggleOpen}
        >
          ▾
        </button>
      </div>

      {/* Problems stay on the row, never behind the ▾. The API always carried
          these; before 0.107.0 a grant missing the wallet scope, or a feed
          failing every poll, looked exactly like a working character. */}
      {pollError && (
        <div className={styles.problem} title={c.lastError}>⚠ {pollError}</div>
      )}
      {missing.length > 0 && (
        <div className={styles.problem}>
          Not granted: {missing.join(", ")}
          {missing.includes("wallet") ? " — net worth leaves out wallet ISK" : ""}.{" "}
          <button type="button" className={styles.linkBtn} onClick={() => reauthorize?.(c)}>
            Re-authorize
          </button>
        </div>
      )}

      {open && (
        <div className={styles.drawer} id={drawerId}>
          {/* Corp wallet (0.111.0). An offer only for a character in another
              player corp; a plain fact where it is granted but cannot count.
              Never amber — see corpWalletState. */}
          {corpWallet === "offer" && (
            <div className={styles.corpLine}>
              ISK in this character&rsquo;s corp?{" "}
              <button type="button" className={styles.linkBtn} onClick={() => enableCorpWallet?.(c)}>
                Count its corp wallet
              </button>{" "}
              — needs the Accountant role there.
            </div>
          )}
          {corpWallet === "home" && (
            <div className={styles.corpLine}>
              Corp wallet not read — this is the main corp&rsquo;s, which is never counted as yours.
            </div>
          )}
          {corpWallet === "npc" && (
            <div className={styles.corpLine}>
              Corp wallet not read — an NPC corp has no wallet to read.
            </div>
          )}
          <div className={styles.actions}>
            {/* Corp members only: the pool is corp capability and a guest's
                opt-in could never reach anyone (the endpoint 403s it). */}
            {!guest && (
              <label className={styles.share} title="Shares only the blueprint list — never a location, never ISK">
                <input
                  type="checkbox"
                  checked={!!c.shareBlueprints}
                  disabled={busy}
                  onChange={() => toggleShare?.(c)}
                />
                Share blueprints
              </label>
            )}
            {corpWallet === "granted" && (
              <label
                className={styles.share}
                title="Adds the wallet of this character's corp to your net worth — once per corp, however many of your characters can see it."
              >
                <input
                  type="checkbox"
                  checked={!!c.countCorpWallet}
                  disabled={busy}
                  onChange={() => toggleCountCorp?.(c)}
                />
                Count corp wallet
              </label>
            )}
            <span className={styles.spacer} />
            {canMakeMain && (
              <button
                type="button"
                className={styles.mainBtn}
                disabled={busy}
                onClick={() => makeMain?.(c)}
                title="Your main names your Discord nickname and is the line your alts' kills and SRP claims fold onto."
              >
                Make main
              </button>
            )}
            {/* Remove is still hidden for the character you are signed in as —
                releasing it would unfile the account you are holding the
                session for. */}
            {!c.isSelf && (
              <ConfirmButton
                className={styles.removeBtn}
                onConfirm={() => remove?.(c)}
                // A main with characters still filed under it cannot be
                // released — the endpoint 409s to avoid orphaning them. Said
                // up front rather than after two clicks.
                disabled={busy || mainWithAlts}
                title={mainWithAlts
                  ? "Make another character your main first — this one still has characters filed under it."
                  : undefined}
                confirmLabel="Remove?"
              >
                Remove
              </ConfirmButton>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
