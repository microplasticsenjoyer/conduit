import React, { useEffect, useState } from "react";

// Two-click destructive action: first click arms the button (it turns red and
// shows confirmLabel), second click within the timeout commits. Clicking
// anything else or waiting simply disarms — no native confirm() dialogs.
// Pass the same className you'd give a normal button; the armed state is
// styled globally via [data-confirm-armed] (index.css).
export default function ConfirmButton({
  onConfirm,
  confirmLabel = "Confirm?",
  timeout = 3000,
  className,
  title,
  disabled,
  children,
  ...rest
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), timeout);
    return () => clearTimeout(t);
  }, [armed, timeout]);

  function handleClick() {
    if (armed) {
      setArmed(false);
      onConfirm();
    } else {
      setArmed(true);
    }
  }

  return (
    <button
      type="button"
      className={className}
      title={armed ? undefined : title}
      aria-label={armed ? confirmLabel : title}
      data-confirm-armed={armed || undefined}
      disabled={disabled}
      onClick={handleClick}
      onBlur={() => setArmed(false)}
      {...rest}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}
