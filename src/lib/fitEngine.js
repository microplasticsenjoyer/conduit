// Fleet Comp's fit calculator: EVEShip.fit's dogma engine, loaded on demand.
//
// Imported dynamically (FleetComp.jsx's useFitStats), and only once a fleet
// page has a pasted fit on it, so the engine (~0.5 MB of WebAssembly) and the
// EVE static data it calculates from (~2.3 MB gzipped, see vite.config.js's
// esfSdePlugin) never load for anyone who doesn't look at one. Both are hashed
// assets, so the browser keeps them across visits.
//
// Needs 'wasm-unsafe-eval' in the CSP's script-src (public/_headers) — that
// permits compiling WebAssembly, nothing else; JS eval stays blocked.

import wasmUrl from "@eveshipfit/dogma-engine/esf_dogma_engine_bg.wasm?url";
import sde from "virtual:esf-sde";
import { skillTypeIds } from "./sdeSkills.js";
import { createCalculator } from "./fitCalculator.js";

let loading = null;

/**
 * Resolves to `calculateFit(eft, skillLevel)` → a summarizeCalculation result,
 * or `{ error }` for a fit the engine can't read. Loads once per page; a
 * failed load is forgotten so the next call retries.
 */
export function loadFitEngine() {
  if (!loading) {
    loading = (async () => {
      const engine = await import("@eveshipfit/dogma-engine");
      await engine.default({ module_or_path: wasmUrl });

      const res = await fetch(sde.url);
      if (!res.ok) throw new Error(`Couldn't load the ship data (HTTP ${res.status})`);
      let bytes = new Uint8Array(await res.arrayBuffer());
      // Unpack by the bytes, not by the file name: anything between here and
      // the asset that transparently decodes a .gz would otherwise hand
      // DecompressionStream data that is no longer gzip.
      if (sde.gzip && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        if (typeof DecompressionStream !== "function") throw new Error("This browser can't unpack the ship data");
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      }
      engine.load_sde(bytes);
      return createCalculator(engine, skillTypeIds(bytes));
    })().catch((err) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}
