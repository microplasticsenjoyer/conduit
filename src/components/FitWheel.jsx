import React from "react";
import styles from "./FitWheel.module.css";
import { buildFitWheel, polar, WHEEL } from "./killboardFit.js";
import { fmtIsk } from "../lib/format.js";

// The fitting circle for a kill mail, drawn the way zKillboard and the in-game
// fitting window draw one: the ship render in the middle, the three module racks
// packed around one outer ring, rigs and subsystems on a tighter inner ring, and
// each module's loaded charge in a smaller well just inside it.
//
// It is a *summary* — the itemised fit with per-item ISK stays below it, and
// drones and cargo aren't racks so they never appear here. Every module is also
// in that list, so the wheel is allowed to be the picture and the list the
// record.
//
// A rack is drawn with as many slots as the mail actually used (see
// buildFitWheel): the hull's real slot count isn't in a killmail, and drawing
// eight highs because most cruisers have them would be inventing the mail.
//
// All the geometry lives in killboardFit.js's WHEEL/FIT_RACKS/layoutWheel; this
// file just draws what buildFitWheel returns.

const IMG = "https://images.evetech.net";
const SIZE = WHEEL.size;
const C = SIZE / 2;

function arcPath(r, from, to) {
  const a = polar(C, C, r, from);
  const b = polar(C, C, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

const qtyOf = (it) => (it.qtyDestroyed || 0) + (it.qtyDropped || 0);

// The tooltip line for one item: what it is, how many, and whether it survived.
const describe = (it) =>
  `${it.name}${qtyOf(it) > 1 ? ` ×${qtyOf(it)}` : ""}${it.qtyDropped > 0 ? " (dropped)" : ""} — ${fmtIsk(it.value)}`;

// One position on a ring: a round well, the item's icon, and its stack count.
// `charge` marks the smaller wells that carry a module's loaded ammo — they sit
// on their own ring so the module row above stays a row of modules.
function Slot({ at, size, item, title, charge = false }) {
  const cls = [
    styles.slot,
    charge ? styles.slotCharge : "",
    item ? styles.slotFilled : styles.slotEmpty,
    item && item.qtyDropped > 0 ? styles.slotDropped : "",
  ].filter(Boolean).join(" ");
  const icon = Math.round(size * 0.72);
  const qty = item ? qtyOf(item) : 0;

  return (
    <g className={cls}>
      <circle cx={at.x} cy={at.y} r={size / 2} className={styles.slotBox}>
        <title>{title}</title>
      </circle>
      {item && (
        <image
          href={`${IMG}/types/${item.typeId}/icon?size=${charge ? 32 : 64}`}
          x={at.x - icon / 2} y={at.y - icon / 2} width={icon} height={icon}
          pointerEvents="none"
        />
      )}
      {/* A charge's count is its round count, which is the point of showing it.
          Seated inside the well rather than on its corner — the well is round,
          so a count on the bounding box's corner floats free of it. */}
      {qty > 1 && (
        <text className={styles.slotQty} x={at.x + size * 0.42} y={at.y + size * 0.44} textAnchor="end">
          {qty}
        </text>
      )}
    </g>
  );
}

export default function FitWheel({ shipTypeId, shipName, fit }) {
  const wheel = buildFitWheel(fit);
  if (!wheel.length) return null;

  const total = wheel.reduce((s, r) => s + r.filled, 0);

  return (
    <div className={styles.wrap}>
      <svg
        className={styles.svg}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="img"
        aria-label={`Fitting wheel: ${total} module${total === 1 ? "" : "s"} on ${shipName || "the hull"}`}
      >
        <defs>
          <clipPath id="fitWheelHull">
            <circle cx={C} cy={C} r={WHEEL.render} />
          </clipPath>
        </defs>

        {/* Hull backdrop + render. */}
        <circle className={styles.hullRing} cx={C} cy={C} r={WHEEL.hull} />
        {shipTypeId && (
          <image
            href={`${IMG}/types/${shipTypeId}/render?size=256`}
            x={C - WHEEL.render} y={C - WHEEL.render}
            width={WHEEL.render * 2} height={WHEEL.render * 2}
            clipPath="url(#fitWheelHull)"
            preserveAspectRatio="xMidYMid slice"
          />
        )}

        {wheel.map((rack) => {
          const label = polar(C, C, rack.labelRadius, (rack.arcFrom + rack.arcTo) / 2);
          return (
            <g key={rack.key}>
              <path className={styles.arc} d={arcPath(rack.radius, rack.arcFrom, rack.arcTo)} />
              <text
                className={styles.rackLabel}
                x={label.x}
                y={label.y}
                textAnchor="middle"
                dominantBaseline="middle"
              >
                {rack.label}
              </text>
              {rack.slots.map((s) => (
                <g key={s.index}>
                  <Slot
                    at={polar(C, C, rack.radius, s.angle)}
                    size={rack.box}
                    item={s.item}
                    title={s.item
                      ? `${rack.label} ${s.index}: ${describe(s.item)}`
                      : `${rack.label} ${s.index}: empty on the mail`}
                  />
                  {/* Loaded ammo, a step in from the module holding it. One
                      slot holds one charge; a mail listing more spreads them
                      either side rather than stacking them out of sight. */}
                  {s.charges.map((ch, i) => (
                    <Slot
                      key={`${ch.typeId}-${i}`}
                      at={polar(C, C, rack.chargeRadius, s.angle + (i - (s.charges.length - 1) / 2) * rack.pitch * 0.5)}
                      size={rack.chargeBox}
                      item={ch}
                      charge
                      title={`${rack.label} ${s.index} charge: ${describe(ch)}`}
                    />
                  ))}
                </g>
              ))}
            </g>
          );
        })}
      </svg>

      <p className={styles.caption}>
        Slots the mail recorded — a killmail doesn&apos;t carry the hull&apos;s rack sizes, so
        an empty slot past the last module isn&apos;t drawn.
        <span className={styles.legend}>
          <span className={styles.keyDropped} /> dropped
        </span>
      </p>
    </div>
  );
}
