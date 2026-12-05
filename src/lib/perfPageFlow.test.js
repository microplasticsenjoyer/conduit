import { describe, it, expect, vi, afterEach } from "vitest";

// The page timer end to end (0.164.0), on a fake clock: what the beacon sends.
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

async function harness() {
  vi.useFakeTimers();
  let t = 0;
  vi.stubGlobal("performance", { now: () => t });
  const sent = [];
  vi.stubGlobal("fetch", async (_url, init) => { sent.push(...JSON.parse(init.body).samples); return { ok: true }; });
  const perf = await import("./perf.js");
  perf.setPerfAuth(async () => "token");
  const at = async (ms) => { t = ms; await vi.advanceTimersByTimeAsync(0); };
  const settle = async () => { t += 1000; await vi.advanceTimersByTimeAsync(1000); };
  const flush = async () => { await vi.advanceTimersByTimeAsync(15 * 60_000 + 1); };
  return { perf, sent, at, settle, flush };
}

describe("page timing", () => {
  it("credits the page App moved to, not the one nobody saw (a guest's Home → Appraise)", async () => {
    const { perf, sent, at, settle, flush } = await harness();
    perf.markPageOpen("home", 0);
    await at(1500); perf.markPageRendered("home");
    await at(1600); perf.markPageRendered("appraise");
    await settle(); await flush();
    const pages = sent.filter((s) => s.scope === "page");
    expect(pages).toEqual([{ scope: "page", key: "appraise", ms: 1600, error: false }]);
  });

  it("counts a layout once per browser session", async () => {
    const store = new Map();
    vi.stubGlobal("sessionStorage", { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
    const { perf, sent, flush } = await harness();
    perf.recordLayout("classic");
    perf.recordLayout("classic");
    await flush();
    expect(sent.filter((s) => s.scope === "layout")).toHaveLength(1);
    // A reload: a fresh module, the same sessionStorage.
    vi.resetModules();
    const again = await import("./perf.js");
    again.setPerfAuth(async () => "token");
    again.recordLayout("classic");
    again.recordLayout("menus");
    await flush();
    expect(sent.filter((s) => s.scope === "layout").map((s) => s.key)).toEqual(["classic", "menus"]);
  });
});
