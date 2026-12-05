import React from "react";
import Tabs from "./Tabs.jsx";
import styles from "./Inventory.module.css";
import InventorySales from "./InventorySales.jsx";
import DoctrineFittings from "./DoctrineFittings.jsx";
import DoctrineStock from "./DoctrineStock.jsx";
import { useDoctrineState } from "./useDoctrineState.js";

const INV_SUB_OPTIONS = [
  { value: "doctrines", label: "Fittings" },
  { value: "status",    label: "Stock Status" },
  { value: "sales",     label: "Sales" },
];

// The Doctrines tab (`?tab=inventory`). Shared state lives in
// useDoctrineState; each sub-tab renders from its own file.
export default function Inventory({ auth, sub = "doctrines", onSubChange }) {
  const d = useDoctrineState({ auth, sub, onSubChange });
  return (
    <div className={styles.root}>
      <Tabs value={sub} onChange={onSubChange} options={INV_SUB_OPTIONS} variant="sub" />
      {sub === "doctrines" && <DoctrineFittings d={d} />}
      {sub === "status" && <DoctrineStock d={d} />}
      {sub === "sales" && <InventorySales getAccessToken={d.getAccessToken} />}
    </div>
  );
}
