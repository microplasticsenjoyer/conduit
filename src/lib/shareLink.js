// Short share links (0.174.0).
//
// The address bar keeps the full, readable query string — it is what the SPA
// routes on and what every old link already says. A link meant for Discord is
// built by the page header's "Copy link" button instead, as the shortest URL
// that opens the same view:
//
//   your-site.example/killboard?km=139979137        a page's path instead of ?tab=
//   your-site.example/jump/AQ…                      a planned route, packed
//
// Both are answered by functions/_shortlinks.js with a 302 to the classic
// query-string URL, so the link preview (functions/_meta.js) and the page see
// exactly what they always did, and Discord unfurls through the hop.
//
// A packed route ("route code") needs no storage: it is the route's own
// settings with each system written as two bytes of its ID instead of its
// name, base64url'd. System IDs never change, so a code stays good across SDE
// updates. Anything a code can't say (an unknown system, an odd value) makes
// the encoder return null and the page falls back to the readable link —
// never a code that opens something different.
//
// React-free and window-free at import: the server imports the codec.

// A system is two bytes: 0x0000–0xBFFF are 30000000 + n (all of classic
// k-space and Pochven), 0xC000–0xFFFF are 30100000 + n (Zarzakh and the
// systems CCP has added since, numbered from there). Anything outside both
// can't be packed and gets the readable link.
export const SYSTEM_BASE = 30000000;
const LOW_SPAN = 0xc000;
const HIGH_BASE = 30100000;
const HIGH_SPAN = 0x10000 - LOW_SPAN;

/** A system ID → its two-byte code, or null when it has none. */
export function systemSlot(id) {
  const n = Number(id);
  if (!Number.isInteger(n)) return null;
  if (n >= SYSTEM_BASE && n < SYSTEM_BASE + LOW_SPAN) return n - SYSTEM_BASE;
  if (n >= HIGH_BASE && n < HIGH_BASE + HIGH_SPAN) return LOW_SPAN + (n - HIGH_BASE);
  return null;
}

/** A two-byte code → the system ID it stands for. */
export function slotSystem(slot) {
  return slot < LOW_SPAN ? SYSTEM_BASE + slot : HIGH_BASE + (slot - LOW_SPAN);
}
const CODE_VERSION = 1;

// Route Planner's choices, by index. A mirror of gateRoute.js's SIZES /
// HOURS_CHOICES (shareLink.test.js holds them together). Append-only: an
// index is part of every code already shared.
export const ROUTE_SIZES = ["frigate", "medium", "large", "xlarge"];
export const ROUTE_HOURS = ["0.5", "1", "2", "4", "8"];

/** A code's shape: base64url, at most 512 characters (it rides in a path). */
export const ROUTE_CODE_RE = /^[A-Za-z0-9_-]{4,512}$/;

// ── base64url ─────────────────────────────────────────────────────────────

const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function toBase64Url(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += ALPHA[(n >> 18) & 63] + ALPHA[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHA[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHA[n & 63];
  }
  return out;
}

/** → Uint8Array, or null for anything that isn't clean base64url. */
export function fromBase64Url(str) {
  const s = String(str ?? "");
  if (s.length % 4 === 1) return null;
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    const v = ALPHA.indexOf(ch);
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}

// ── byte writer / reader ──────────────────────────────────────────────────

function writer() {
  const bytes = [];
  return {
    bytes,
    u8(v) {
      bytes.push(v & 255);
    },
    u16(v) {
      bytes.push((v >> 8) & 255, v & 255);
    },
  };
}

function reader(bytes) {
  let i = 0;
  const need = (n) => {
    if (i + n > bytes.length) throw new Error("short");
  };
  return {
    u8() {
      need(1);
      return bytes[i++];
    },
    u16() {
      need(2);
      const v = (bytes[i] << 8) | bytes[i + 1];
      i += 2;
      return v;
    },
    bytes(n) {
      need(n);
      const out = bytes.slice(i, i + n);
      i += n;
      return out;
    },
    done: () => i === bytes.length,
  };
}

// ── names ↔ IDs ───────────────────────────────────────────────────────────

const dotlan = (name) => String(name).replace(/ /g, "_");
const undotlan = (s) => String(s ?? "").replace(/_/g, " ").trim();
const listOf = (s) =>
  String(s ?? "")
    .split(":")
    .map(undotlan)
    .filter(Boolean);

/** A system name → its two-byte code, or throws (→ no code). */
function offsetOf(idOf, name) {
  const slot = systemSlot(idOf(undotlan(name)));
  if (slot == null) throw new Error("unpackable system");
  return slot;
}

function writeList(w, idOf, raw) {
  const names = listOf(raw);
  if (names.length > 255) throw new Error("list too long");
  w.u8(names.length);
  for (const n of names) w.u16(offsetOf(idOf, n));
}

/** A system's two-byte code → its Dotlan-style name, or null for an unknown one. */
function nameAt(nameOf, slot) {
  const name = nameOf(slotSystem(slot));
  return name ? dotlan(name) : null;
}

function readList(r, nameOf) {
  const n = r.u8();
  const out = [];
  for (let k = 0; k < n; k++) {
    const name = nameAt(nameOf, r.u16());
    if (name) out.push(name);
  }
  return out.join(":");
}

// ── Jump Planner ──────────────────────────────────────────────────────────
// [ver][flags][from u16][to u16][sk u8: 0 none, 1 + jdc*36 + jfc*6 + ship]
// [via n + u16s]? [avoid n + u16s]? [land u16]? [landb u16]? [stay u16]? [ship len + utf8]?

const J = { rt: 1, mid: 2, via: 4, avoid: 8, land: 16, landb: 32, stay: 64, ship: 128 };

/**
 * The Jump Planner's URL params (the classic strings it writes) → a code, or
 * null when they can't be packed exactly. `idOf(name)` → system ID or null.
 */
export function encodeJumpParams(params, idOf) {
  try {
    const p = params ?? {};
    if (!p.from || !p.to) return null;
    for (const k of Object.keys(p)) if (p[k] != null && p[k] !== "" && !JUMP_KEYS.has(k)) return null;
    let flags = 0;
    if (p.rt != null) {
      if (String(p.rt) !== "1") return null;
      flags |= J.rt;
    }
    if (p.mid != null) {
      if (p.mid !== "any") return null;
      flags |= J.mid;
    }
    if (p.via) flags |= J.via;
    if (p.avoid) flags |= J.avoid;
    if (p.land) flags |= J.land;
    if (p.landb) flags |= J.landb;
    if (p.stay != null) {
      const n = Number(p.stay);
      if (!Number.isInteger(n) || n < 0 || n > 0xffff) return null;
      flags |= J.stay;
    }
    const shipBytes = p.ship ? new TextEncoder().encode(String(p.ship)) : null;
    if (shipBytes) {
      if (shipBytes.length > 64) return null;
      flags |= J.ship;
    }
    let sk = 0;
    if (p.sk != null) {
      if (!/^[0-5]{3}$/.test(String(p.sk))) return null;
      const [a, b, c] = String(p.sk).split("").map(Number);
      sk = 1 + a * 36 + b * 6 + c;
    }

    const w = writer();
    w.u8(CODE_VERSION);
    w.u8(flags);
    w.u16(offsetOf(idOf, p.from));
    w.u16(offsetOf(idOf, p.to));
    w.u8(sk);
    if (flags & J.via) writeList(w, idOf, p.via);
    if (flags & J.avoid) writeList(w, idOf, p.avoid);
    if (flags & J.land) w.u16(offsetOf(idOf, p.land));
    if (flags & J.landb) w.u16(offsetOf(idOf, p.landb));
    if (flags & J.stay) w.u16(Number(p.stay));
    if (shipBytes) {
      w.u8(shipBytes.length);
      for (const b of shipBytes) w.u8(b);
    }
    return toBase64Url(w.bytes);
  } catch {
    return null;
  }
}
export const JUMP_KEYS = new Set(["from", "to", "via", "avoid", "ship", "sk", "mid", "rt", "stay", "land", "landb"]);

/**
 * A code → the Jump Planner's URL params (Dotlan-style names), or null for a
 * code that doesn't read cleanly. `nameOf(id)` → name or null; an unknown
 * system is dropped rather than failing the whole link.
 */
export function decodeJumpCode(code, nameOf) {
  if (!ROUTE_CODE_RE.test(String(code ?? ""))) return null;
  const bytes = fromBase64Url(code);
  if (!bytes) return null;
  try {
    const r = reader(bytes);
    if (r.u8() !== CODE_VERSION) return null;
    const flags = r.u8();
    const out = {};
    const from = nameAt(nameOf, r.u16());
    const to = nameAt(nameOf, r.u16());
    if (from) out.from = from;
    if (to) out.to = to;
    const sk = r.u8();
    if (sk > 216) return null;
    if (sk) {
      const v = sk - 1;
      out.sk = `${Math.floor(v / 36)}${Math.floor(v / 6) % 6}${v % 6}`;
    }
    if (flags & J.via) {
      const via = readList(r, nameOf);
      if (via) out.via = via;
    }
    if (flags & J.avoid) {
      const avoid = readList(r, nameOf);
      if (avoid) out.avoid = avoid;
    }
    if (flags & J.land) {
      const land = nameAt(nameOf, r.u16());
      if (land) out.land = land;
    }
    if (flags & J.landb) {
      const landb = nameAt(nameOf, r.u16());
      if (landb) out.landb = landb;
    }
    if (flags & J.stay) out.stay = String(r.u16());
    if (flags & J.ship) {
      const n = r.u8();
      out.ship = new TextDecoder("utf-8", { fatal: true }).decode(r.bytes(n));
    }
    if (flags & J.mid) out.mid = "any";
    if (flags & J.rt) out.rt = "1";
    if (!r.done()) return null;
    return out;
  } catch {
    return null;
  }
}

// ── Route Planner ─────────────────────────────────────────────────────────
// [ver][flags][from u16][to u16][size u8]? [minh u8]? [avoid n + u16s]?

const R = { prefer: 1, avoid: 2, size: 4, minh: 8 };
export const ROUTE_KEYS = new Set(["from", "to", "size", "minh", "prefer", "avoid"]);

export function encodeRouteParams(params, idOf) {
  try {
    const p = params ?? {};
    if (!p.from || !p.to) return null;
    for (const k of Object.keys(p)) if (p[k] != null && p[k] !== "" && !ROUTE_KEYS.has(k)) return null;
    let flags = 0;
    if (p.prefer != null) {
      if (p.prefer !== "safer") return null;
      flags |= R.prefer;
    }
    const size = p.size != null ? ROUTE_SIZES.indexOf(String(p.size)) : -1;
    if (p.size != null) {
      if (size < 0) return null;
      flags |= R.size;
    }
    const minh = p.minh != null ? ROUTE_HOURS.indexOf(String(p.minh)) : -1;
    if (p.minh != null) {
      if (minh < 0) return null;
      flags |= R.minh;
    }
    if (p.avoid) flags |= R.avoid;
    const w = writer();
    w.u8(CODE_VERSION);
    w.u8(flags);
    w.u16(offsetOf(idOf, p.from));
    w.u16(offsetOf(idOf, p.to));
    if (flags & R.size) w.u8(size);
    if (flags & R.minh) w.u8(minh);
    if (flags & R.avoid) writeList(w, idOf, p.avoid);
    return toBase64Url(w.bytes);
  } catch {
    return null;
  }
}

export function decodeRouteCode(code, nameOf) {
  if (!ROUTE_CODE_RE.test(String(code ?? ""))) return null;
  const bytes = fromBase64Url(code);
  if (!bytes) return null;
  try {
    const r = reader(bytes);
    if (r.u8() !== CODE_VERSION) return null;
    const flags = r.u8();
    const out = {};
    const from = nameAt(nameOf, r.u16());
    const to = nameAt(nameOf, r.u16());
    if (from) out.from = from;
    if (to) out.to = to;
    if (flags & R.size) {
      const v = ROUTE_SIZES[r.u8()];
      if (!v) return null;
      out.size = v;
    }
    if (flags & R.minh) {
      const v = ROUTE_HOURS[r.u8()];
      if (!v) return null;
      out.minh = v;
    }
    if (flags & R.avoid) {
      const avoid = readList(r, nameOf);
      if (avoid) out.avoid = avoid;
    }
    if (flags & R.prefer) out.prefer = "safer";
    if (!r.done()) return null;
    return out;
  } catch {
    return null;
  }
}

// ── Forum ─────────────────────────────────────────────────────────────────
// [ver][flags][cat 16]? [topic 16]? [post 16]? [page u16]?
// A forum ID is a UUID, so each is written as its 16 raw bytes: a post link
// drops from ~120 characters to 71, a topic or board link to 49. Nothing
// is stored — the code is the IDs themselves.

const F = { cat: 1, topic: 2, post: 4, page: 8 };
export const FORUM_KEYS = new Set(["cat", "topic", "post", "page"]);
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function writeUuid(w, id) {
  const s = String(id ?? "");
  if (!UUID_SHAPE.test(s)) throw new Error("not a uuid");
  const hex = s.replace(/-/g, "");
  for (let i = 0; i < 32; i += 2) w.u8(parseInt(hex.slice(i, i + 2), 16));
}

function readUuid(r) {
  const hex = Array.from(r.bytes(16), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The Forum's URL params → a code, or null when they can't be packed exactly
 * (a search, the Latest view, a member profile, a malformed ID). A board
 * (`cat`) or a topic, optionally with a post and its page; page 0 is the
 * default and is left out.
 */
export function encodeForumParams(params) {
  try {
    const p = params ?? {};
    for (const k of Object.keys(p)) if (p[k] != null && p[k] !== "" && !FORUM_KEYS.has(k)) return null;
    const has = (k) => p[k] != null && p[k] !== "";
    if (has("topic") === has("cat")) return null; // exactly one of a board or a topic
    if ((has("post") || has("page")) && !has("topic")) return null;
    let page = 0;
    if (has("page")) {
      page = Number(p.page);
      if (!Number.isInteger(page) || page < 0 || page > 0xffff) return null;
    }
    let flags = 0;
    if (has("cat")) flags |= F.cat;
    if (has("topic")) flags |= F.topic;
    if (has("post")) flags |= F.post;
    if (page > 0) flags |= F.page;
    const w = writer();
    w.u8(CODE_VERSION);
    w.u8(flags);
    if (flags & F.cat) writeUuid(w, p.cat);
    if (flags & F.topic) writeUuid(w, p.topic);
    if (flags & F.post) writeUuid(w, p.post);
    if (flags & F.page) w.u16(page);
    return toBase64Url(w.bytes);
  } catch {
    return null;
  }
}

/** A forum code → the Forum's URL params, or null for one that doesn't read cleanly. */
export function decodeForumCode(code) {
  if (!ROUTE_CODE_RE.test(String(code ?? ""))) return null;
  const bytes = fromBase64Url(code);
  if (!bytes) return null;
  try {
    const r = reader(bytes);
    if (r.u8() !== CODE_VERSION) return null;
    const flags = r.u8();
    if (flags & ~(F.cat | F.topic | F.post | F.page)) return null;
    if (!(flags & F.cat) === !(flags & F.topic)) return null;
    if (flags & (F.post | F.page) && !(flags & F.topic)) return null;
    const out = {};
    if (flags & F.cat) out.cat = readUuid(r);
    if (flags & F.topic) out.topic = readUuid(r);
    if (flags & F.post) out.post = readUuid(r);
    if (flags & F.page) out.page = String(r.u16());
    if (!r.done()) return null;
    return out;
  } catch {
    return null;
  }
}

/** A packed page's code → its params, or null. */
export function decodePageCode(page, code, nameOf) {
  if (page === "jump") return decodeJumpCode(code, nameOf);
  if (page === "route") return decodeRouteCode(code, nameOf);
  if (page === "forum") return decodeForumCode(code);
  return null;
}

// ── Generic page links ────────────────────────────────────────────────────

// ?tab= value → the path name a short link uses for it. Only tabs that
// functions/_shortlinks.js's PAGE_PATHS answers (shareLink.test.js holds
// them together); Doctrines goes by its bar name.
export const TAB_PATHS = {
  home: "home",
  appraise: "appraise",
  lp: "lp",
  build: "build",
  industry: "industry",
  inventory: "doctrines",
  fleets: "fleets",
  srp: "srp",
  pvp: "pvp",
  hunter: "hunter",
  killboard: "killboard",
  warzone: "warzone",
  map: "map",
  thera: "thera",
  pochven: "pochven",
  jump: "jump",
  route: "route",
  finances: "finances",
  forum: "forum",
  profile: "profile",
  admin: "admin",
  about: "about",
};

/**
 * A query string as the URL text it travels as, with `:` and `,` left
 * readable — they are legal in a query, and the Jump Planner's lists are
 * `:`-separated (each `%3A` is three characters for one).
 */
export function compactQuery(params) {
  return new URLSearchParams(params).toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",");
}

/**
 * Pure. The shortest link to the page at `href`: `<origin>/<page>?<rest>`
 * for a tab with a short path, else `href` itself with its query compacted.
 * A bare URL (the landing page) and a shared appraisal (`/?a=`) stay as they
 * are — they are already as short as they get.
 */
export function shortPageLink(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  const params = new URLSearchParams(url.search);
  const tab = params.get("tab");
  const path = tab ? TAB_PATHS[tab] : null;
  if (!path || url.pathname !== "/") {
    const qs = compactQuery(params);
    return `${url.origin}${url.pathname}${qs ? `?${qs}` : ""}`;
  }
  params.delete("tab");
  const qs = compactQuery(params);
  return `${url.origin}/${path}${qs ? `?${qs}` : ""}`;
}

export const PAGE_CODE_KEYS = { jump: JUMP_KEYS, route: ROUTE_KEYS, forum: FORUM_KEYS };
const ENCODERS = { jump: encodeJumpParams, route: encodeRouteParams, forum: encodeForumParams };
// Pages whose code needs no system lookup — they pack on any page load.
const SELF_CONTAINED = new Set(["forum"]);

/**
 * Pure. A page's link, packed when the page's state can be said as a code:
 * `<origin>/<page>/<code>`, keeping any params the code doesn't cover (App's
 * `sub`, say) after it. Otherwise shortPageLink. `idOf(name)` → system ID or
 * null — the planner's own universe, which is why only a mounted planner
 * can pack. The Forum's code is its own IDs, so it packs without one.
 */
export function shareLinkFor(href, idOf = null) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  const params = new URLSearchParams(url.search);
  const page = params.get("tab");
  const keys = PAGE_CODE_KEYS[page];
  if ((!idOf && !SELF_CONTAINED.has(page)) || !keys || url.pathname !== "/") return shortPageLink(href);
  const mine = {};
  const rest = new URLSearchParams();
  for (const [k, v] of params) {
    if (k === "tab") continue;
    if (keys.has(k)) mine[k] = v;
    else rest.append(k, v);
  }
  const code = ENCODERS[page](mine, idOf);
  if (!code) return shortPageLink(href);
  const qs = compactQuery(rest);
  return `${url.origin}/${page}/${code}${qs ? `?${qs}` : ""}`;
}

// ── The open planner's system lookup ──────────────────────────────────────
// A planner registers its name → ID lookup while it is mounted; the header's
// Copy link uses it at click time.

let lookup = null;

/** Register the open page's `idOf`; returns the unregister function. */
export function registerShareLookup(idOf) {
  lookup = idOf;
  return () => {
    if (lookup === idOf) lookup = null;
  };
}

/** The link the header's Copy link copies for the page now open. */
export function currentShareLink() {
  if (typeof window === "undefined") return "";
  return shareLinkFor(window.location.href, lookup);
}
