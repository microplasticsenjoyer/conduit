import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import SkeletonRows from "./SkeletonRows.jsx";
import ConfirmButton from "./ConfirmButton.jsx";
import {
  splitAnnouncements, seenUpTo, isLongBody, wasEdited, eveToday, fmtShowUntil, formToBody, ANNOUNCE_VISIBLE,
} from "./announcementsLogic.js";
import { timeAgo, fmtDate } from "../lib/format.js";
import styles from "./HomeAnnouncements.module.css";

// Home's Announcements panel (0.133.0): leadership's posts, read in full right
// here — no click-through to the forum. Leaders post, edit, pin and take them
// down from the panel itself; everyone else just reads.
//
// Its own endpoint (/api/announcements), corp-only, not on apiCache's
// allow-list (the unread flags are per-visit). Showing the panel moves the
// member's "seen" marker past what was on screen, so a post is highlighted as
// new exactly once.

// The markdown renderer is the heaviest thing on Home; load it only once
// there is a body to render. Until then the body shows as plain text.
const MarkdownText = React.lazy(() => import("./MarkdownText.jsx"));

function Markdown({ children }) {
  return (
    <Suspense fallback={<div className={styles.plain}>{children}</div>}>
      <MarkdownText>{children}</MarkdownText>
    </Suspense>
  );
}

async function call(auth, path, { method = "GET", body } = {}) {
  const token = await auth.getAccessToken();
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export default function HomeAnnouncements({ auth }) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(null); // null | "new" | announcement id
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const data = await call(auth, "/api/announcements");
      if (mine === seq.current) setState({ data, error: null, loading: false });
    } catch (err) {
      if (mine === seq.current) setState({ data: undefined, error: err.message || "Request failed", loading: false });
    }
  }, [auth]);
  useEffect(() => { load(); }, [load]);

  const split = useMemo(() => splitAnnouncements(state.data, showAll ? Infinity : ANNOUNCE_VISIBLE), [state.data, showAll]);
  const canPost = !!state.data?.canPost;

  // Move the seen marker past what is on screen. Best-effort: a failed write
  // only means the same posts show as new next visit.
  const upTo = split ? seenUpTo(split.shown, split.hidden) : null;
  useEffect(() => {
    if (!upTo) return;
    call(auth, "/api/announcements/seen", { method: "POST", body: { upTo } }).catch(() => {});
  }, [auth, upTo]);

  async function save(fields, id) {
    setBusy(true);
    setWriteError(null);
    try {
      const body = formToBody(fields);
      const res = id
        ? await call(auth, `/api/announcements/${id}`, { method: "PATCH", body })
        : await call(auth, "/api/announcements", { method: "POST", body });
      // Your own post isn't news to you.
      if (!id && res.announcement?.createdAt) {
        call(auth, "/api/announcements/seen", { method: "POST", body: { upTo: res.announcement.createdAt } }).catch(() => {});
      }
      setEditing(null);
      await load();
    } catch (err) {
      setWriteError(err.message || "Couldn't save the announcement.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    setBusy(true);
    setWriteError(null);
    try {
      await call(auth, `/api/announcements/${id}`, { method: "DELETE" });
      if (editing === id) setEditing(null);
      await load();
    } catch (err) {
      setWriteError(err.message || "Couldn't remove the announcement.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-label="Announcements">
      <div className={styles.head}>
        <h3 className={styles.title}>
          Announcements
          {split?.unread > 0 ? <span className={styles.newCount}>{split.unread} new</span> : null}
        </h3>
        {canPost && editing !== "new" ? (
          <button type="button" className={styles.newBtn} onClick={() => { setEditing("new"); setWriteError(null); }}>
            + New announcement
          </button>
        ) : null}
      </div>

      {writeError ? <div className="errorBanner" role="alert">{writeError}</div> : null}

      {editing === "new" ? (
        <AnnouncementForm
          busy={busy}
          maxBody={state.data?.maxBody}
          onSubmit={(f) => save(f, null)}
          onCancel={() => { setEditing(null); setWriteError(null); }}
        />
      ) : null}

      {state.loading ? (
        <SkeletonRows rows={2} label="Loading announcements" />
      ) : state.data === undefined ? (
        <p className={styles.unavailable}>Unavailable right now{state.error ? ` — ${state.error}` : ""}.</p>
      ) : split.shown.length === 0 ? (
        <p className={styles.quiet}>No announcements right now.</p>
      ) : (
        <>
          <ul className={styles.list}>
            {split.shown.map((a) => (
              <li key={a.id}>
                {editing === a.id ? (
                  <AnnouncementForm
                    initial={a}
                    busy={busy}
                    maxBody={state.data?.maxBody}
                    onSubmit={(f) => save(f, a.id)}
                    onCancel={() => { setEditing(null); setWriteError(null); }}
                  />
                ) : (
                  <AnnouncementItem
                    a={a}
                    canPost={canPost}
                    busy={busy}
                    onEdit={() => { setEditing(a.id); setWriteError(null); }}
                    onDelete={() => remove(a.id)}
                  />
                )}
              </li>
            ))}
          </ul>
          {split.hidden.length > 0 || showAll ? (
            <button type="button" className={styles.moreBtn} onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show fewer" : `Show all (${split.shown.length + split.hidden.length})`}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

export function AnnouncementItem({ a, canPost, busy, onEdit, onDelete }) {
  const long = isLongBody(a.body);
  const [open, setOpen] = useState(!long);
  const until = fmtShowUntil(a.showUntil);
  return (
    <article className={styles.item} data-unread={a.unread ? "1" : undefined} data-pinned={a.pinned ? "1" : undefined}>
      <header className={styles.itemHead}>
        <h4 className={styles.itemTitle}>
          {a.pinned ? <span className={styles.pin} title="Pinned" aria-label="Pinned">📌</span> : null}
          {a.title}
          {a.unread ? <span className={styles.newTag}>New</span> : null}
        </h4>
        <span className={styles.meta}>
          {a.authorName || "Leadership"} · <time dateTime={a.createdAt} title={fmtDate(a.createdAt)}>{timeAgo(a.createdAt) ?? "—"}</time>
          {wasEdited(a) ? <span title={`Edited ${fmtDate(a.updatedAt)}${a.editedByName ? ` by ${a.editedByName}` : ""}`}> · edited</span> : null}
          {until ? <> · until {until}</> : null}
        </span>
      </header>
      <div className={styles.body} data-folded={open ? undefined : "1"}>
        <Markdown>{a.body}</Markdown>
      </div>
      <div className={styles.itemFoot}>
        {long ? (
          <button type="button" className={styles.linkBtn} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Show less" : "Show more"}
          </button>
        ) : null}
        {canPost ? (
          <span className={styles.actions}>
            <button type="button" className={styles.smallBtn} onClick={onEdit} disabled={busy}>Edit</button>
            <ConfirmButton className={styles.dangerBtn} confirmLabel="Remove?" title="Take this announcement down" onConfirm={onDelete} disabled={busy}>
              Remove
            </ConfirmButton>
          </span>
        ) : null}
      </div>
    </article>
  );
}

export function AnnouncementForm({ initial, busy, maxBody, onSubmit, onCancel }) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [pinned, setPinned] = useState(!!initial?.pinned);
  const [showUntil, setShowUntil] = useState(initial?.showUntil ?? "");
  const [preview, setPreview] = useState(false);
  const idBase = initial?.id ?? "new";
  const ready = title.trim() && body.trim();

  function submit(e) {
    e.preventDefault();
    if (!ready || busy) return;
    onSubmit({ title, body, pinned, showUntil });
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <label className={styles.field} htmlFor={`ann-title-${idBase}`}>
        <span className={styles.label}>Title</span>
        <input
          id={`ann-title-${idBase}`}
          className={styles.input}
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Fleet tonight at 19:00"
        />
      </label>
      <div className={styles.field}>
        <div className={styles.labelRow}>
          <label className={styles.label} htmlFor={`ann-body-${idBase}`}>Announcement</label>
          <button type="button" className={styles.linkBtn} onClick={() => setPreview((v) => !v)}>
            {preview ? "Edit" : "Preview"}
          </button>
        </div>
        {preview ? (
          <div className={styles.preview}>
            {body.trim() ? <Markdown>{body}</Markdown> : <span className={styles.quiet}>Nothing to preview.</span>}
          </div>
        ) : (
          <textarea
            id={`ann-body-${idBase}`}
            className={styles.textarea}
            value={body}
            maxLength={maxBody || 10000}
            rows={8}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Markdown works here, the same as forum posts."
          />
        )}
      </div>
      <div className={styles.formRow}>
        <label className={styles.check}>
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
          Pin to the top
        </label>
        <label className={styles.check} htmlFor={`ann-until-${idBase}`}>
          Show until
          <input
            id={`ann-until-${idBase}`}
            type="date"
            className={styles.date}
            value={showUntil}
            min={eveToday()}
            onChange={(e) => setShowUntil(e.target.value)}
          />
        </label>
        {showUntil ? (
          <button type="button" className={styles.linkBtn} onClick={() => setShowUntil("")}>No end date</button>
        ) : (
          <span className={styles.hint}>Leave empty to keep it up until it&apos;s removed. Dates are EVE time.</span>
        )}
      </div>
      <div className={styles.formActions}>
        <button type="submit" className={styles.saveBtn} disabled={!ready || busy}>
          {busy ? "Saving…" : initial ? "Save" : "Post announcement"}
        </button>
        <button type="button" className={styles.cancelBtn} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
