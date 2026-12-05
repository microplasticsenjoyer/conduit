import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// The scheduled handler picks a job by string-matching event.cron against the
// constants in worker/index.js, so a schedule that doesn't appear there runs
// nothing (it used to fall through to the five-minute tick and its Director-
// token job) — the exact failure the "keep these in sync" comments warn about.
// index.js can't be imported here (it pulls in the compiled dist/ bundle), so
// this reads both files as text.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workerSrc = readFileSync(join(root, "worker/index.js"), "utf8");
const wranglerSrc = readFileSync(join(root, "wrangler.jsonc"), "utf8");

function constant(name) {
  return workerSrc.match(new RegExp(`const ${name}\\s*=\\s*"([^"]+)"`))?.[1] ?? null;
}

// jsonc: strip // comments before parsing (none of the values contain "//").
const crons = JSON.parse(wranglerSrc.replace(/^\s*\/\/.*$/gm, "")).triggers.crons;

describe("cron wiring", () => {
  it("declares one schedule per independently-budgeted job", () => {
    // Free plan: 50 subrequests per invocation, and each cron is its own
    // invocation. Warzone + killboard share the default tick; the Discord
    // sweep, the map snapshot, the doctrine sales ingest and the corp outflow
    // ingest each get their own.
    expect(crons).toHaveLength(5);
    // Cloudflare's free plan allows 5 cron triggers per account, and as of
    // 0.104.0 all five are used. A sixth always-on job MUST share an existing
    // tick — and if it uses the stored Director token it must be sequenced
    // after an existing token job, never run concurrently with one.
    expect(crons.length).toBeLessThanOrEqual(5);
  });

  it("matches the schedules the scheduled handler dispatches on", () => {
    expect(constant("FIVE_MINUTE_CRON")).toBe(crons[0]);
    expect(constant("DISCORD_SWEEP_CRON")).toBe(crons[1]);
    expect(constant("MAP_SNAPSHOT_CRON")).toBe(crons[2]);
    expect(constant("SALES_INGEST_CRON")).toBe(crons[3]);
    expect(constant("OUTFLOW_INGEST_CRON")).toBe(crons[4]);
  });

  it("dispatches every named schedule from the scheduled handler", () => {
    // A constant that exists but is never compared against event.cron is the
    // same silent failure as a missing constant: the job falls through to the
    // default tick and loses the budget it was split out for.
    for (const name of ["FIVE_MINUTE_CRON", "DISCORD_SWEEP_CRON", "MAP_SNAPSHOT_CRON", "SALES_INGEST_CRON", "OUTFLOW_INGEST_CRON"]) {
      expect(workerSrc).toContain(`event.cron === ${name}`);
    }
  });

  describe("an unrecognized schedule (0.158.0)", () => {
    const scheduled = workerSrc.slice(workerSrc.indexOf("async scheduled("));
    const tail = scheduled.slice(scheduled.indexOf("event.cron === FIVE_MINUTE_CRON"));
    const fallthrough = tail.slice(tail.indexOf("return;") + "return;".length);

    it("runs no job, so it can't start a second Director-token user", () => {
      expect(fallthrough).not.toMatch(/\brun[A-Z]\w*\(/);
    });
    it("is reported, not silent", () => {
      expect(fallthrough).toContain("recordServerError(");
    });
    it("dispatches every branch with an explicit match — no bare default tick", () => {
      const runs = [...scheduled.matchAll(/\brun[A-Z]\w*\(env/g)].length;
      const branches = [...scheduled.matchAll(/if \(event\.cron === [A-Z_]+_CRON\)/g)].length;
      expect(branches).toBe(crons.length);
      expect(runs).toBeGreaterThan(0);
    });
  });

  it("keeps the schedules on distinct minutes so the ticks don't collide", () => {
    const minute = (c) => c.split(" ")[0];
    expect(new Set(crons.map(minute)).size).toBe(crons.length);
  });

  // Distinct strings were never the point: "5-59/5" and "*/5" are different
  // strings that fired on the same minutes, putting the outflow ingest and the
  // killboard ingest — both Director-token users — on one minute every tick
  // until 0.117.1. This expands each schedule's minute field and checks the
  // minutes themselves.
  it("never fires two schedules on the same minute", () => {
    const minutes = (field) => field.split(",").flatMap((part) => {
      const [range, step = "1"] = part.split("/");
      const [lo, hi] = range === "*" ? [0, 59] : range.includes("-") ? range.split("-").map(Number) : [Number(range), part.includes("/") ? 59 : Number(range)];
      const out = [];
      for (let m = lo; m <= hi; m += Number(step)) out.push(m);
      return out;
    });
    const seen = new Map();
    for (const c of crons) {
      for (const m of minutes(c.split(" ")[0])) {
        expect(seen.get(m), `minute ${m}: ${seen.get(m)} and ${c}`).toBeUndefined();
        seen.set(m, c);
      }
    }
  });

  describe("the map tick (0.161.0)", () => {
    const branch = workerSrc.slice(workerSrc.indexOf("event.cron === MAP_SNAPSHOT_CRON"), workerSrc.indexOf("event.cron === SALES_INGEST_CRON"));
    it("reads the player count only after the activity capture, in one waitUntil", () => {
      // The capture is a ~15-subrequest burst that has to run when ESI
      // publishes; the reading adds two and must never race it.
      expect(branch.match(/ctx\.waitUntil\(/g)).toHaveLength(1);
      expect(branch).toMatch(/runMapActivitySnapshot\(env\)\.then\(\(\) => runServerPlayersReading\(env\)\)/);
      expect(branch).not.toMatch(/Promise\.all/);
    });
  });

  describe("the hourly tick (0.120.0)", () => {
    const branch = workerSrc.slice(workerSrc.indexOf("event.cron === SALES_INGEST_CRON"), workerSrc.indexOf("event.cron === OUTFLOW_INGEST_CRON"));

    it("runs the Lancer watch there, after the other two jobs", () => {
      // It shares the tick on the EVE-Scout watch's grounds — no EVE token —
      // and goes last so a heavy hour of killmails can only cost its own run.
      const sales = branch.indexOf("step(runDoctrineSalesIngest)");
      const scout = branch.indexOf("step(runEveScoutWatch)");
      const lancers = branch.indexOf("step(runLancerWatch)");
      expect(sales).toBeGreaterThan(-1);
      expect(scout).toBeGreaterThan(sales);
      expect(lancers).toBeGreaterThan(scout);
    });

    it("awaits the three in sequence in one waitUntil, never racing them", () => {
      // Raced, they share one invocation's CPU: a heavy Lancer parse past the
      // limit would kill the doctrine-sales ingest mid token refresh.
      expect(branch.match(/ctx\.waitUntil\(/g)).toHaveLength(1);
      expect(branch).toMatch(/await step\(runDoctrineSalesIngest\)[\s\S]*await step\(runEveScoutWatch\)[\s\S]*await step\(runLancerWatch\)/);
      expect(branch).not.toMatch(/Promise\.all/);
    });

    it("never gives the Lancer watch an EVE token", async () => {
      // The refresh-lock rule: a second Director-token user in this invocation
      // would make one of them a silent no-op every tick.
      const src = readFileSync(join(root, "functions/api/jump/_cron.js"), "utf8");
      expect(src).not.toMatch(/getStoredDirectorToken|_eve_token/);
    });
  });

  describe("the shared outflow tick (0.105.0)", () => {
    // All five slots are spent, so the character sweep shares this one. Two
    // things about that arrangement are load-bearing and neither is visible
    // from a passing deploy.
    const branch = workerSrc.slice(workerSrc.indexOf("event.cron === OUTFLOW_INGEST_CRON"));

    it("runs the outflow ingest BEFORE the character sweep", () => {
      // Outflow's upstream windows are short and unrecoverable (container logs
      // seven days, the journal thirty, corp assets no history at all), so a
      // truncated run loses rows permanently. The sweep reads "right now" and
      // is re-read five minutes later. Reversing this trades data that cannot
      // come back for data that can.
      const outflow = branch.indexOf("runCorpOutflowIngest");
      const sweep = branch.indexOf("runCharacterSweep");
      expect(outflow).toBeGreaterThan(-1);
      expect(sweep).toBeGreaterThan(-1);
      expect(outflow).toBeLessThan(sweep);
    });

    it("hands both jobs ONE budget object", () => {
      // Two jobs in one invocation each assuming a fresh 50 is how a shared
      // tick overruns the cap — which does not error, it truncates.
      const head = branch.slice(0, branch.indexOf("runCharacterSweep"));
      expect(head).toMatch(/const budget = makeBudget\(/);
      expect(head).toMatch(/runCorpOutflowIngest\(env, budget\)/);
      expect(branch).toMatch(/runCharacterSweep\(env, budget\)/);
      // Exactly one budget is created in this branch — a second makeBudget call
      // would give the sweep a fresh allowance and defeat the sharing.
      const upTo = branch.slice(0, branch.indexOf("runCharacterSweep"));
      expect(upTo.match(/makeBudget\(/g)).toHaveLength(1);
    });

    it("awaits them in sequence rather than racing them", () => {
      // Promise.all would let the sweep spend budget the outflow ingest has
      // already counted on, and the ordering above would mean nothing.
      expect(branch).not.toMatch(/Promise\.all\(\[[^\]]*runCharacterSweep/);
      expect(branch).toMatch(/await runCorpOutflowIngest[\s\S]{0,120}await runCharacterSweep/);
    });
  });
});

// Short share links (/f/<code>) only work while two things hold, and neither
// fails loudly: wrangler.jsonc must route /f/* to the worker (unlisted, the
// assets layer answers it with the SPA fallback — the Appraise page), and the
// fetch handler must try the short link before anything else.
describe("short link wiring", () => {
  const assets = JSON.parse(wranglerSrc.replace(/^\s*\/\/.*$/gm, "")).assets;

  it("runs the worker first for /f/*", () => {
    expect(assets.run_worker_first).toContain("/f/*");
  });

  it("runs the worker first for every page name, and lists nothing unexplained", async () => {
    // A name in PAGE_PATHS without its two entries silently serves the
    // Appraise page; an entry with no name behind it costs a Worker request
    // per visit for nothing. Cloudflare caps the list at 100 entries.
    const { PAGE_PATHS } = await import("../functions/_shortlinks.js");
    // "/assets/*" and "/fonts/*" are the long-cached static files, served by
    // the worker so a missing one is a 404 (functions/_assets.js).
    const expected = ["/", "/api/*", "/f/*", "/assets/*", "/fonts/*", ...Object.keys(PAGE_PATHS).flatMap((n) => [`/${n}`, `/${n}/*`])];
    expect([...assets.run_worker_first].sort()).toEqual([...expected].sort());
    expect(assets.run_worker_first.length).toBeLessThanOrEqual(100);
  });

  it("resolves the short link at the top of fetch", () => {
    const fetchBody = workerSrc.slice(workerSrc.indexOf("async fetch(request, env, ctx)"));
    const shortAt = fetchBody.indexOf("resolveShortLink(request, env)");
    expect(shortAt).toBeGreaterThan(-1);
    expect(shortAt).toBeLessThan(fetchBody.indexOf("renderDocumentMeta(request, env)"));
    expect(shortAt).toBeLessThan(fetchBody.indexOf("worker.fetch(request, env, ctx)"));
  });
});
