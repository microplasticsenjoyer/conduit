// Shared query-string helpers for in-tab deep linking.
//
// Lifted out of LpStore.jsx so the Doctrines tab could reuse it rather than
// grow a third hand-rolled router. The important property, and the reason this
// is the right base for a tab whose `?tab=` and `?sub=` are owned by App.jsx,
// is that `writeUrlParams` **merges into** the existing query string instead of
// rebuilding it — so two writers compose rather than clobber each other.
//
// Always `replaceState`: per CONTRIBUTING.md, only top-level tab switches push a
// history entry. In-tab state changes mutate the current entry, so Back walks
// between tabs rather than stepping through every filter the user tried.

export function readUrlParam(key) {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
}

// `updates` is { key: value }. A null / undefined / "" value **deletes** the
// param, which is what keeps defaults out of the URL — a shared link carries
// only what was actually changed.
export function writeUrlParams(updates) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(updates)) {
    if (v == null || v === "") params.delete(k);
    else params.set(k, String(v));
  }
  // `:` and `,` stay readable (0.174.0): they are legal in a query, and the
  // planners' `:`-separated lists were a third longer as `%3A`.
  const qs = params.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",");
  const url = qs ? `?${qs}` : window.location.pathname;
  window.history.replaceState({}, "", url);
}
