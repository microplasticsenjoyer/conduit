import { describe, it, expect, vi, afterEach } from "vitest";
import { readLocationOnce, scopesFromToken, LOCATION_SCOPE } from "./whTracking.js";

// A JWT-shaped token carrying `scp` — unsigned, which is all the UI hint reads.
const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const tokenWith = (scp) => `${b64({ alg: "none" })}.${b64({ sub: "CHARACTER:EVE:1", scp })}.sig`;

const authWith = (token, over = {}) => ({
  scopeTier: "member",
  getAccessToken: async () => token,
  eveAuth: { characterId: 9001 },
  ...over,
});

const answer = (status, body) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));

afterEach(() => vi.unstubAllGlobals());

describe("scopesFromToken", () => {
  it("reads one scope or several, and nothing from garbage", () => {
    expect(scopesFromToken(tokenWith(LOCATION_SCOPE))).toEqual([LOCATION_SCOPE]);
    expect(scopesFromToken(tokenWith([LOCATION_SCOPE, "esi-ui.write_waypoint.v1"]))).toHaveLength(2);
    expect(scopesFromToken("not-a-token")).toEqual([]);
  });
});

describe("readLocationOnce (📍 Me)", () => {
  it("asks a guest-door session to log in again without calling EVE", async () => {
    const fetch = answer(200, { solar_system_id: 30002813 });
    vi.stubGlobal("fetch", fetch);
    expect(await readLocationOnce(authWith(tokenWith(LOCATION_SCOPE), { scopeTier: "guest" }))).toEqual({ needsScope: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("asks for the scope when the token says it lacks it", async () => {
    const fetch = answer(200, { solar_system_id: 30002813 });
    vi.stubGlobal("fetch", fetch);
    expect(await readLocationOnce(authWith(tokenWith(["esi-ui.write_waypoint.v1"])))).toEqual({ needsScope: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("treats EVE's 403 as a missing scope", async () => {
    vi.stubGlobal("fetch", answer(403, {}));
    expect(await readLocationOnce(authWith(tokenWith(LOCATION_SCOPE)))).toEqual({ needsScope: true });
  });
  it("says EVE didn't answer on any other failure", async () => {
    vi.stubGlobal("fetch", answer(502, {}));
    expect((await readLocationOnce(authWith(tokenWith(LOCATION_SCOPE)))).error).toMatch(/502/);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect((await readLocationOnce(authWith(tokenWith(LOCATION_SCOPE)))).error).toMatch(/didn't answer/);
  });
  it("won't invent a system from a body without one", async () => {
    vi.stubGlobal("fetch", answer(200, { station_id: 60003760 }));
    expect((await readLocationOnce(authWith(tokenWith(LOCATION_SCOPE)))).error).toMatch(/didn't say where/);
  });
  it("needs a session", async () => {
    vi.stubGlobal("fetch", answer(200, { solar_system_id: 30002813 }));
    expect((await readLocationOnce(authWith(null))).error).toMatch(/Not signed in/);
  });
  it("returns the system, reading the pilot's own location", async () => {
    const fetch = answer(200, { solar_system_id: 30002813 });
    vi.stubGlobal("fetch", fetch);
    expect(await readLocationOnce(authWith(tokenWith(LOCATION_SCOPE)))).toEqual({ systemId: 30002813 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toContain("/characters/9001/location/");
    expect(init.headers.Authorization).toMatch(/^Bearer /);
  });
});
