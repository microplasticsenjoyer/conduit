// React-free pieces of Admin → Health, so they can be tested in Node.

// One line on the credential four of the jobs below share. Its failure is the
// quiet kind — the killboard just reads "idle" — so it gets said out loud.
export function directorLine(director) {
  if (!director) return null;
  if (!director.configured) {
    return { tone: "dim", text: "Director authorization: not set up — the title refresh, killboard ingest, doctrine sales and corp outflow need one (Admin → Members)." };
  }
  const who = director.characterName ?? "unknown character";
  if (director.lastError) return { tone: "bad", text: `Director authorization: ${who} — ${director.lastError}` };
  return { tone: "ok", text: `Director authorization: ${who} — working.` };
}
