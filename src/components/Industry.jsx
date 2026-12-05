import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import StatTile from "./StatTile.jsx";
import styles from "./Industry.module.css";
import NetWorthChart from "./NetWorthChart.jsx";
import SkeletonRows from "./SkeletonRows.jsx";
import SortTh from "./SortTh.jsx";
import { readUrlParam, writeUrlParams } from "../lib/urlParams.js";
import { fmtIsk, timeAgo } from "../lib/format.js";
import { useNow } from "../lib/useNow.js";
import { showToast } from "../lib/toast.js";
import {
  sortAssetRows, assetCsv, bpLabel, jobProgress, jobStatusTone,
  marginTone, fmtMargin, fmtPlex, plexPending, networthComposition,
} from "./industryLogic.js";

// The Industry tab: everything the site knows about YOUR characters.
//
// THE COPY LEADS WITH WHO CAN SEE THIS, on every sub-tab, and that is a
// deliberate response to the timing rather than decoration. This ships one
// release after Admin → Outflow, which was explicitly about watching for
// theft; a member opening a tab full of their own wallet and hangar a month
// later, having just been asked to authorize six new permissions, is entitled
// to know which way the visibility runs. It runs one way: leadership sees none
// of it, enforced server-side by characters/_gate.js, not by this file.
//
// Sub-tabs follow the Doctrines pattern — managed here via lib/urlParams.js's
// MERGE helpers, not App's ?sub= machinery, because this tab owns its own &q=
// and App's other sub-tab handlers rebuild the query string rather than
// merging into it.

const SUBS = [
  { key: "overview", label: "Net worth" },
  { key: "assets", label: "Assets" },
  { key: "blueprints", label: "Blueprints" },
  { key: "jobs", label: "Jobs" },
  // Corp members only. A paid guest with the Industry add-on (0.108.0) sees
  // their OWN characters here; the pool is what corp members share with each
  // other, and /api/industry/pool 403s a guest regardless of this list.
  { key: "pool", label: "Shared pool", corpOnly: true },
];

async function authedGet(auth, path) {
  const token = await auth.getAccessToken();
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body;
}

/** PATCH one of the caller's characters — the endpoint My Characters uses. */
async function patchCharacter(auth, characterId, body) {
  const token = await auth.getAccessToken();
  const res = await fetch(`/api/characters/${characterId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || `Request failed (${res.status})`);
  return json;
}

/**
 * One paged list: page 0 on every change of `url` (debounced for a search box),
 * then "Load more" appends page N+1. The endpoints behind Assets, Blueprints
 * and Jobs page at 100 and always said `hasMore` — nothing read it, so a member
 * with 101 stacks silently saw 100 of them, and so did their CSV (0.107.0).
 *
 * A later page is applied only if `url` has not changed meanwhile: a Load more
 * resolving after the search was edited must not graft old rows onto new ones.
 */
function usePagedList(auth, url, { debounceMs = 0 } = {}) {
  const [state, setState] = useState({ data: null, rows: [], page: 0 });
  const [busy, setBusy] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState(null);
  const urlRef = useRef(url);
  urlRef.current = url;

  useEffect(() => {
    let live = true;
    // A new query starts over. Without this the old page count and `hasMore`
    // outlived the change, so pressing Load more before page 0 of the new
    // query arrived fetched page N+1 of it — and appended that to whatever
    // rows were on screen.
    setState((st) => ({ ...st, page: 0, data: st.data ? { ...st.data, hasMore: false } : st.data }));
    const t = setTimeout(() => {
      setBusy(true);
      authedGet(auth, url)
        .then((d) => { if (live) { setState({ data: d, rows: d.rows ?? [], page: 0 }); setErr(null); } })
        .catch((e) => { if (live) setErr(e.message); })
        .finally(() => { if (live) setBusy(false); });
    }, debounceMs);
    return () => { live = false; clearTimeout(t); };
  }, [auth, url, debounceMs]);

  const loadMore = useCallback(async () => {
    const forUrl = url;
    const next = state.page + 1;
    setLoadingMore(true);
    try {
      const d = await authedGet(auth, `${forUrl}${forUrl.includes("?") ? "&" : "?"}page=${next}`);
      if (urlRef.current !== forUrl) return;
      // Keep page 0's metadata (basis, truncated, …); only paging moves on.
      setState((st) => ({
        data: { ...st.data, hasMore: d.hasMore, buildCapped: st.data?.buildCapped || d.buildCapped },
        rows: [...st.rows, ...(d.rows ?? [])],
        page: next,
      }));
    } catch (e) {
      if (urlRef.current === forUrl) setErr(e.message);
    } finally {
      setLoadingMore(false);
    }
  }, [auth, url, state.page]);

  return {
    data: state.data, rows: state.rows, busy, err, loadingMore, loadMore,
    hasMore: !!state.data?.hasMore,
  };
}

function LoadMore({ list }) {
  if (!list.hasMore) return null;
  return (
    <button type="button" className={styles.moreBtn} onClick={list.loadMore} disabled={list.loadingMore}>
      {list.loadingMore ? "Loading…" : `Load more (${list.rows.length} shown)`}
    </button>
  );
}

/** "Profile → My Characters" as a real link where App handed us a navigator. */
function ProfileLink({ onNavigate }) {
  if (!onNavigate) return <>Profile → My Characters</>;
  return (
    <button type="button" className={styles.linkBtn} onClick={() => onNavigate("profile")}>
      Profile → My Characters
    </button>
  );
}

/** Appended to a query string: the character filter, when one is set. */
const charParam = (characterId) => (characterId ? `&characterId=${characterId}` : "");

export default function Industry({ auth, onNavigate, corpMember = true }) {
  const subs = corpMember ? SUBS : SUBS.filter((s) => !s.corpOnly);
  const subKeys = subs.map((s) => s.key);
  const [sub, setSub] = useState(() => {
    const s = readUrlParam("isub");
    return subKeys.includes(s) ? s : "overview";
  });

  // The characters behind every sub-tab, for the per-character filter and for
  // an empty state that can say WHY it is empty. Every list endpoint has
  // accepted ?characterId= (intersected with the caller's cluster server-side)
  // since 0.105.0; nothing sent it. Kept across sub-tabs, in the URL as &char=.
  const [characters, setCharacters] = useState(null);
  const [charFilter, setCharFilter] = useState(() => Number(readUrlParam("char")) || null);
  useEffect(() => {
    let live = true;
    authedGet(auth, "/api/characters")
      .then((d) => { if (live) setCharacters(d.characters ?? []); })
      // A failed read is "couldn't look", not "none tracked": leave it unknown,
      // so the page keeps the privacy line and never claims you have none.
      .catch(() => { if (live) setCharacters(null); });
    return () => { live = false; };
  }, [auth]);
  const tracked = (characters ?? []).filter((c) => c.status === "tracked");
  // A filter naming a character that is not a selectable option — removed,
  // paused, or from someone else's link — is dropped rather than applied
  // invisibly, which would show a mysteriously empty tab. Likewise when there
  // is only one tracked character and so no picker on screen to undo it.
  const activeChar = characters === null
    ? charFilter
    : (tracked.length > 1 && tracked.some((c) => c.characterId === charFilter) ? charFilter : null);
  const pickChar = (id) => {
    const next = Number(id) || null;
    setCharFilter(next);
    writeUrlParams({ char: next });
  };
  const noneTracked = characters !== null && tracked.length === 0;

  const changeSub = useCallback((next) => {
    setSub(next);
    // Clear the params belonging to the sub-tab being left, the Doctrines rule —
    // a &q= from the asset search means nothing on the jobs list.
    writeUrlParams({ isub: next === "overview" ? null : next, q: null, days: null });
  }, []);

  return (
    <div className={styles.wrap}>
      {/* On every sub-tab, not tucked into a tooltip on one of them. With no
          character read yet it joins the "add one" notice, so the empty page
          carries one box, not two that say nearly the same thing (0.162.0). */}
      {noneTracked ? (
        <p className={styles.warn}>
          <strong>None of your characters is being read yet.</strong> Add one — or
          switch Tracking on — under <ProfileLink onNavigate={onNavigate} />. What it
          reads is yours alone: leadership cannot see your assets, wallet or net worth.
        </p>
      ) : (
        <p className={styles.privacy}>
          <strong>This is yours alone.</strong> Leadership cannot see your assets,
          your wallet or your net worth — there is no admin view of any of it.
          {corpMember && (
            <>
              {" "}The one exception is the shared blueprint pool, which is off by
              default and turned on per character from <ProfileLink onNavigate={onNavigate} />.
            </>
          )}
        </p>
      )}

      <nav className={styles.subTabs} aria-label="Industry sections">
        {subs.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`${styles.subTab} ${sub === s.key ? styles.subTabOn : ""}`}
            aria-current={sub === s.key ? "page" : undefined}
            onClick={() => changeSub(s.key)}
          >
            {s.label}
          </button>
        ))}
      </nav>

      {/* Only where it filters something, and only with a choice to make. */}
      {tracked.length > 1 && ["assets", "blueprints", "jobs"].includes(sub) && (
        <label className={styles.charPick}>
          Character{" "}
          <select className={styles.select} value={activeChar ?? ""} onChange={(e) => pickChar(e.target.value)}>
            <option value="">All characters</option>
            {tracked.map((c) => (
              <option key={c.characterId} value={c.characterId}>{c.characterName}</option>
            ))}
          </select>
        </label>
      )}

      {sub === "overview"   && <Overview auth={auth} onNavigate={onNavigate} />}
      {sub === "assets"     && <Assets auth={auth} characterId={activeChar} />}
      {sub === "blueprints" && <Blueprints auth={auth} characterId={activeChar} />}
      {sub === "jobs"       && <Jobs auth={auth} characterId={activeChar} />}
      {sub === "pool" && corpMember && <Pool auth={auth} onNavigate={onNavigate} />}
    </div>
  );
}

/* ── Net worth ─────────────────────────────────────────────────────────── */

function Overview({ auth, onNavigate }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState(null);
  const [days, setDays] = useState(() => Number(readUrlParam("days")) || 90);
  // Bumped after a PLEX / corp-wallet change so the figures re-read.
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let live = true;
    setBusy(true);
    authedGet(auth, `/api/characters/networth?days=${days}`)
      .then((d) => { if (live) { setData(d); setErr(null); } })
      .catch((e) => { if (live) setErr(e.message); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [auth, days, reloadKey]);

  if (busy && !data) return <SkeletonRows rows={6} label="Loading net worth" />;
  // Blank the view only when there is nothing to keep. A failed switch of the
  // window used to replace every loaded tile with the error.
  if (err && !data) return <div className={styles.error}>{err}</div>;

  const cur = data?.current;
  const anyPlex = (data?.breakdown ?? []).some((b) => b.plexUnits > 0);
  if (!cur) {
    return (
      <div className={styles.empty}>
        <p>No readings yet.</p>
        <p className={styles.emptyHint}>
          Add a character under <ProfileLink onNavigate={onNavigate} /> and the
          first figures appear within about half an hour.
        </p>
      </div>
    );
  }

  return (
    <div className={styles.section}>
      {err && <div className={styles.error}>{err}</div>}
      <div className={styles.tiles}>
        <StatTile label="Total" value={fmtIsk(cur.totalValue)} big />
        <StatTile label="Wallet" value={fmtIsk(cur.walletBalance)} />
        <StatTile label="Assets" value={fmtIsk(cur.assetValue)} />
        <StatTile label="Sell orders" value={fmtIsk(cur.sellOrderValue)} />
        <StatTile label="Buy escrow" value={fmtIsk(cur.buyEscrow)} />
        {/* Only when there is something in them — two tiles reading 0 for a
            feature most members do not use would be noise. */}
        {cur.plexValue > 0 && <StatTile label="PLEX vault" value={fmtIsk(cur.plexValue)} />}
        {cur.corpWallets > 0 && <StatTile label="Corp wallets" value={fmtIsk(cur.corpWalletValue)} />}
      </div>

      <Composition cur={cur} />

      <div className={styles.windowRow}>
        {(data.windows ?? [30, 90, 365, 730]).map((d) => (
          <button
            key={d}
            type="button"
            className={`${styles.chip} ${days === d ? styles.chipOn : ""}`}
            aria-pressed={days === d}
            onClick={() => { setDays(d); writeUrlParams({ days: d === 90 ? null : d }); }}
          >
            {d}d
          </button>
        ))}
      </div>

      <NetWorthChart series={data.series} />
      {data.historyTruncated && (
        <p className={styles.note}>
          This window has more readings than one load fetches, so the oldest
          days are left off the chart. Pick a shorter window to see all of it.
        </p>
      )}

      {/* Never silently absent from the total. */}
      {!!data.pending?.length && (
        <p className={styles.warn}>
          Not counted yet:{" "}
          {data.pending.map((p) => `${p.characterName}${p.revoked ? " (needs re-authorize)" : ""}`).join(", ")}.
        </p>
      )}
      {/* Also absent from the total, but by request rather than by fault — so
          it says so in its own line rather than joining the warning above. */}
      {!!data.paused?.length && (
        <p className={styles.note}>
          Tracking off: {data.paused.map((p) => p.characterName).join(", ")}.
          Turn it back on in <ProfileLink onNavigate={onNavigate} />.
        </p>
      )}

      <h3 className={styles.h3}>By character</h3>
      <table className={`dataTable scrollTable ${styles.table}`}>
        <thead>
          <tr>
            <th>Character</th><th>Wallet</th><th>Assets</th>
            <th>Orders</th>{anyPlex && <th>PLEX vault</th>}<th>Total</th><th>Read</th>
          </tr>
        </thead>
        <tbody>
          {data.breakdown.map((b) => (
            <tr key={b.characterId}>
              <td>{b.characterName}</td>
              {/* null wallet means "not read", which is not zero. */}
              <td>{Number.isFinite(b.wallet) ? fmtIsk(b.wallet) : "—"}</td>
              <td>
                {fmtIsk(b.assets)}
                {/* Assets only — an unpriced PLEX vault says so in its own
                    column, and must not send anyone hunting for an asset. */}
                {(b.assetUnpricedItems ?? b.unpricedItems) > 0 && (
                  <span className={styles.note} title="Counted as unpriced, never as zero">
                    {" "}+{b.assetUnpricedItems ?? b.unpricedItems} unpriced
                  </span>
                )}
              </td>
              <td>{fmtIsk(b.sellOrders + b.escrow)}</td>
              {anyPlex && (
                <td>
                  {/* Units with no value = PLEX had no price at that reading:
                      unpriced, never 0. */}
                  {b.plexUnits > 0
                    ? (Number.isFinite(b.plexValue) ? fmtIsk(b.plexValue) : <span className={styles.dim}>unpriced</span>)
                    : "—"}
                </td>
              )}
              <td className={styles.strong}>{fmtIsk(b.total)}</td>
              <td className={styles.dim}>{b.capturedAt ? timeAgo(b.capturedAt) : b.capturedOn}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Hidden, not broken, until the 0.111.0 migration is applied. */}
      {data.extrasAvailable !== false && (
        <>
          <CorpWallets auth={auth} list={data.corpWallets ?? []} onChanged={reload} onNavigate={onNavigate} />
          <PlexVaults auth={auth} data={data} onChanged={reload} onNavigate={onNavigate} />
        </>
      )}

      {/* Served by the API rather than written here, so the disclosure and the
          number it qualifies cannot drift apart. Permanently visible. */}
      <section className={styles.exclusions}>
        <h3 className={styles.h3}>What this number leaves out</h3>
        <ul className={styles.exList}>
          {(data.exclusions ?? []).map((e) => (
            <li key={e.key}>
              <strong>{e.label}</strong> — {e.detail}
            </li>
          ))}
        </ul>
        {cur.unknownLocations > 0 && (
          <p className={styles.note}>
            {cur.unknownLocations} location{cur.unknownLocations === 1 ? "" : "s"} could
            not be named. The items in them are still counted.
          </p>
        )}
      </section>
    </div>
  );
}

/**
 * The corp wallets the member's characters can see (0.111.0), counted or not.
 *
 * The switch is per CORP here, though it is stored per character: a corp two
 * of your characters can see is one wallet, and is counted once, so the switch
 * sets every character that reads it.
 */
// Exported (like Fund.jsx's charts) so industryRender.test.js can mount them
// with data: inside Overview they only render after an effect has fetched,
// and renderToString never runs effects.
export function CorpWallets({ auth, list, onChanged, onNavigate }) {
  const [busy, setBusy] = useState(null);

  const toggle = async (c) => {
    setBusy(c.corporationId);
    try {
      const next = !c.counted;
      for (const ch of c.characters) {
        await patchCharacter(auth, ch.characterId, { countCorpWallet: next });
      }
      showToast(next
        ? `${c.corporationName ?? "That corp"}'s wallet now counts toward your net worth.`
        : `${c.corporationName ?? "That corp"}'s wallet no longer counts.`);
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(null);
      // Either way: one corp is one switch per reading character, so a failure
      // part-way leaves some flipped — re-read rather than show a guess.
      onChanged();
    }
  };

  return (
    <section className={styles.extras}>
      <h3 className={styles.h3}>Corp wallets</h3>
      {list.length ? (
        <>
          <table className={`dataTable scrollTable ${styles.table}`}>
            <thead>
              <tr><th>Corporation</th><th>Balance</th><th>Read via</th><th>Read</th><th>Counted</th></tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.corporationId}>
                  <td>
                    {c.corporationName ?? `Corporation ${c.corporationId}`}
                    {c.ticker && <span className={styles.dim}> [{c.ticker}]</span>}
                  </td>
                  <td className={c.counted ? styles.strong : styles.dim}>{fmtIsk(c.balance)}</td>
                  <td>{c.characters.map((x) => x.characterName).join(", ")}</td>
                  <td className={styles.dim}>{c.capturedAt ? timeAgo(c.capturedAt) : c.capturedOn}</td>
                  <td>
                    <label className={styles.toggle}>
                      <input
                        type="checkbox"
                        checked={c.counted}
                        disabled={busy === c.corporationId}
                        onChange={() => toggle(c)}
                      />
                      {c.counted ? "Yes" : "No"}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.note}>
            All seven divisions, counted once per corp however many of your
            characters can see it. Your main corporation&rsquo;s wallet is never
            counted.
          </p>
        </>
      ) : (
        <p className={styles.note}>
          Keep ISK in a corp of your own? On <ProfileLink onNavigate={onNavigate} />,
          choose <strong>Count its corp wallet</strong> on the character that
          holds the Accountant (or Director) role in it. Your main
          corporation&rsquo;s wallet is never counted.
        </p>
      )}
    </section>
  );
}

/**
 * PLEX vault entries (0.111.0).
 *
 * ENTERED, because EVE publishes no PLEX vault endpoint at all. The vault is
 * per ACCOUNT and shared by its characters, so this is an "add a vault"
 * editor rather than a box on every character — a box per character invites
 * entering one account's vault three times.
 */
export function PlexVaults({ auth, data, onChanged, onNavigate }) {
  const entries = data.plexVaults ?? [];
  const eligible = (data.plexEligible ?? [])
    .filter((c) => !entries.some((e) => e.characterId === c.characterId));
  const [drafts, setDrafts] = useState({});
  const [addChar, setAddChar] = useState("");
  const [addQty, setAddQty] = useState("");
  const [busy, setBusy] = useState(null);

  const save = async (characterId, raw, { cleared = false } = {}) => {
    const text = String(raw ?? "").trim();
    const quantity = cleared || text === "" ? null : Number(text);
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) {
      showToast("Enter a whole number of PLEX.");
      return false;
    }
    setBusy(characterId);
    try {
      await patchCharacter(auth, characterId, { plexVault: quantity });
      showToast(quantity
        ? "Saved — it's in your total from the next reading, usually within a few minutes."
        : "PLEX vault cleared.");
      setDrafts((d) => { const next = { ...d }; delete next[characterId]; return next; });
      onChanged();
      return true;
    } catch (e) {
      showToast(e.message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const add = async () => {
    if (!addChar) return;
    if (await save(Number(addChar), addQty)) { setAddChar(""); setAddQty(""); }
  };

  return (
    <section className={styles.extras}>
      <h3 className={styles.h3}>PLEX vault</h3>
      <p className={styles.note}>
        EVE doesn&rsquo;t let any outside site read the PLEX vault, so enter it
        here — <strong>once per account</strong>, since an account&rsquo;s
        characters share one vault. It is valued at Jita sell with each reading;
        update it when you buy, sell or redeem PLEX. PLEX in a hangar is already
        counted as an asset.
      </p>
      {!!entries.length && (
        <ul className={styles.plexList}>
          {entries.map((e) => {
            const draft = drafts[e.characterId];
            const value = draft ?? String(e.quantity);
            const row = (data.breakdown ?? []).find((b) => b.characterId === e.characterId);
            const pending = plexPending(e.characterId, e.quantity, data.breakdown);
            return (
              <li key={e.characterId} className={styles.plexRow}>
                <span className={styles.plexName}>{e.characterName}&rsquo;s account</span>
                <input
                  className={styles.qty}
                  type="number" min="0" step="1" inputMode="numeric"
                  aria-label={`PLEX in ${e.characterName}'s account vault`}
                  value={value}
                  onChange={(ev) => setDrafts((d) => ({ ...d, [e.characterId]: ev.target.value }))}
                />
                <button
                  type="button" className={styles.btn}
                  disabled={busy === e.characterId || draft === undefined || draft === String(e.quantity)}
                  onClick={() => save(e.characterId, value)}
                >
                  Save
                </button>
                <button
                  type="button" className={styles.linkBtn}
                  disabled={busy === e.characterId}
                  onClick={() => save(e.characterId, null, { cleared: true })}
                >
                  Clear
                </button>
                <span className={styles.dim}>
                  {e.notRead
                    ? "not counted while this character isn't being read"
                    : e.revoked
                    ? "re-authorize this character to update it — its last reading still counts"
                    : pending
                    ? `${fmtPlex(e.quantity)} — counted from the next reading`
                    : Number.isFinite(row?.plexValue) ? fmtIsk(row.plexValue) : "unpriced at last reading"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {eligible.length ? (
        <div className={styles.plexRow}>
          <select
            className={styles.select}
            aria-label="Character whose account vault this is"
            value={addChar}
            onChange={(e) => setAddChar(e.target.value)}
          >
            <option value="">{entries.length ? "Another account…" : "Pick a character on the account…"}</option>
            {eligible.map((c) => (
              <option key={c.characterId} value={c.characterId}>{c.characterName}</option>
            ))}
          </select>
          <input
            className={styles.qty}
            type="number" min="0" step="1" inputMode="numeric"
            placeholder="PLEX"
            aria-label="PLEX in the vault"
            value={addQty}
            onChange={(e) => setAddQty(e.target.value)}
          />
          <button
            type="button" className={styles.btn}
            disabled={!addChar || addQty.trim() === "" || busy !== null}
            onClick={add}
          >
            Add
          </button>
        </div>
      ) : !entries.length && (
        <p className={styles.note}>
          Track a character on <ProfileLink onNavigate={onNavigate} /> first —
          the vault is valued as part of its reading.
        </p>
      )}
    </section>
  );
}


// What the total is made of: one bar per component, longest first, each with
// its figure and share. Bars in one color rather than a stacked bar in six —
// the lengths are what is being compared, and every row is named, so nothing
// here depends on matching a color to a legend.
function Composition({ cur }) {
  const comp = networthComposition(cur);
  if (!comp || comp.parts.length < 2) return null;
  return (
    <div className={styles.comp}>
      <h3 className={styles.h3}>What it is made of</h3>
      <ul className={styles.compList}>
        {comp.parts.map((p) => (
          <li key={p.key} className={styles.compRow}>
            <span className={styles.compLabel}>{p.label}</span>
            <span className={styles.compTrack} aria-hidden="true">
              <span className={styles.compFill} style={{ width: `${Math.max(1, p.rel * 100)}%` }} />
            </span>
            <span className={styles.compValue}>{fmtIsk(p.value)}</span>
            <span className={styles.compPct}>{p.share < 0.01 ? "<1%" : `${Math.round(p.share * 100)}%`}</span>
          </li>
        ))}
      </ul>
      {comp.unread.length > 0 && (
        <p className={styles.note}>
          Not read this time, so not shown: {comp.unread.join(", ")}.
        </p>
      )}
    </div>
  );
}

/* ── Assets ────────────────────────────────────────────────────────────── */

function Assets({ auth, characterId }) {
  const [q, setQ] = useState(() => readUrlParam("q") ?? "");
  const [sort, setSort] = useState({ key: "value", dir: "desc" });
  const list = usePagedList(
    auth, `/api/characters/assets?q=${encodeURIComponent(q)}${charParam(characterId)}`, { debounceMs: 250 },
  );
  const { data, busy, err } = list;

  const rows = useMemo(() => sortAssetRows(list.rows, sort.key, sort.dir), [list.rows, sort]);

  const onSort = (key) => setSort((s) => ({
    key, dir: s.key === key && s.dir === "desc" ? "asc" : "desc",
  }));

  const download = () => {
    const blob = new Blob([assetCsv(rows)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "conduit-assets.csv";
    a.click();
    // Revoked on a delay: revoking in the same tick can cancel the download in
    // Safari and older Firefox before it has started.
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className={styles.section}>
      <div className={styles.toolbar}>
        <input
          className={styles.search}
          placeholder="Search your items…"
          aria-label="Search your items"
          value={q}
          onChange={(e) => { setQ(e.target.value); writeUrlParams({ q: e.target.value || null }); }}
        />
        <button type="button" className={styles.btn} onClick={download} disabled={!rows.length}>
          ⭳ CSV
        </button>
      </div>

      {err && <div className={styles.error}>{err}</div>}
      {busy && !data ? <SkeletonRows rows={8} label="Loading assets" /> : (
        <>
          {data?.truncated && (
            <p className={styles.warn}>
              Showing the first matches only — narrow the search to be sure you are
              seeing everything.
            </p>
          )}
          {/* Pages arrive most valuable first, so a re-sort orders only what
              has loaded — say so rather than let "A→Z" look complete. */}
          {list.hasMore && !(sort.key === "value" && sort.dir === "desc") && (
            <p className={styles.note}>
              Sorted within the {list.rows.length} items loaded so far — load more to include the rest.
            </p>
          )}
          <table className={`dataTable scrollTable ${styles.table}`}>
            <thead>
              <tr>
                <SortTh onClick={() => onSort("name")} active={sort.key === "name"} dir={sort.dir}>Item</SortTh>
                <SortTh onClick={() => onSort("quantity")} active={sort.key === "quantity"} dir={sort.dir}>Qty</SortTh>
                <SortTh onClick={() => onSort("character")} active={sort.key === "character"} dir={sort.dir}>Character</SortTh>
                <SortTh onClick={() => onSort("location")} active={sort.key === "location"} dir={sort.dir}>Location</SortTh>
                <SortTh onClick={() => onSort("value")} active={sort.key === "value"} dir={sort.dir}>Est. value</SortTh>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                // location_flag is part of the table's key: the same item in two
                // hangar divisions at one station is two rows, and without it
                // here those two rows shared a React key.
                <tr key={`${r.characterId}-${r.locationId}-${r.locationFlag}-${r.typeId}-${r.isSingleton}`}>
                  <td>{r.typeName ?? `Type ${r.typeId}`}</td>
                  <td>{r.quantity.toLocaleString("en-US")}</td>
                  <td className={styles.dim}>{r.characterName}</td>
                  <td>
                    {/* "could not be named", never "could not be read" — ESI
                        returns assets in a structure regardless of docking
                        rights, so the items ARE counted. */}
                    {r.locationName ?? <span className={styles.dim}>Unnamed location</span>}
                    <span className={styles.flag}> {r.locationFlag}</span>
                  </td>
                  <td>{r.estValue === null ? <span className={styles.dim}>unpriced</span> : fmtIsk(r.estValue)}</td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={5} className={styles.dim}>{q ? "Nothing matches." : "No items read yet."}</td></tr>
              )}
            </tbody>
          </table>
          <LoadMore list={list} />
        </>
      )}
    </div>
  );
}

/* ── Blueprints ────────────────────────────────────────────────────────── */

function Blueprints({ auth, characterId }) {
  const [q, setQ] = useState("");
  const [build, setBuild] = useState(false);
  const list = usePagedList(
    auth,
    `/api/industry/blueprints?q=${encodeURIComponent(q)}${build ? "&build=1" : ""}${charParam(characterId)}`,
    { debounceMs: 250 },
  );
  const { data, busy, err } = list;

  return (
    <div className={styles.section}>
      <div className={styles.toolbar}>
        <input
          className={styles.search}
          placeholder="Search your blueprints…"
          aria-label="Search your blueprints"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className={styles.toggle}>
          <input type="checkbox" checked={build} onChange={(e) => setBuild(e.target.checked)} />
          Show build cost
        </label>
      </div>

      {err && <div className={styles.error}>{err}</div>}
      {/* Attached to every cost shown, because a build cost claiming a
          structure bonus it cannot verify is the claim this app refuses. */}
      {build && data?.basis && <p className={styles.note}>{data.basis}</p>}
      {build && data?.buildCapped && (
        <p className={styles.note}>
          Only part of this page was costed — a blank cost is not yet worked out,
          not free. Narrow the search to cost the rest.
        </p>
      )}

      {busy && !data ? <SkeletonRows rows={8} label="Loading blueprints" /> : (
        <table className={`dataTable scrollTable ${styles.table}`}>
          <thead>
            <tr>
              <th>Blueprint</th><th>Research</th><th>Character</th>
              {build && <><th>Cost</th><th>Revenue</th><th>Margin</th></>}
            </tr>
          </thead>
          <tbody>
            {list.rows.map((r) => (
              <tr key={r.itemId}>
                <td>{r.typeName ?? `Type ${r.typeId}`}</td>
                <td className={styles.mono}>{bpLabel(r)}</td>
                <td className={styles.dim}>{r.characterName}</td>
                {build && (
                  <>
                    <td>{r.build?.cost == null ? "—" : fmtIsk(r.build.cost)}</td>
                    <td>{r.build?.revenue == null ? "—" : fmtIsk(r.build.revenue)}</td>
                    <td className={styles[`margin_${marginTone(r.build?.margin)}`]}
                        title={r.build?.reason ?? undefined}>
                      {fmtMargin(r.build?.margin)}
                      {/* The reason is why a cell is blank. A blank with no
                          explanation sends a builder nowhere. */}
                      {r.build?.reason && <span className={styles.why}> ⓘ</span>}
                    </td>
                  </>
                )}
              </tr>
            ))}
            {!list.rows.length && (
              <tr><td colSpan={build ? 6 : 3} className={styles.dim}>{q ? "Nothing matches." : "No blueprints."}</td></tr>
            )}
          </tbody>
        </table>
      )}
      <LoadMore list={list} />
    </div>
  );
}

/* ── Jobs ──────────────────────────────────────────────────────────────── */

function Jobs({ auth, characterId }) {
  const [filter, setFilter] = useState("active");
  // Without this the progress bars are computed once at mount and a countdown
  // never counts down.
  const now = useNow(30_000);

  const list = usePagedList(auth, `/api/industry/jobs?status=${filter}${charParam(characterId)}`);
  const { data, busy, err } = list;
  // Counted over every loaded page — the server's `ready` is per page.
  const ready = list.rows.filter((j) => j.state === "ready").length;

  return (
    <div className={styles.section}>
      <div className={styles.toolbar}>
        {[["active", "In progress"], ["done", "Delivered"], ["", "All"]].map(([v, label]) => (
          <button
            key={v || "all"}
            type="button"
            className={`${styles.chip} ${filter === v ? styles.chipOn : ""}`}
            aria-pressed={filter === v}
            onClick={() => setFilter(v)}
          >
            {label}
          </button>
        ))}
        {ready > 0 && <span className={styles.ready}>{ready}{list.hasMore ? "+" : ""} ready to collect</span>}
      </div>

      {err && <div className={styles.error}>{err}</div>}
      {busy && !data ? <SkeletonRows rows={6} label="Loading jobs" /> : (
        <div className={styles.jobList}>
          {list.rows.map((j) => {
            const p = jobProgress(j, now);
            return (
              <div key={j.jobId} className={styles.job}>
                <div className={styles.jobHead}>
                  <span className={styles.jobName}>{j.productName ?? j.blueprintName ?? `Job ${j.jobId}`}</span>
                  <span className={`${styles.jobState} ${styles[`state_${jobStatusTone(j.state)}`]}`}>
                    {j.state}
                  </span>
                </div>
                <div className={styles.jobMeta}>
                  {j.activity} · {j.runs ?? "?"} runs · {j.characterName}
                  {/* Surfaced because a member looking at "my jobs" otherwise
                      cannot tell why a corp job is in the list. */}
                  {j.installerId && j.installerId !== j.characterId && (
                    <span className={styles.dim}> · corp job</span>
                  )}
                </div>
                {p.pct !== null && (
                  <div
                    className={styles.bar}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(p.pct * 100)}
                    aria-valuetext={p.label}
                  >
                    <div className={styles.barFill} style={{ width: `${Math.round(p.pct * 100)}%` }} />
                    <span className={styles.barLabel}>{p.label}</span>
                  </div>
                )}
              </div>
            );
          })}
          {!list.rows.length && <p className={styles.dim}>No jobs.</p>}
        </div>
      )}
      <LoadMore list={list} />
    </div>
  );
}

/* ── Shared pool ───────────────────────────────────────────────────────── */

function Pool({ auth, onNavigate }) {
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      setBusy(true);
      authedGet(auth, `/api/industry/pool?q=${encodeURIComponent(q)}`)
        .then((d) => { if (live) { setData(d); setErr(null); } })
        .catch((e) => { if (live) setErr(e.message); })
        .finally(() => { if (live) setBusy(false); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [auth, q]);

  return (
    <div className={styles.section}>
      {/* States the contract from both sides: what a sharer gives up, and what
          a reader is being shown. */}
      <p className={styles.note}>
        Blueprints corp members have chosen to share. A shared blueprint shows its
        type, research and owner — never where it is kept, and never anything
        about that member's assets or ISK. Turn sharing on per character in{" "}
        <ProfileLink onNavigate={onNavigate} />.
      </p>

      <div className={styles.toolbar}>
        <input
          className={styles.search}
          placeholder="Search the pool…"
          aria-label="Search the shared blueprint pool"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {data && (
          <span className={styles.dim}>
            {data.sharers} character{data.sharers === 1 ? "" : "s"} sharing
            {!data.sharing && " · yours are not shared"}
          </span>
        )}
      </div>

      {err && <div className={styles.error}>{err}</div>}
      {busy && !data ? <SkeletonRows rows={6} label="Loading pool" /> : (
        <table className={`dataTable scrollTable ${styles.table}`}>
          <thead>
            <tr><th>Blueprint</th><th>Originals</th><th>Copies</th><th>Best ME</th><th>Who to ask</th></tr>
          </thead>
          <tbody>
            {(data?.groups ?? []).map((g) => (
              <tr key={g.typeId}>
                <td>{g.typeName ?? `Type ${g.typeId}`}</td>
                <td>{g.originals || "—"}</td>
                <td>{g.copies || "—"}</td>
                <td className={styles.mono}>{g.bestMe}</td>
                <td className={styles.dim}>{g.owners.join(", ")}</td>
              </tr>
            ))}
            {!data?.groups?.length && (
              <tr><td colSpan={5} className={styles.dim}>Nobody is sharing yet.</td></tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
