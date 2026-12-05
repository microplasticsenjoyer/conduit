# Announcements

> Feature reference. The cross-cutting rules it relies on (auth tiers,
> "unknown is null", checking Supabase writes) are in `CONTRIBUTING.md` and
> `docs/reference/`. **Update this file in the same commit as any change to
> the feature.**

## Overview

- **Announcements** (0.133.0): leadership posts them, and every corp member reads
  them **in full** at the top of Home. There is no click-through to another page.
  They replaced the forum's 📢 topics on Home. The forum's 📢 toggle still
  floats a topic to the top of every board **inside the Forum** (see
  `forum.md`), but Home no longer reads it.
- **Separate from the forum.** An announcement has no replies, no board and no
  reactions. It is a title, a markdown body (the forum's `MarkdownText`
  renderer, so the same syntax works), a pin and an optional end date.
- **Corp members only.** Guests never see announcements; that was
  leadership's call when the feature was built. Every endpoint is the plain corp gate
  (`verifyEveAuth` with no guest option), and Home itself is corp-only.
- **Leaders write; any leader may edit or take down any announcement.** They
  speak for leadership, not for themselves. Every write is audited.
- **Order:** pinned first, then newest. Home shows three (`ANNOUNCE_VISIBLE`)
  and folds the rest behind **Show all (N)**. A body over `COLLAPSE_CHARS`
  (700) characters or `COLLAPSE_LINES` (12) lines opens folded with a fade and
  **Show more**.
- **Show until** is an optional calendar date in **EVE time (UTC)**, inclusive.
  An announcement shown until 2026-11-20 is up all of the 20th and is gone at
  00:00 on the 21st (`expiryFromDate`). A date already over is refused. An
  expired announcement stays in the table as the record of what was said, but
  it is never served.
- **Unread** is per character: one `announcement_seen` row says "has seen
  everything posted up to `seen_at`", so an announcement is new when
  `created_at > seen_at`. It is judged on **created_at only**, so an edit (a typo
  fix) never re-flags a post for the whole corp. Unread is shown three ways
  (the accent edge, a "New" tag, and "N new" in the heading), never by color
  alone. A seen marker that couldn't be read makes `unread` **null**
  (unknown), not "everything is new".
- **Seeing is reading.** The body is on Home, so having it on screen counts.
  After the panel renders, Home POSTs `/api/announcements/seen` with the newest
  unread post it **showed** (`seenUpTo`), never "now". A post that lands between
  the read and the mark therefore comes up as new next time. The marker is one
  timestamp, so it stops just short of the oldest unread post still folded
  behind **Show all**; expanding that list moves it the rest of the way. The
  highlights stay for the rest of the visit, since the flags came from the read.
  A leader's own new post is marked seen for them straight away.

## Tab

None of its own: the panel opens Home (`?tab=home`, a member's bare URL).

## Frontend modules

- `HomeAnnouncements.jsx`: the panel (`HomeAnnouncements`), one announcement
  (`AnnouncementItem`) and the leader composer (`AnnouncementForm`: title,
  markdown body with Preview, "Pin to the top", "Show until" date). The
  composer and the Edit / Remove controls render only when the read says
  `canPost`; the server is the gate either way. Remove is a `ConfirmButton`.
  `MarkdownText` is `React.lazy`-loaded, so the markdown renderer stays out of
  Home's first paint and the body shows as plain text until it lands.
- `announcementsLogic.js`: pure helpers `splitAnnouncements`, `seenUpTo`,
  `isLongBody`, `wasEdited`, `eveToday`, `fmtShowUntil` and `formToBody`.
  Tested in `announcementsLogic.test.js`.
- `HomeAnnouncements.module.css`: the panel keeps Home's accent-edged look.
- Render test: `homeAnnouncementsRender.test.js`.
- **Not on `apiCache`'s allow-list.** The `unread` flags change per visit, so a
  60-second-old copy would show stale ones.

## URL parameters

None.

## API

| Route | Method | Auth | Notes |
|---|---|---|---|
| `/api/announcements` | GET | corp | `{ announcements, seenAt, canPost, maxBody }`. Live rows only (`expires_at` null or ahead), pinned first then newest, at most `MAX_LIVE` (50). Each item: `id, title, body, pinned, showUntil (YYYY-MM-DD or null), authorId, authorName, createdAt, updatedAt, editedByName, unread`. No corp id is serialized. 503 `NOT_READY` while the migration isn't applied. |
| `/api/announcements` | POST | leader | `{ title, body, pinned?, showUntil? }` → 201 `{ announcement }`. `validateAnnouncement`: title ≤ 200, body ≤ 10,000 characters, both required; `pinned` a real boolean; `showUntil` a real date, today or later. The body can't set author, corp or timestamps. Rate-limited (`announcement-write`, 30 per 5 min). Audited `ANNOUNCEMENT_POST`. |
| `/api/announcements/:id` | PATCH | leader | Any subset of the POST fields (`partial`); `showUntil: null` clears the end date. Stamps `updated_at` + `edited_by_*`. Audited `ANNOUNCEMENT_EDIT` with the changed field names. A bad id or another corp's announcement → 404. |
| `/api/announcements/:id` | DELETE | leader | Hard delete. Audited `ANNOUNCEMENT_DELETE` with title and author. |
| `/api/announcements/seen` | POST | corp | `{ upTo }` → `{ seenAt }`. Writes **only the caller's own** row (the JWT decides whose). `nextSeenAt` clamps to now and never moves backwards. Not rate-limited: Home calls it only when something shown was unread, and it writes one row the caller owns. |

Writes and the leader gate: `verifyEveAuth`, then `await isLeader(...)`,
scoped to `homeCorpId`. The pure rules live in `announcements/_announcements.js`
and are tested in `announcements/announcements.test.js`, which also checks the
endpoint sources for the corp-only gate, the awaited leader check and the audit
verbs.

## Schema

Migration `20261114_announcements.sql` (**not auto-applied**; verify it is
applied in the live project).

- `announcements`: `id` uuid PK, `corp_id`, `title` (1–200), `body`
  (1–10,000), `pinned`, `expires_at` (null = no end), `author_id`,
  `author_name`, `created_at`, `updated_at`, `edited_by_id`, `edited_by_name`.
  Index `(corp_id, pinned desc, created_at desc)`. RLS on, no policies.
  **Not pruned** (tens of rows a year); it is in `BACKUP_TABLES` and listed in
  `RETENTION_KNOBS` as permanent.
- `announcement_seen`: `character_id` PK, `seen_at`. One row per member who
  has opened Home. RLS on, no policies. Not backed up, because losing it only
  re-flags old posts as new. It is in `RETENTION_KNOBS` as permanent.

## Background jobs

None.
