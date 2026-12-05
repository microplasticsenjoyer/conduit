// Which page a URL opens — the pure half of App.jsx's routing, so the landing
// rules are tested (landing.test.js) rather than only clicked through.
//
// A URL with no `?tab=` opens the LANDING page: Home for a corp member,
// Appraise for a paid guest. The tab is resolved before we know who is logged
// in, so a bare URL resolves to "home" for everyone and App's guest-gating
// effect moves a non-member on (to Appraise, or Profile). That is why Appraise
// is always spelled out for a member (`?tab=appraise`) and never for a guest.
// A shared appraisal (`?a=`) opens Appraise for anyone, as it always has.

/** The tab `params` (a URLSearchParams) names. `validTabs` excludes appraise/home. */
export function tabFromParams(params, validTabs) {
  if (params.get("a")) return "appraise";
  const raw = params.get("tab") ?? params.get("returnTab");
  // Back-compat: legacy ?tab=fund and ?tab=projects map into Alliance Finances.
  if (raw === "fund" || raw === "projects") return "finances";
  // Corp Stats folded into the Killboard tab (its Overview view).
  if (raw === "corpstats") return "killboard";
  if (raw === "appraise") return "appraise";
  if (validTabs.includes(raw)) return raw;
  return "home";
}

/**
 * The tab a fresh page load starts on. A plain login returns through the one
 * registered SSO callback URL, which says ?tab=inventory (eveAuth.js); nobody
 * asked for Doctrines, so that load starts on the landing page and App's
 * loginReturn / grantPending effects route the logins that did ask for a tab.
 */
export function initialTab({ pathname, search }, validTabs) {
  if (pathname === "/discord/callback") return "profile";
  const params = new URLSearchParams(search);
  if (params.get("sso") === "callback") return "home";
  return tabFromParams(params, validTabs);
}

/** The URL that means "Appraise": named for a member, the bare path for a guest. */
export function appraiseUrl(isCorpMember, pathname) {
  return isCorpMember ? `${pathname}?tab=appraise` : pathname;
}

/** What a request for `tab` resolves to: only a corp member has a Home. */
export function resolveTabRequest(tab, isCorpMember) {
  return tab === "home" && !isCorpMember ? "appraise" : tab;
}
