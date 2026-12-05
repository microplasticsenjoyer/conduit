# Forum

> Feature reference, split out of `CONTRIBUTING.md`. The cross-cutting rules it
> relies on (auth tiers, member-data privacy, caching, checking Supabase
> writes, the subrequest budget) are in `CONTRIBUTING.md` and `docs/reference/`.
> **Update this file in the same commit as any change to the feature.**

## Overview

- **Forum** — a persistent, searchable corp forum (phpBB-style): leadership-
  managed **categories** → member-created **topics** → **posts**. Post bodies are
  **Markdown** (rendered client-side, XSS-safe — no raw HTML) authored via a
  composer with a formatting **toolbar** (tooltips show the syntax each button
  inserts), Write/Preview toggle, a **? Formatting help** cheat-sheet (every
  example rendered live through `MarkdownText` so it can't drift), `@mention`
  autocomplete and Ctrl/⌘+Enter to post. The toolbar also covers **🖼 image
  insert** (inline popover that embeds a hotlinked `![](url)` — no server
  upload; rendered images lazy-load, are height-capped, click-to-open, and
  degrade to a link on error), **🎨 text color** (a swatch picker), **👁
  inline spoilers**, **▾ collapsible dropdowns**, plus underline / numbered
  list / table. Color, underline, spoiler and dropdown are safe **custom
  bracket tokens** (`[c=NAME]…[/c]`, `[u]…[/u]`, `[spoiler]…[/spoiler]`,
  `[details=Title]…[/details]`) parsed in `MarkdownText.jsx` — raw HTML stays
  off; the color palette is shared between the composer and renderer via the
  exported `COLOR_PALETTE`. Topics can be pinned / locked / moved by
  leadership (the topic's tools — edit title, tag, pin, lock, announce, move,
  delete — sit behind a labeled **⋯ Manage** button beside **☆ Watch** since
  0.178.0, so a phone keeps the title whole); the topic author can
  edit their own posts and the topic title (inline editor, Escape cancels). A search box (top of every forum
  view) matches both topic titles and post bodies, and an **⚡ Latest** button
  lists the most recently active topics across every board. **Unread tracking**
  is server-side per character (cross-device): categories/topics with new posts
  show a dot, a topic opens with a "jump to first unread" banner, and a
  **✓ Mark all read** button clears one board or the whole forum. The composer
  **autosaves drafts** locally (per topic/board) so a reload never eats a
  half-written post. Posts carry
  emoji **reactions**, a **quote**-reply button, and **🔗 permalinks**; the topic
  row's "last post" line jumps straight to the newest post. `@[Name]` mentions
  render as chips (the viewer's own highlighted). Categories, topics, posts
  (`&post=`/`&page=`), and search results are deep-linkable via the query string.
  Topics support phpBB-style extras: an attached **poll** (single/multi-choice,
  author/leader can close it), a colored **tag/prefix** (corp-configurable set,
  managed inline by leadership via **🏷 Manage tags** on the index — add/rename/
  recolor/reorder/delete; filterable per board), **watch/unwatch** (the
  **★ Watching** tab on ⚡ Latest),
  per-topic **view counts**, and leadership-only **global announcements** (📢 —
  float to the top of every board + the index). Since 0.133.0, Home shows
  leadership's separate **Announcements** (`announcements.md`), not 📢 topics. Clicking an author opens their
  **forum profile** (post count, topics started, recent posts), and post counts
  show next to names in a thread (`&member=<id>` deep-links a profile).
  **Former members (0.185.0):** a post keeps its author's id and name forever;
  an author whose character is no longer in the corp gets a gray **Former
  member** tag and a grayed portrait on their posts and forum profile
  (`forum/_membership.js`'s `loadLeftCorp` — one public `POST
  /characters/affiliation/` per topic page or profile for the authors not
  seen in the last hour — an isolate memo per character, nothing stored). Fails
  open: unknown is null and tags nobody; a failed lookup is never kept, only
  not retried for a minute. A rejoiner loses the tag on
  the next lookup.

## Tab

| Tab (`?tab=`) | Component | Reached via | Notes |
|---|---|---|---|
| `forum` | `Forum.jsx` | Corp menu | Categories → topics → posts (phpBB-style). Sub-views round-trip through the URL: `&cat=<id>` opens a category's topic list, `&topic=<id>` a topic + its posts, `&q=<term>` a search. Category index groups boards under section headers, each row with topic/post counts + its most recently active topic; topic list shows pinned-first; topic detail renders Markdown posts with author portraits + a Write/Preview reply composer. Leadership controls (create/edit/reorder/delete categories — on the index only after pressing ⚙ Manage —, pin/lock/move/delete topics, delete any post) render only when `isAdmin`; the backend is the real gate. Posts rendered via the shared `MarkdownText.jsx` (react-markdown + remark-gfm, raw HTML disabled). On screens ≥1100px a persistent **recent-activity sidebar** (`RecentActivitySidebar`) sits beside every view — the most recently active topics (shared `useRecentTopics` hook over `?recent=1`, the same data as ⚡ Latest), each jumping to the newest post, with the open topic dimmed; below the breakpoint it's hidden and the ⚡ Latest button is the entry point. |

The page fills App's main column like every other page.

**Index layout (0.184.0).** Boards are grouped under **section headers**
(`forum_categories.section`, free text, e.g. Corp / Business / Hangout; each
header is the shared `sectionTitle` over an accent rule). A section sits where
its first board (by `sort_order`) sits; boards with no section form an
unnamed group ("Boards", or "Other boards" beside named ones). Each board is a
compact row: name + description, topic/post counts, and the board's **most
recently active topic** (tag chip, title, last poster, time), which jumps to
its newest post. Leadership's tools (▲▼ within a section, section ▲▼, ✎ edit
incl. the section field with a datalist of existing sections, 🗑, + New
board, 🏷 Manage tags) render only after pressing **⚙ Manage** (`✓ Done`
closes it); members see just ✓ Mark all read. Until the section migration is
applied the GET falls back (`sectionsReady: false`), the index shows one
"Boards" group and the form hides the section field.

## Frontend modules

- `forumNav.js` (0.178.0) — pure helpers: `isNewForumView` (which
  navigations push browser history), `renumberCategories` / `renumberWrites`
  (board ▲▼ writes 0, 1, 2… so a move sticks even when boards tie),
  `groupBoards` (sections in first-appearance order, case-insensitive),
  `moveBoardInSection` and `moveSection` (0.184.0 — renumber every board in
  the new display order; a board never crosses a section edge by ▲▼) and
  `canAuthorDelete` (mirror of the server's `canAuthorDeleteTopic`). Tested
  in `forumNav.test.js`.
- `forumDrafts.js` — browser-local forum composer draft autosave
  (localStorage, scoped per topic/board, cleared on post; never sent to the
  server).

## URL parameters

- **Short links (0.178.0):** the header's Copy link and a post's 🔗 copy
  `/forum/<code>` instead of `?tab=forum&topic=…&post=…` — `lib/shareLink.js`'s
  `encodeForumParams` packs a board (`cat`), or a topic with an optional
  `post` and `page`, as raw UUID bytes (a 121-character post link becomes 71,
  a topic 49). No storage; the Worker 302s the code back to the classic URL,
  so previews and deep links are unchanged. Search, Latest and member views
  keep the readable `/forum?…` form.

- `?tab=forum&cat=<id>` / `&topic=<id>` / `&q=<term>` — deep-link a Forum
  category, topic, or search. Managed inside `Forum`, not threaded through
  App's `?sub=` machinery. **Since 0.178.0 the Forum pushes browser history
  when the view changes** (board, topic, search, profile, Latest) and handles
  `popstate` itself, so Back returns to the board instead of leaving the
  forum — the one exception to the site's in-tab `replaceState` rule. Paging
  and focusing a post within a topic still replace the entry.
- `&topic=<id>&post=<id>` with **no** `&page=` opens the page that post is on
  (the server finds it) — what a search hit and a page-0 short link send.

## API

### Forum
| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/forum/categories` | GET/POST | corp / leader | GET lists the corp's categories ordered by `sort_order`, each with its `section` and enriched with `topicCount` / `postCount` / `lastPostAt` / `lastPostAuthorName` / `lastTopic` `{ id, title, prefix, replyCount }` (the most recently active topic — `_helpers.js`'s pure `boardStats`, one pass over the corp's topics) plus an `unread` flag (any topic newer than the caller's read marker), plus top-level `announcements`, `canModerate` and `sectionsReady` (false while the section migration is unapplied — `selectWithFallback`). POST (leader) `{ name, description?, section?, sortOrder? }` creates a category. |
| `/api/forum/categories/:categoryId` | PATCH/DELETE | leader | PATCH `{ name?, description?, section?, sortOrder? }` edits/reorders; `section` goes through `cleanSection` (trimmed, ≤40 chars, blank → null) and a write naming it before the migration is a 503. DELETE removes the category (FK cascade drops its topics + posts). |
| `/api/forum/topics` | GET/POST | corp | GET `?categoryId=<id>[&page=][&prefix=<key>]` lists a category's topics (pinned-first, then `last_post_at desc`, paginated, one-extra-row `hasMore`, each with `unread`/`prefix`/`viewCount`/`hasPoll`); `prefix` filters by tag across the whole board (0.178.0 — it used to filter only the loaded page client-side); the first page also carries `announcements` (the corp's global-announcement topics, served on every board and excluded from the normal list) and `boardPrefixes` (the tag keys in use on the board, for the filter chips). GET `?q=<term>` searches the corp's topics by title **and** post body (`ilike`, ≥2 chars, merged + deduped; each result has `categoryName`, and a body match adds `matchPostId` + a plain-text `snippet` around the hit — `searchSnippet`, spoilers never shown — and opens on that post); GET `?recent=1` returns the most-recently-active topics corp-wide (the **⚡ Latest** firehose) tagged with `categoryName` + `unread`; GET `?watched=1` returns the caller's subscribed topics (the **★ Watching** tab). POST `{ categoryId, title, body, prefix?, poll? }` creates a topic **plus** its opening post (rolls the topic back if the opener insert fails); `poll` = `{ question, multi, options[] }` attaches a poll (best-effort). |
| `/api/forum/topics/:topicId` | GET/PATCH/DELETE | corp / mixed | GET `?page=` (or `?post=<id>` with no page — the server returns the page that post is on) returns the topic, its category, paginated posts (oldest-first, each with grouped `reactions`, the author's `authorPostCount` and `authorLeftCorp` (true / false / null unknown — 0.185.0)), the topic's tallied `poll` (or null), a `watching` flag, `firstUnread` `{ postId, page }`, `canModerate`, `viewerId` + `viewerName`; it **marks the topic read** and (when `?v=1` — sent once per genuine open) bumps `view_count` — since 0.178.0 only on a member's **first** open (no `forum_reads` row yet) and never for the topic's author (`shouldCountView`), so the count is "members who have looked", not page loads. PATCH: `{ pinned?, locked?, categoryId?, announceGlobal? }` is leader-only; `{ title?, prefix? }` is allowed for the author too. DELETE: leader, or the author **only while the topic has no replies** (409 after — `canAuthorDeleteTopic`, 0.178.0; deleting a topic takes every reply with it). |
| `/api/forum/topics/:topicId/posts` | POST | corp | `{ body }` appends a reply; rejected 409 if the topic is `locked` unless the caller is a leader. Bumps the topic's `reply_count` + `last_post_at` + `last_post_author_name`. |
| `/api/forum/topics/:topicId/poll` | POST/DELETE | author / leader | (0.178.0) POST `{ question, multi, options[] }` adds a poll to a topic that has none (`validatePollSpec`; 409 if it already has one — `topic_id` is unique; the poll is deleted again if its options fail to insert). DELETE removes the poll with its options and votes (FK cascade); a leader removing one on someone else's topic is audited `FORUM_POLL_DELETE`. In the UI: **⋯ Manage → 📊 Add a poll**, and **Remove poll** on the poll card. |
| `/api/forum/topics/:topicId/subscribe` | POST/DELETE | corp | Watch / unwatch the topic (`forum_subscriptions`). Returns `{ watching }`. |
| `/api/forum/read` | POST | corp | Mark-all-read: `{ categoryId? }` — with a category, marks every topic in that board read; without, the whole corp forum. Advances each topic's `forum_reads` marker to its own `last_post_at`. Returns `{ marked }`. |
| `/api/forum/polls/:pollId/vote` | POST | corp | `{ optionIds: [] }` casts/replaces the caller's vote (single-choice replaces; multi sets the exact selection). Rejects a closed poll (409). Returns the re-tallied `poll`. |
| `/api/forum/polls/:pollId` | PATCH | author / leader | `{ closed }` freezes/reopens voting (topic author or leadership). Returns the re-tallied `poll`. |
| `/api/forum/posts/:postId` | PATCH/DELETE | author / leader | PATCH `{ body }` edits (sets `edited_at`). DELETE removes a reply — the opening post can't be deleted on its own (409; delete the topic instead); after a reply delete, `recomputeTopicStats` rederives the topic's `reply_count` + `last_post_*` from the survivors. |
| `/api/forum/posts/:postId/reactions` | POST | corp | `{ emoji }` toggles one of the fixed `REACTION_EMOJI` reactions on a post (insert, or delete if the caller already reacted with it). Returns the post's full grouped reaction summary `[{ emoji, count, mine, names }]`. |
| `/api/forum/members` | GET | corp | `?id` absent: distinct forum authors `[{ id, name }]` for the `@mention` autocomplete — one `forum_distinct_authors(corp_id)` RPC (`DISTINCT ON`, 20260902 migration) rather than the 5,000-row post scan it used to dedupe in the Worker. `?id=<characterId>`: that member's forum profile `{ name, leftCorp, postCount, topicCount, firstPostAt, lastPostAt, recentPosts[] }`. Sourced from `forum_posts` (no roster scope); `leftCorp` adds one public ESI affiliation read (`loadLeftCorp`, 0.185.0). |
| `/api/forum/prefixes` | GET/POST | corp / leader | GET lists the corp's topic tags `[{ id, key, label, color, sortOrder }]` + `canModerate` (lazily seeds the defaults on first use). POST (leader) `{ label, color? }` creates a tag (key slugified from the label, deduped per corp). |
| `/api/forum/prefixes/:prefixId` | PATCH/DELETE | leader | PATCH `{ label?, color?, sortOrder? }` edits/reorders a tag. DELETE removes it (topics keep their stored key — it just stops resolving to a chip). |

All forum bodies are Markdown source, stored verbatim and rendered client-side
(`MarkdownText.jsx` — no raw HTML, so XSS-safe; it also highlights `@[Name]`
mentions). Shared backend helpers live in `functions/api/forum/_helpers.js`
(`jsonResp`, `cleanText` length/trim validation, the `serialize*` row→JSON
mappers, `recomputeTopicStats`, `groupReactions` + the `REACTION_EMOJI`
allowlist, and the length/pagination constants). Every query is scoped by the
caller's `corporationId`; the leader-gated writes call `isLeader`. Unread state
lives in `forum_reads` (per character, cross-device); reactions in
`forum_reactions`.

## Schema

Forum: `forum_categories` (boards — `corp_id`, `name`, `description`,
`section` (0.184.0, `20261201_forum_board_sections.sql`; nullable header, ≤40
chars), `sort_order`), `forum_topics` (FK cascade to category; `title`, `author_*`,
`pinned`/`locked`, `prefix` (topic tag), `view_count`, `announce_global`
(global announcement — floats to the top of every board + the index),
`reply_count` + `last_post_at`/`last_post_author_name` denormalized for the
list views), `forum_posts` (FK cascade to topic; `author_*`, Markdown `body`,
`edited_at`). The topic's opening post is a `forum_posts` row like any other
(the earliest by `created_at`). `forum_reads` (PK `(character_id, topic_id)`,
FK cascade to topic; `last_read_at` read marker powering cross-device unread
state), `forum_reactions` (PK `(post_id, character_id, emoji)`, FK cascade to
post; emoji reactions), and `forum_subscriptions` (PK `(character_id,
topic_id)`, FK cascade to topic; "watch this topic"). Polls: `forum_polls`
(one per topic — `topic_id` unique, `question`, `multi`, `closed`),
`forum_poll_options` (FK cascade to poll; `text`, `sort_order`) and
`forum_poll_votes` (PK `(option_id, character_id)`, FK cascade; one vote per
option per member). Two SQL helper functions back the feature pack:
`forum_increment_views(topic_id)` (atomic view bump) and
`forum_author_post_counts(corp_id, author_ids[])` (per-author post counts for
the in-thread badge + member profile). All written only via the service-role
client behind `/api/forum/*`; pure poll logic lives in `forum/_polls.js`
(`tallyPoll`, `validatePollSpec`), former-member lookup in `forum/_membership.js`
(`affiliationIds`, `leftCorpMap`, `loadLeftCorp`) and prefix helpers in `forum/_prefixes.js`
(`normalizePrefix`, `slugifyLabel`, `cleanLabel`, `isHexColor`, `DEFAULT_PREFIXES`),
both unit-tested. The topic-tag *set* is corp-configurable in `forum_prefixes`
(`corp_id`, `key` (slug stored on `forum_topics.prefix`), `label`, `color`,
`sort_order`; unique `(corp_id, key)`), seeded lazily with the defaults on a
corp's first `/api/forum/prefixes` GET. A topic stores the tag **key** only; an
unknown/deleted key just renders no chip (safe degrade).
