// Every published skill in EVEShip.fit's sde.dat, for the "all skills at level
// N" character Fleet Comp's fit stats assume.
//
// The dogma engine counts a skill that isn't listed as untrained, so "all V"
// means naming all ~500 skills. Reading them out of the same sde.dat the engine
// loaded — rather than a committed list — means the two can never disagree: a
// new skill in a new SDE is simply there.
//
// sde.dat is a FlatBuffer (schema: @eveshipfit/sde's specs/eve.fbs). This reads
// only what it needs — Sde.types, and each Type's id / category_id / published
// — with the format's three primitives: a table's vtable says where each field
// is, an offset field points forward from where it sits, and a vector is a
// length followed by its elements. React-free and I/O-free, so it is tested
// against the real file in Node.

const SKILL_CATEGORY = 16;

// Field indexes from eve.fbs, in declaration order.
const SDE_TYPES = 1;
const TYPE_ID = 0;
const TYPE_CATEGORY = 3;
const TYPE_PUBLISHED = 4;

/** Type IDs of every published skill. Throws on a buffer that isn't an ESF1 SDE. */
export function skillTypeIds(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const ident = String.fromCharCode(u8[4], u8[5], u8[6], u8[7]);
  if (ident !== "ESF1") throw new Error("Not an EVEShip.fit SDE file");

  const u32 = (p) => dv.getUint32(p, true);
  // Absolute position of field `i` of the table at `t`, or 0 when absent.
  const field = (t, i) => {
    const vt = t - dv.getInt32(t, true);
    const slot = 4 + 2 * i;
    if (slot >= dv.getUint16(vt, true)) return 0;
    const off = dv.getUint16(vt + slot, true);
    return off ? t + off : 0;
  };

  const root = u32(0);
  const typesField = field(root, SDE_TYPES);
  if (!typesField) return [];
  const vec = typesField + u32(typesField);
  const n = u32(vec);
  const out = [];
  for (let k = 0; k < n; k++) {
    const slot = vec + 4 + 4 * k;
    const t = slot + u32(slot);
    const cat = field(t, TYPE_CATEGORY);
    if (!cat || dv.getInt32(cat, true) !== SKILL_CATEGORY) continue;
    const pub = field(t, TYPE_PUBLISHED);
    if (!pub || u8[pub] !== 1) continue;
    const id = field(t, TYPE_ID);
    if (id) out.push(dv.getInt32(id, true));
  }
  return out;
}

/** { [skillTypeId]: level } for every skill — the engine's `character.skills`. */
export function allSkillsAt(ids, level) {
  const out = {};
  for (const id of ids) out[id] = level;
  return out;
}
