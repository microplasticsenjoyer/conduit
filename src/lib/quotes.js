// Corp quotes (replace these with your own) shown on About and the loading screen (LoadingScreen.jsx, 0.163.0; they were the header's tagline), picked at random each time it shows.

export const QUOTES = [
  { text: "Fly what you can afford to lose.", by: "every corp, ever" },
  { text: "Undock. The market will still be there.", by: "a trader" },
  { text: "Local is quiet. Too quiet.", by: "a ratter" },
  { text: "Anchor up and broadcast for reps.", by: "an FC" },
  { text: "That was a good fight. Go again?", by: "a solo pilot" },
];

// Pick one quote at random. `rng` is injectable so tests can be deterministic.
// Returns null for an empty/invalid list so callers can fall back to the default tagline.

export function pickRandomQuote(quotes = QUOTES, rng = Math.random) {
  if (!Array.isArray(quotes) || quotes.length === 0) return null;
  const i = Math.floor(rng() * quotes.length);
  return quotes[i] ?? null;
}
