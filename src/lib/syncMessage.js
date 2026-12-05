// Turns a syncDiscordUser() result — returned by /api/profile/sync as
// `{ ok, sync }` — into a user-facing message + tone for the Profile tab.
// Kept React-free so it can be unit-tested without a DOM.
//
// The shapes mirror functions/api/_discord_sync.js syncDiscordUser():
//   { skipped: true,  reason: "already in sync" | "not in guild" | ... }
//   { skipped: false, added: [...], removed: [...], errors: [...] }
//
// tone is "ok" (success / no-op) or "warn" (something the member should notice).
//
// `titlesWarning` (0.108.1) is the endpoint saying it could not refresh the
// member's in-game titles and synced against the ones on file instead —
// "reauth" when the EVE login lacks the titles permission, "esi" when EVE did
// not answer. The sync still happened, so the role outcome is reported as
// usual and the titles caveat is appended, turning the tone to "warn".
//
// Since 0.109.0 a run that reached Discord also reports the nickname it set
// (`nickname`) or why it couldn't (`nicknameError`), and both are said here —
// the member pressed a button that renames them, and should hear what to.
export function formatSyncResult(sync, { titlesWarning = null } = {}) {
  let { text, tone } = formatRoleOutcome(sync);
  const nick = nicknameNote(sync);
  if (nick) {
    text += nick.text;
    if (nick.tone === "warn") tone = "warn";
  }
  if (titlesWarning) {
    text += titlesWarning === "reauth"
      ? " Titles weren't refreshed — this login doesn't include the titles permission (log in with the member login to fix), so the titles on file were used."
      : " Titles weren't refreshed — EVE didn't answer, so the titles on file were used.";
    tone = "warn";
  }
  return { text, tone };
}

/**
 * The first sync /api/discord/link runs, said right after linking (0.109.0).
 * The endpoint always returned it and the page never read it — the member got
 * a table to interpret instead of "Linked — 2 roles added".
 */
export function formatLinkResult({ username = null, sync = null } = {}) {
  const outcome = formatSyncResult(sync);
  const who = username ? `Linked to ${username}.` : "Discord linked.";
  return { text: `${who} ${outcome.text}`, tone: outcome.tone };
}

function nicknameNote(sync) {
  if (!sync || typeof sync !== "object" || sync.skipped) return null;
  if (sync.nicknameError) {
    return {
      text: " Discord wouldn't change your nickname — that happens for the server owner, or when your highest role sits above the bot's.",
      tone: "warn",
    };
  }
  if (sync.nickname) return { text: ` Nickname: ${sync.nickname}.`, tone: "ok" };
  return null;
}

function formatRoleOutcome(sync) {
  if (!sync || typeof sync !== "object") {
    return { text: "Roles synced.", tone: "ok" };
  }

  // The link endpoint wraps a sync that threw as { error } — which used to fall
  // through to the counts below and read "Already up to date".
  if (sync.error) {
    return { text: `The role sync didn't run: ${sync.error}. Try Re-sync in a moment.`, tone: "warn" };
  }

  if (sync.skipped) {
    switch (sync.reason) {
      case "already in sync":
        return { text: "Already up to date — no role changes.", tone: "ok" };
      case "not in guild":
        return {
          text: "Couldn't sync — the bot can't find you in the Discord server. Join it, then re-sync.",
          tone: "warn",
        };
      case "discord lookup failed":
        return { text: "Couldn't reach Discord just now — try again in a moment.", tone: "warn" };
      case "no linked characters":
        return { text: "Link your Discord account first.", tone: "warn" };
      default:
        return { text: `Sync skipped${sync.reason ? `: ${sync.reason}` : ""}.`, tone: "warn" };
    }
  }

  const added = Array.isArray(sync.added) ? sync.added.length : 0;
  const removed = Array.isArray(sync.removed) ? sync.removed.length : 0;
  const errCount = Array.isArray(sync.errors) ? sync.errors.length : 0;

  if (errCount > 0) {
    return {
      text: `Synced with ${errCount} issue${errCount === 1 ? "" : "s"} (+${added} / -${removed} roles). ` +
        "Some role changes didn't apply — a leader may need to check the bot's permissions.",
      tone: "warn",
    };
  }

  if (added === 0 && removed === 0) {
    return { text: "Already up to date — no role changes.", tone: "ok" };
  }

  return { text: `Roles synced: +${added} / -${removed}.`, tone: "ok" };
}
