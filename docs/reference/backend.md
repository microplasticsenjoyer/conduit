# Backend API conventions

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## API endpoints

Routes follow the `functions/api/` file tree. `[param]` files are dynamic
segments exposed in `params`.

### Industry, prefs
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/industry/indices` | GET | anon | Manufacturing cost indices for a curated set of popular industry systems (hourly cache). Rate-limited on the cache-miss (ESI) path. `indices.test.js` checks every curated id against its name. |
| `/api/prefs` | GET/PUT | corp | Per-character trading preferences, plus Home's `recentPages` ("Jump back in": up to 6 page names, `parseRecentPages`; read through `selectWithFallback`, so an unapplied `recent_pages` column degrades). PUT is a **partial update** — only fields present in the body are written (the client pushes single-field changes; an absent field must never null a stored value). |
