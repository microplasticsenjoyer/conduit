// ESI's adjusted prices and cost indices, read by the browser (0.152.0;
// its own module since 0.177.0). Each is a
// whole-universe table too heavy to parse in the Worker — see
// functions/api/build/index.js.

const ESI = "https://esi.evetech.net/latest";
const ESI_TTL_MS = 60 * 60 * 1000; // ESI caches both tables for an hour

// One in-flight read per table per page load,
// kept an hour; a failure resolves to null and is not kept, so the next
// Calculate tries again.
const esiTables = {};
export function esiTable(path, parse) {
  const hit = esiTables[path];
  if (hit && Date.now() - hit.at < ESI_TTL_MS) return hit.promise;
  const promise = fetch(`${ESI}${path}?datasource=tranquility`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`ESI ${r.status}`))))
    .then((j) => {
      const map = parse(j);
      if (!Object.keys(map).length) throw new Error("empty");
      return map;
    })
    .catch(() => { delete esiTables[path]; return null; });
  esiTables[path] = { at: Date.now(), promise };
  return promise;
}

