import { describe, it, expect } from "vitest";
import {
  encodeJumpParams, decodeJumpCode, encodeRouteParams, decodeRouteCode, toBase64Url, fromBase64Url,
  shortPageLink, shareLinkFor, compactQuery, TAB_PATHS, ROUTE_SIZES, ROUTE_HOURS, systemSlot, slotSystem, JUMP_KEYS, ROUTE_KEYS,
  encodeForumParams, decodeForumCode, FORUM_KEYS,
} from "./shareLink.js";
import * as U from "./jumpUniverse.js";
import { buildUniverse, systemIdOf } from "../components/jumpRoute.js";
import { SIZE_CHOICES, HOURS_CHOICES } from "../components/gateRoute.js";
import { SYSTEMS as SERVER_SYSTEMS } from "../../functions/api/pvp/_systems.js";
import { PAGE_PATHS, packedPageParams, pageLinkTarget } from "../../functions/_shortlinks.js";

const u = buildUniverse(U);
const idOf = systemIdOf(u);
const nameOf = (id) => SERVER_SYSTEMS[id]?.[0] ?? null;

// The link from the thread that asked for this (2026-11-23).
const LONG = "https://your-site.example/?tab=jump&avoid=Ahbazon%3AUedama%3AIgnoitton%3ATama%3ACarrou%3AOlettiers%3ACrielere&mid=any&rt=1&from=Huola&ship=Rhea&sk=544&to=Jita";
const paramsOf = (href) => Object.fromEntries([...new URL(href).searchParams].filter(([k]) => k !== "tab"));

describe("base64url", () => {
  it("round-trips every length", () => {
    for (let n = 0; n < 12; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97 + 13) & 255);
      expect([...fromBase64Url(toBase64Url(bytes))]).toEqual([...bytes]);
    }
  });
  it("refuses characters outside the alphabet", () => {
    expect(fromBase64Url("ab+c")).toBeNull();
    expect(fromBase64Url("ab=c")).toBeNull();
  });
});

describe("Jump Planner codes", () => {
  it("packs the example link to a fraction of its length and reads it back exactly", () => {
    const p = paramsOf(LONG);
    const code = encodeJumpParams(p, idOf);
    expect(code).toBeTruthy();
    const link = shareLinkFor(LONG, idOf);
    expect(link).toBe(`https://your-site.example/jump/${code}`);
    expect(link.length).toBeLessThan(70);
    expect(LONG.length).toBeGreaterThan(150);
    expect(decodeJumpCode(code, nameOf)).toEqual(p);
  });

  it("packs Zarzakh and the newer systems numbered after it", () => {
    const p = { from: "Zarzakh", to: "Ichorah", via: "Tiberis", rt: "1" };
    expect(decodeJumpCode(encodeJumpParams(p, idOf), nameOf)).toEqual(p);
    expect(systemSlot(30200000)).toBeNull();
  });

  it("carries every field the planner writes", () => {
    const p = {
      from: "Huola", to: "New_Caldari", via: "Amamake:Ennur", avoid: "Ahbazon", ship: "Anshar",
      sk: "450", mid: "any", rt: "1", stay: "45", land: "Perimeter", landb: "Sobaseki",
    };
    expect(decodeJumpCode(encodeJumpParams(p, idOf), nameOf)).toEqual(p);
  });

  it("keeps a link with no avoid list free of one (the viewer's own list applies)", () => {
    const back = decodeJumpCode(encodeJumpParams({ from: "Huola", to: "Jita", sk: "544" }, idOf), nameOf);
    expect(back).toEqual({ from: "Huola", to: "Jita", sk: "544" });
    expect("avoid" in back).toBe(false);
  });

  it("won't pack what it can't say exactly — the page falls back to the readable link", () => {
    expect(encodeJumpParams({ from: "Huola", to: "Nowhere" }, idOf)).toBeNull();
    expect(encodeJumpParams({ from: "Huola" }, idOf)).toBeNull();
    expect(encodeJumpParams({ from: "Huola", to: "Jita", rt: "2" }, idOf)).toBeNull();
    expect(encodeJumpParams({ from: "Huola", to: "Jita", sk: "55" }, idOf)).toBeNull();
    expect(encodeJumpParams({ from: "Huola", to: "Jita", stay: "1.5" }, idOf)).toBeNull();
    expect(encodeJumpParams({ from: "Huola", to: "Jita", other: "x" }, idOf)).toBeNull();
    expect(shareLinkFor("https://your-site.example/?tab=jump&from=Huola&to=Nowhere", idOf)).toBe("https://your-site.example/jump?from=Huola&to=Nowhere");
  });

  it("reads nothing from a malformed or truncated code", () => {
    const code = encodeJumpParams(paramsOf(LONG), idOf);
    expect(decodeJumpCode(code.slice(0, -3), nameOf)).toBeNull();
    expect(decodeJumpCode(`${code}AA`, nameOf)).toBeNull();
    expect(decodeJumpCode("not a code", nameOf)).toBeNull();
    expect(decodeJumpCode("", nameOf)).toBeNull();
    expect(decodeJumpCode(toBase64Url([2, 0, 0, 1, 0, 2, 0]), nameOf)).toBeNull(); // unknown version
  });

  it("drops a system the map doesn't know rather than failing the link", () => {
    const code = encodeJumpParams({ from: "Huola", to: "Jita", avoid: "Ahbazon:Tama" }, idOf);
    const ahbazon = idOf("Ahbazon");
    const back = decodeJumpCode(code, (id) => (id === ahbazon ? null : nameOf(id)));
    expect(back.avoid).toBe("Tama");
  });
});

describe("Route Planner codes", () => {
  it("round-trips every field", () => {
    const p = { from: "Huola", to: "Jita", size: "xlarge", minh: "0.5", prefer: "safer", avoid: "Ahbazon:Uedama" };
    expect(decodeRouteCode(encodeRouteParams(p, idOf), nameOf)).toEqual(p);
    expect(decodeRouteCode(encodeRouteParams({ from: "Huola", to: "Jita" }, idOf), nameOf)).toEqual({ from: "Huola", to: "Jita" });
  });
  it("refuses a value off the page's lists", () => {
    expect(encodeRouteParams({ from: "Huola", to: "Jita", size: "huge" }, idOf)).toBeNull();
    expect(encodeRouteParams({ from: "Huola", to: "Jita", minh: "3" }, idOf)).toBeNull();
  });
  it("mirrors gateRoute.js's choices, in order (an index is in every shared code)", () => {
    expect(SIZE_CHOICES.map((s) => s.value)).toEqual(ROUTE_SIZES);
    expect(HOURS_CHOICES.map(String)).toEqual(ROUTE_HOURS);
  });
});

describe("the map behind the codes", () => {
  it("every planner system fits two bytes and is known to the server", () => {
    for (const id of u.ids) {
      const slot = systemSlot(id);
      expect(slot).not.toBeNull();
      expect(slotSystem(slot)).toBe(id);
      expect(SERVER_SYSTEMS[id]?.[0]).toBe(u.name[u.index.get(id)]);
    }
  });
});

describe("generic page links", () => {
  it("swaps ?tab= for the page's path", () => {
    expect(shortPageLink("https://your-site.example/?tab=killboard&km=139979137")).toBe("https://your-site.example/killboard?km=139979137");
    expect(shortPageLink("https://your-site.example/?tab=warzone&wz=amarr-minmatar&wsys=Auga")).toBe("https://your-site.example/warzone?wz=amarr-minmatar&wsys=Auga");
    expect(shortPageLink("https://your-site.example/?tab=lp&corp=1000436")).toBe("https://your-site.example/lp?corp=1000436");
    expect(shortPageLink("https://your-site.example/?tab=inventory")).toBe("https://your-site.example/doctrines");
  });
  it("leaves the landing page and a shared appraisal alone", () => {
    expect(shortPageLink("https://your-site.example/")).toBe("https://your-site.example/");
    expect(shortPageLink("https://your-site.example/?a=k7mx2q")).toBe("https://your-site.example/?a=k7mx2q");
  });
  it("keeps a tab with no short path on the query, compacted", () => {
    expect(shortPageLink("https://your-site.example/?tab=desk&x=a%3Ab")).toBe("https://your-site.example/?tab=desk&x=a:b");
  });
  it("without a planner's lookup, a route stays readable", () => {
    expect(shareLinkFor(LONG, null)).toBe(
      "https://your-site.example/jump?avoid=Ahbazon:Uedama:Ignoitton:Tama:Carrou:Olettiers:Crielere&mid=any&rt=1&from=Huola&ship=Rhea&sk=544&to=Jita",
    );
  });
  it("keeps params a code doesn't cover after it", () => {
    const link = shareLinkFor("https://your-site.example/?tab=route&from=Huola&to=Jita&sub=x", idOf);
    expect(link).toMatch(/^https:\/\/your-site\.example\/route\/[A-Za-z0-9_-]+\?sub=x$/);
  });
  it("names only paths the server answers, each for its own tab", () => {
    for (const [tab, path] of Object.entries(TAB_PATHS)) expect(PAGE_PATHS[path]).toBe(tab);
  });
  it("covers exactly the keys each planner writes", () => {
    expect([...JUMP_KEYS].sort()).toEqual(["avoid", "from", "land", "landb", "mid", "rt", "ship", "sk", "stay", "to", "via"]);
    expect([...ROUTE_KEYS].sort()).toEqual(["avoid", "from", "minh", "prefer", "size", "to"]);
  });
  it("leaves : and , readable", () => {
    expect(compactQuery({ a: "x:y,z", b: "a b" })).toBe("a=x:y,z&b=a+b");
  });
});

describe("Forum codes", () => {
  // The post link from the thread that asked for this (2026-11-26).
  const TOPIC = "65589316-fa2f-4b0c-8f22-39a6d26083c4";
  const POST = "8e6f17aa-e802-4e4e-b2c4-4796dad30745";
  const FORUM_LONG = `https://your-site.example/?tab=forum&topic=${TOPIC}&page=0&post=${POST}`;

  it("packs a 128-character post link into 78", () => {
    const link = shareLinkFor(FORUM_LONG);
    expect(link).toMatch(/^https:\/\/your-site\.example\/forum\/[A-Za-z0-9_-]+$/);
    expect(link.length).toBeLessThanOrEqual(78);
    expect(FORUM_LONG.length).toBe(128);
  });
  it("packs without a planner's lookup (the code is the IDs)", () => {
    expect(shareLinkFor(`https://your-site.example/?tab=forum&topic=${TOPIC}`, null)).toMatch(/^https:\/\/your-site\.example\/forum\/[A-Za-z0-9_-]{24}$/);
  });
  it("round-trips a topic, a post, a page and a board", () => {
    for (const p of [{ topic: TOPIC }, { topic: TOPIC, post: POST }, { topic: TOPIC, post: POST, page: "3" }, { cat: POST }]) {
      expect(decodeForumCode(encodeForumParams(p))).toEqual(p);
    }
  });
  it("leaves out page 0 and reads IDs back lowercase", () => {
    expect(decodeForumCode(encodeForumParams({ topic: TOPIC, page: "0" }))).toEqual({ topic: TOPIC });
    expect(decodeForumCode(encodeForumParams({ topic: TOPIC.toUpperCase() }))).toEqual({ topic: TOPIC });
  });
  it("refuses what it can't say exactly", () => {
    expect(encodeForumParams({ topic: "not-a-uuid" })).toBeNull();
    expect(encodeForumParams({ q: "fits" })).toBeNull();
    expect(encodeForumParams({ view: "latest" })).toBeNull();
    expect(encodeForumParams({ member: "123" })).toBeNull();
    expect(encodeForumParams({ post: POST })).toBeNull();
    expect(encodeForumParams({ cat: TOPIC, topic: TOPIC })).toBeNull();
    expect(encodeForumParams({ topic: TOPIC, page: "-1" })).toBeNull();
    expect(shareLinkFor("https://your-site.example/?tab=forum&view=latest")).toBe("https://your-site.example/forum?view=latest");
  });
  it("rejects a mangled code", () => {
    const code = encodeForumParams({ topic: TOPIC, post: POST });
    expect(decodeForumCode(code.slice(0, -2))).toBeNull();
    expect(decodeForumCode(code + "AA")).toBeNull();
    expect(decodeForumCode(encodeJumpParams({ from: "Jita", to: "Amarr" }, idOf))).toBeNull();
  });
  it("the server sends a packed link back to the classic URL", () => {
    const link = shareLinkFor(FORUM_LONG);
    const url = new URL(link);
    const target = pageLinkTarget(url, "forum", packedPageParams(url.pathname, "forum"));
    expect(paramsOf(target)).toEqual({ topic: TOPIC, post: POST });
    expect(new URL(target).searchParams.get("tab")).toBe("forum");
  });
  it("covers exactly the keys the forum packs", () => {
    expect([...FORUM_KEYS].sort()).toEqual(["cat", "page", "post", "topic"]);
  });
});
