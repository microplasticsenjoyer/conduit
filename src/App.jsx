import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { lazyTab } from "./lib/lazyTab.js";
import Header from "./components/Header.jsx";
import PasteInput from "./components/PasteInput.jsx";
import ResultsTable from "./components/ResultsTable.jsx";
import Summary from "./components/Summary.jsx";
import ShareBar from "./components/ShareBar.jsx";
import Tabs from "./components/Tabs.jsx";
import PageHeader, { PageActionsContext, headerMeta, hasShareLink, copyShareLink } from "./components/PageHeader.jsx";
import BottomNav from "./components/BottomNav.jsx";
import NavLayoutToggle from "./components/NavLayoutToggle.jsx";
import StationPicker, { readStoredStationId } from "./components/StationPicker.jsx";
import AppraisalHistory from "./components/AppraisalHistory.jsx";
import AuthGate from "./components/AuthGate.jsx";
import Toast from "./components/Toast.jsx";
import SkeletonRows from "./components/SkeletonRows.jsx";
import LoadingScreen from "./components/LoadingScreen.jsx";
import { addHistoryEntry } from "./lib/history.js";
import { showToast } from "./lib/toast.js";
import { useEveAuth } from "./lib/eveAuth.js";
import { useDiscordLink } from "./lib/discordLink.js";
import { useIsAdmin } from "./lib/admin.js";
import { useGuestAccess } from "./lib/guestAccess.js";
import { guestTabsFor, filterTabOptions } from "./lib/guestFeatures.js";
import { TAB_OPTIONS, tabValues, optionsForLayout, barValue, groupOf, innerPageValues, paletteEntries } from "./lib/navMenus.js";
import { useNavLayout } from "./lib/useNavLayout.js";
import { useSyncedPrefs } from "./lib/userPrefs.js";
import { pushRecent, readRecent, writeRecent, isRecentable } from "./lib/recentPages.js";
import { writeUrlParams, readUrlParam } from "./lib/urlParams.js";
import { hasAbyssalLinks } from "./components/abyssalLogic.js";
import { tabFromParams, initialTab, appraiseUrl as appraiseUrlFor, resolveTabRequest } from "./lib/landing.js";
import { installPerfProbe, setPerfAuth, markTabOpen, markTabReady, markPageOpen, markPageRendered, recordLayout } from "./lib/perf.js";
import { installApiCache, invalidateApiCache } from "./lib/apiCache.js";
import styles from "./App.module.css";

// Home's "Jump back in" syncs to the server at most this often (0.161.0).
const RECENT_SYNC_MS = 60_000;

// Installed at import time, before any component can fetch, so the wrapper is
// in place for the very first API call of a session. See lib/perf.js for what
// it collects (route, duration, ok/failed — never parameters or bodies) and why
// it is a fetch wrapper rather than an edit to twenty components.
installPerfProbe();
// After the probe on purpose: the cache wraps the probe, so a cache hit never
// reaches it and Admin → Health only ever times real network calls.
installApiCache();

// ── Code-split tabs ──────────────────────────────────────────────────────────
// Every tab except the default appraise flow loads on demand, so the initial
// bundle is just the shell + appraiser (react-markdown, the changelog text,
// charts etc. live in their tabs' chunks). lazyTab wraps React.lazy with a
// one-shot reload: a failed dynamic import in production almost always means a
// deploy rotated the hashed chunk names under an open session, and one reload
// picks up the new manifest. The timestamp guard stops a reload loop when a
// chunk is genuinely broken (that error then surfaces via ErrorBoundary).
// (lazyTab lives in lib/lazyTab.js — Hunt lazy-loads its two inner tabs with it too.)

const LpStore = lazyTab(() => import("./components/LpStore.jsx"));
const Inventory = lazyTab(() => import("./components/Inventory.jsx"));
const FleetComp = lazyTab(() => import("./components/FleetComp.jsx"));
const SrpTab = lazyTab(() => import("./components/SrpTab.jsx"));
// Hunt (0.142.0): the Hunter (Ratters) and PvP Discovery (Fights) as inner
// tabs of one page. The shell lazy-loads each of the two itself, so each stays
// its own chunk.
const Hunt = lazyTab(() => import("./components/Hunt.jsx"));
const BuildCalculator = lazyTab(() => import("./components/BuildCalculator.jsx"));
const Killboard = lazyTab(() => import("./components/Killboard.jsx"));
const Warzone = lazyTab(() => import("./components/Warzone.jsx"));
const UniverseMap = lazyTab(() => import("./components/UniverseMap.jsx"));
// Routes (0.151.0): the Route Planner, Jump Planner and Thera as inner tabs
// of one page; the shell lazy-loads each.
const Routes = lazyTab(() => import("./components/Routes.jsx"));
const AllianceFinances = lazyTab(() => import("./components/AllianceFinances.jsx"));
const Forum = lazyTab(() => import("./components/Forum.jsx"));
const Industry = lazyTab(() => import("./components/Industry.jsx"));
const Profile = lazyTab(() => import("./components/Profile.jsx"));
const Admin = lazyTab(() => import("./components/Admin.jsx"));
const About = lazyTab(() => import("./components/About.jsx"));
const Home = lazyTab(() => import("./components/Home.jsx"));
// Appraise's "Abyssal modules" view (MutaMarket pricing) — only when opened.
const AbyssalAppraise = lazyTab(() => import("./components/AbyssalAppraise.jsx"));
// Under an appraisal whose paste links abyssal modules from EVE chat.
const AbyssalInPaste = lazyTab(() => import("./components/AbyssalInPaste.jsx"));
// Ctrl/⌘+K palette — loaded on first open, not with the shell.
// lazyTab, not bare lazy: after a deploy its chunk name is gone too, and a
// failed import here took the whole app down to the error screen on Ctrl+K.
const CommandPalette = lazyTab(() => import("./components/CommandPalette.jsx"));
// Cross-hub price comparison only matters after a paste has been appraised, so
// keep it out of the entry bundle (it fans /api/compare out to every hub).
const MultiStationCompare = lazyTab(() => import("./components/MultiStationCompare.jsx"));

const DEFAULT_STATION = 60003760;

// Profile and Admin live in the Header's character-chip dropdown, not on the
// tab bar. Their tab values are still valid (URLs like ?tab=profile keep
// working) so the dropdown just calls handleTabChange like any other nav.
// The bar itself — five menus, Trade / Fleet / PvP / Navigation / Corp — is
// TAB_OPTIONS in lib/navMenus.js, where it is tested.

// Derived from the bar rather than hand-maintained beside it: keeping two lists
// in sync is exactly the kind of thing that gets missed, and the symptom — a
// `?tab=` that silently falls back to the landing page — looks like a broken
// link rather than a missing registration. `appraise` and `home` are the two
// landing pages and handled separately (lib/landing.js); the last three live
// in the header's character-chip dropdown and the footer.
const VALID_TABS = [
  ...tabValues(TAB_OPTIONS).filter((v) => v !== "appraise"),
  // Pages inside a bar entry (PvP Discovery inside Hunt): real `?tab=` values
  // the bar doesn't list on its own.
  ...innerPageValues(),
  "profile", "admin", "about",
];

// What a URL with no `?tab=` opens — Home for a corp member — is decided in
// lib/landing.js (tabFromParams / initialTab), where it is tested.

// Every page opens with App's PageHeader (0.161.0) — its name, description
// and page controls — except Home, which opens straight on its Announcements
// (leadership's call). See PageHeader.jsx.
const NO_PAGE_HEADER = new Set(["home"]);

// Data-heavy tabs get the wider main column (see .mainWide in App.module.css).
const WIDE_TABS = new Set(["home", "lp", "build", "inventory", "fleets", "industry", "srp", "pvp", "hunter", "killboard", "warzone", "map", "route", "thera", "jump", "pochven", "finances", "forum", "admin", "profile"]);
const VALID_SUBS = ["trustfund", "income", "projects"];
const VALID_INV_SUBS = ["doctrines", "status", "sales"];
const VALID_ADMIN_SUBS = ["members", "roles", "admins", "guests", "intel", "outflow", "health", "usage", "audit"];

// Tabs a paying non-corp guest may use are the BASE set (lib/guestFeatures.js's
// GUEST_BASE_TABS) plus whatever add-ons leadership ticked on their grant —
// computed per guest inside App from `guest.features`, since it is no longer
// one list for everyone. Guests see that subset on the tab bar and are clamped
// to it; the rest are corp-internal.

// Browser-tab titles for client-side navigation — mirrors functions/_meta.js
// STATIC_META. The worker injects the right title for the entry URL; this keeps
// it current as the user moves between tabs without a document request.
const TAB_TITLES = {
  lp: "LP Store",
  build: "Build Calculator",
  srp: "SRP",
  pvp: "Hunt: Fights",
  hunter: "Hunt: Ratters",
  killboard: "Killboard",
  warzone: "Warzone",
  map: "Map",
  route: "Routes: Route Planner",
  thera: "Routes: Thera",
  pochven: "Routes: Pochven",
  jump: "Routes: Jump Planner",
  inventory: "Doctrines",
  fleets: "Fleet Comp",
  industry: "Industry",
  finances: "Alliance Finances",
  forum: "Forum",
  profile: "Profile",
  admin: "Admin",
  about: "About",
};

const APPRAISE_PREFIX = "conduit:appraise:";
function readAppraiseFee(key, fallback) {
  try {
    const v = parseFloat(localStorage.getItem(APPRAISE_PREFIX + key) ?? "");
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  } catch { return fallback; }
}

export default function App() {
  const auth = useEveAuth();
  const prefsSync = useSyncedPrefs(auth);
  const discord = useDiscordLink(auth);
  const admin = useIsAdmin(auth);
  const guest = useGuestAccess(auth);
  // This guest's tabs: the base set plus their hand-picked add-ons. Keyed on
  // the joined list so a fresh-but-equal array never re-derives it.
  const guestFeatureKey = (guest.features ?? []).join(",");
  const guestTabs = useMemo(() => guestTabsFor(guest.features), [guestFeatureKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const guestTabOptions = useMemo(() => filterTabOptions(TAB_OPTIONS, guestTabs), [guestTabs]);
  // The bar's layout: the five menus, or the classic tabs chosen in the footer.
  // Only the bar follows it — the palette, VALID_TABS and guest gating all read
  // TAB_OPTIONS, which lists the same pages.
  const nav = useNavLayout();
  const barOptions = useMemo(() => optionsForLayout(nav.layout), [nav.layout]);
  const guestBarOptions = useMemo(() => filterTabOptions(barOptions, guestTabs), [barOptions, guestTabs]);

  // The timing probe buffers from the first API call but can only ship once
  // there's a token to authenticate the beacon with. Handing it the same
  // single-flight getAccessToken every other caller uses means a flush can
  // never trigger a competing refresh.
  useEffect(() => {
    if (auth.isAuthReady && auth.eveAuth) setPerfAuth(auth.getAccessToken);
  }, [auth.isAuthReady, auth.eveAuth, auth.getAccessToken]);

  // A cached response belongs to the character who fetched it. Log out, or
  // log in as someone else, and the memo cache must start empty.
  useEffect(() => { invalidateApiCache(); }, [auth.eveAuth?.characterId]);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Remember the last paste so an error banner can offer a one-click retry.
  const [lastAppraise, setLastAppraise] = useState(null);
  const [loadingShared, setLoadingShared] = useState(false);
  // Appraise's inner view: the item appraiser, or `?view=abyssal` for rolled
  // modules. Re-read from the URL whenever Appraise is (re)entered, so Back
  // and a pasted link land on the right one.
  const [appraiseView, setAppraiseView] = useState(() => (readUrlParam("view") === "abyssal" ? "abyssal" : "items"));
  const [abyssalPrefill, setAbyssalPrefill] = useState("");
  // Results opened from a share link: their paste is someone else's, so the
  // abyssal panel waits for a click instead of calling MutaMarket on open.
  const [resultsShared, setResultsShared] = useState(false);
  function openAbyssal(prefill = "") {
    setAbyssalPrefill(prefill);
    setAppraiseView("abyssal");
    writeUrlParams({ view: "abyssal", mode: null, rollType: null, item: null, a: null });
  }
  const [stationId, setStationId] = useState(() => readStoredStationId(DEFAULT_STATION));
  // Bumped to re-render AppraisalHistory after we record a new entry.
  const [historyVersion, setHistoryVersion] = useState(0);
  // Command palette (Ctrl/⌘+K). `tabNonce` keys the tab subtree so a palette
  // deep-link into the tab that's already open (a second system on the PvP
  // tab, say) remounts it and it re-reads its state from the URL.
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The page header's controls slot, which <PageActions> portals into.
  const [pageActionsHost, setPageActionsHost] = useState(null);
  const [tabNonce, setTabNonce] = useState(0);
  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [tab, setTab] = useState(() => {
    // The Discord OAuth callback surfaces Profile (useDiscordLink then cleans
    // the URL); a plain SSO login starts on the landing page — see initialTab.
    const first = initialTab(window.location, VALID_TABS);
    // The landing page is timed from the navigation itself (0.164.0).
    markPageOpen(first, 0);
    return first;
  });
  // True when this page load was the SSO callback: once the member is known,
  // the leftover ?tab=inventory is cleaned off the landing page's URL.
  const ssoLanding = useRef(new URLSearchParams(window.location.search).get("sso") === "callback");
  const [appraiseFees, setAppraiseFees] = useState(() => ({
    salesTax: readAppraiseFee("salesTax", 4.5),
    brokerFee: readAppraiseFee("brokerFee", 2.5),
  }));
  const [financesSub, setFinancesSub] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("tab") ?? params.get("returnTab");
    const explicit = params.get("sub");
    if (explicit && VALID_SUBS.includes(explicit)) return explicit;
    // Legacy URL hooks: ?tab=fund -> trustfund, ?tab=projects -> projects.
    if (t === "fund") return "trustfund";
    if (t === "projects") return "projects";
    return "income";
  });
  const [inventorySub, setInventorySub] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if ((params.get("tab") ?? params.get("returnTab")) !== "inventory") return "doctrines";
    const s = params.get("sub");
    return VALID_INV_SUBS.includes(s) ? s : "doctrines";
  });
  const [adminSub, setAdminSub] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if ((params.get("tab") ?? params.get("returnTab")) !== "admin") return "members";
    const s = params.get("sub");
    return VALID_ADMIN_SUBS.includes(s) ? s : "members";
  });

  function handleFinancesSubChange(next) {
    setFinancesSub(next);
    if (tab === "finances") {
      const url = next === "income" ? `?tab=finances` : `?tab=finances&sub=${next}`;
      window.history.replaceState({}, "", url);
    }
  }

  // Unlike the other sub-tab handlers, this one MERGES rather than rebuilding
  // the query string. The Doctrines tab writes its own in-tab params (&doc=,
  // &fit=, &q=, &st=, &sort=, &dir=, &months=), so a rebuild here would race
  // its effect and drop them depending on which write landed last. Inventory
  // clears the params belonging to the sub-tab you left, so switching still
  // sheds stale filters — it just does it in one place instead of two.
  function handleInventorySubChange(next) {
    setInventorySub(next);
    if (tab === "inventory") {
      writeUrlParams({ tab: "inventory", sub: next === "doctrines" ? null : next });
    }
  }

  function handleAdminSubChange(next) {
    setAdminSub(next);
    if (tab === "admin") {
      const url = next === "members" ? `?tab=admin` : `?tab=admin&sub=${next}`;
      window.history.replaceState({}, "", url);
    }
  }

  // Share links need a login (0.159.0): the appraisal endpoints are corp+guest.
  const getAccessToken = auth.getAccessToken;
  const loadShared = useCallback(async (slug) => {
    setAppraiseView("items"); // a shared appraisal is always the item view
    setResultsShared(true);
    setLoadingShared(true);
    setError(null);
    try {
      const token = await getAccessToken();
      if (!token) throw new Error("Log in again to open this appraisal.");
      const res = await fetch(`/api/appraisal/${encodeURIComponent(slug)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Not found");
      setResults({ ...data, slug });
      // Record locally so corp mates can find this appraisal in their history
      // even if they only ever opened a shared link.
      addHistoryEntry({
        slug,
        totalBuy: data.totalBuy,
        totalSell: data.totalSell,
        itemCount: data.items?.length ?? data.itemCount ?? 0,
        stationId: data.stationId ?? null,
        createdAt: data.createdAt,
      });
      setHistoryVersion((v) => v + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingShared(false);
    }
  }, [getAccessToken]);

  // On load, check if URL has a slug (e.g. /?a=x7k2p). Waits for the session,
  // since the share link is read with the member's token; once per page load.
  const sharedSlugLoaded = useRef(false);
  const signedIn = Boolean(auth.eveAuth);
  useEffect(() => {
    if (sharedSlugLoaded.current || !auth.isAuthReady || !signedIn) return;
    const slug = new URLSearchParams(window.location.search).get("a");
    if (!slug) return;
    sharedSlugLoaded.current = true;
    loadShared(slug);
  }, [auth.isAuthReady, signedIn, loadShared]);

  // Keep the browser-tab title in sync with the open tab (deep links get the
  // same line server-side from functions/_meta.js).
  useEffect(() => {
    const line = TAB_TITLES[tab];
    document.title = line ? `${line} · Conduit` : "Conduit — Corp Tools";
  }, [tab]);

  // Home's "Jump back in" (0.161.0): remember each page a member opens, here
  // at once and on the server (per character) at most once a minute — a burst
  // of tab switches is one write. Nothing goes up until the login's prefs have
  // been read (hydration replaces this browser's list with the character's, and
  // this effect then re-runs to put the open page back in front), and a write
  // still waiting on the minute is sent right away when the tab is hidden or
  // closed.
  const pushPrefsRef = useRef(prefsSync.pushPrefs);
  pushPrefsRef.current = prefsSync.pushPrefs;
  const recentPush = useRef({ at: 0, timer: null });
  const prefsRead = prefsSync.hydrated || prefsSync.error != null;
  useEffect(() => {
    if (!auth.isCorpMember || !isRecentable(tab)) return;
    writeRecent(pushRecent(readRecent(), tab));
    if (!prefsRead) return;
    const r = recentPush.current;
    if (r.timer) clearTimeout(r.timer);
    const wait = Math.max(0, r.at + RECENT_SYNC_MS - Date.now());
    r.timer = setTimeout(() => {
      r.timer = null;
      r.at = Date.now();
      pushPrefsRef.current?.({ recentPages: readRecent() });
    }, wait);
  }, [tab, auth.isCorpMember, prefsRead]);
  useEffect(() => {
    const r = recentPush.current;
    const flushNow = () => {
      if (!r.timer) return;
      clearTimeout(r.timer);
      r.timer = null;
      r.at = Date.now();
      pushPrefsRef.current?.({ recentPages: readRecent() }, { now: true });
    };
    const onHide = () => { if (document.visibilityState === "hidden") flushNow(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushNow);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushNow);
      if (r.timer) clearTimeout(r.timer);
    };
  }, []);

  // SEND A RETURNING GRANT BACK WHERE IT STARTED.
  //
  // EVE matches the registered callback URL byte-for-byte, so there is exactly
  // one of them and it cannot carry a per-grant return tab — it says
  // `?tab=inventory`, and `tab` above is derived from the URL during render, so
  // every dedicated grant lands the member on Doctrines. Someone who approved
  // five ESI scopes from Profile → My Characters was then dropped on a tab
  // they had not asked for, with the card that would have confirmed it
  // unmounted and its toast undelivered until they found their own way back.
  //
  // Routed off `grantPending` (set when the callback is RECOGNISED) rather
  // than the result (which is two round trips later), so the return is
  // immediate. The result stays untouched here on purpose: MyCharacters owns
  // the toast and the reload, and can only run either once Profile is mounted
  // — consuming it here would land the member on a card that never says what
  // happened.
  // A LOGIN that asked to come back somewhere (login(tier, { returnTab }) —
  // the Hunter tab's "Track me") lands on
  // the same ?tab=inventory callback as everything else. Route it home, the
  // grantPending pattern; guest gating below still bounces a tab they can't see.
  useEffect(() => {
    const t = auth.loginReturn;
    if (!t) return;
    auth.clearLoginReturn();
    ssoLanding.current = false;
    if (!VALID_TABS.includes(t) || t === tab) return;
    setTab(t);
    window.history.replaceState({}, "", `?tab=${t}`);
  }, [auth, tab]);

  useEffect(() => {
    if (!ssoLanding.current || !auth.isAuthReady || !auth.isCorpMember) return;
    ssoLanding.current = false;
    if (tab === "home") window.history.replaceState({}, "", window.location.pathname);
  }, [auth.isAuthReady, auth.isCorpMember, tab]);

  useEffect(() => {
    const kind = auth.grantPending;
    if (kind === "character" && tab !== "profile") {
      setTab("profile");
      window.history.replaceState({}, "", "?tab=profile");
    } else if (kind === "director" && tab !== "admin") {
      setTab("admin");
      setAdminSub("members");
      window.history.replaceState({}, "", "?tab=admin&sub=members");
    }
  }, [auth.grantPending, tab]);

  // The dedicated Director-token grant lands on the normal SSO callback URL
  // (?tab=inventory). When useEveAuth reports its result, toast it and route
  // back to Admin → Members so the leader sees the updated status. The routing
  // is now usually done by the effect above; it stays here, idempotent, for
  // the paths that report a result without ever setting grantPending.
  useEffect(() => {
    const r = auth.directorTokenResult;
    if (!r) return;
    if (r.ok) {
      showToast(`Background title sync authorized${r.characterName ? ` as ${r.characterName}` : ""}.`);
      setTab("admin");
      setAdminSub("members");
      window.history.replaceState({}, "", "?tab=admin&sub=members");
    } else {
      showToast(r.error || "Authorization failed.");
    }
    auth.clearDirectorTokenResult();
  }, [auth.directorTokenResult]); // eslint-disable-line react-hooks/exhaustive-deps

  // Browser Back/Forward: handleTabChange pushes one history entry per
  // top-level tab switch; walking that history re-derives the routed state
  // here. Sub-views inside tabs (SRP fleets, sub-tabs) keep using
  // replaceState, so they mutate the current entry instead of stacking one per
  // click. The Forum alone pushes its own views and handles their popstate
  // (Forum.jsx, 0.178.0) — App only sees the tab stay "forum".
  useEffect(() => {
    function onPopState() {
      const params = new URLSearchParams(window.location.search);
      const slug = params.get("a");
      const rawTab = params.get("tab") ?? params.get("returnTab");
      const nextTab = tabFromParams(params, VALID_TABS);
      const sub = params.get("sub");
      setTab(nextTab);
      if (nextTab === "finances") {
        setFinancesSub(
          VALID_SUBS.includes(sub) ? sub
            : rawTab === "fund" ? "trustfund"
            : rawTab === "projects" ? "projects"
            : "income"
        );
      } else if (nextTab === "inventory") {
        setInventorySub(VALID_INV_SUBS.includes(sub) ? sub : "doctrines");
      } else if (nextTab === "admin") {
        setAdminSub(VALID_ADMIN_SUBS.includes(sub) ? sub : "members");
      } else if (nextTab === "appraise") {
        setAppraiseView(params.get("view") === "abyssal" && !slug ? "abyssal" : "items");
      }
      if (slug) loadShared(slug);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [loadShared]);

  // After server prefs hydrate, re-read localStorage so the in-memory copies
  // pick up any server-overridden values (default station + tax/broker fees).
  useEffect(() => {
    if (!prefsSync.hydrated) return;
    setStationId(readStoredStationId(DEFAULT_STATION));
    setAppraiseFees({
      salesTax: readAppraiseFee("salesTax", 4.5),
      brokerFee: readAppraiseFee("brokerFee", 2.5),
    });
  }, [prefsSync.hydrated]);

  // Non-corp authenticated users are restricted: a paying guest with active
  // access gets their guestTabs subset, everyone else only Profile. Every
  // corp-only endpoint already 403s them, but the UI shouldn't dangle the tabs.
  // Clamping in an effect catches bookmarks and URL edits too — we wait for the
  // guest check to resolve so a guest isn't bounced off their tab on first paint.
  useEffect(() => {
    if (!auth.isAuthReady || !auth.eveAuth || auth.isCorpMember) return;
    if (!guest.ready) return;
    // "about" (footer version click) is version info + anonymous aggregate
    // stats + changelog — safe for any authenticated visitor.
    const allowed = guest.guestAccess ? [...guestTabs, "profile", "about"] : ["profile", "about"];
    if (!allowed.includes(tab)) {
      const dest = guest.guestAccess ? "appraise" : "profile";
      setTab(dest);
      window.history.replaceState(
        {}, "", dest === "appraise" ? window.location.pathname : "?tab=profile"
      );
    }
  }, [auth.isAuthReady, auth.eveAuth, auth.isCorpMember, guest.ready, guest.guestAccess, guestTabs, tab]);

  // The URL that means "Appraise": the bare path for a guest (their landing
  // page), `?tab=appraise` for a corp member (whose bare path is Home).
  const appraiseUrl = appraiseUrlFor(auth.isCorpMember, window.location.pathname);

  function handleTabChange(requested) {
    // Home is the corp landing page; anyone else asking for it (the logo)
    // gets theirs.
    const next = resolveTabRequest(requested, auth.isCorpMember);
    const isSameTab = next === tab;
    // Starts the clock the <TabTimer> below stops once the tab has rendered —
    // chunk download plus first paint. Re-clicking the current tab isn't an
    // open and would record a zero.
    if (!isSameTab) markTabOpen(next);
    setTab(next);
    let url;
    if (next === "appraise") {
      url = appraiseUrl;
      setAppraiseView("items");
    } else if (next === "finances") {
      url = financesSub === "income" ? `?tab=finances` : `?tab=finances&sub=${financesSub}`;
    } else if (next === "inventory") {
      url = inventorySub === "doctrines" ? `?tab=inventory` : `?tab=inventory&sub=${inventorySub}`;
    } else if (next === "admin") {
      url = adminSub === "members" ? `?tab=admin` : `?tab=admin&sub=${adminSub}`;
    } else if (VALID_TABS.includes(next)) {
      url = `?tab=${next}`;
    } else {
      url = window.location.pathname;
    }
    // Real tab switches push a history entry so browser Back/Forward work (the
    // popstate listener restores state); re-clicking the current tab keeps the
    // old replace behavior so it never stacks duplicate entries.
    const target = url.startsWith("?") ? window.location.pathname + url : url;
    const current = window.location.pathname + window.location.search;
    if (isSameTab) {
      window.history.replaceState({}, "", url);
    } else if (target !== current) {
      window.history.pushState({}, "", url);
    }
  }

  // Palette deep-link: `?tab=<tab>&<params>`, pushed as one history entry, then
  // the tab subtree is remounted so the component restores from the URL even
  // when it was already the open tab.
  // `replace` (Hunt's inner tabs) rewrites the current history entry instead,
  // as every other in-page view switch does.
  const navigateTo = useCallback((next, params = null, { replace = false } = {}) => {
    if (!VALID_TABS.includes(next) && next !== "appraise" && next !== "home") return;
    if (next === "home" && !auth.isCorpMember) return;
    const qs = new URLSearchParams();
    if (next !== "home" && (next !== "appraise" || auth.isCorpMember)) qs.set("tab", next);
    for (const [k, v] of Object.entries(params || {})) if (v != null && v !== "") qs.set(k, String(v));
    const s = qs.toString();
    const url = s ? `${window.location.pathname}?${s}` : window.location.pathname;
    if (next !== tab) markTabOpen(next);
    if (replace) window.history.replaceState({}, "", url);
    else window.history.pushState({}, "", url);
    // The sub-tab of these three is App state, not something the tab reads
    // from the URL — follow a deep link's `sub` so Home's "Status →" opens
    // Doctrines on Status rather than on whatever was open last.
    const sub = params?.sub;
    if (next === "inventory" && VALID_INV_SUBS.includes(sub)) setInventorySub(sub);
    if (next === "finances" && VALID_SUBS.includes(sub)) setFinancesSub(sub);
    if (next === "admin" && VALID_ADMIN_SUBS.includes(sub)) setAdminSub(sub);
    setTab(next);
    setTabNonce((n) => n + 1);
  }, [tab, auth.isCorpMember]);

  // Programmatic open used by the history panel: sets the URL slug + loads.
  function openSlug(slug) {
    window.history.replaceState({}, "", `?a=${slug}`);
    loadShared(slug);
  }

  async function handleAppraise(text, overrideStationId) {
    setLoading(true);
    setError(null);
    setResults(null);
    setLastAppraise({ text, stationId: overrideStationId ?? stationId });
    setResultsShared(false);
    // Clear slug from URL without reload
    window.history.replaceState({}, "", appraiseUrl);

    try {
      // Appraise needs a login (corp member or guest); the token also stamps
      // the appraisal as theirs so it shows up in their history on any device.
      const token = await auth.getAccessToken();
      if (!token) throw new Error("Log in again to appraise.");
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
      const res = await fetch("/api/appraise", {
        method: "POST",
        headers,
        body: JSON.stringify({ text, stationId: overrideStationId ?? stationId }),
      });
      // POST /api/appraise invalidates the "appraise" feature, but the history
      // list lives under /api/appraisal/ — evict that one by hand.
      invalidateApiCache("appraisal");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429) {
          const retryAfter = res.headers.get("Retry-After");
          throw new Error(
            `Too many appraisals — wait ${retryAfter ? `${retryAfter}s` : "a moment"} and retry.`
          );
        }
        throw new Error(data.error || "Request failed");
      }
      // Update URL to shareable link
      window.history.replaceState({}, "", `?a=${data.slug}`);
      setResults(data);
      addHistoryEntry({
        slug: data.slug,
        totalBuy: data.totalBuy,
        totalSell: data.totalSell,
        itemCount: data.items?.length ?? 0,
        stationId: data.stationId ?? null,
        createdAt: data.createdAt,
      });
      setHistoryVersion((v) => v + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleClear() {
    setResults(null);
    setError(null);
    setLastAppraise(null);
    window.history.replaceState({}, "", appraiseUrl);
  }

  // Which menus this session saw, counted anonymously for Admin → Health
  // (0.164.0). Before the early returns: it is a hook.
  const layoutSeen = !(auth.isAuthReady && auth.eveAuth && (auth.isCorpMember || guest.guestAccess)) ? null
    : nav.narrow ? "phone" : nav.layout === "classic" ? "classic" : "menus";
  useEffect(() => { recordLayout(layoutSeen); }, [layoutSeen]);

  if (!auth.isAuthReady) {
    return (
      <div className={styles.app}>
        <Header auth={auth} />
        <main className={styles.main}>
          <LoadingScreen rows={6} />
        </main>
      </div>
    );
  }

  if (!auth.eveAuth) {
    return (
      <div className={styles.app}>
        <Header auth={auth} isAdmin={admin.isAdmin} onNavigate={handleTabChange} />
        <main className={styles.main}>
          <AuthGate ssoError={auth.ssoError} onLogin={auth.login} />
        </main>
      </div>
    );
  }

  const paletteTabs = auth.isCorpMember
    ? [{ value: "home", label: "Home" }, ...paletteEntries(TAB_OPTIONS), { value: "profile", label: "Profile" }, ...(admin.isAdmin ? [{ value: "admin", label: "Admin" }] : []), { value: "about", label: "About" }]
    : guest.guestAccess
      ? [...paletteEntries(guestTabOptions, guestTabs), { value: "profile", label: "Profile" }, { value: "about", label: "About" }]
      : [{ value: "profile", label: "Profile" }, { value: "about", label: "About" }];

  // Where the menus go (0.163.0): inside the header's one row on a desktop; a
  // second row under it for the classic tabs (twelve don't fit one row); the
  // bottom tab bar on a phone, whose header then names the open page.
  const showNav = auth.isCorpMember || guest.guestAccess;
  const navOptions = auth.isCorpMember ? barOptions : guestBarOptions;
  const menusInHeader = showNav && !nav.narrow && nav.layout !== "classic";
  const classicRow = showNav && !nav.narrow && nav.layout === "classic";
  const bottomNav = showNav && nav.narrow;
  const phonePage = bottomNav
    ? { label: headerMeta(tab)?.label ?? "", group: groupOf(navOptions, barValue(tab))?.label ?? null }
    : null;

  return (
    <div className={styles.app} data-bottomnav={bottomNav ? "" : undefined}>
      <Header
        auth={auth}
        isAdmin={admin.isAdmin}
        onNavigate={handleTabChange}
        onOpenPalette={() => setPaletteOpen(true)}
        onShare={phonePage && !NO_PAGE_HEADER.has(tab) && hasShareLink(tab) && headerMeta(tab) ? copyShareLink : null}
        nav={menusInHeader ? <Tabs value={barValue(tab)} onChange={handleTabChange} options={navOptions} variant="bar" /> : null}
        page={phonePage}
      />
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open
            onClose={() => setPaletteOpen(false)}
            auth={auth}
            tabs={paletteTabs}
            isCorp={auth.isCorpMember}
            onNavigate={navigateTo}
          />
        </Suspense>
      )}
      {/* The menu bar sits outside <main>, at the header's width, so it stays
          put when a page switches between the narrow and the wide column. */}
      {classicRow && (
        <div className={styles.navWrap}>
          <Tabs value={barValue(tab)} onChange={handleTabChange} options={navOptions} variant="classic" />
        </div>
      )}
      <main className={`${styles.main} ${WIDE_TABS.has(tab) ? styles.mainWide : ""}`}>
        {!NO_PAGE_HEADER.has(tab) && <PageHeader tab={tab} actionsRef={setPageActionsHost} compact={bottomNav} />}
        {tab === "appraise" && (
          <div className="innerNav" role="tablist" aria-label="Appraise views">
            {[["items", "Items"], ["abyssal", "Abyssal modules"]].map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={appraiseView === v}
                className={appraiseView === v ? "innerNavOn" : "innerNavBtn"}
                onClick={() => {
                  setAppraiseView(v);
                  writeUrlParams({ view: v === "abyssal" ? "abyssal" : null, mode: null, rollType: null, item: null });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {tab === "appraise" && appraiseView === "abyssal" && (
          <Suspense fallback={<SkeletonRows rows={4} label="Loading abyssal pricing" />}>
            <AbyssalAppraise auth={auth} initialText={abyssalPrefill} />
          </Suspense>
        )}
        {tab === "appraise" && appraiseView === "items" && (
          loadingShared ? (
            <SkeletonRows rows={8} label="Loading appraisal" />
          ) : (
            <>
              <div className={styles.stationRow}>
                <StationPicker
                  value={stationId}
                  onChange={(id) => {
                    setStationId(id);
                    prefsSync.pushPrefs({ defaultStationId: id });
                    if (results?.rawInput && !loading) handleAppraise(results.rawInput, id);
                  }}
                />
              </div>
              {!results?.slug && (
                <AppraisalHistory onOpen={openSlug} refreshKey={historyVersion} auth={auth} />
              )}
              <PasteInput
                onAppraise={handleAppraise}
                onClear={handleClear}
                loading={loading}
                prefill={results?.rawInput}
              />
              {error && (
                <div className={styles.error}>
                  <span>⚠ {error}</span>
                  {lastAppraise && (
                    <button
                      type="button"
                      className={styles.retryBtn}
                      onClick={() => handleAppraise(lastAppraise.text, lastAppraise.stationId)}
                      disabled={loading}
                    >
                      RETRY
                    </button>
                  )}
                </div>
              )}
              {results && (
                <>
                  <ShareBar slug={results.slug} createdAt={results.createdAt} />
                  <Summary
                    totalBuy={Number(results.totalBuy)}
                    totalSell={Number(results.totalSell)}
                    count={results.items.length}
                    items={results.items}
                    pricesUpdatedAt={results.pricesUpdatedAt ?? null}
                    stationId={results.stationId ?? null}
                    onFeesChange={(fees) => { setAppraiseFees(fees); prefsSync.pushPrefs(fees); }}
                    totalVolume={(() => {
                      let vol = null;
                      for (const item of results.items) {
                        if (item.volumeEach != null) vol = (vol ?? 0) + item.quantity * item.volumeEach;
                      }
                      return vol;
                    })()}
                  />
                  <ResultsTable items={results.items} fees={appraiseFees} stationId={results.stationId ?? stationId} />
                  {hasAbyssalLinks(results.rawInput) ? (
                    <Suspense fallback={<SkeletonRows rows={2} label="Loading abyssal prices" />}>
                      <AbyssalInPaste auth={auth} rawInput={results.rawInput} autoRun={!resultsShared} onOpenAbyssal={() => openAbyssal(results.rawInput)} />
                    </Suspense>
                  ) : results.items.some((i) => /^Abyssal /.test(i.name) && !(i.sellEach > 0)) && (
                    <p className={styles.abyssalHint}>
                      Abyssal modules have no market price, so they show as unpriced here. To price them, link each one in
                      EVE chat and paste the chat line, or{" "}
                      <button type="button" className="uiBtnGhost" onClick={() => openAbyssal("")}>open Abyssal modules</button>.
                    </p>
                  )}
                  <Suspense fallback={<SkeletonRows rows={4} label="Loading station compare" />}>
                    <MultiStationCompare items={results.items} />
                  </Suspense>
                </>
              )}
            </>
          )
        )}
        <PageActionsContext.Provider value={pageActionsHost}>
        <Suspense key={tabNonce} fallback={<LoadingScreen rows={8} />}>
          {/* Inside the boundary on purpose: a sibling of a suspended child is
              not committed until that child resolves, so this mounts when the
              tab is actually on screen rather than when it was requested. The
              key remounts it per tab. */}
          <TabTimer key={tab} tab={tab} />
          {tab === "home" && auth.isCorpMember && <Home auth={auth} onNavigate={navigateTo} />}
          {tab === "lp"        && <LpStore onPrefsChange={prefsSync.pushPrefs} />}
          {tab === "inventory" && <Inventory auth={auth} sub={inventorySub} onSubChange={handleInventorySubChange} />}
          {tab === "fleets"    && (
            <FleetComp
              auth={auth}
              // "⚑ DOCTRINE" on a fleet opens that doctrine's fittings.
              onOpenDoctrine={(tag) => { setInventorySub("doctrines"); navigateTo("inventory", { doc: tag }); }}
              // A scheduled fleet's SRP fleet (0.128.0).
              onOpenSrp={(slug) => navigateTo("srp", { fleet: slug })}
            />
          )}
          {tab === "srp"       && <SrpTab auth={auth} onNavigate={navigateTo} />}
          {(tab === "pvp" || tab === "hunter") && <Hunt tab={tab} auth={auth} onNavigate={navigateTo} />}
          {tab === "build"     && <BuildCalculator auth={auth} />}
          {tab === "killboard" && <Killboard auth={auth} onNavigate={navigateTo} />}
          {tab === "warzone"   && <Warzone auth={auth} />}
          {tab === "map"       && <UniverseMap auth={auth} />}
          {(tab === "route" || tab === "jump" || tab === "thera" || tab === "pochven") && <Routes tab={tab} auth={auth} isAdmin={admin.isAdmin} onNavigate={navigateTo} />}
          {tab === "finances"  && (
            <AllianceFinances
              auth={auth}
              isAdmin={admin.isAdmin}
              sub={financesSub}
              onSubChange={handleFinancesSubChange}
            />
          )}
          {tab === "forum"     && <Forum auth={auth} isAdmin={admin.isAdmin} />}
          {/* The shared blueprint pool is corp capability — a guest with the
              Industry add-on gets their own characters, not the corp's pool. */}
          {tab === "industry"  && <Industry auth={auth} onNavigate={navigateTo} corpMember={auth.isCorpMember} />}
          {tab === "profile"   && <Profile auth={auth} discord={discord} guest={guest} />}
          {tab === "admin"     && <Admin auth={auth} sub={adminSub} onSubChange={handleAdminSubChange} />}
          {tab === "about"     && <About auth={auth} />}
        </Suspense>
        </PageActionsContext.Provider>
      </main>
      <footer className={styles.footer}>
        <button
          type="button"
          className={styles.versionBtn}
          onClick={() => handleTabChange("about")}
          title="App info, appraisal stats & recent changes"
        >
          conduit v{__APP_VERSION__}
        </button>
        <span className={styles.footerSepPrices}>·</span>
        <span className={styles.footerPrices}>Prices: <a href="https://market.fuzzwork.co.uk/" target="_blank" rel="noopener noreferrer">Fuzzwork</a> · <a href="https://esi.evetech.net/" target="_blank" rel="noopener noreferrer">EVE ESI</a> · <a href="https://mutamarket.com/" target="_blank" rel="noopener noreferrer">MutaMarket</a></span>
        <span>·</span>
        <span>🧡 Tears</span>
        {(auth.isCorpMember || guest.guestAccess) && (
          <span className={styles.footerLayout}>
            <span>·</span>
            <NavLayoutToggle value={nav.pref} onChange={nav.choose} />
          </span>
        )}
      </footer>
      {bottomNav && (
        <BottomNav
          options={navOptions}
          value={tab}
          onChange={handleTabChange}
          home={auth.isCorpMember}
          admin={admin.isAdmin}
        />
      )}
      <Toast />
    </div>
  );
}

// Stops the clock markTabOpen started. Renders nothing — it exists purely to
// have a mount effect inside the Suspense boundary, which is the moment the
// tab's chunk has loaded and its first paint has happened.
function TabTimer({ tab }) {
  useEffect(() => { markTabReady(tab); markPageRendered(tab); }, [tab]);
  return null;
}
