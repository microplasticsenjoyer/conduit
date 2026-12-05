import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import "./index.css";

// A link preview may tint theme-color (Discord's embed accent: a kill is
// green, a loss red — worker/index.js). Put the site's own back for the
// member's browser chrome. Mirrors index.html / _meta.js SITE_THEME_COLOR.
const themeColor = document.querySelector('meta[name="theme-color"]');
if (themeColor) themeColor.setAttribute("content", "#14100c");

createRoot(document.getElementById("root")).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
