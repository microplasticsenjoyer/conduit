import React from "react";

// Shimmering placeholder bars for loading states (global .skeletonRow class in
// index.css). Render a stack sized roughly like the content it stands in for.
export default function SkeletonRows({ rows, label }) {
  return (
    <div aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeletonRow" />)}
    </div>
  );
}
