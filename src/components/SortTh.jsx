import React from "react";
import InfoTip from "./InfoTip.jsx";

// Sortable table header: a real <button> inside the <th> so sorting works from
// the keyboard, with aria-sort exposing the current order to screen readers.
// The button inherits the th's typography via the global .thSortBtn class.
//
// `info` (optional) is an explanation of the column, shown by an ⓘ beside the
// label on hover, focus and tap (InfoTip.jsx) — for what a member needs to
// know to read the column, which a hover-only `title` hides from a phone. The
// ⓘ is a SIBLING of the sort button, never inside it: a button in a button is
// invalid, and opening the tip must not re-sort.
export default function SortTh({ className, onClick, active, dir, title, info, infoAlign, children }) {
  const button = (
    <button type="button" className="thSortBtn" title={title} onClick={onClick}>
      {children}
    </button>
  );
  return (
    <th
      className={className}
      scope="col"
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
    >
      {info ? (
        <span className="thSortWrap">
          {button}
          <InfoTip align={infoAlign}>{info}</InfoTip>
        </span>
      ) : button}
    </th>
  );
}
