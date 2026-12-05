import { describe, it, expect, beforeEach } from "vitest";
import { cacheableKey, featureOf, createCachedFetch, invalidateApiCache, CACHEABLE_PREFIXES } from "./apiCache.js";

function mkResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("cacheableKey", () => {
  it("accepts allow-listed same-origin GETs", () => {
    expect(cacheableKey("/api/forum/categories")).toBe("/api/forum/categories");
    expect(cacheableKey("/api/srp/fleets?x=1", {})).toBe("/api/srp/fleets?x=1");
  });
  it("refuses writes, refresh=1, no-store, abortable requests and unknown routes", () => {
    expect(cacheableKey("/api/forum/categories", { method: "POST" })).toBeNull();
    expect(cacheableKey("/api/forum/categories?refresh=1")).toBeNull();
    expect(cacheableKey("/api/forum/categories", { cache: "no-store" })).toBeNull();
    expect(cacheableKey("/api/forum/categories", { signal: new AbortController().signal })).toBeNull();
    expect(cacheableKey("/api/fleetcomp/abc?since=4")).toBeNull();
    expect(cacheableKey("/api/health/beacon")).toBeNull();
    expect(cacheableKey("/api/admin/health")).toBeNull();
  });
  it("never lists a polling route", () => {
    for (const p of CACHEABLE_PREFIXES) {
      expect(p.startsWith("fleetcomp")).toBe(false);
      expect(p.startsWith("health")).toBe(false);
      expect(p.startsWith("admin")).toBe(false);
    }
  });
});

describe("featureOf", () => {
  it("returns the first segment after /api/", () => {
    expect(featureOf("/api/forum/topics/1")).toBe("forum");
    expect(featureOf("/api/srp")).toBe("srp");
    expect(featureOf("/other")).toBeNull();
  });
});

describe("createCachedFetch", () => {
  let calls;
  let clock;
  let fetchImpl;
  beforeEach(() => {
    invalidateApiCache();
    calls = [];
    clock = 1000;
    const original = async (input, init) => {
      calls.push([typeof input === "string" ? input : input.url, init?.method ?? "GET"]);
      return mkResponse({ n: calls.length });
    };
    fetchImpl = createCachedFetch(original, { ttlMs: 1000, now: () => clock });
  });

  it("serves a repeat GET from memory inside the TTL and refetches after it", async () => {
    const a = await (await fetchImpl("/api/forum/categories")).json();
    const b = await (await fetchImpl("/api/forum/categories")).json();
    expect(a).toEqual(b);
    expect(calls.length).toBe(1);
    clock += 1001;
    const c = await (await fetchImpl("/api/forum/categories")).json();
    expect(c.n).toBe(2);
    expect(calls.length).toBe(2);
  });

  it("evicts a feature on any write to it, and only that feature", async () => {
    await fetchImpl("/api/forum/categories");
    await fetchImpl("/api/srp/fleets");
    await fetchImpl("/api/forum/topics/1/posts", { method: "POST" });
    await fetchImpl("/api/forum/categories");
    await fetchImpl("/api/srp/fleets");
    // forum refetched (3rd GET call), srp still cached
    expect(calls.filter(([u, m]) => m === "GET" && u.startsWith("/api/forum")).length).toBe(2);
    expect(calls.filter(([u, m]) => m === "GET" && u.startsWith("/api/srp")).length).toBe(1);
  });

  it("does not remember an error response", async () => {
    let n = 0;
    const flaky = createCachedFetch(async () => mkResponse({ n: ++n }, n === 1 ? 500 : 200), { now: () => clock });
    expect((await flaky("/api/forum/categories")).status).toBe(500);
    expect((await (await flaky("/api/forum/categories")).json()).n).toBe(2);
  });

  it("bypasses on refresh=1 without disturbing the cached copy", async () => {
    await fetchImpl("/api/pvp/corpstats?window=3600");
    await fetchImpl("/api/pvp/corpstats?window=3600&refresh=1");
    await fetchImpl("/api/pvp/corpstats?window=3600");
    expect(calls.length).toBe(2);
  });
});
