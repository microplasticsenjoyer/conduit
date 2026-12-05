// React-free logic for the Killboard's Lookup view (KillLookup.jsx).

export const LOOKUP_KINDS = ["character", "corporation", "alliance"];
export const KIND_LABEL = { character: "Pilot", corporation: "Corporation", alliance: "Alliance" };

const IMG = "https://images.evetech.net";

// `&ent=character:123` ⇄ { kind, id }. Anything else is no entity.
export function parseEnt(raw) {
  const m = /^(character|corporation|alliance):(\d{1,12})$/.exec(String(raw || ""));
  if (!m) return null;
  const id = Number(m[2]);
  return id > 0 ? { kind: m[1], id } : null;
}
export function entParam(ent) {
  return ent && LOOKUP_KINDS.includes(ent.kind) && Number(ent.id) > 0 ? `${ent.kind}:${Number(ent.id)}` : null;
}
export const sameEnt = (a, b) => (a?.kind ?? null) === (b?.kind ?? null) && Number(a?.id ?? 0) === Number(b?.id ?? 0);

export function entityImage(kind, id, size = 64) {
  if (kind === "character") return `${IMG}/characters/${id}/portrait?size=${size}`;
  return `${IMG}/${kind}s/${id}/logo?size=${size}`;
}

// A name, or a label that says what the bare id is.
export function entityName(e, kind = e?.kind) {
  if (e?.name) return e.name;
  return `${KIND_LABEL[kind] || "Entity"} ${e?.id ?? "?"}`;
}

// The same query the server would run, so the box can say why it won't search.
export const MIN_NAME = 3;
export function cleanName(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim();
}

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const shortDay = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// "Last 200 killmails (142 kills, 58 losses), back to 3 Oct 2026." — the page's
// one statement of how much it is looking at. Null for an empty sample.
export function sampleLine(sample) {
  if (!sample?.count) return null;
  const span = sample.oldest ? `, back to ${shortDay(sample.oldest)}` : "";
  return `Last ${plural(sample.count, "killmail", "killmails")} (${plural(sample.kills, "kill", "kills")}, ${plural(sample.losses, "loss", "losses")})${span}.`;
}

// "5 days ago" for a last-seen tile; null stays null (unknown, not "today").
export function daysAgoText(days) {
  if (days == null) return null;
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

// A typical gang size as a figure: whole when it is whole.
export function gangText(n) {
  if (n == null) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// Where one of the listed killmails can be read in full. Mirrors the server's
// `mailUrl` (killboard/_sources.js) — mirror-tested.
export function mailUrl(source, killmailId) {
  return source === "evekill" ? `https://eve-kill.com/killmail/${killmailId}` : `https://zkillboard.com/kill/${killmailId}/`;
}

// The entity's own page on a public killboard, for the full history we don't hold.
export function outsideUrl(kind, id) {
  return `https://zkillboard.com/${kind}/${id}/`;
}

// How long until this copy may be refreshed, in ms — 0 when it may be now.
// The server won't re-fetch a copy younger than an hour (the sources serve the
// same data for that long), so the button waits rather than send a request
// that can't return anything new. A copy we only have because the sources
// failed (stale / own data only) can be retried straight away.
export function refreshWaitMs(data, now = Date.now()) {
  if (!data || data.degraded || data.stale || data.ownDataOnly) return 0;
  const due = data.refreshAfter ? Date.parse(data.refreshAfter) : NaN;
  return Number.isFinite(due) ? Math.max(0, due - now) : 0;
}
// "42m" / "under a minute" for the button's label.
export function waitText(ms) {
  const mins = Math.ceil(ms / 60000);
  return mins <= 1 ? "under a minute" : `${mins}m`;
}

// Which notice, if any, sits above the page — one at most, worst first.
//   degraded     neither source answered and we hold nothing
//   ownDataOnly  only what our own board has on them
//   stale        an older cached copy, because no source answered
export function lookupNotice(data) {
  if (!data) return null;
  if (data.degraded) {
    return { key: "degraded", text: "Neither killboard source answered just now, and nothing is cached for this one yet. That is not the same as no kills — try again in a few minutes." };
  }
  if (data.ownDataOnly) {
    return { key: "own", text: "Neither killboard source answered, so this is only what our own killboard holds: the fights this pilot had with us. Their activity elsewhere is not shown." };
  }
  if (data.stale) {
    return { key: "stale", text: "Neither killboard source answered just now — this is the last copy we fetched, and it may be out of date." };
  }
  return null;
}

// The four spaces as a list of { key, label, count, share }, biggest first,
// leaving out the ones with nothing. `share` is of the mails whose system we
// could place.
const SPACE = [["high", "High-sec"], ["low", "Low-sec"], ["null", "Null-sec"], ["wh", "Wormholes"]];
export function spaceSplit(space) {
  if (!space) return [];
  const known = SPACE.reduce((a, [k]) => a + (space[k] || 0), 0);
  if (!known) return [];
  return SPACE
    .map(([key, label]) => ({ key, label, count: space[key] || 0, share: (space[key] || 0) / known }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count);
}

/* ── Trend, recent area, fits ──────────────────────────────────────────────────────────────────────────────────── */

// Weeks compared by the trend sentence: the newest TREND_SPAN against the
// TREND_SPAN before them. Bucket 0 is the week in progress, so it is included
// as it stands — the sentence says "last 4 weeks", which it is.
export const TREND_SPAN = 4;

// One plain sentence on the weekly strip's direction, or null when there are
// fewer than 2 × TREND_SPAN weeks to compare (a short sample can't say "busier
// than before"). `weeks` is newest first, as the server sends it.
export function trendSentence(weeks) {
  if (!Array.isArray(weeks) || weeks.length < TREND_SPAN * 2) return null;
  const sum = (ws) => ws.reduce((a, w) => a + w.kills + w.losses, 0);
  const recent = sum(weeks.slice(0, TREND_SPAN));
  const before = sum(weeks.slice(TREND_SPAN, TREND_SPAN * 2));
  const figures = `${recent} killmails in the last ${TREND_SPAN} weeks, ${before} in the ${TREND_SPAN} before`;
  if (recent === 0 && before === 0) return { tone: "quiet", text: `Quiet: ${figures}` };
  if (before === 0 || recent >= before * 1.5) return { tone: "up", text: `Busier: ${figures}` };
  if (recent <= before / 1.5) return { tone: "down", text: `Quieter: ${figures}` };
  return { tone: "flat", text: `Steady: ${figures}` };
}

// The recent-area line under "Where they fight". `recentArea` is the server's
// last-7-days block, `regions` the whole sample's ranked regions. Says "moved"
// only on enough recent mails (`minForMove`) and only when this week's top
// region is not the sample's top region.
//
// `asOf` (a date string) is set when the copy is stale: the window then ended
// when it was read, so the line names that date instead of saying "last".
export function recentAreaText(recentArea, regions, minForMove = 3, asOf = null) {
  if (!recentArea) return null;
  const days = recentArea.days || 7;
  const span = asOf ? `the ${days} days before ${asOf}` : `the last ${days} days`;
  if (!recentArea.count) return { moved: false, text: `Nothing in ${span}.` };
  const list = (recentArea.regions || []).map((r) => `${r.name} ${r.count}`).join(" · ");
  const usual = regions?.[0]?.name || null;
  const top = recentArea.regions?.[0]?.name || null;
  const moved = recentArea.count >= minForMove && !!usual && !!top && top !== usual;
  return {
    moved,
    text: `${asOf ? `${days} days before ${asOf}` : `Last ${days} days`}: ${list || `${recentArea.count} killmails, region unknown`}`,
    usual: moved ? usual : null,
  };
}

export const RACK_LABEL = { high: "High", med: "Mid", low: "Low", rig: "Rigs", subsystem: "Subsys", drone: "Drones" };

// A module line's share of the fits read: "5/5". `common` when at least half
// the fits carried it — the page draws those brighter than one-offs.
export function fitShare(mod, fitsRead) {
  const of = Math.max(1, Number(fitsRead) || 0);
  return { text: `${mod.fits}/${of}`, common: mod.fits / of >= 0.5 };
}

/* ── Right now, history with us ──────────────────────────────────────────── */

const article = (word) => (/^[aeiou]/i.test(String(word || "")) ? "an" : "a");
const withArticle = (name) => `${article(name)} ${name}`;

// The "right now" line under the name: what their newest killmail says about
// where they are and what they fly, so the first thing read is the answer to
// "is this them on grid?". Null when there is no killmail to read it from.
// `text` is the what; `system` / `time` are drawn beside it by the page.
export function rightNow(recent) {
  const r = Array.isArray(recent) ? recent[0] : null;
  if (!r) return null;
  const victimShip = r.victim?.shipName || null;
  let text;
  if (r.isLoss) text = victimShip ? `lost ${withArticle(victimShip)}` : "lost a ship";
  else if (r.flownName && victimShip) text = `flying ${withArticle(r.flownName)}, killed ${withArticle(victimShip)}`;
  else if (r.flownName) text = `flying ${withArticle(r.flownName)}, on a kill`;
  else text = victimShip ? `killed ${withArticle(victimShip)}` : "on a kill";
  const gang = r.solo ? "solo" : r.attackerCount ? `${r.attackerCount} pilots` : null;
  return {
    isLoss: !!r.isLoss,
    text,
    gang: r.isLoss ? null : gang,
    system: r.system?.name ? r.system : null,
    time: r.time || null,
    killmailId: r.killmailId,
  };
}

// "History with us": two sentences, one per side, from the server's
// `withUs` ({ theyKilled, weKilled }, each { count, isk, lastAt,
// lastKillmailId } or null). A null side couldn't be read and says so — it is
// never a clean record. Null overall when the payload has no `withUs` (our own
// corp, or a server that predates it).
export function withUsLines(withUs, { fmtIsk = (n) => String(n), fmtDay = shortDay } = {}) {
  if (!withUs) return null;
  const line = (side, key) => {
    if (!side) return { key, tone: "unknown", count: null, text: "Couldn't check our killboard just now." };
    if (!side.count) {
      return { key, tone: "none", count: 0, text: key === "they" ? "Never killed one of ours." : "We've never killed them." };
    }
    const times = side.count === 1 ? "once" : `${side.count.toLocaleString()} times`;
    const head = key === "they"
      ? `Killed ${side.count === 1 ? "one of ours" : `${side.count.toLocaleString()} of ours`}`
      : `We killed them ${times}`;
    const isk = side.isk == null ? null : fmtIsk(side.isk);
    return {
      key,
      tone: key === "they" ? "loss" : "kill",
      count: side.count,
      text: head,
      isk,
      last: side.lastAt ? fmtDay(side.lastAt) : null,
      lastKillmailId: side.lastKillmailId ?? null,
    };
  };
  const they = line(withUs.theyKilled, "they");
  const we = line(withUs.weKilled, "we");
  return { they, we, none: they.count === 0 && we.count === 0 };
}

// Our own side, as the server's `us` names it (ourRelation): the header chip
// and the line shown in place of "History with us". Null for anyone else, or
// a value this client doesn't know.
const OURS = {
  corporation: "This is our corporation.",
  alliance: "This is our alliance.",
  member: "One of ours: a pilot in our corporation.",
  alliancePilot: "One of ours: a pilot in our alliance.",
  allianceCorp: "One of ours: a corporation in our alliance.",
};
export function oursText(us) {
  return (us && OURS[us]) || null;
}

// ISK efficiency as the tile shows it: whole percent, null stays null (a
// source that doesn't value mails has no efficiency to state).
// Why the tile has no figure: an unvalued side, or nothing destroyed either way.
export function efficiencyNote(totals) {
  if (efficiencyText(totals?.efficiency)) return "destroyed ÷ total";
  if (totals?.iskDestroyed == null || totals?.iskLost == null) return "not valued by this source";
  return "no ISK either way";
}
export function efficiencyText(eff) {
  if (eff == null || !Number.isFinite(Number(eff))) return null;
  const n = Number(eff);
  // Rounding must not erase the other side: a pilot who lost anything isn't
  // "100%", one who destroyed anything isn't "0%".
  if (n > 99 && n < 100) return ">99%";
  if (n > 0 && n < 1) return "<1%";
  return `${Math.round(n)}%`;
}
