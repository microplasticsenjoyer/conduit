// Sync-on-join. When the corp re-check (eveAuth.js) sees this session go from
// outside the corp to inside it, the site unlocks at once — but the pilot's
// Discord roles used to wait for the background sweep to come round to them:
// about a day for the member role, up to two for title roles. Profile →
// Re-sync did it instantly, and nobody knew to press it. So press it for them,
// once, at the moment of the flip. Nothing runs in the steady state.
//
// The server's own corp check is cached for ~5 minutes, so it can still see
// the OLD corp when the browser has just read the new one from ESI. The
// endpoint reports the `inCorp` it synced with; if that is false we try once
// more after the cache has certainly turned over. A pilot with no Discord
// link gets a 400 from the endpoint, which is fine — there is nothing to sync.

export const JOIN_SYNC_RETRY_MS = 6 * 60 * 1000;

// Pure: did this corp re-check result land the session IN the corp? `next` is
// what recheckCorp resolved to — non-null only when the corp changed — so
// "changed, and now ours" is exactly "just joined".
export function joinedCorp(next, corpId) {
  return !!next && !!corpId && String(next.corporationId) === String(corpId);
}

// Pure: should the first attempt be followed by a second? Only when the server
// showed it did NOT see a member yet: the sync answered as a non-member, or the
// My Characters load was refused (403) — the second matters on its own, because
// a pilot with no Discord link gets a 400 from the sync that says nothing about
// what the server thinks their corp is. A failed request is not retried here —
// the background sweep is the safety net, not a retry loop.
export function joinSyncNeedsRetry(status, body, charactersStatus = null) {
  if (status === 200 && !!body && body.inCorp === false) return true;
  return charactersStatus === 403;
}

async function attempt(getToken) {
  const none = { status: 0, body: null, charactersStatus: null };
  let token;
  try { token = await getToken(); } catch { return none; }
  if (!token) return none;
  const headers = { Authorization: `Bearer ${token}` };
  // A returning member's tracked characters were suspended when they left
  // (the character sweep, 0.130.0). Loading My Characters is what resumes
  // them (characters.js's suspensionRepairs) — so load it for them rather
  // than leaving them unread until they happen to open Profile or Industry.
  // A member with nothing tracked gets an ordinary 200. Each request stands on
  // its own: one failing must not hide what the other said.
  const [sync, characters] = await Promise.all([
    fetch("/api/profile/sync", { method: "POST", headers })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))
      .catch(() => ({ status: 0, body: null })),
    fetch("/api/characters", { headers }).then((r) => r.status).catch(() => null),
  ]);
  return { ...sync, charactersStatus: characters };
}

// Fire and forget. `getToken` resolves to a bearer token or null.
export async function syncAfterJoin(getToken, schedule = setTimeout) {
  const first = await attempt(getToken);
  if (joinSyncNeedsRetry(first.status, first.body, first.charactersStatus)) {
    schedule(() => { attempt(getToken); }, JOIN_SYNC_RETRY_MS);
  }
}
