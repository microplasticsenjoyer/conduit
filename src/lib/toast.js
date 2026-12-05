// Minimal module-level pub/sub for transient toast notifications.
// Any component calls showToast(message); the single mounted <Toast /> renders it.
//
// Optional second argument supports an action button (e.g. Undo):
//   showToast("Entry deleted", { actionLabel: "Undo", onAction: restore, duration: 6000 })

const listeners = new Set();
let counter = 0;

export function showToast(message, opts = {}) {
  counter += 1;
  const toast = {
    id: counter,
    message,
    actionLabel: opts.actionLabel || null,
    onAction: opts.onAction || null,
    duration: opts.duration || (opts.actionLabel ? 6000 : 1800),
  };
  for (const cb of listeners) cb(toast);
}

export function subscribeToast(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
