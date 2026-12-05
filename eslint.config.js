import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

// Flat config. The goal here is to catch *correctness* foot-guns (undefined or
// unused vars, duplicate object keys, bad React hook deps, unreachable code) —
// not to enforce a style. Correctness rules are errors; stylistic ones stay
// warnings (or off) so a red lint always means a real problem.
export default [
  // `.wrangler/` holds the bundles `wrangler dev` writes; linting them buries
  // real findings under a thousand errors from generated code.
  { ignores: ["dist/**", ".wrangler/**", "node_modules/**", "**/*.min.js"] },

  js.configs.recommended,

  // Project-wide rule tuning. `catch {}` is the codebase's deliberate
  // best-effort pattern (localStorage, optional fetches), so an empty catch is
  // allowed; other empty blocks still error.
  {
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      // Some regexes deliberately match zero-width / BOM chars to strip them.
      "no-irregular-whitespace": ["error", { skipRegExps: true }],
    },
  },

  // Frontend (React, browser globals).
  {
    files: ["src/**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.browser, __APP_VERSION__: "readonly" },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { react, "react-hooks": reactHooks },
    settings: { react: { version: "detect" } },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      "react/react-in-jsx-scope": "off", // Vite/automatic JSX runtime
      "react/prop-types": "off", // untyped app, no prop-types
      "react/no-unescaped-entities": "off", // cosmetic; React renders ' and " fine
      "react/display-name": "off", // false-positives on react-markdown component maps
      "react-hooks/exhaustive-deps": "warn",
      // ignoreRestSiblings: `({ node, ...props })` is the standard way to strip
      // react-markdown's `node` prop before spreading onto a DOM element.
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },

  // Backend: Cloudflare Pages Functions, the Worker, and one-off scripts.
  {
    files: ["functions/**/*.js", "worker/**/*.js", "scripts/**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.worker,
        ...globals.node,
        fetch: "readonly",
        Response: "readonly",
        Request: "readonly",
        crypto: "readonly",
        AbortSignal: "readonly",
        HTMLRewriter: "readonly",
      },
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },

  // Tests run under Vitest globals.
  {
    files: ["**/*.test.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node, ...globals.vitest },
    },
  },

  // Config files themselves run in Node.
  {
    files: ["*.config.js", "*.config.mjs"],
    languageOptions: { sourceType: "module", globals: { ...globals.node } },
  },
];
