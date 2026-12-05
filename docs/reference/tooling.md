# Generators and scripts

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

Three auxiliary scripts live in
`scripts/`: `audit-lp-faction-filter.mjs` (a one-off check used when curating
the LP corp registry), `gen-map-data.mjs` (regenerates
`functions/api/map/_universe.js`, the Universe Map tab's geometry — same SDE
dump, same `./sde` convention), `gen-pvp-data.mjs` (regenerates the committed PvP
static-data modules — `functions/api/pvp/_systems.js` stargate graph + system
map and `_shipClasses.js` typeID→class table — from a CSV SDE dump; run
`node scripts/gen-pvp-data.mjs` with the SDE CSVs in `./sde` or `SDE_DIR` after
an EVE expansion changes the map or ship taxonomy, then commit the output) and
`gen-wh-data.mjs` (regenerates `functions/api/wh/_wormholes.js`, the J-space
class / effect / statics table plus all 90 hole types that Thera matching and
Admin → Intel read). That last one is
the odd one out: it fetches `https://anoik.is/static/static.json` rather than
reading `./sde`, because **wormhole statics exist in no CCP data export** — the
mapping of which hole a J-system always spawns is community-assembled. It takes
`--file <path>` to run from a committed copy, and hard-fails if any system it
names is absent from `pvp/_systems.js`, so a truncated download or an error page
breaks the run instead of producing a module that looks fine and is quietly
wrong. A fourth, `gen-jump-data.mjs` (0.118.0), emits the Jump Planner's
`src/lib/jumpUniverse.js` (a **client** module, its own lazy chunk) and the
server's `functions/api/jump/_jumpData.js` (`GENERATED_AT` + counts, for
Admin → Intel, and since 0.174.0 `HULL_TYPE_IDS` — hull name → typeID, which a
Jump Planner link preview checks its `ship` against). It reads **ESI**, not `./sde` — every k-space system's
position and stations, station names via bulk `/universe/names/`, every
published ship whose dogma has a jump range (by walking category 6's groups,
so a new class like the Command Carrier appears without a code change), the
effects on those hulls and the isotopes — about 6,000 requests on a cold run,
every response cached in `sde/jump-esi-cache.json` (`--cache`, git-ignored;
`--refresh` refetches) so a re-run fetches nothing. It sends a User-Agent,
retries with backoff and honours 420/429 `Retry-After` and ESI's error-limit
headers. Security is copied from `pvp/_systems.js` (so the cyno rule can't
drift between client and server), regions from `map/_universe.js`. It
hard-fails on a k-space count outside 5,000–6,000, a system id or name that
doesn't match `pvp/_systems.js`, more than five systems whose ESI security
rounds differently, a missing position, a station count outside 300–6,000, a
required hull group with no hull, and any hull modifying jump range or (bar
the JF hulls) jump fuel — mechanics the planner doesn't model must stop the
run. The **stargates** (`GATES`, each once as id pairs minus `GATE_BASE`, ~7,000;
`COUNTS.gates` in `_jumpData.js`) are **not** read from ESI: they are copied
from `pvp/_systems.js`'s `ADJACENCY`, the graph the server routes on, so the
map and the gate counts can't disagree with it — `jumpLogic.test.js`
mirror-tests the two — and the run hard-fails on a one-way gate or a count
outside 6,000–8,000.
Another, `gen-muta-data.mjs` (0.170.0), emits the Abyssal roll simulator's
`src/lib/mutaData.js` (every published mutaplasmid's stat limits, its abyssal
type and base modules, and those bases' unrolled values). It needs no download:
it reads `@eveshipfit/sde`'s `sde.dat` (the FlatBuffer Fleet Comp ships), so
rerun it whenever that pinned package moves — `simLogic.test.js` fails until
you do. It hard-fails on fewer than 60 mutaplasmids, no Unstable scram on a
Warp Scrambler II, an unnamed stat, or a mutaplasmid that makes two types.
Admin → Intel doesn't report this one's stamp; its
staleness check is `simLogic.test.js`'s `SDE_BUILD` comparison.
Another, `gen-capital-data.mjs` (0.177.0), emits the Build Calculator's
`functions/api/build/_capitalData.js`: every "Standard Capital Ship Components"
item with its manufacturing recipe and how many capital hulls use it, and
every capital hull under "Capital Ships" with a recipe and its class. It reads
`types.jsonl`, `marketGroups.jsonl` and `blueprints.jsonl` from `SDE_DIR`, and
hard-fails on fewer than 15 components, a component without a recipe, fewer
than 10 hulls, no dreadnought or Capital Armor Plates missing. The Build
Calculator reads its `CAPITAL_COMPONENTS` (0.180.1), so a capital's parts
are buildable there without a Fuzzwork read each.
All generators stamp a `GENERATED_AT` into their output (null in a
module generated before the stamp existed); **Admin → Intel → Map / SDE data**
(`/api/admin/intel/sde`) reports it alongside a live diff against ESI — and, for
the wormhole table, a version check against the upstream dataset — so "the SDE
moved on" surfaces instead of being noticed by accident.
