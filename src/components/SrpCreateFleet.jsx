import React, { useState } from "react";
import styles from "./SrpTab.module.css";
import { fmtMonth } from "./srpFormat.js";

export default function CreateFleet({ auth, onCreated, onBack }) {
  const [fleetName, setFleetName] = useState("");
  // Two date fields, not one: switching between "one op" and "whole month"
  // must not throw away what was already typed in the other.
  const [coversMonth, setCoversMonth] = useState(false);
  const [fleetDate,  setFleetDate]  = useState("");
  const [fleetMonth, setFleetMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [pingText,  setPingText]  = useState("");
  const [loading,   setLoading]   = useState(false);
  const [error,     setError]     = useState(null);

  const when = coversMonth ? fleetMonth : fleetDate;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!fleetName.trim() || !when) return;
    setLoading(true);
    setError(null);
    try {
      const token = await auth.getAccessToken();
      const body = {
        fleetName: fleetName.trim(),
        fleetDate: when,
        coversMonth,
        pingText: pingText.trim() || undefined,
      };
      const res = await fetch("/api/srp/fleets", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create fleet");
      onCreated(data.fleet.slug ?? data.fleet.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.stack}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <button type="button" className={styles.crumbLink} onClick={onBack}>Fleets</button>
        <span className={styles.crumbSep} aria-hidden="true">›</span>
        <span className={styles.crumbHere} aria-current="page">New fleet</span>
      </nav>

      <form className={`${styles.panel} ${styles.formNarrow}`} onSubmit={handleSubmit}>
        <h3 className={styles.panelTitle}>New SRP Fleet</h3>

        {error && <div className={styles.error}>⚠ {error}</div>}

        <div className={styles.fieldRow}>
          <label className={styles.label} htmlFor="srp-fleet-name">Fleet Name</label>
          <input
            id="srp-fleet-name"
            className={styles.input}
            type="text"
            placeholder="e.g. Wednesday EUTZ Cruisers"
            value={fleetName}
            onChange={(e) => setFleetName(e.target.value)}
            maxLength={200}
            required
          />
        </div>

        <div className={styles.fieldRow}>
          <span className={styles.label}>Covers</span>
          <div className={styles.segmented} role="group" aria-label="What this fleet covers">
            <button
              type="button"
              className={`${styles.segBtn} ${!coversMonth ? styles.segBtnOn : ""}`}
              onClick={() => setCoversMonth(false)}
              aria-pressed={!coversMonth}
            >
              A single op
            </button>
            <button
              type="button"
              className={`${styles.segBtn} ${coversMonth ? styles.segBtnOn : ""}`}
              onClick={() => setCoversMonth(true)}
              aria-pressed={coversMonth}
            >
              A whole month
            </button>
          </div>
        </div>

        <div className={styles.fieldRow}>
          <label className={styles.label} htmlFor="srp-fleet-when">{coversMonth ? "Month" : "Fleet Date / Time"}</label>
          {coversMonth ? (
            <input
              id="srp-fleet-when"
              className={styles.input}
              type="month"
              value={fleetMonth}
              onChange={(e) => setFleetMonth(e.target.value)}
              required
            />
          ) : (
            <input
              id="srp-fleet-when"
              className={styles.input}
              type="datetime-local"
              value={fleetDate}
              onChange={(e) => setFleetDate(e.target.value)}
              required
            />
          )}
          <span className={styles.fieldHint}>
            {coversMonth
              ? `Any loss from ${fmtMonth(fleetMonth)} belongs to this fleet — the general monthly SRP entry.`
              : "One night's fleet. Losses from far outside the date get a warning on submit."}
          </span>
        </div>

        <div className={styles.fieldRow}>
          <label className={styles.label} htmlFor="srp-fleet-ping">Ping Text (optional)</label>
          <textarea
            id="srp-fleet-ping"
            className={styles.textarea}
            placeholder="Paste the fleet ping here so members can verify they were on the fleet…"
            value={pingText}
            onChange={(e) => setPingText(e.target.value)}
            maxLength={5000}
          />
        </div>

        <div className={styles.formActions}>
          <button type="button" className={styles.btnGhost} onClick={onBack} disabled={loading}>
            Cancel
          </button>
          <button className={styles.btnPrimary} type="submit" disabled={loading || !fleetName.trim() || !when}>
            {loading ? "Creating…" : "Create Fleet"}
          </button>
        </div>
      </form>
    </div>
  );
}
