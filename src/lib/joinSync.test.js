import { describe, it, expect, vi, afterEach } from "vitest";
import { joinedCorp, joinSyncNeedsRetry, syncAfterJoin, JOIN_SYNC_RETRY_MS } from "./joinSync.js";

describe("joinedCorp", () => {
  it("is true only for a changed session that is now in the corp", () => {
    expect(joinedCorp({ corporationId: 100 }, "100")).toBe(true);
    expect(joinedCorp({ corporationId: 200 }, "100")).toBe(false); // left, or moved elsewhere
    expect(joinedCorp(null, "100")).toBe(false); // unchanged
    expect(joinedCorp({ corporationId: 100 }, null)).toBe(false);
  });
});

describe("joinSyncNeedsRetry", () => {
  it("retries when the sync answered as a non-member", () => {
    expect(joinSyncNeedsRetry(200, { ok: true, inCorp: false })).toBe(true);
    expect(joinSyncNeedsRetry(200, { ok: true, inCorp: true })).toBe(false);
    expect(joinSyncNeedsRetry(0, null)).toBe(false);
    expect(joinSyncNeedsRetry(200, { ok: true })).toBe(false); // older server: no field
  });
  it("retries when My Characters was refused, whatever the sync said", () => {
    // No Discord link: the sync is a 400 that says nothing about the corp.
    const noLink = { error: "Link your Discord account first." };
    expect(joinSyncNeedsRetry(400, noLink, 403)).toBe(true);
    expect(joinSyncNeedsRetry(400, noLink, 200)).toBe(false);
    expect(joinSyncNeedsRetry(400, noLink, null)).toBe(false);
  });
});

describe("syncAfterJoin", () => {
  afterEach(() => vi.unstubAllGlobals());
  // Routes by URL: the two requests go out together.
  const server = ({ sync, characters = 200 }) => vi.fn(async (url) => (
    url === "/api/characters"
      ? { status: characters, json: async () => ({}) }
      : { status: sync.status, json: async () => sync.body }
  ));
  const urls = (mock) => mock.mock.calls.map((c) => c[0]).sort();

  it("posts the sync and loads My Characters once when the server already sees a member", async () => {
    const fetchMock = server({ sync: { status: 200, body: { ok: true, inCorp: true } } });
    vi.stubGlobal("fetch", fetchMock);
    const schedule = vi.fn();
    await syncAfterJoin(async () => "tok", schedule);
    expect(urls(fetchMock)).toEqual(["/api/characters", "/api/profile/sync"]);
    const post = fetchMock.mock.calls.find((c) => c[0] === "/api/profile/sync")[1];
    expect(post).toMatchObject({ method: "POST", headers: { Authorization: "Bearer tok" } });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("schedules exactly one more try when the server's corp cache is behind", async () => {
    const fetchMock = server({ sync: { status: 200, body: { ok: true, inCorp: false } }, characters: 403 });
    vi.stubGlobal("fetch", fetchMock);
    const schedule = vi.fn();
    await syncAfterJoin(async () => "tok", schedule);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls[0][1]).toBe(JOIN_SYNC_RETRY_MS);
    await schedule.mock.calls[0][0]();
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/profile/sync")).toHaveLength(2);
    expect(schedule).toHaveBeenCalledTimes(1); // the retry does not chain
  });

  it("retries for a pilot with no Discord link whose characters load was refused", async () => {
    const fetchMock = server({ sync: { status: 400, body: { error: "Link your Discord account first." } }, characters: 403 });
    vi.stubGlobal("fetch", fetchMock);
    const schedule = vi.fn();
    await syncAfterJoin(async () => "tok", schedule);
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  it("does nothing without a token and survives a network error", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const schedule = vi.fn();
    await syncAfterJoin(async () => null, schedule);
    expect(fetchMock).not.toHaveBeenCalled();
    await syncAfterJoin(async () => "tok", schedule);
    expect(schedule).not.toHaveBeenCalled();
  });
});
