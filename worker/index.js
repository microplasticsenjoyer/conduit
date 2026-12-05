// Worker entry point. `wrangler pages functions build` compiles the
// functions/ tree into dist/_worker.js with only a fetch handler, so this thin
// wrapper re-exports it, intercepts the SPA document request to inject
// content-aware link-preview meta tags, and attaches the `scheduled` handler
// for Cloudflare Cron triggers (configured in wrangler.jsonc). `npm run build`
// must have run before dev/deploy.
//
// wrangler.jsonc's `assets.run_worker_first` routes only the SPA document
// request ("/"), the API ("/api/*"), the long-cached static files ("/assets/*"
// and "/fonts/*" — see functions/_assets.js) and the short links ("/f/*", plus
// "/<page>" and "/<page>/*" for every name in functions/_shortlinks.js's
// PAGE_PATHS) through this fetch handler — every other static file (icons,
// the manifest) and client-side route stays assets-first. That means the meta
// interception sees "/", the 5xx error capture sees every /api/* response,
// short links are resolved here, and a missing /assets/* or /fonts/* file is
// 404'd here rather than answered with the SPA fallback.
//
// Cron jobs dispatch from the scheduled handler below, switching on event.cron
// so each schedule gets its own subrequest budget.

import worker from "../dist/_worker.js/index.js";
import { runWarzoneRefresh } from "../functions/api/warzone/_cron.js";
import { runDiscordSyncSweep } from "../functions/api/_discord_cron.js";
import { runKillboardIngest } from "../functions/api/killboard/_cron.js";
import { runMapActivitySnapshot, runServerPlayersReading } from "../functions/api/map/_cron.js";
import { runDoctrineSalesIngest } from "../functions/api/inventory/_cron.js";
import { runEveScoutWatch } from "../functions/api/thera/_cron.js";
import { runLancerWatch } from "../functions/api/jump/_cron.js";
import { runCorpOutflowIngest } from "../functions/api/outflow/_cron.js";
import { runCharacterSweep } from "../functions/api/characters/_cron.js";
import { makeBudget } from "../functions/api/_budget.js";
import { OUTFLOW_SUBREQUEST_BUDGET } from "../functions/api/_constants.js";
import { buildMeta } from "../functions/_meta.js";
import { resolveShortLink } from "../functions/_shortlinks.js";
import { serveLongCachedAsset } from "../functions/_assets.js";
import { recordServerError } from "../functions/api/_error_log.js";

// Must match wrangler.jsonc's triggers.crons, in order (worker/cron.test.js
// asserts it). A schedule that matches none of them runs NOTHING and leaves an
// ERROR row in Admin → Audit. It used to fall through to the five-minute tick,
// but that tick carries a Director-token job (the killboard ingest), so a
// renamed or added schedule could start a second token user on a minute the
// refresh-lock rule had never been checked for — a silent no-op for whichever
// job lost the lock, every time. A loud nothing beats a quiet collision.
const FIVE_MINUTE_CRON = "*/5 * * * *";
const DISCORD_SWEEP_CRON = "2-59/5 * * * *";
const MAP_SNAPSHOT_CRON = "3-59/5 * * * *";
const SALES_INGEST_CRON = "4 * * * *";        // hourly (0.117.1)
const OUTFLOW_INGEST_CRON = "6,36 * * * *";   // twice an hour (0.117.1)

// HTMLRewriter element handlers. Plain object literals (the form workerd's
// HTMLRewriter validates) — set a tag's `content` attribute, replace the
// <title> text, or append markup to <head>.
const setAttr = (content) => ({ element(el) { el.setAttribute("content", content); } });
const setTitle = (text) => ({ element(el) { el.setInnerContent(text); } });
const appendHead = (html) => ({ element(el) { el.append(html, { html: true }); } });

function escapeAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Returns a rewritten HTML Response for the SPA document request, or null when
// the request isn't the document (so the caller delegates to worker.fetch).
async function renderDocumentMeta(request, env) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.pathname !== "/") return null;
  if (!(request.headers.get("accept") || "").includes("text/html")) return null;

  const assetResp = await env.ASSETS.fetch(new Request(new URL("/", url), request));
  if (!(assetResp.headers.get("content-type") || "").includes("text/html")) {
    return assetResp;
  }

  const meta = await buildMeta(url, env);
  const ogUrl =
    `<meta property="og:url" content="${escapeAttr(meta.canonical)}" />` +
    `<meta name="twitter:url" content="${escapeAttr(meta.canonical)}" />`;

  return new HTMLRewriter()
    .on("title", setTitle(meta.title))
    .on('meta[name="description"]', setAttr(meta.description))
    .on('meta[property="og:title"]', setAttr(meta.title))
    .on('meta[property="og:description"]', setAttr(meta.description))
    .on('meta[property="og:image"]', setAttr(meta.image))
    .on('meta[name="twitter:title"]', setAttr(meta.title))
    .on('meta[name="twitter:description"]', setAttr(meta.description))
    .on('meta[name="twitter:image"]', setAttr(meta.image))
    // Discord: summary_large_image draws the image full-width under the text
    // (a killmail's ship render), and theme-color is the embed's accent bar.
    .on('meta[name="twitter:card"]', setAttr(meta.card))
    .on('meta[name="theme-color"]', setAttr(meta.color))
    .on("head", appendHead(ogUrl))
    .transform(assetResp);
}

export default {
  ...worker,
  async fetch(request, env, ctx) {
    // /assets/* and /fonts/* are worker-first (wrangler.jsonc) for one reason:
    // public/_headers gives them a long cache lifetime, and the SPA fallback
    // would answer a MISSING file there with index.html — which the browser
    // would then keep, as that script, for a year. This serves the real file
    // straight from the asset layer and turns a miss into a no-store 404.
    // Must stay first. See functions/_assets.js.
    const asset = await serveLongCachedAsset(request, env);
    if (asset) return asset;

    // Short links: /f/<code> → a 302 to the full Fleet Comp link (a bad,
    // unknown or unreadable code lands on the Fleet Comp list, which says
    // which), and /<page> (e.g. /srp) → a 302 to /?tab=<page>. Never throws;
    // null for every other path, which carries on below.
    const short = await resolveShortLink(request, env);
    if (short) return short;

    try {
      const rewritten = await renderDocumentMeta(request, env);
      if (rewritten) return rewritten;
    } catch {
      // Any failure rewriting meta falls through to the normal asset/worker path
      // so the page always loads.
    }

    // Error visibility: uncaught exceptions and 5xx responses from /api/*
    // are recorded into admin_audit_log (Admin → Audit shows them highlighted).
    // The capture runs inside ctx.waitUntil so it never delays the response,
    // and recordServerError is best-effort + throttled so it can't cascade.
    const path = new URL(request.url).pathname;
    let response;
    try {
      response = await worker.fetch(request, env, ctx);
    } catch (err) {
      ctx.waitUntil(recordServerError(env, {
        source: path, method: request.method, status: 500,
        message: err?.message || String(err),
      }));
      return new Response(JSON.stringify({ error: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (response.status >= 500 && path.startsWith("/api/")) {
      const clone = response.clone();
      ctx.waitUntil((async () => {
        let message = "";
        try { message = (await clone.text()).slice(0, 500); } catch { /* body unreadable */ }
        await recordServerError(env, {
          source: path, method: request.method, status: response.status, message,
        });
      })());
    }
    return response;
  },
  async scheduled(event, env, ctx) {
    // Five schedules, dispatched by which one fired (see wrangler.jsonc). The
    // split exists because the Workers free plan caps SUBREQUESTS PER
    // INVOCATION at 50, and Supabase calls count — everything in one tick could
    // coincide past that. Each cron is its own invocation, so each gets its own
    // budget. Every job is independently gated (cheap when idle) and
    // best-effort, so none can throw and wedge future ticks.
    if (event.cron === DISCORD_SWEEP_CRON) {
      // Rolling ~24h Discord role-sync sweep — a few stalest linked accounts
      // per tick, self-gated on last_synced_at (see _discord_cron.js). The
      // heaviest job (ESI + Discord REST per account), so it runs alone.
      ctx.waitUntil(runDiscordSyncSweep(env));
      return;
    }
    if (event.cron === MAP_SNAPSHOT_CRON) {
      // Map tab: capture each published hour of ESI kills/jumps so the 24h
      // window has buckets to sum, whether or not anyone opened the tab. Alone
      // because its hourly capture is a burst of chunked upserts across ~5k
      // systems, and it can't wait for a quiet tick — it has to be running when
      // ESI publishes.
      // Then Home's player-count reading (0.161.0), awaited after it: two
      // subrequests, sequenced so the capture's burst always goes first.
      ctx.waitUntil(runMapActivitySnapshot(env).then(() => runServerPlayersReading(env)));
      return;
    }
    if (event.cron === SALES_INGEST_CRON) {
      // Doctrine sales: record the corp's finished contracts so the sales
      // history no longer depends on someone opening Stock Status and pressing
      // refresh within ESI's ~30-day window. Self-gated to one run a day (see
      // inventory/_cron.js); this tick is hourly, so most firings are one
      // indexed read.
      // On its own tick because it refreshes the stored Director token, and
      // getStoredDirectorToken's refresh lock makes the second token user in an
      // invocation a silent no-op.
      //
      // THE THREE JOBS ON THIS TICK RUN IN SEQUENCE (0.120.0), in this order,
      // in one waitUntil: they share one invocation's CPU and 50 subrequests,
      // and raced, a heavy Lancer parse past the CPU limit would kill the other
      // two mid-flight — the doctrine-sales ingest between spending the
      // rotating Director refresh token and saving its successor.
      // Each job is best-effort and catches its own errors; the .catch here
      // is the belt to that: one throwing must never skip the ones after it.
      const step = (job) => job(env).catch((err) => console.warn(`[cron] ${err?.message ?? err}`));
      ctx.waitUntil((async () => {
        await step(runDoctrineSalesIngest);
        // EVE-Scout Thera/Turnur watch — poll the hub connection list and ping
        // members whose watch rules match a newly-scanned hole (see
        // thera/_cron.js). It shares this tick rather than taking the account's
        // last free cron slot, and it is the one job that safely can: it uses no
        // EVE token, so the refresh lock that keeps the other three apart does
        // not apply. ~4 subrequests on the lightest of the five schedules. Hourly
        // since 0.117.1: an alert reaches Discord within the hour of a hole being
        // scanned, and a hole that opens and closes inside one hour is missed.
        await step(runEveScoutWatch);
        // Lancer Dreadnought watch (0.120.0) — one or two zKillboard pages of
        // the Lancer group into lancer_sightings, for the Jump Planner's flags
        // (see jump/_cron.js). Shares this tick on the EVE-Scout watch's
        // grounds: no EVE token, ~5 subrequests. LAST, once the other two have
        // finished, because its one variable cost is parsing an hour of
        // killmails — a fleet fight's attacker lists can run to megabytes.
        await step(runLancerWatch);
      })());
      return;
    }
    if (event.cron === OUTFLOW_INGEST_CRON) {
      // TWO JOBS, ONE BUDGET, IN THIS ORDER. All five cron slots the account
      // gets are spent, so the character sweep shares this tick rather than
      // taking a sixth — and sharing means one spend-down counter passed
      // between them, not two jobs each assuming 50.
      //
      // OUTFLOW GOES FIRST, and that is not arbitrary. Its data cannot be
      // re-fetched: ESI serves container logs for seven days, the corp wallet
      // journal for thirty, and corp assets have no history at all, so a run
      // that overruns the 50-subrequest cap does not error loudly — it
      // truncates, and what it truncates is gone from the universe. The
      // character sweep reads "right now" (assets, wallet, jobs) and whatever
      // it yields is read in full on the next tick. Yielding costs nothing
      // there and costs everything here. Do not reorder these.
      //
      // Each outflow feed and each character is TTL-gated to once a day
      // (0.117.1), and this tick runs twice an hour, so most firings cost a
      // couple of indexed reads. They can share an invocation despite the Director-token
      // refresh-lock rule above because the sweep uses no Director token —
      // its own lock is anchored per character row.
      ctx.waitUntil((async () => {
        const budget = makeBudget(OUTFLOW_SUBREQUEST_BUDGET);
        await runCorpOutflowIngest(env, budget);
        await runCharacterSweep(env, budget);
      })());
      return;
    }
    if (event.cron === FIVE_MINUTE_CRON) {
      ctx.waitUntil(runWarzoneRefresh(env));
      // In-house killboard: ingest the corp's new killmails from ESI via the
      // stored Director token (see killboard/_cron.js). No-op without a token.
      // The only Director-token user on this tick; the warzone refresh uses
      // no EVE token, so the two may run side by side.
      ctx.waitUntil(runKillboardIngest(env));
      return;
    }
    // A schedule wrangler.jsonc fires but this handler doesn't know. Run
    // nothing (see FIVE_MINUTE_CRON above) and say so where leadership looks.
    console.error(`[cron] unrecognized schedule "${event.cron}" — no jobs run`);
    ctx.waitUntil(recordServerError(env, {
      source: "cron",
      message: `Unrecognized cron schedule "${event.cron}": no jobs ran. worker/index.js's *_CRON constants must match wrangler.jsonc.`,
    }));
  },
};
