import { useCallback, useEffect, useState } from "react";
import {
  NARROW_QUERY, LAYOUT_KEY, effectiveLayout, normalizeLayout, readNavLayout, saveNavLayout,
} from "./navMenus.js";

function matchesNarrow() {
  try { return typeof window !== "undefined" && !!window.matchMedia?.(NARROW_QUERY).matches; } catch { return false; }
}

/**
 * The top bar's layout (0.112.0): the five menus, or the classic tabs a member
 * can opt into from the footer. `pref` is what they chose, `layout` what is
 * drawn — always the menus on a phone. The choice is per browser, and follows a
 * change made in another tab of the same browser.
 */
export function useNavLayout() {
  const [pref, setPref] = useState(readNavLayout);
  const [narrow, setNarrow] = useState(matchesNarrow);

  useEffect(() => {
    let mq;
    try { mq = window.matchMedia?.(NARROW_QUERY); } catch { mq = null; }
    if (!mq) return undefined;
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    const onStorage = (e) => { if (e.key === LAYOUT_KEY) setPref(normalizeLayout(e.newValue)); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const choose = useCallback((value) => {
    const next = normalizeLayout(value);
    saveNavLayout(next);
    setPref(next);
  }, []);

  return { pref, layout: effectiveLayout(pref, narrow), narrow, choose };
}
