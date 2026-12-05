// In-game UI control through ESI: set the autopilot destination of the
// logged-in character's running client.
//
//   POST /ui/autopilot/waypoint/?destination_id=<systemId>
//        &add_to_beginning=<bool>&clear_other_waypoints=<bool>
//
// Needs the `esi-ui.write_waypoint.v1` scope on the member's OWN token — it
// drives their client, nobody else's — and the game client has to be running
// and logged in as that character, or ESI answers 4xx/5xx with nothing to
// show for it. The scope was added to the login in 0.97.0; a session issued
// before that lacks it, and `tokenHasScope` is how the button knows to offer a
// re-login instead of a request that can only fail.
//
// React-free so the scope check is unit-testable; the button lives in
// components/SetDestination.jsx.

export const WAYPOINT_SCOPE = "esi-ui.write_waypoint.v1";
const ESI_BASE = "https://esi.evetech.net/latest";

/** Decode the JWT payload without verifying it (we only read our own token). */
export function parseJwtPayload(token) {
  try {
    const seg = String(token).split(".")[1];
    return JSON.parse(atob(seg.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

/** Does this EVE access token carry a scope? EVE puts them in `scp`, which is a
 *  string for one scope and an array for several. */
export function tokenHasScope(token, scope) {
  const jwt = parseJwtPayload(token);
  const scp = jwt?.scp;
  if (Array.isArray(scp)) return scp.includes(scope);
  if (typeof scp === "string") return scp.split(/\s+/).includes(scope);
  return false;
}

/** Build the ESI URL for a waypoint call. Pure. */
export function waypointUrl(systemId, { addToBeginning = false, clearOthers = true } = {}) {
  const id = Number(systemId);
  if (!Number.isFinite(id) || id <= 0) throw new Error("A system ID is required");
  const p = new URLSearchParams({
    destination_id: String(id),
    add_to_beginning: addToBeginning ? "true" : "false",
    clear_other_waypoints: clearOthers ? "true" : "false",
    datasource: "tranquility",
  });
  return `${ESI_BASE}/ui/autopilot/waypoint/?${p}`;
}

/** Translate an ESI status into the sentence a member can act on. */
export function describeWaypointFailure(status) {
  if (status === 401 || status === 403) return "EVE refused the request — log out and back in to grant the waypoint permission.";
  if (status === 420) return "ESI rate limit hit — wait a moment and try again.";
  if (status >= 500) return "ESI is having trouble right now — try again in a minute.";
  return `ESI returned ${status}. Is the game client running and logged in as this character?`;
}

/**
 * Set (or add) a destination in the member's running EVE client.
 * `mode`: "set" (replace the route), "add" (append a waypoint), "first"
 * (insert at the front). Resolves to true on success, throws with a readable
 * message otherwise — the caller decides how to show it.
 */
export async function setDestination(token, systemId, mode = "set") {
  if (!token) throw new Error("Not logged in.");
  if (!tokenHasScope(token, WAYPOINT_SCOPE)) {
    const err = new Error("Your login predates the waypoint permission — log out and back in to enable it.");
    err.needsReauth = true;
    throw err;
  }
  const url = waypointUrl(systemId, {
    addToBeginning: mode === "first",
    clearOthers: mode === "set",
  });
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 204 || res.ok) return true;
  const err = new Error(describeWaypointFailure(res.status));
  err.status = res.status;
  err.needsReauth = res.status === 401 || res.status === 403;
  throw err;
}
