import { lazy } from "react";

// React.lazy with a one-shot reload: a failed dynamic import in production
// almost always means a deploy rotated the hashed chunk names under an open
// session, and one reload picks up the new manifest. The timestamp guard stops
// a reload loop when a chunk is genuinely broken (that error then surfaces via
// ErrorBoundary). Used for every tab in App.jsx and Hunt's two inner tabs.
export function lazyTab(factory) {
  return lazy(() =>
    factory().catch((err) => {
      const KEY = "conduit:chunkReloadAt";
      let last = 0;
      try { last = Number(sessionStorage.getItem(KEY)) || 0; } catch {}
      if (Date.now() - last > 60_000) {
        try { sessionStorage.setItem(KEY, String(Date.now())); } catch {}
        window.location.reload();
        return new Promise(() => {}); // reloading — never settles
      }
      throw err;
    })
  );
}
