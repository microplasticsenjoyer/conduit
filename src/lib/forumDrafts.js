// Browser-local forum composer drafts. Persists an in-progress reply or new
// topic body to localStorage so an accidental navigation (or reload) doesn't
// throw away a long post. Scoped per topic / per category so two open drafts
// never collide. Cleared once the post is submitted. Never sent to the server.

const PREFIX = "conduit:forum:draft:";

// Build the storage key for a draft. `kind` is "reply" (keyed by topicId) or
// "topic" (keyed by categoryId); `id` scopes it to that thread/board.
export function draftKey(kind, id) {
  return `${PREFIX}${kind}:${id ?? "_"}`;
}

export function loadDraft(kind, id) {
  try {
    return localStorage.getItem(draftKey(kind, id)) || "";
  } catch {
    return "";
  }
}

// Save (or clear, when the body is blank) a draft. Blank bodies are removed so
// stale empty keys don't accumulate.
export function saveDraft(kind, id, body) {
  try {
    if (body && body.trim()) localStorage.setItem(draftKey(kind, id), body);
    else localStorage.removeItem(draftKey(kind, id));
  } catch {
    /* quota / disabled storage — drafts are best-effort */
  }
}

export function clearDraft(kind, id) {
  try {
    localStorage.removeItem(draftKey(kind, id));
  } catch {
    /* ignore */
  }
}
