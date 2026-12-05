import React, { useState, useEffect, useCallback, useRef } from "react";
import styles from "./Forum.module.css";
import { timeAgo, fmtDate } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import SkeletonRows from "./SkeletonRows.jsx";
import MarkdownText, { COLOR_PALETTE } from "./MarkdownText.jsx";
import { loadDraft, saveDraft, clearDraft } from "../lib/forumDrafts.js";
import ConfirmButton from "./ConfirmButton.jsx";
import Tabs from "./Tabs.jsx";
import { shareLinkFor } from "../lib/shareLink.js";
import { isNewForumView, canAuthorDelete, groupBoards, moveBoardInSection, moveSection } from "./forumNav.js";

const POST_PAGE = 50; // mirror of the backend POST_PAGE — used to jump to the last page
const REACTION_EMOJI = ["👍", "❤️", "😂", "🎉", "🚀", "👀", "o7"];

// Page index of a topic's newest post, from its reply count (posts = replies+1).
const lastPageOf = (replyCount) => Math.floor((replyCount || 0) / POST_PAGE);

/* ── prefix (tag) registry ─────────────────────────────────────────────── */
// The corp's configurable topic-tag set, fetched once from /api/forum/prefixes
// and shared via context so every chip / picker / filter stays in sync (and the
// inline manager can refresh it after edits).
const PrefixContext = React.createContext({ list: [], map: {}, canManage: false, reload: () => {} });
const usePrefixes = () => React.useContext(PrefixContext);

/* ── small presentational helpers (prefix chip + topic indicators) ─────── */
// Colored prefix tag shown before a topic title. Resolves the key against the
// corp's tag set; an unknown/removed key renders nothing.
function PrefixChip({ prefix }) {
  const { map } = usePrefixes();
  const p = prefix ? map[prefix] : null;
  if (!p) return null;
  return (
    <span className={styles.prefixChip} style={{ color: p.color, borderColor: p.color }}>
      {p.label}
    </span>
  );
}

// Compact 📊 / 👁 indicators rendered in a topic row's number column.
function TopicIndicators({ topic }) {
  return (
    <>
      {topic.hasPoll && <span className={styles.indicator} title="Has a poll">📊</span>}
      {topic.viewCount > 0 && <span className={styles.indicator} title="Views">👁 {topic.viewCount}</span>}
    </>
  );
}

// Corp Forum: categories → topics → posts. Leaders manage categories and
// moderate (pin/lock/move/delete); any corp member starts topics and replies.
// Sub-views round-trip through the URL query string so threads are shareable,
// mirroring the SRP tab's deep-link routing.
//   ?tab=forum                          → category index
//   ?tab=forum&view=latest              → cross-category recent activity
//   ?tab=forum&cat=<id>                 → topics in a category
//   ?tab=forum&topic=<id>[&page=&post=] → a topic + its posts (optionally
//                                         deep-linked to a page / specific post)
//   ?tab=forum&q=<term>                 → search results

function readInitialNav() {
  const params = new URLSearchParams(window.location.search);
  if ((params.get("tab") ?? params.get("returnTab")) !== "forum") {
    return { view: "index" };
  }
  const topic = params.get("topic");
  if (topic) {
    const page = parseInt(params.get("page") || "0", 10);
    const postId = params.get("post") || null;
    return {
      view: "topic",
      topicId: topic,
      postId,
      // A post link with no page (a short link to page 0, or a search hit):
      // null lets the server find the post's page.
      initialPage: params.has("page") ? (Number.isFinite(page) && page > 0 ? page : 0) : (postId ? null : 0),
    };
  }
  const q = params.get("q");
  if (q) return { view: "search", query: q };
  const member = params.get("member");
  if (member) return { view: "member", memberId: member };
  if (params.get("view") === "latest") return { view: "latest" };
  const cat = params.get("cat");
  if (cat) return { view: "category", categoryId: cat };
  return { view: "index" };
}

export default function Forum({ auth, isAdmin }) {
  const [nav, setNav] = useState(readInitialNav);
  // Bumped on every navigation so the recent-activity sidebar refetches as the
  // user moves around (e.g. after posting a reply).
  const [refreshKey, setRefreshKey] = useState(0);

  // Browser Back/Forward inside the forum (0.178.0): moving to another view
  // (board → topic, a search, a profile) pushes a history entry, so Back
  // returns to the board instead of leaving the forum. A deliberate exception
  // to "only top-level tab switches pushState" — see forum.md. Paging and
  // focusing a post within the same topic still replace the entry.
  useEffect(() => {
    function onPop() {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") !== "forum") return;
      setNav(readInitialNav());
      setRefreshKey((n) => n + 1);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((next) => {
    setNav(next);
    setRefreshKey((n) => n + 1);
    let url = "?tab=forum";
    if (next.view === "category") url += `&cat=${encodeURIComponent(next.categoryId)}`;
    else if (next.view === "topic") {
      url += `&topic=${encodeURIComponent(next.topicId)}`;
      if (next.initialPage) url += `&page=${next.initialPage}`;
      if (next.postId) url += `&post=${encodeURIComponent(next.postId)}`;
    } else if (next.view === "search") url += `&q=${encodeURIComponent(next.query)}`;
    else if (next.view === "member") url += `&member=${encodeURIComponent(next.memberId)}`;
    else if (next.view === "latest") url += `&view=latest`;
    if (isNewForumView(window.location.search, url)) window.history.pushState({}, "", url);
    else window.history.replaceState({}, "", url);
  }, []);

  // Authed JSON fetch helper shared by every view.
  const api = useCallback(async (path, opts = {}) => {
    const token = await auth.getAccessToken();
    const res = await fetch(`/api/forum${path}`, {
      ...opts,
      headers: {
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${token}`,
        ...(opts.headers || {}),
      },
    });
    if (res.status === 204) return null;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Request failed");
    return body;
  }, [auth]);

  // Corp tag set, fetched once and shared via PrefixContext.
  const [prefixState, setPrefixState] = useState({ list: [], map: {}, canManage: false });
  const reloadPrefixes = useCallback(async () => {
    try {
      const d = await api("/prefixes");
      const list = d.prefixes || [];
      setPrefixState({ list, map: Object.fromEntries(list.map((p) => [p.key, p])), canManage: !!d.canModerate });
    } catch { /* non-fatal — chips just won't render until it loads */ }
  }, [api]);
  useEffect(() => { reloadPrefixes(); }, [reloadPrefixes]);
  const prefixCtx = { ...prefixState, reload: reloadPrefixes };

  return (
    <PrefixContext.Provider value={prefixCtx}>
    <div className={styles.wrap}>
      <ForumSearchBar
        initial={nav.view === "search" ? nav.query : ""}
        onSearch={(q) => q.trim().length >= 2 && navigate({ view: "search", query: q.trim() })}
        onHome={() => navigate({ view: "index" })}
        onLatest={() => navigate({ view: "latest" })}
        latestActive={nav.view === "latest"}
      />
      <div className={styles.body}>
        <main className={styles.main}>
          {nav.view === "index" && (
            <CategoryIndex
              api={api} isAdmin={isAdmin}
              onOpen={(id) => navigate({ view: "category", categoryId: id })}
              onOpenTopic={(id, opts) => navigate({ view: "topic", topicId: id, ...opts })}
            />
          )}
          {nav.view === "latest" && (
            <LatestView api={api} onOpenTopic={(id, opts) => navigate({ view: "topic", topicId: id, ...opts })} />
          )}
          {nav.view === "category" && (
            <CategoryView
              api={api} isAdmin={isAdmin} categoryId={nav.categoryId}
              onBack={() => navigate({ view: "index" })}
              onOpenTopic={(id, opts) => navigate({ view: "topic", topicId: id, ...opts })}
            />
          )}
          {nav.view === "topic" && (
            <TopicView
              api={api}
              topicId={nav.topicId} initialPage={nav.initialPage ?? (nav.postId ? null : 0)}
              focusPostId={nav.postId || null} focusLatest={!!nav.scrollBottom}
              onBack={() => navigate({ view: "index" })}
              onOpenCategory={(id) => navigate({ view: "category", categoryId: id })}
              onNavigatePost={(opts) => navigate({ view: "topic", topicId: nav.topicId, ...opts })}
              onOpenMember={(id, name) => navigate({ view: "member", memberId: id, memberName: name })}
            />
          )}
          {nav.view === "search" && (
            <SearchView
              api={api} query={nav.query}
              onOpenTopic={(id, opts) => navigate({ view: "topic", topicId: id, ...opts })}
            />
          )}
          {nav.view === "member" && (
            <MemberView
              api={api} memberId={nav.memberId}
              onBack={() => navigate({ view: "index" })}
              onOpenTopic={(id, opts) => navigate({ view: "topic", topicId: id, ...opts })}
            />
          )}
        </main>
        <aside className={styles.sidebar}>
          <RecentActivitySidebar
            api={api}
            refreshKey={refreshKey}
            currentTopicId={nav.view === "topic" ? nav.topicId : null}
            onOpenTopic={(id, opts) => navigate({ view: "topic", topicId: id, ...opts })}
            onOpenLatest={() => navigate({ view: "latest" })}
            latestActive={nav.view === "latest"}
          />
        </aside>
      </div>
    </div>
    </PrefixContext.Provider>
  );
}

/* ── Recent activity (shared fetch) ────────────────────────────────────── */
// Most-recently-active topics corp-wide (the same data behind the ⚡ Latest
// view). Shared by LatestView and the always-on RecentActivitySidebar.
function useRecentTopics(api, refreshKey) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    api("/topics?recent=1")
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [api, refreshKey]);
  return { data, error };
}

/* ── Recent-activity sidebar (wide screens, all views) ─────────────────── */
// On wide screens this sidebar is the canonical recent-activity surface, so the
// top-bar ⚡ Latest button is hidden here (it'd duplicate this). The header
// doubles as the "see all" entry point into the full cross-category firehose.
function RecentActivitySidebar({ api, onOpenTopic, onOpenLatest, latestActive, currentTopicId, refreshKey }) {
  const { data, error } = useRecentTopics(api, refreshKey);
  const topics = data?.topics?.slice(0, 10) ?? [];
  const hasMore = (data?.topics?.length ?? 0) > topics.length;

  return (
    <div className={styles.sidebarInner}>
      <button
        type="button"
        className={latestActive ? `${styles.sidebarHead} ${styles.sidebarHeadActive}` : styles.sidebarHead}
        onClick={onOpenLatest}
        title="See all recent activity"
      >
        <span>⚡ Recent activity</span>
        <span className={styles.sidebarHeadSee}>See all →</span>
      </button>
      {error && <div className={styles.sidebarError}>⚠ {error}</div>}
      {!data && !error && <SkeletonRows rows={6} label="Loading recent activity" />}
      {data && topics.length === 0 && <p className={styles.sidebarEmpty}>No activity yet.</p>}
      {topics.length > 0 && (
        <ul className={styles.sidebarList}>
          {topics.map((t) => (
            <li
              key={t.id}
              className={`${styles.sidebarItem} ${t.id === currentTopicId ? styles.sidebarItemActive : ""}`}
            >
              <button
                className={styles.sidebarLink}
                title="Jump to the latest post"
                onClick={() => onOpenTopic(t.id, { initialPage: lastPageOf(t.replyCount), scrollBottom: true })}
              >
                <span className={styles.sidebarTitle}>
                  {t.unread && <span className={styles.unreadDot} title="Unread" />}
                  {t.pinned && <span className={styles.tag} title="Pinned">📌</span>}
                  {t.locked && <span className={styles.tag} title="Locked">🔒</span>}
                  <PrefixChip prefix={t.prefix} />
                  {t.title}
                  {t.hasPoll && <span className={styles.indicator} title="Has a poll">📊</span>}
                </span>
                <span className={styles.sidebarMeta}>
                  {t.categoryName ? <span className={styles.catTag}>{t.categoryName}</span> : null}
                  {t.lastPostAuthorName ? `${t.lastPostAuthorName} · ` : ""}{timeAgo(t.lastPostAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button type="button" className={styles.sidebarMore} onClick={onOpenLatest}>
          See all {data.topics.length} active topics →
        </button>
      )}
    </div>
  );
}

/* ── Search bar (pinned at the top of every view) ──────────────────────── */
function ForumSearchBar({ initial, onSearch, onHome, onLatest, latestActive }) {
  const [q, setQ] = useState(initial);
  useEffect(() => setQ(initial), [initial]);
  return (
    <div className={styles.topBar}>
      <button className={styles.homeBtn} onClick={onHome} title="Forum home">▣ Forum</button>
      <button
        className={`${latestActive ? `${styles.homeBtn} ${styles.homeBtnActive}` : styles.homeBtn} ${styles.latestBtn}`}
        onClick={onLatest}
        title="Recent activity across all boards"
      >⚡ Latest</button>
      <form
        className={styles.searchForm}
        onSubmit={(e) => { e.preventDefault(); onSearch(q); }}
      >
        <input
          className={styles.searchInput}
          type="search"
          placeholder="Search topics & posts…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className={styles.searchBtn} type="submit">Search</button>
      </form>
    </div>
  );
}

// The tag beside a name whose character has left the corp (0.185.0).
function FormerTag() {
  return <span className={styles.formerTag} title="No longer in the corp. Their posts stay up.">Former member</span>;
}

/* ── Author chip (portrait + name) ─────────────────────────────────────── */
// When `onClick` is given the chip becomes a button that opens the member's
// forum profile; `postCount` renders a subtle "· N posts" badge after the name.
// `leftCorp` (0.185.0) is true when the author is no longer in the corp: a
// grayed portrait and a "Former member" tag. Null (unknown) shows nothing.
function Author({ id, name, size = 28, onClick, postCount, leftCorp = null }) {
  const inner = (
    <>
      <img
        className={leftCorp === true ? `${styles.portrait} ${styles.portraitFormer}` : styles.portrait}
        src={`https://images.evetech.net/characters/${id}/portrait?size=64`}
        alt=""
        width={size}
        height={size}
        loading="lazy"
      />
      <span>{name}</span>
      {leftCorp === true && <FormerTag />}
      {postCount != null && <span className={styles.authorPosts}>· {postCount} {postCount === 1 ? "post" : "posts"}</span>}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={`${styles.author} ${styles.authorLink}`} onClick={onClick} title={`View ${name}'s posts`}>
        {inner}
      </button>
    );
  }
  return <span className={styles.author}>{inner}</span>;
}

/* ── Global announcements strip (shown on the index + every board) ─────── */
function AnnouncementsStrip({ announcements, onOpenTopic }) {
  if (!announcements?.length) return null;
  return (
    <div className={styles.announceBlock}>
      <div className={styles.announceHead}>📢 Announcements</div>
      <div className={styles.topicList}>
        {announcements.map((t) => (
          <div key={t.id} className={`${styles.topicRow} ${styles.announceRow}`}>
            <button className={styles.topicMain} onClick={() => onOpenTopic(t.id)}>
              <span className={styles.topicTitle}>
                {t.unread && <span className={styles.unreadDot} title="Unread" />}
                {t.locked && <span className={styles.tag} title="Locked">🔒</span>}
                <PrefixChip prefix={t.prefix} />
                {t.title}
                {t.hasPoll && <span className={styles.indicator} title="Has a poll">📊</span>}
              </span>
              <span className={styles.topicMeta}>by {t.authorName} · {timeAgo(t.lastPostAt)}</span>
            </button>
            <div className={styles.topicNums}>
              <TopicIndicators topic={t} />
              <button
                className={styles.topicLastBtn}
                title="Jump to the latest post"
                onClick={() => onOpenTopic(t.id, { initialPage: lastPageOf(t.replyCount), scrollBottom: true })}
              >
                last {timeAgo(t.lastPostAt)} ↪
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Tag (prefix) manager — leadership, inline on the index ────────────── */
function PrefixManager({ api, onClose }) {
  const { list, reload } = usePrefixes();
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newColor, setNewColor] = useState("#9e9e9e");
  const [busy, setBusy] = useState(false);

  async function run(fn) {
    setBusy(true);
    try { await fn(); await reload(); }
    catch (err) { showToast(err.message); }
    finally { setBusy(false); }
  }
  const save = (id, patch) => run(() => api(`/prefixes/${id}`, { method: "PATCH", body: JSON.stringify(patch) }));
  const remove = (p) => {
    run(() => api(`/prefixes/${p.id}`, { method: "DELETE" }));
  };
  const reorder = (p, dir) => {
    const idx = list.findIndex((x) => x.id === p.id);
    const swap = list[idx + dir];
    if (!swap) return;
    run(async () => {
      await api(`/prefixes/${p.id}`, { method: "PATCH", body: JSON.stringify({ sortOrder: swap.sortOrder }) });
      await api(`/prefixes/${swap.id}`, { method: "PATCH", body: JSON.stringify({ sortOrder: p.sortOrder }) });
    });
  };
  async function add(e) {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await run(() => api("/prefixes", { method: "POST", body: JSON.stringify({ label: newLabel.trim(), color: newColor }) }));
    setNewLabel(""); setNewColor("#9e9e9e"); setAdding(false);
  }

  return (
    <div className={styles.tagManager}>
      <div className={styles.tagManagerHead}>
        <span>🏷 Topic tags</span>
        <button className={styles.linkBtn} onClick={onClose}>Done</button>
      </div>
      <div className={styles.tagRows}>
        {list.map((p, i) => (
          <PrefixRow
            key={p.id} prefix={p} busy={busy}
            onSave={(patch) => save(p.id, patch)}
            onDelete={() => remove(p)}
            onUp={i > 0 ? () => reorder(p, -1) : null}
            onDown={i < list.length - 1 ? () => reorder(p, 1) : null}
          />
        ))}
        {list.length === 0 && <p className={styles.empty}>No tags yet.</p>}
      </div>
      {adding ? (
        <form className={styles.tagAddRow} onSubmit={add}>
          <input type="color" className={styles.tagColor} value={newColor} onChange={(e) => setNewColor(e.target.value)} title="Color" />
          <input
            className={styles.input} placeholder="New tag label" value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)} maxLength={24} autoFocus
          />
          <button className={styles.btn} type="submit" disabled={busy || !newLabel.trim()}>Add</button>
          <button className={styles.btnGhost} type="button" onClick={() => setAdding(false)}>Cancel</button>
        </form>
      ) : (
        <button className={styles.btnGhost} onClick={() => setAdding(true)}>+ New tag</button>
      )}
    </div>
  );
}

function PrefixRow({ prefix, busy, onSave, onDelete, onUp, onDown }) {
  const [label, setLabel] = useState(prefix.label);
  const [color, setColor] = useState(prefix.color);
  const dirty = label.trim() !== prefix.label || color !== prefix.color;
  return (
    <div className={styles.tagRow}>
      <span className={styles.prefixChip} style={{ color, borderColor: color }}>{label.trim() || "tag"}</span>
      <input type="color" className={styles.tagColor} value={color} onChange={(e) => setColor(e.target.value)} title="Color" />
      <input className={styles.input} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={24} />
      <div className={styles.tagRowActions}>
        <button className={styles.iconBtn} title="Move up" aria-label="Move up" disabled={!onUp || busy} onClick={onUp || undefined}>▲</button>
        <button className={styles.iconBtn} title="Move down" aria-label="Move down" disabled={!onDown || busy} onClick={onDown || undefined}>▼</button>
        <button className={styles.btn} disabled={!dirty || busy || !label.trim()} onClick={() => onSave({ label: label.trim(), color })}>Save</button>
        <ConfirmButton className={styles.iconBtn} title="Delete tag" confirmLabel="Delete tag?" disabled={busy} onConfirm={onDelete}>🗑</ConfirmButton>
      </div>
    </div>
  );
}

/* ── Category index ────────────────────────────────────────────────────── */
// Boards are grouped under section headers (0.184.0) and each row shows the
// board's most recently active topic. Leadership's board tools (reorder, edit,
// delete, new board, tags) sit behind a ⚙ Manage toggle so the index reads
// like a forum, not an admin panel.
function CategoryIndex({ api, isAdmin, onOpen, onOpenTopic }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [managing, setManaging] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null); // category id being edited
  const [managingTags, setManagingTags] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await api("/categories")); }
    catch (err) { setError(err.message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  // Write the new 0, 1, 2… numbers for every board whose place changed.
  async function applyOrder(changes) {
    if (!changes.length || busy) return;
    setBusy(true);
    try {
      for (const c of changes) {
        await api(`/categories/${c.id}`, { method: "PATCH", body: JSON.stringify({ sortOrder: c.sortOrder }) });
      }
    } catch (err) { showToast(err.message); }
    await load();
    setBusy(false);
  }

  async function remove(cat) {
    try { await api(`/categories/${cat.id}`, { method: "DELETE" }); load(); showToast("Board deleted"); }
    catch (err) { showToast(err.message); }
  }

  async function markAllRead() {
    try { await api("/read", { method: "POST", body: JSON.stringify({}) }); await load(); showToast("Marked all topics read"); }
    catch (err) { showToast(err.message); }
  }

  function stopManaging() {
    setManaging(false); setCreating(false); setEditing(null); setManagingTags(false);
  }

  if (error) return <div className={styles.error}>⚠ {error}</div>;
  if (!data) return <SkeletonRows rows={4} label="Loading forum" />;

  const canModerate = data.canModerate || isAdmin;
  const anyUnread = data.categories.some((c) => c.unread);
  const groups = groupBoards(data.categories);
  const sectionNames = groups.map((g) => g.section).filter(Boolean);
  const sectionsReady = data.sectionsReady !== false;

  return (
    <div>
      <AnnouncementsStrip announcements={data.announcements} onOpenTopic={onOpenTopic} />
      {(anyUnread || canModerate) && (
        <div className={styles.indexBar}>
          {anyUnread && <button className={styles.btnGhost} onClick={markAllRead}>✓ Mark all read</button>}
          {canModerate && (
            <button
              className={managing ? styles.btn : styles.btnGhost}
              aria-pressed={managing}
              onClick={() => (managing ? stopManaging() : setManaging(true))}
            >
              {managing ? "✓ Done" : "⚙ Manage"}
            </button>
          )}
        </div>
      )}

      {managing && canModerate && (
        <div className={styles.manageBar}>
          <span className={styles.manageHint}>
            {sectionsReady
              ? "Reorder boards within a section, or move a whole section. Edit a board to change its section."
              : "Board sections are waiting on a database update."}
          </span>
          <div className={styles.headActions}>
            <button className={styles.btnGhost} onClick={() => setManagingTags((v) => !v)}>🏷 Manage tags</button>
            {!creating && <button className={styles.btn} onClick={() => setCreating(true)}>+ New board</button>}
          </div>
        </div>
      )}

      {managing && managingTags && canModerate && <PrefixManager api={api} onClose={() => setManagingTags(false)} />}

      {managing && creating && (
        <CategoryForm
          api={api} sectionNames={sectionNames} sectionsReady={sectionsReady}
          onDone={() => { setCreating(false); load(); }}
          onCancel={() => setCreating(false)}
        />
      )}

      {data.categories.length === 0 && !creating && (
        <p className={styles.empty}>No boards yet.{canModerate ? " Open ⚙ Manage to create one." : ""}</p>
      )}

      {groups.map((g, gi) => (
        <section key={g.section ? `s:${g.section.toLowerCase()}` : "none"} className={styles.boardSection} aria-label={g.section ?? "Boards"}>
          <div className={styles.boardSectionHead}>
            <h2 className={styles.boardSectionName}>{g.section ?? (groups.length > 1 ? "Other boards" : "Boards")}</h2>
            {managing && canModerate && groups.length > 1 && (
              <div className={styles.catMod}>
                <button className={styles.iconBtn} title="Move section up" aria-label="Move section up" disabled={gi === 0 || busy} onClick={() => applyOrder(moveSection(groups, gi, -1))}>▲</button>
                <button className={styles.iconBtn} title="Move section down" aria-label="Move section down" disabled={gi === groups.length - 1 || busy} onClick={() => applyOrder(moveSection(groups, gi, 1))}>▼</button>
              </div>
            )}
          </div>
          <div className={styles.boardList}>
            {g.boards.map((c, i) => (
              editing === c.id ? (
                <CategoryForm
                  key={c.id} api={api} category={c} sectionNames={sectionNames} sectionsReady={sectionsReady}
                  onDone={() => { setEditing(null); load(); }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <BoardRow
                  key={c.id} board={c}
                  onOpen={() => onOpen(c.id)}
                  onOpenTopic={onOpenTopic}
                  mod={managing && canModerate ? (
                    <div className={styles.catMod}>
                      <button className={styles.iconBtn} title="Move up" aria-label="Move up" disabled={i === 0 || busy} onClick={() => applyOrder(moveBoardInSection(groups, c.id, -1))}>▲</button>
                      <button className={styles.iconBtn} title="Move down" aria-label="Move down" disabled={i === g.boards.length - 1 || busy} onClick={() => applyOrder(moveBoardInSection(groups, c.id, 1))}>▼</button>
                      <button className={styles.iconBtn} title="Edit" aria-label="Edit" onClick={() => setEditing(c.id)}>✎</button>
                      <ConfirmButton className={styles.iconBtn} title="Delete board and all its topics" confirmLabel="Delete board + topics?" onConfirm={() => remove(c)}>🗑</ConfirmButton>
                    </div>
                  ) : null}
                />
              )
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// One board on the index: name + description, compact counts, and the newest
// topic (title, who posted last, when), which jumps to its latest post.
function BoardRow({ board: c, onOpen, onOpenTopic, mod }) {
  const t = c.lastTopic;
  return (
    <div className={styles.boardRow}>
      <button className={styles.catMain} onClick={onOpen}>
        <span className={styles.catName}>
          {c.unread && <span className={styles.unreadDot} title="Unread topics" />}
          {c.name}
        </span>
        {c.description && <span className={styles.catDesc}>{c.description}</span>}
      </button>
      <div className={styles.boardCounts}>
        <span><b>{c.topicCount}</b> {c.topicCount === 1 ? "topic" : "topics"}</span>
        <span><b>{c.postCount}</b> {c.postCount === 1 ? "post" : "posts"}</span>
      </div>
      {t ? (
        <button
          className={styles.boardLatest}
          title="Jump to the latest post"
          onClick={() => onOpenTopic(t.id, { initialPage: lastPageOf(t.replyCount), scrollBottom: true })}
        >
          <span className={styles.boardLatestTitle}>
            <PrefixChip prefix={t.prefix} />
            {t.title}
          </span>
          <span className={styles.boardLatestMeta}>
            {c.lastPostAuthorName ? `${c.lastPostAuthorName} · ` : ""}{timeAgo(c.lastPostAt)} ↪
          </span>
        </button>
      ) : (
        <span className={styles.boardLatestEmpty}>No topics yet</span>
      )}
      {mod}
    </div>
  );
}

function CategoryForm({ api, category, sectionNames = [], sectionsReady = true, onDone, onCancel }) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [section, setSection] = useState(category?.section ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const listId = `forum-sections-${category?.id ?? "new"}`;

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    // Section only once its column exists, so editing still works before then.
    const payload = sectionsReady ? { name, description, section } : { name, description };
    try {
      if (category) {
        await api(`/categories/${category.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api("/categories", { method: "POST", body: JSON.stringify(payload) });
      }
      onDone();
    } catch (e2) { setErr(e2.message); setBusy(false); }
  }

  return (
    <form className={styles.inlineForm} onSubmit={submit}>
      <input
        className={styles.input} placeholder="Board name" value={name}
        onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus
      />
      <input
        className={styles.input} placeholder="Description (optional)" value={description}
        onChange={(e) => setDescription(e.target.value)} maxLength={500}
      />
      {sectionsReady && (
        <>
          <input
            className={styles.input} placeholder="Section (optional), e.g. Corp" value={section}
            onChange={(e) => setSection(e.target.value)} maxLength={40} list={listId}
            aria-label="Section"
          />
          <datalist id={listId}>
            {sectionNames.map((s) => <option key={s} value={s} />)}
          </datalist>
        </>
      )}
      {err && <div className={styles.error}>⚠ {err}</div>}
      <div className={styles.formActions}>
        <button className={styles.btn} type="submit" disabled={busy || !name.trim()}>
          {busy ? "Saving…" : category ? "Save" : "Create"}
        </button>
        <button className={styles.btnGhost} type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/* ── Topic list for a category ─────────────────────────────────────────── */
function CategoryView({ api, isAdmin, categoryId, onBack, onOpenTopic }) {
  const { list: prefixList } = usePrefixes();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(0);
  const [composing, setComposing] = useState(false);
  const [filter, setFilter] = useState(null); // active prefix filter key
  // The tags in use on this board (any page) — sent with the first page only.
  const [boardPrefixes, setBoardPrefixes] = useState([]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await api(`/topics?categoryId=${categoryId}&page=${page}${filter ? `&prefix=${encodeURIComponent(filter)}` : ""}`);
      if (d.boardPrefixes && !filter) setBoardPrefixes(d.boardPrefixes);
      setData(d);
    }
    catch (err) { setError(err.message); }
  }, [api, categoryId, page, filter]);
  const pickFilter = (key) => { setFilter(key); setPage(0); };
  useEffect(() => { load(); }, [load]);

  async function moderate(topic, patch) {
    try { await api(`/topics/${topic.id}`, { method: "PATCH", body: JSON.stringify(patch) }); load(); }
    catch (err) { showToast(err.message); }
  }
  async function removeTopic(topic) {
    try { await api(`/topics/${topic.id}`, { method: "DELETE" }); load(); showToast("Topic deleted"); }
    catch (err) { showToast(err.message); }
  }
  async function markRead() {
    try { await api("/read", { method: "POST", body: JSON.stringify({ categoryId }) }); await load(); showToast("Marked board read"); }
    catch (err) { showToast(err.message); }
  }

  if (error) return <div className={styles.error}>⚠ {error} <button className={styles.linkBtn} onClick={onBack}>← back</button></div>;
  if (!data) return <SkeletonRows rows={5} label="Loading topics" />;

  const anyUnread = data.topics.some((t) => t.unread);
  // Tags in use anywhere on the board, in the corp's tag order.
  const presentPrefixes = prefixList.filter((p) => boardPrefixes.includes(p.key) || p.key === filter);
  const shown = data.topics;

  return (
    <div>
      <div className={styles.crumbs}>
        <button className={styles.linkBtn} onClick={onBack}>Forum</button>
        <span>›</span>
        <span className={styles.crumbCur}>{data.category?.name}</span>
      </div>
      <div className={styles.sectionHead}>
        <h2 className={styles.h2}>{data.category?.name}</h2>
        <div className={styles.headActions}>
          {anyUnread && <button className={styles.btnGhost} onClick={markRead}>✓ Mark all read</button>}
          {!composing && <button className={styles.btn} onClick={() => setComposing(true)}>+ New topic</button>}
        </div>
      </div>
      {data.category?.description && <p className={styles.catDescBlock}>{data.category.description}</p>}

      <AnnouncementsStrip announcements={data.announcements} onOpenTopic={onOpenTopic} />

      {composing && (
        <NewTopicForm
          api={api} categoryId={categoryId}
          onCreated={(topicId) => onOpenTopic(topicId)}
          onCancel={() => setComposing(false)}
        />
      )}

      {presentPrefixes.length > 0 && (
        <div className={styles.prefixFilter}>
          <button
            className={filter === null ? `${styles.prefixFilterBtn} ${styles.prefixFilterActive}` : styles.prefixFilterBtn}
            onClick={() => pickFilter(null)}
          >All</button>
          {presentPrefixes.map((p) => (
            <button
              key={p.key}
              className={filter === p.key ? `${styles.prefixFilterBtn} ${styles.prefixFilterActive}` : styles.prefixFilterBtn}
              style={filter === p.key ? { color: p.color, borderColor: p.color } : undefined}
              onClick={() => pickFilter(filter === p.key ? null : p.key)}
            >{p.label}</button>
          ))}
        </div>
      )}

      {data.topics.length === 0 && !composing && (
        <p className={styles.empty}>{filter ? "No topics with that tag on this board." : "No topics yet — start one!"}</p>
      )}

      <div className={styles.topicList}>
        {shown.map((t) => (
          <div key={t.id} className={`${styles.topicRow} ${t.pinned ? styles.pinnedRow : ""}`}>
            <button className={styles.topicMain} onClick={() => onOpenTopic(t.id)}>
              <span className={styles.topicTitle}>
                {t.unread && <span className={styles.unreadDot} title="Unread" />}
                {t.pinned && <span className={styles.tag} title="Pinned">📌</span>}
                {t.locked && <span className={styles.tag} title="Locked">🔒</span>}
                <PrefixChip prefix={t.prefix} />
                {t.title}
                {t.hasPoll && <span className={styles.indicator} title="Has a poll">📊</span>}
              </span>
              <span className={styles.topicMeta}>by {t.authorName} · {timeAgo(t.createdAt)}</span>
            </button>
            <div className={styles.topicNums}>
              <span>{t.replyCount} {t.replyCount === 1 ? "reply" : "replies"}{t.viewCount > 0 ? ` · ${t.viewCount} 👁` : ""}</span>
              <button
                className={styles.topicLastBtn}
                title="Jump to the latest post"
                onClick={() => onOpenTopic(t.id, { initialPage: lastPageOf(t.replyCount), scrollBottom: true })}
              >
                last {timeAgo(t.lastPostAt)}{t.lastPostAuthorName ? ` · ${t.lastPostAuthorName}` : ""} ↪
              </button>
            </div>
            {isAdmin && (
              <div className={styles.topicMod}>
                <button className={styles.iconBtn} title={t.pinned ? "Unpin" : "Pin"} aria-label={t.pinned ? "Unpin" : "Pin"} onClick={() => moderate(t, { pinned: !t.pinned })}>📌</button>
                <button className={styles.iconBtn} title={t.locked ? "Unlock" : "Lock"} aria-label={t.locked ? "Unlock" : "Lock"} onClick={() => moderate(t, { locked: !t.locked })}>🔒</button>
                <ConfirmButton className={styles.iconBtn} title="Delete topic" confirmLabel="Delete topic?" onConfirm={() => removeTopic(t)}>🗑</ConfirmButton>
              </div>
            )}
          </div>
        ))}
      </div>

      {(page > 0 || data.hasMore) && (
        <div className={styles.pager}>
          <button className={styles.btnGhost} disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>← Newer</button>
          <span className={styles.pageNum}>Page {page + 1}</span>
          <button className={styles.btnGhost} disabled={!data.hasMore} onClick={() => setPage((p) => p + 1)}>Older →</button>
        </div>
      )}
    </div>
  );
}

function NewTopicForm({ api, categoryId, onCreated, onCancel }) {
  const [title, setTitle] = useState("");
  const [prefix, setPrefix] = useState(null);
  const [body, setBody] = useState(() => loadDraft("topic", categoryId));
  const [poll, setPoll] = useState(null); // { question, multi, options: [str, str, …] } | null
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  // Persist the in-progress post body per board so closing the composer (or a
  // stray reload) doesn't discard a half-written topic.
  const onBodyChange = useCallback((v) => {
    setBody(v);
    saveDraft("topic", categoryId, v);
  }, [categoryId]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const payload = { categoryId, title, body, prefix };
      if (poll) {
        const options = poll.options.map((o) => o.trim()).filter(Boolean);
        payload.poll = { question: poll.question, multi: poll.multi, options };
      }
      const res = await api("/topics", { method: "POST", body: JSON.stringify(payload) });
      clearDraft("topic", categoryId);
      onCreated(res.topic.id);
    } catch (e2) { setErr(e2.message); setBusy(false); }
  }

  return (
    <form className={styles.composer} onSubmit={submit}>
      <input
        className={styles.input} placeholder="Topic title" value={title}
        onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus
      />
      <PrefixPicker value={prefix} onChange={setPrefix} />
      <MarkdownEditor api={api} value={body} onChange={onBodyChange} placeholder="Write your post… (Markdown supported)" />
      <PollBuilder poll={poll} onChange={setPoll} />
      {err && <div className={styles.error}>⚠ {err}</div>}
      <div className={styles.formActions}>
        <button className={styles.btn} type="submit" disabled={busy || !title.trim() || !body.trim()}>
          {busy ? "Posting…" : "Create topic"}
        </button>
        <button className={styles.btnGhost} type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/* ── Prefix picker (chip row) ──────────────────────────────────────────── */
function PrefixPicker({ value, onChange }) {
  const { list } = usePrefixes();
  if (!list.length) return null;
  return (
    <div className={styles.prefixPicker}>
      <span className={styles.prefixPickerLabel}>Tag:</span>
      <button
        type="button"
        className={value === null || value === undefined ? `${styles.prefixOpt} ${styles.prefixOptActive}` : styles.prefixOpt}
        onClick={() => onChange(null)}
      >None</button>
      {list.map((p) => (
        <button
          key={p.key}
          type="button"
          className={value === p.key ? `${styles.prefixOpt} ${styles.prefixOptActive}` : styles.prefixOpt}
          style={value === p.key ? { color: p.color, borderColor: p.color } : { color: p.color }}
          onClick={() => onChange(value === p.key ? null : p.key)}
        >{p.label}</button>
      ))}
    </div>
  );
}

/* ── Poll builder (topic composer) ─────────────────────────────────────── */
function PollBuilder({ poll, onChange }) {
  if (!poll) {
    return (
      <button
        type="button"
        className={styles.pollAddBtn}
        onClick={() => onChange({ question: "", multi: false, options: ["", ""] })}
      >📊 Add a poll</button>
    );
  }
  const setOption = (i, v) => {
    const options = poll.options.slice();
    options[i] = v;
    onChange({ ...poll, options });
  };
  const addOption = () => poll.options.length < 10 && onChange({ ...poll, options: [...poll.options, ""] });
  const removeOption = (i) => onChange({ ...poll, options: poll.options.filter((_, j) => j !== i) });

  return (
    <div className={styles.pollBuilder}>
      <div className={styles.pollBuilderHead}>
        <span>📊 Poll</span>
        <button type="button" className={styles.linkBtn} onClick={() => onChange(null)}>Remove poll</button>
      </div>
      <input
        className={styles.input} placeholder="Poll question" value={poll.question}
        onChange={(e) => onChange({ ...poll, question: e.target.value })} maxLength={300}
      />
      {poll.options.map((opt, i) => (
        <div key={i} className={styles.pollOptRow}>
          <input
            className={styles.input} placeholder={`Option ${i + 1}`} value={opt}
            onChange={(e) => setOption(i, e.target.value)} maxLength={120}
          />
          {poll.options.length > 2 && (
            <button type="button" className={styles.iconBtn} title="Remove option" aria-label="Remove option" onClick={() => removeOption(i)}>✕</button>
          )}
        </div>
      ))}
      <div className={styles.pollBuilderFoot}>
        {poll.options.length < 10 && (
          <button type="button" className={styles.btnGhost} onClick={addOption}>+ Option</button>
        )}
        <label className={styles.pollMultiLabel}>
          <input type="checkbox" checked={poll.multi} onChange={(e) => onChange({ ...poll, multi: e.target.checked })} />
          Allow multiple choices
        </label>
      </div>
    </div>
  );
}

/* ── Topic detail (posts thread) ───────────────────────────────────────── */
function TopicView({ api, topicId, initialPage, focusPostId, focusLatest, onBack, onOpenCategory, onNavigatePost, onOpenMember }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // null = "the page this post is on" — the server works it out (a search
  // result knows the post, not its page).
  const [page, setPage] = useState(initialPage ?? (focusPostId ? null : 0));
  const [editingPost, setEditingPost] = useState(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [addingPoll, setAddingPoll] = useState(null); // PollBuilder draft while adding a poll to this topic
  const [replyBody, setReplyBody] = useState(() => loadDraft("reply", topicId));
  const [moving, setMoving] = useState(false);
  const [editingPrefix, setEditingPrefix] = useState(false);
  const [titleDraft, setTitleDraft] = useState(null); // null = not editing
  // Counts a view once per topic-open (not on in-thread paging); see load().
  const countedRef = useRef(null);
  // Set when a post-only load adopts the server's page, so the page change
  // doesn't trigger a second fetch of the same page.
  const resolvedRef = useRef(false);

  // Persist the in-progress reply per topic so navigating away doesn't lose it.
  const onReplyChange = useCallback((v) => {
    setReplyBody(v);
    saveDraft("reply", topicId, v);
  }, [topicId]);

  // A pending scroll action, applied once after the next load resolves.
  const scrollTarget = useRef(
    focusPostId ? { postId: focusPostId } : focusLatest ? { bottom: true } : null
  );

  // Reset paging/scroll when the topic itself changes (new deep-link). Reload
  // the per-topic reply draft so each thread keeps its own in-progress reply.
  useEffect(() => {
    setPage(initialPage ?? (focusPostId ? null : 0));
    setManageOpen(false);
    setAddingPoll(null);
    setReplyBody(loadDraft("reply", topicId));
    scrollTarget.current = focusPostId ? { postId: focusPostId } : focusLatest ? { bottom: true } : null;
  }, [topicId]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    setError(null);
    // Send &v=1 only on the first load of a given topic so a view is counted
    // once per open, not on every page flip / reload within the thread.
    const first = countedRef.current !== topicId;
    const where = page == null ? `post=${encodeURIComponent(focusPostId || "")}` : `page=${page}`;
    try {
      const d = await api(`/topics/${topicId}?${where}${first ? "&v=1" : ""}`);
      countedRef.current = topicId;
      if (page == null) {
        // Adopt the page the server found without fetching it a second time.
        resolvedRef.current = true;
        setPage(d.page ?? 0);
      }
      setData(d);
    } catch (err) { setError(err.message); }
  }, [api, topicId, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (resolvedRef.current) { resolvedRef.current = false; return; }
    load();
  }, [load]);

  const applyScroll = useCallback(() => {
    const t = scrollTarget.current;
    if (!t) return;
    scrollTarget.current = null;
    requestAnimationFrame(() => {
      if (t.postId) {
        const el = document.getElementById(`forum-post-${t.postId}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add(styles.flash);
          setTimeout(() => el.classList.remove(styles.flash), 1600);
        }
      } else if (t.bottom) {
        const list = document.getElementById("forum-reply") || document.getElementById("forum-post-list");
        list?.scrollIntoView({ behavior: "smooth", block: "end" });
      }
    });
  }, []);
  useEffect(() => { if (data) applyScroll(); }, [data, applyScroll]);

  async function moderate(patch) {
    try { await api(`/topics/${topicId}`, { method: "PATCH", body: JSON.stringify(patch) }); load(); }
    catch (err) { showToast(err.message); }
  }
  async function deleteTopic() {
    try { await api(`/topics/${topicId}`, { method: "DELETE" }); showToast("Topic deleted"); onBack(); }
    catch (err) { showToast(err.message); }
  }
  async function saveTitle(e) {
    e?.preventDefault?.();
    const next = (titleDraft || "").trim();
    setTitleDraft(null);
    if (!next || next === data.topic.title) return;
    moderate({ title: next });
  }
  async function deletePost(post) {
    try { await api(`/posts/${post.id}`, { method: "DELETE" }); load(); showToast("Post deleted"); }
    catch (err) { showToast(err.message); }
  }
  async function reply(body) {
    await api(`/topics/${topicId}/posts`, { method: "POST", body: JSON.stringify({ body }) });
    setReplyBody("");
    clearDraft("reply", topicId);
    // Jump to the last page so the new reply is visible.
    const newLast = lastPageOf((data.topic.replyCount || 0) + 1);
    scrollTarget.current = { bottom: true };
    if (newLast !== page) setPage(newLast); else load();
  }
  function quote(post) {
    const quoted = post.body.split("\n").map((l) => `> ${l}`).join("\n");
    onReplyChange(`${replyBody ? replyBody.replace(/\n*$/, "\n\n") : ""}**${post.authorName} wrote:**\n${quoted}\n\n`);
    document.getElementById("forum-reply")?.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById("forum-reply-input")?.focus();
  }
  function copyPermalink(post) {
    // The packed short form (/forum/<code>, lib/shareLink.js) — the readable
    // ?tab=forum&topic=…&post=… is ~120 characters, mostly IDs.
    const long = `${window.location.origin}/?tab=forum&topic=${topicId}${page ? `&page=${page}` : ""}&post=${post.id}`;
    const url = shareLinkFor(long);
    navigator.clipboard?.writeText(url).then(() => showToast("Post link copied"), () => showToast("Couldn't copy link"));
    onNavigatePost?.({ initialPage: page, postId: post.id });
  }
  function goToFirstUnread() {
    const fu = data.firstUnread;
    if (!fu) return;
    scrollTarget.current = { postId: fu.postId };
    if (fu.page !== page) setPage(fu.page); else applyScroll();
  }
  async function toggleWatch() {
    try {
      const res = await api(`/topics/${topicId}/subscribe`, { method: data.watching ? "DELETE" : "POST" });
      setData((d) => ({ ...d, watching: res.watching }));
      showToast(res.watching ? "Watching this topic" : "Stopped watching");
    } catch (err) { showToast(err.message); }
  }
  async function setPrefix(prefix) {
    setEditingPrefix(false);
    try { await api(`/topics/${topicId}`, { method: "PATCH", body: JSON.stringify({ prefix }) }); load(); }
    catch (err) { showToast(err.message); }
  }

  if (error) return <div className={styles.error}>⚠ {error} <button className={styles.linkBtn} onClick={onBack}>← back</button></div>;
  if (!data) return <SkeletonRows rows={5} label="Loading topic" />;

  const { topic, category, posts, poll, watching, canModerate, viewerId, viewerName, firstUnread } = data;
  const isAuthor = (post) => post.authorId === viewerId;
  const isTopicAuthor = topic.authorId === viewerId;
  const canManage = canModerate || isTopicAuthor;
  // The author may delete only while nobody has replied (the server enforces it).
  const canDeleteTopic = canModerate || (isTopicAuthor && canAuthorDelete(topic));
  const locked = topic.locked && !canModerate;

  return (
    <div>
      <div className={styles.crumbs}>
        <button className={styles.linkBtn} onClick={onBack}>Forum</button>
        {category && <><span>›</span><button className={styles.linkBtn} onClick={() => onOpenCategory(category.id)}>{category.name}</button></>}
      </div>

      <div className={styles.topicHead}>
        {titleDraft != null ? (
          <form className={styles.titleEditForm} onSubmit={saveTitle}>
            <input
              className={styles.titleEditInput}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setTitleDraft(null); }}
              maxLength={200}
              autoFocus
              aria-label="Topic title"
            />
            <button type="submit" className={styles.btn}>Save</button>
            <button type="button" className={styles.btnGhost} onClick={() => setTitleDraft(null)}>Cancel</button>
          </form>
        ) : (
        <h2 className={styles.h2}>
          {topic.announceGlobal && <span className={styles.tag} title="Global announcement">📢</span>}
          {topic.pinned && <span className={styles.tag}>📌</span>}
          {topic.locked && <span className={styles.tag}>🔒</span>}
          <PrefixChip prefix={topic.prefix} />
          {topic.title}
        </h2>
        )}
        <div className={styles.modBar}>
          <button
            className={watching ? `${styles.watchBtn} ${styles.watchBtnOn}` : styles.watchBtn}
            title={watching ? "Watching — click to stop" : "Watch this topic"}
            aria-pressed={!!watching}
            onClick={toggleWatch}
          >{watching ? "★ Watching" : "☆ Watch"}</button>
          {canManage && (
            <button
              className={manageOpen ? `${styles.watchBtn} ${styles.watchBtnOn}` : styles.watchBtn}
              aria-expanded={manageOpen}
              onClick={() => setManageOpen((o) => !o)}
            >⋯ Manage</button>
          )}
        </div>
      </div>

      {/* Topic tools sit behind ⋯ Manage, labeled, so a phone keeps the title
          whole (0.178.0 — eight bare icons used to squeeze it a word a line). */}
      {manageOpen && canManage && (
        <div className={styles.manageRow}>
          <button className={styles.btnGhost} onClick={() => setTitleDraft(topic.title)}>✎ Edit title</button>
          <button className={styles.btnGhost} onClick={() => setEditingPrefix((v) => !v)}>🏷 Tag</button>
          {canModerate && <button className={styles.btnGhost} onClick={() => moderate({ pinned: !topic.pinned })}>📌 {topic.pinned ? "Unpin" : "Pin"}</button>}
          {canModerate && <button className={styles.btnGhost} onClick={() => moderate({ locked: !topic.locked })}>🔒 {topic.locked ? "Unlock" : "Lock"}</button>}
          {canModerate && <button className={styles.btnGhost} onClick={() => moderate({ announceGlobal: !topic.announceGlobal })}>📢 {topic.announceGlobal ? "Remove announcement" : "Announce"}</button>}
          {canModerate && <button className={styles.btnGhost} onClick={() => setMoving((m) => !m)}>↪ Move</button>}
          {!poll && !addingPoll && (
            <button className={styles.btnGhost} onClick={() => setAddingPoll({ question: "", multi: false, options: ["", ""] })}>📊 Add a poll</button>
          )}
          {canDeleteTopic && <ConfirmButton className={styles.btnGhost} confirmLabel="Delete topic?" onConfirm={deleteTopic}>🗑 Delete</ConfirmButton>}
          {!canModerate && !canDeleteTopic && <span className={styles.manageNote}>It has replies now, so only leadership can delete it.</span>}
        </div>
      )}

      <div className={styles.topicSubMeta}>
        {topic.viewCount > 0 && <span>👁 {topic.viewCount} {topic.viewCount === 1 ? "view" : "views"}</span>}
        <span>{topic.replyCount} {topic.replyCount === 1 ? "reply" : "replies"}</span>
      </div>

      {editingPrefix && (canModerate || isTopicAuthor) && (
        <div className={styles.prefixEditRow}>
          <PrefixPicker value={topic.prefix} onChange={setPrefix} />
        </div>
      )}

      {moving && canModerate && (
        <MoveTopicControl
          api={api} topicId={topicId} currentCategoryId={topic.categoryId}
          onMoved={() => { setMoving(false); showToast("Topic moved"); load(); }}
          onCancel={() => setMoving(false)}
        />
      )}

      {!poll && addingPoll && (
        <AddPollForm
          api={api} topicId={topicId} poll={addingPoll} onChange={setAddingPoll}
          onDone={() => { setAddingPoll(null); setManageOpen(false); showToast("Poll added"); load(); }}
        />
      )}

      {poll && (
        <PollCard
          api={api} poll={poll}
          canManage={canModerate || isTopicAuthor}
          onUpdate={(p) => setData((d) => ({ ...d, poll: p }))}
          onRemove={async () => {
            try { await api(`/topics/${topicId}/poll`, { method: "DELETE" }); showToast("Poll removed"); load(); }
            catch (err) { showToast(err.message); }
          }}
        />
      )}

      {firstUnread && (
        <button className={styles.unreadBanner} onClick={goToFirstUnread}>
          ↓ Jump to first unread post
        </button>
      )}

      <div className={styles.postList} id="forum-post-list">
        {posts.map((p, i) => (
          <div key={p.id} id={`forum-post-${p.id}`} className={styles.post}>
            <div className={styles.postHead}>
              <Author
                id={p.authorId} name={p.authorName}
                postCount={p.authorPostCount}
                leftCorp={p.authorLeftCorp ?? null}
                onClick={() => onOpenMember?.(p.authorId, p.authorName)}
              />
              <span className={styles.postWhen} title={fmtDate(p.createdAt)}>
                {i === 0 && page === 0 ? "" : "replied "}{timeAgo(p.createdAt)}
                {p.editedAt && <span className={styles.edited}> · edited</span>}
              </span>
              <span className={styles.postActions}>
                <button className={styles.iconBtn} title="Copy link to this post" aria-label="Copy link to this post" onClick={() => copyPermalink(p)}>🔗</button>
                {!locked && <button className={styles.iconBtn} title="Quote" aria-label="Quote" onClick={() => quote(p)}>❝</button>}
                {(canModerate || isAuthor(p)) && <button className={styles.iconBtn} title="Edit" aria-label="Edit" onClick={() => setEditingPost(p.id)}>✎</button>}
                {(canModerate || isAuthor(p)) && <ConfirmButton className={styles.iconBtn} title="Delete post" confirmLabel="Delete post?" onConfirm={() => deletePost(p)}>🗑</ConfirmButton>}
              </span>
            </div>
            {editingPost === p.id ? (
              <EditPostForm
                api={api} post={p}
                onDone={() => { setEditingPost(null); load(); }}
                onCancel={() => setEditingPost(null)}
              />
            ) : (
              <MarkdownText highlightName={viewerName}>{p.body}</MarkdownText>
            )}
            <Reactions api={api} postId={p.id} initial={p.reactions || []} viewerName={viewerName} />
          </div>
        ))}
      </div>

      {(page > 0 || data.hasMore) && (
        <div className={styles.pager}>
          <button className={styles.btnGhost} disabled={page === 0} onClick={() => { scrollTarget.current = null; setPage((p) => Math.max(0, p - 1)); }}>← Prev</button>
          <span className={styles.pageNum}>Page {page + 1}</span>
          <button className={styles.btnGhost} disabled={!data.hasMore} onClick={() => { scrollTarget.current = null; setPage((p) => p + 1); }}>Next →</button>
        </div>
      )}

      {locked ? (
        <p className={styles.lockedNote}>🔒 This topic is locked — no new replies.</p>
      ) : (
        <ReplyForm api={api} value={replyBody} onChange={onReplyChange} onReply={reply} />
      )}
    </div>
  );
}

/* ── Poll card (vote / results / close) ────────────────────────────────── */
// Adding a poll to a topic that already exists (0.178.0): the composer's
// PollBuilder, with its own Add / Cancel.
function AddPollForm({ api, topicId, poll, onChange, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const options = poll.options.map((o) => o.trim()).filter(Boolean);
      await api(`/topics/${topicId}/poll`, { method: "POST", body: JSON.stringify({ question: poll.question, multi: poll.multi, options }) });
      onDone();
    } catch (e2) { setErr(e2.message); setBusy(false); }
  }
  const ready = poll.question.trim() && poll.options.filter((o) => o.trim()).length >= 2;
  return (
    <form className={styles.addPollForm} onSubmit={submit}>
      <PollBuilder poll={poll} onChange={(p) => onChange(p)} />
      {err && <div className={styles.error}>⚠ {err}</div>}
      <div className={styles.formActions}>
        <button className={styles.btn} type="submit" disabled={busy || !ready}>{busy ? "Adding…" : "Add poll"}</button>
        <button className={styles.btnGhost} type="button" onClick={() => onChange(null)}>Cancel</button>
      </div>
    </form>
  );
}

function PollCard({ api, poll, canManage, onUpdate, onRemove }) {
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(() => new Set(poll.options.filter((o) => o.mine).map((o) => o.id)));
  useEffect(() => {
    setSel(new Set(poll.options.filter((o) => o.mine).map((o) => o.id)));
  }, [poll]);

  async function vote(optionIds) {
    if (!optionIds.length) return;
    setBusy(true);
    try {
      const res = await api(`/polls/${poll.id}/vote`, { method: "POST", body: JSON.stringify({ optionIds }) });
      onUpdate(res.poll);
    } catch (err) { showToast(err.message); }
    finally { setBusy(false); }
  }
  async function toggleClosed() {
    try {
      const res = await api(`/polls/${poll.id}`, { method: "PATCH", body: JSON.stringify({ closed: !poll.closed }) });
      onUpdate(res.poll);
    } catch (err) { showToast(err.message); }
  }
  function toggleMulti(id) {
    setSel((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  const total = poll.voterCount;
  const votingMulti = poll.multi && !poll.closed;

  return (
    <div className={styles.pollCard}>
      <div className={styles.pollCardHead}>
        <span className={styles.pollQ}>📊 {poll.question}</span>
        <span className={styles.pollMeta}>
          {poll.multi ? "multiple choice · " : ""}{total} {total === 1 ? "vote" : "votes"}{poll.closed ? " · closed" : ""}
        </span>
      </div>
      <div className={styles.pollOptions}>
        {poll.options.map((o) => {
          const fill = <span className={styles.pollBar} style={{ width: `${o.pct}%` }} aria-hidden />;
          const text = <span className={styles.pollOptText}>{o.mine ? "✓ " : ""}{o.text}</span>;
          const pct = <span className={styles.pollOptPct}>{o.votes} · {o.pct}%</span>;
          if (votingMulti) {
            return (
              <label key={o.id} className={`${styles.pollRow} ${o.mine ? styles.pollMine : ""}`}>
                <input type="checkbox" className={styles.pollCheck} checked={sel.has(o.id)} onChange={() => toggleMulti(o.id)} />
                {fill}{text}{pct}
              </label>
            );
          }
          if (poll.closed) {
            return <div key={o.id} className={`${styles.pollRow} ${o.mine ? styles.pollMine : ""}`}>{fill}{text}{pct}</div>;
          }
          return (
            <button
              key={o.id} type="button" disabled={busy}
              className={`${styles.pollRow} ${styles.pollRowBtn} ${o.mine ? styles.pollMine : ""}`}
              onClick={() => vote([o.id])}
            >{fill}{text}{pct}</button>
          );
        })}
      </div>
      <div className={styles.pollFoot}>
        {votingMulti && (
          <button className={styles.btn} disabled={busy || sel.size === 0} onClick={() => vote([...sel])}>
            {poll.hasVoted ? "Update vote" : "Vote"}
          </button>
        )}
        {canManage && (
          <button className={styles.btnGhost} onClick={toggleClosed}>{poll.closed ? "Reopen poll" : "Close poll"}</button>
        )}
        {canManage && onRemove && (
          <ConfirmButton className={styles.btnGhost} confirmLabel="Remove poll and its votes?" onConfirm={onRemove}>Remove poll</ConfirmButton>
        )}
      </div>
    </div>
  );
}

/* ── Move-topic control (leader) ───────────────────────────────────────── */
function MoveTopicControl({ api, topicId, currentCategoryId, onMoved, onCancel }) {
  const [cats, setCats] = useState(null);
  const [dest, setDest] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/categories")
      .then((d) => setCats(d.categories || []))
      .catch((err) => showToast(err.message));
  }, [api]);

  async function move() {
    if (!dest || dest === currentCategoryId) return;
    setBusy(true);
    try {
      await api(`/topics/${topicId}`, { method: "PATCH", body: JSON.stringify({ categoryId: dest }) });
      onMoved();
    } catch (err) { showToast(err.message); setBusy(false); }
  }

  return (
    <div className={styles.moveBar}>
      <span className={styles.moveLabel}>Move to:</span>
      <select className={styles.input} value={dest} aria-label="Destination board" onChange={(e) => setDest(e.target.value)} disabled={!cats}>
        <option value="">{cats ? "Choose a board…" : "Loading…"}</option>
        {(cats || []).filter((c) => c.id !== currentCategoryId).map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <button className={styles.btn} disabled={!dest || busy} onClick={move}>{busy ? "Moving…" : "Move"}</button>
      <button className={styles.btnGhost} type="button" onClick={onCancel}>Cancel</button>
    </div>
  );
}

/* ── Post reactions ────────────────────────────────────────────────────── */
// Predict the reaction summary after the viewer toggles `emoji`, so the chip
// updates instantly while the server round-trips. The POST response is still
// authoritative and overwrites this. Mirrors the backend toggle + REACTION_EMOJI
// ordering used by groupReactions.
function applyOptimisticReaction(list, emoji, viewerName) {
  const existing = list.find((r) => r.emoji === emoji);
  if (existing && existing.mine) {
    const count = existing.count - 1;
    if (count <= 0) return list.filter((r) => r.emoji !== emoji);
    return list.map((r) => (r.emoji === emoji
      ? { ...r, count, mine: false, names: r.names.filter((n) => n !== viewerName) }
      : r));
  }
  if (existing) {
    return list.map((r) => (r.emoji === emoji
      ? { ...r, count: r.count + 1, mine: true, names: [...r.names, viewerName] }
      : r));
  }
  const next = [...list, { emoji, count: 1, mine: true, names: [viewerName] }];
  return REACTION_EMOJI.filter((e) => next.some((r) => r.emoji === e))
    .map((e) => next.find((r) => r.emoji === e));
}

function Reactions({ api, postId, initial, viewerName }) {
  const [reactions, setReactions] = useState(initial);
  const [picking, setPicking] = useState(false);
  useEffect(() => { setReactions(initial); }, [initial]);

  async function toggle(emoji) {
    setPicking(false);
    const prev = reactions;
    setReactions((cur) => applyOptimisticReaction(cur, emoji, viewerName));
    try {
      const res = await api(`/posts/${postId}/reactions`, { method: "POST", body: JSON.stringify({ emoji }) });
      setReactions(res.reactions || []);
    } catch (err) { setReactions(prev); showToast(err.message); }
  }

  return (
    <div className={styles.reactions}>
      {reactions.map((r) => (
        <button
          key={r.emoji}
          className={r.mine ? `${styles.reactionChip} ${styles.reactionMine}` : styles.reactionChip}
          title={r.names.join(", ")}
          onClick={() => toggle(r.emoji)}
        >
          <span>{r.emoji}</span> <span className={styles.reactionCount}>{r.count}</span>
        </button>
      ))}
      <div className={styles.reactionAddWrap}>
        <button className={styles.reactionAdd} title="Add reaction" onClick={() => setPicking((p) => !p)}>＋</button>
        {picking && (
          <div className={styles.reactionPalette}>
            {REACTION_EMOJI.map((e) => (
              <button key={e} className={styles.reactionPaletteBtn} onClick={() => toggle(e)}>{e}</button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ReplyForm({ api, value, onChange, onReply }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function submit(e) {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true); setErr(null);
    try { await onReply(value); }
    catch (e2) { setErr(e2.message); }
    finally { setBusy(false); }
  }
  return (
    <form className={`${styles.composer} ${styles.replyForm}`} id="forum-reply" onSubmit={submit}>
      <h3 className={styles.replyHead}>Reply</h3>
      <MarkdownEditor
        api={api} value={value} onChange={onChange}
        textareaId="forum-reply-input" placeholder="Write a reply… (Markdown supported)"
      />
      {err && <div className={styles.error}>⚠ {err}</div>}
      <div className={styles.formActions}>
        <button className={styles.btn} type="submit" disabled={busy || !value.trim()}>{busy ? "Posting…" : "Post reply"}</button>
      </div>
    </form>
  );
}

function EditPostForm({ api, post, onDone, onCancel }) {
  const [body, setBody] = useState(post.body);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api(`/posts/${post.id}`, { method: "PATCH", body: JSON.stringify({ body }) }); onDone(); }
    catch (e2) { setErr(e2.message); setBusy(false); }
  }
  return (
    <form className={styles.composer} onSubmit={submit}>
      <MarkdownEditor api={api} value={body} onChange={setBody} />
      {err && <div className={styles.error}>⚠ {err}</div>}
      <div className={styles.formActions}>
        <button className={styles.btn} type="submit" disabled={busy || !body.trim()}>{busy ? "Saving…" : "Save"}</button>
        <button className={styles.btnGhost} type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/* ── Markdown editor (toolbar + write/preview + @mentions) ──────────────── */
const TOOLBAR = [
  { label: "B", title: "Bold — **text**", kind: "wrap", a: "**", b: "**", ph: "bold" },
  { label: "i", title: "Italic — _text_", kind: "wrap", a: "_", b: "_", ph: "italic" },
  { label: "U", title: "Underline — [u]text[/u]", kind: "wrap", a: "[u]", b: "[/u]", ph: "underline" },
  { label: "S", title: "Strikethrough — ~~text~~", kind: "wrap", a: "~~", b: "~~", ph: "strikethrough" },
  { label: "‹›", title: "Inline code — `text`", kind: "wrap", a: "`", b: "`", ph: "code" },
  { label: "{ }", title: "Code block — ```", kind: "wrap", a: "```\n", b: "\n```", ph: "code" },
  { label: "🔗", title: "Link — [text](url)", kind: "wrap", a: "[", b: "](https://)", ph: "text" },
  { label: "❝", title: "Quote — > text", kind: "line", prefix: "> " },
  { label: "•", title: "Bullet list — - item", kind: "line", prefix: "- " },
  { label: "1.", title: "Numbered list — 1. item", kind: "line", prefix: "1. " },
  { label: "H", title: "Heading — ### text", kind: "line", prefix: "### " },
  { label: "⊞", title: "Table", kind: "insert", text: "\n| Column | Column |\n| --- | --- |\n| cell | cell |\n" },
  { label: "👁", title: "Spoiler (click to reveal) — [spoiler]text[/spoiler]", kind: "wrap", a: "[spoiler]", b: "[/spoiler]", ph: "hidden text" },
  { label: "▾", title: "Collapsible section — [details=Title]…[/details]", kind: "wrap", a: "[details=Summary]\n", b: "\n[/details]", ph: "hidden content" },
];

// The formatting cheat-sheet shown by the "?" button in the composer. Each
// row's result is rendered live through MarkdownText, so the examples can
// never drift from what actually posts.
const HELP_ROWS = [
  "**bold**",
  "_italic_",
  "[u]underlined[/u]",
  "~~strikethrough~~",
  "`inline code`",
  "[link text](https://zkillboard.com)",
  "> quoted text",
  "- bullet point",
  "1. numbered item",
  "### heading",
  "[c=red]red text[/c]",
  "[c=cyan]cyan — see 🎨 for all colors[/c]",
  "[spoiler]click to reveal[/spoiler]",
  "[details=Click to expand]\nhidden content\n[/details]",
];

// Swatch list for the color picker, derived from the shared palette so the
// composer and the renderer never drift.
const COLOR_SWATCHES = Object.entries(COLOR_PALETTE).map(([name, hex]) => ({ name, hex }));

function MarkdownEditor({ api, value, onChange, placeholder, textareaId }) {
  const [preview, setPreview] = useState(false);
  const [members, setMembers] = useState(null);
  const [mention, setMention] = useState(null); // { start, caret, items, index }
  const [colorOpen, setColorOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [imgForm, setImgForm] = useState(null); // { start, end, url, alt } when the image popover is open
  const taRef = useRef(null);

  function restoreSelection(selStart, selEnd) {
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(selStart, selEnd ?? selStart);
    });
  }

  // Splice a wrap (a + inner + b) into the value at the given selection range,
  // selecting the inner text afterwards. Shared by the toolbar + image popover.
  function insertWrap(start, end, a, inner, b) {
    const text = value.slice(0, start) + a + inner + b + value.slice(end);
    onChange(text);
    restoreSelection(start + a.length, start + a.length + inner.length);
  }

  // Wrap the current selection with a custom color token, then close the menu.
  function applyColor(name) {
    const ta = taRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const inner = value.slice(start, end) || "text";
    insertWrap(start, end, `[c=${name}]`, inner, "[/c]");
    setColorOpen(false);
  }

  // Open the image popover, remembering the selection (focus moves to the URL
  // field, so the live textarea selection would otherwise be lost).
  function openImageForm() {
    const ta = taRef.current;
    if (!ta) return;
    setColorOpen(false);
    setImgForm({ start: ta.selectionStart, end: ta.selectionEnd, url: "", alt: value.slice(ta.selectionStart, ta.selectionEnd) });
  }

  function submitImage(e) {
    e?.preventDefault?.();
    if (!imgForm) return;
    const url = imgForm.url.trim();
    if (!url) { setImgForm(null); return; }
    const md = `![${imgForm.alt.trim()}](${url})`;
    const text = value.slice(0, imgForm.start) + md + value.slice(imgForm.end);
    onChange(text);
    const pos = imgForm.start + md.length;
    setImgForm(null);
    restoreSelection(pos, pos);
  }

  function applyTool(tool) {
    const ta = taRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (tool.kind === "insert") {
      const text = value.slice(0, start) + tool.text + value.slice(end);
      onChange(text);
      restoreSelection(start + tool.text.length, start + tool.text.length);
    } else if (tool.kind === "wrap") {
      const inner = value.slice(start, end) || tool.ph;
      insertWrap(start, end, tool.a, inner, tool.b);
    } else {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const block = value.slice(lineStart, end);
      const replaced = block.split("\n").map((l) => tool.prefix + l).join("\n");
      const text = value.slice(0, lineStart) + replaced + value.slice(end);
      onChange(text);
      restoreSelection(lineStart, lineStart + replaced.length);
    }
  }

  async function ensureMembers() {
    if (members) return members;
    if (!api) { setMembers([]); return []; }
    try { const d = await api("/members"); setMembers(d.members || []); return d.members || []; }
    catch { setMembers([]); return []; }
  }

  function refreshMention(ta) {
    const caret = ta.selectionStart;
    const m = /(^|\s)@([^\n@]{0,40})$/u.exec(ta.value.slice(0, caret));
    if (!m) { setMention(null); return; }
    const query = m[2];
    const start = caret - query.length - 1;
    ensureMembers().then((list) => {
      const ql = query.toLowerCase();
      const items = (list || []).filter((mem) => mem.name.toLowerCase().includes(ql)).slice(0, 6);
      setMention(items.length ? { start, caret, items, index: 0 } : null);
    });
  }

  function insertMention(mem) {
    if (!mention) return;
    const text = value.slice(0, mention.start) + `@[${mem.name}] ` + value.slice(mention.caret);
    onChange(text);
    const pos = mention.start + mem.name.length + 4; // "@[" + name + "] "
    setMention(null);
    restoreSelection(pos, pos);
  }

  function onKeyDown(e) {
    if (mention) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMention((s) => ({ ...s, index: (s.index + 1) % s.items.length })); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMention((s) => ({ ...s, index: (s.index - 1 + s.items.length) % s.items.length })); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insertMention(mention.items[mention.index]); return; }
      if (e.key === "Escape") { e.preventDefault(); setMention(null); return; }
    }
    // Ctrl/⌘+Enter submits the surrounding form.
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <div
      className={styles.editor}
      onKeyDown={(e) => {
        // Escape closes whichever composer popover is open (color menu,
        // image form, help panel) without touching the draft text.
        if (e.key !== "Escape") return;
        if (colorOpen || imgForm || helpOpen) {
          e.stopPropagation();
          setColorOpen(false);
          setImgForm(null);
          setHelpOpen(false);
        }
      }}
    >
      <div className={styles.editorTabs}>
        <button type="button" className={!preview ? styles.editorTabActive : styles.editorTab} onClick={() => setPreview(false)}>Write</button>
        <button type="button" className={preview ? styles.editorTabActive : styles.editorTab} onClick={() => setPreview(true)}>Preview</button>
        <button
          type="button"
          className={helpOpen ? `${styles.helpBtn} ${styles.helpBtnOn}` : styles.helpBtn}
          onClick={() => setHelpOpen((o) => !o)}
          aria-expanded={helpOpen}
          title="Formatting help"
        >? Formatting help</button>
      </div>
      {helpOpen && (
        <div className={styles.helpPanel}>
          <div className={styles.helpTips}>
            Select some text, then click a toolbar button to format it — or type the codes below.
            Type <code>@</code> to mention someone · <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>Enter</kbd> posts ·
            use <strong>Preview</strong> to check the result before posting.
          </div>
          <div className={styles.helpGrid}>
            <div className={styles.helpHead}>Type this</div>
            <div className={styles.helpHead}>Get this</div>
            {HELP_ROWS.map((md) => (
              <React.Fragment key={md}>
                <pre className={styles.helpSrc}>{md}</pre>
                <div className={styles.helpOut}><MarkdownText>{md}</MarkdownText></div>
              </React.Fragment>
            ))}
            <pre className={styles.helpSrc}>@[Pilot Name]</pre>
            <div className={styles.helpOut}>mentions a member (type <code>@</code> and pick from the list)</div>
            <pre className={styles.helpSrc}>{"![desc](https://…png)"}</pre>
            <div className={styles.helpOut}>embeds an image (or use the 🖼 button)</div>
          </div>
        </div>
      )}
      {!preview && (
        <div className={styles.toolbar}>
          {TOOLBAR.map((t) => (
            <button key={t.title} type="button" className={styles.toolBtn} title={t.title} aria-label={t.title} onMouseDown={(e) => e.preventDefault()} onClick={() => applyTool(t)}>
              {t.label}
            </button>
          ))}
          <button type="button" className={styles.toolBtn} title="Insert image" aria-label="Insert image" onMouseDown={(e) => e.preventDefault()} onClick={openImageForm}>
            🖼
          </button>
          <div className={styles.colorWrap}>
            <button type="button" className={styles.toolBtn} title="Text color" aria-label="Text color" aria-expanded={colorOpen} onMouseDown={(e) => e.preventDefault()} onClick={() => setColorOpen((o) => !o)}>
              🎨
            </button>
            {colorOpen && (
              <div className={styles.colorMenu}>
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw.name}
                    type="button"
                    className={styles.swatch}
                    style={{ background: sw.hex }}
                    title={sw.name}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyColor(sw.name)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {preview ? (
        <div className={styles.previewBox}>
          {value.trim() ? <MarkdownText>{value}</MarkdownText> : <span className={styles.previewEmpty}>Nothing to preview.</span>}
        </div>
      ) : (
        <div className={styles.textareaWrap}>
          <textarea
            id={textareaId}
            ref={taRef}
            className={styles.textarea}
            value={value}
            onChange={(e) => { onChange(e.target.value); refreshMention(e.target); }}
            onKeyDown={onKeyDown}
            onBlur={() => setTimeout(() => setMention(null), 150)}
            placeholder={placeholder}
            rows={6}
          />
          {imgForm && (
            <div className={styles.imgPopover}>
              <label className={styles.imgLabel}>Image URL
                <input
                  type="url"
                  autoFocus
                  className={styles.imgInput}
                  placeholder="https://i.imgur.com/example.png"
                  value={imgForm.url}
                  onChange={(e) => setImgForm((f) => ({ ...f, url: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") submitImage(e); if (e.key === "Escape") setImgForm(null); }}
                />
              </label>
              <label className={styles.imgLabel}>Alt text (optional)
                <input
                  type="text"
                  className={styles.imgInput}
                  placeholder="description"
                  value={imgForm.alt}
                  onChange={(e) => setImgForm((f) => ({ ...f, alt: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") submitImage(e); if (e.key === "Escape") setImgForm(null); }}
                />
              </label>
              <div className={styles.imgActions}>
                <button type="button" className={styles.imgInsert} onClick={submitImage} disabled={!imgForm.url.trim()}>Insert</button>
                <button type="button" className={styles.imgCancel} onClick={() => setImgForm(null)}>Cancel</button>
              </div>
              <span className={styles.imgHint}>Paste a direct image link — it loads from the source, nothing is uploaded.</span>
            </div>
          )}
          {mention && (
            <ul className={styles.mentionMenu}>
              {mention.items.map((mem, i) => (
                <li key={mem.id}>
                  <button
                    type="button"
                    className={i === mention.index ? `${styles.mentionItem} ${styles.mentionItemActive}` : styles.mentionItem}
                    onMouseDown={(e) => { e.preventDefault(); insertMention(mem); }}
                  >
                    {mem.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Latest activity (cross-category firehose) ─────────────────────────── */
// Two tabs: the recent firehose (everything) and the caller's watched topics.
function LatestView({ api, onOpenTopic }) {
  const [tab, setTab] = useState("recent");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError(null);
    api(tab === "watching" ? "/topics?watched=1" : "/topics?recent=1")
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [api, tab]);

  return (
    <div>
      <Tabs
        variant="sub"
        value={tab}
        onChange={setTab}
        options={[
          { value: "recent", label: "⚡ Recent" },
          { value: "watching", label: "★ Watching" },
        ]}
      />
      {error && <div className={styles.error}>⚠ {error}</div>}
      {!data && !error && <SkeletonRows rows={6} label="Loading activity" />}
      {data && data.topics.length === 0 && (
        <p className={styles.empty}>{tab === "watching" ? "You're not watching any topics yet. Open a topic and hit ☆ to watch it." : "No activity yet."}</p>
      )}
      {data && data.topics.length > 0 && (
        <div className={styles.topicList}>
          {data.topics.map((t) => (
            <div key={t.id} className={styles.topicRow}>
              <button className={styles.topicMain} onClick={() => onOpenTopic(t.id)}>
                <span className={styles.topicTitle}>
                  {t.unread && <span className={styles.unreadDot} title="Unread" />}
                  {t.pinned && <span className={styles.tag} title="Pinned">📌</span>}
                  {t.locked && <span className={styles.tag} title="Locked">🔒</span>}
                  <PrefixChip prefix={t.prefix} />
                  {t.title}
                  {t.hasPoll && <span className={styles.indicator} title="Has a poll">📊</span>}
                </span>
                <span className={styles.topicMeta}>
                  {t.categoryName ? <span className={styles.catTag}>{t.categoryName}</span> : null}
                  by {t.authorName} · {t.replyCount} {t.replyCount === 1 ? "reply" : "replies"}
                </span>
              </button>
              <div className={styles.topicNums}>
                <button
                  className={styles.topicLastBtn}
                  title="Jump to the latest post"
                  onClick={() => onOpenTopic(t.id, { initialPage: lastPageOf(t.replyCount), scrollBottom: true })}
                >
                  last {timeAgo(t.lastPostAt)}{t.lastPostAuthorName ? ` · ${t.lastPostAuthorName}` : ""} ↪
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Member profile (forum post history) ───────────────────────────────── */
function MemberView({ api, memberId, onBack, onOpenTopic }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError(null);
    api(`/members?id=${encodeURIComponent(memberId)}`)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [api, memberId]);

  if (error) return <div className={styles.error}>⚠ {error} <button className={styles.linkBtn} onClick={onBack}>← back</button></div>;
  if (!data) return <SkeletonRows rows={5} label="Loading member" />;

  const m = data.member;
  return (
    <div>
      <div className={styles.crumbs}>
        <button className={styles.linkBtn} onClick={onBack}>Forum</button>
        <span>›</span>
        <span className={styles.crumbCur}>{m.name}</span>
      </div>
      <div className={styles.memberHead}>
        <img
          className={m.leftCorp === true ? `${styles.memberPortrait} ${styles.portraitFormer}` : styles.memberPortrait}
          src={`https://images.evetech.net/characters/${m.id}/portrait?size=128`}
          alt="" width={64} height={64} loading="lazy"
        />
        <div>
          <h2 className={styles.h2}>{m.name}{m.leftCorp === true && <> <FormerTag /></>}</h2>
          <div className={styles.memberStats}>
            <span>{m.postCount} {m.postCount === 1 ? "post" : "posts"}</span>
            <span>{m.topicCount} {m.topicCount === 1 ? "topic" : "topics"} started</span>
            {m.firstPostAt && <span>since {fmtDate(m.firstPostAt)}</span>}
          </div>
        </div>
      </div>

      <h3 className={styles.replyHead}>Recent posts</h3>
      {m.recentPosts.length === 0 ? (
        <p className={styles.empty}>No posts yet.</p>
      ) : (
        <div className={styles.topicList}>
          {m.recentPosts.map((p) => (
            <button
              key={p.postId} className={`${styles.topicRow} ${styles.searchRow}`}
              onClick={() => onOpenTopic(p.topicId, { initialPage: p.page, postId: p.postId })}
            >
              <span className={styles.topicMain}>
                <span className={styles.topicTitle}>{p.topicTitle}</span>
                {p.snippet && <span className={styles.memberSnippet}>{p.snippet}</span>}
                <span className={styles.topicMeta}>{timeAgo(p.createdAt)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Search results ────────────────────────────────────────────────────── */
function SearchView({ api, query, onOpenTopic }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError(null);
    api(`/topics?q=${encodeURIComponent(query)}`)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [api, query]);

  if (error) return <div className={styles.error}>⚠ {error}</div>;
  if (!data) return <SkeletonRows rows={4} label="Searching" />;

  return (
    <div>
      <h2 className={styles.h2}>Search: “{query}”</h2>
      {data.topics.length === 0 ? (
        <p className={styles.empty}>No topics matched.</p>
      ) : (
        <div className={styles.topicList}>
          {data.topics.map((t) => (
            <button
              key={t.id} className={`${styles.topicRow} ${styles.searchRow}`}
              // A body match opens on the post that matched (the server finds its page).
              onClick={() => onOpenTopic(t.id, t.matchPostId ? { postId: t.matchPostId } : undefined)}
            >
              <span className={styles.topicMain}>
                <span className={styles.topicTitle}>
                  {t.unread && <span className={styles.unreadDot} title="Unread" />}
                  {t.pinned && <span className={styles.tag}>📌</span>}
                  {t.locked && <span className={styles.tag}>🔒</span>}
                  <PrefixChip prefix={t.prefix} />
                  {t.title}
                  {t.hasPoll && <span className={styles.indicator} title="Has a poll">📊</span>}
                </span>
                {t.snippet && <span className={styles.memberSnippet}>{t.snippet}</span>}
                <span className={styles.topicMeta}>
                  {t.categoryName ? <span className={styles.catTag}>{t.categoryName}</span> : null}
                  by {t.authorName} · {t.replyCount} {t.replyCount === 1 ? "reply" : "replies"} · last {timeAgo(t.lastPostAt)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
