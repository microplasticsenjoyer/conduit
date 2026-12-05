import { useState, useEffect, useCallback } from "react";

// Discord account linking, mirroring the EVE SSO flow in eveAuth.js. The user
// starts the OAuth from the Profile tab; Discord redirects back to
// /discord/callback, where this hook exchanges the code via /api/discord/link
// (server-side, so the client secret never touches the browser).

const DISCORD_AUTHORIZE = "https://discord.com/oauth2/authorize";
// Must exactly match the redirect registered on the Discord application and the
// DISCORD_REDIRECT_URI constant in functions/api/_discord.js.
const REDIRECT_URI = "https://your-site.example/discord/callback";
const STATE_KEY = "conduit:discord:state";

/**
 * Pure. Why the Link Discord button cannot start right now, or null.
 *
 * `cfg` is the /api/discord/config body, or null when it could not be fetched.
 * Those two are different problems with different fixes, and before 0.108.1
 * they read the same: a click that landed before the config request finished —
 * or a config request that failed on a flaky connection — told the member
 * "Discord is not configured — contact the site admin".
 */
export function discordConfigProblem(cfg) {
  if (!cfg) return "Couldn't reach the site to start Discord linking — check your connection and try again.";
  if (!cfg.discordClientId) return "Discord is not configured — contact the site admin.";
  return null;
}

export function useDiscordLink(auth) {
  const [config, setConfig] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const [linking, setLinking] = useState(false);
  // Bumped after a successful link so the Profile tab refetches.
  const [linkedJustNow, setLinkedJustNow] = useState(0);
  // `{ username, sync }` from the link response (0.109.0): the first role sync
  // runs server-side as part of linking, and Profile says what it did instead
  // of leaving the member to read the outcome off the role table.
  const [lastLink, setLastLink] = useState(null);

  // Returns the config, or null when it could not be fetched. Called on mount
  // and again from linkDiscord when the first attempt has not landed (or
  // failed), so a click is never turned away for being early.
  const loadConfig = useCallback(async () => {
    try {
      const r = await fetch("/api/discord/config");
      if (!r.ok) return null;
      const cfg = await r.json();
      setConfig(cfg);
      return cfg;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => { loadConfig(); }, [loadConfig]);

  // Handle the Discord OAuth callback once on mount (lands on /discord/callback).
  useEffect(() => {
    if (window.location.pathname !== "/discord/callback") return;

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const oauthErr = params.get("error");
    const stored = sessionStorage.getItem(STATE_KEY);
    sessionStorage.removeItem(STATE_KEY);

    // Clean the URL back to the Profile tab regardless of outcome.
    window.history.replaceState({}, "", "/?tab=profile");

    if (oauthErr) {
      setLinkError(`Discord linking was canceled (${oauthErr}).`);
      return;
    }
    if (!code || !state || state !== stored) {
      setLinkError("Discord linking failed: state mismatch. Please try again.");
      return;
    }

    setLinking(true);
    (async () => {
      try {
        const token = await auth.getAccessToken();
        if (!token) throw new Error("Your EVE session expired — log in again.");
        const res = await fetch("/api/discord/link", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ code }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Linking failed");
        setLastLink({ username: data.discord?.username ?? null, sync: data.sync ?? null });
        setLinkedJustNow((n) => n + 1);
      } catch (e) {
        setLinkError(e.message);
      } finally {
        setLinking(false);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const linkDiscord = useCallback(async () => {
    setLinkError(null);
    const cfg = config ?? await loadConfig();
    const problem = discordConfigProblem(cfg);
    if (problem) {
      setLinkError(problem);
      return;
    }
    const state = crypto.randomUUID();
    sessionStorage.setItem(STATE_KEY, state);
    const params = new URLSearchParams({
      response_type: "code",
      client_id: cfg.discordClientId,
      scope: "identify",
      state,
      redirect_uri: REDIRECT_URI,
    });
    window.location.href = `${DISCORD_AUTHORIZE}?${params}`;
  }, [config, loadConfig]);

  return { linkDiscord, linking, linkError, linkedJustNow, lastLink, configReady: !!config };
}
