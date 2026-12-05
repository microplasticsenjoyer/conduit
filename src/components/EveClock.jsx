import React, { useEffect, useState } from "react";
import styles from "./EveClock.module.css";

// EVE time is UTC. A live UTC clock in the header saves everyone the "what's
// 19:00 EVE in my timezone" math when reading kill timestamps / the Killboard
// activity heatmap or setting a fleet time. Client-only, no API — just ticks
// off the local clock formatted as UTC HH:MM:SS.
function eveTime() {
  return new Date().toLocaleTimeString("en-GB", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "UTC",
  });
}

export default function EveClock() {
  const [now, setNow] = useState(eveTime);

  useEffect(() => {
    const id = setInterval(() => setNow(eveTime()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <span className={styles.clock} title="Current EVE time (UTC)">
      <span className={styles.label}>EVE</span>
      <time className={styles.time} dateTime={now}>{now}</time>
    </span>
  );
}
