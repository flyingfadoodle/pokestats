// Builds data/pokedex.json from Pokémon Showdown's species and ability data.
// Usage: node scripts/build-data.mjs [local-pokedex.ts local-abilities.ts local-moves.ts]
// With no arguments it downloads the latest files from Showdown's GitHub repo.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import vm from "node:vm";

const RAW = "https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/";
const SOURCES = ["pokedex.ts", "text/abilities.ts", "moves.ts", "mods/champions/learnsets.ts"];

async function load(i) {
  const local = process.argv[2 + i];
  if (local) return readFile(local, "utf8");
  const res = await fetch(RAW + SOURCES[i]);
  if (!res.ok) throw new Error(`Download of ${SOURCES[i]} failed: HTTP ${res.status}`);
  return res.text();
}

function parse(ts) {
  // Each file is one exported object literal with a TypeScript type annotation.
  const start = ts.indexOf("= {");
  if (start === -1) throw new Error("Unexpected file format");
  const literal = ts.slice(start + 2).trim().replace(/;\s*$/, "");
  // Evaluate the literal in an empty sandbox (no require, no globals).
  return vm.runInNewContext(`(${literal})`, Object.create(null), { timeout: 5000 });
}

const toID = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const tidy = (s) => s.replace(/\bPokemon\b/g, "Pokémon").trim();

const ABILITY_SLOTS = [
  ["0", "normal"],
  ["1", "normal"],
  ["H", "hidden"],
  ["S", "special"],
];

const [dexTs, abilitiesTs, movesTs] = await Promise.all([load(0), load(1), load(2)]);
const species = parse(dexTs);
const abilityText = parse(abilitiesTs);
// Move types, keyed by id ("uturn": "Bug"), for the type tags in Move usage. moves.ts has
// TypeScript inside its move functions, so read each entry's top-level num/type lines
// (one tab = move id, two tabs = its fields) instead of evaluating the file.
const moveTypes = {};
{
  let id = null, num = 0;
  for (const line of movesTs.split("\n")) {
    let m;
    if ((m = line.match(/^\t"?([a-z0-9]+)"?: \{\s*$/))) { id = m[1]; num = 0; }
    else if (id && (m = line.match(/^\t\tnum: (-?\d+),/))) num = Number(m[1]);
    else if (id && (m = line.match(/^\t\ttype: "([A-Za-z?]+)",/)) && num > 0) moveTypes[id] = m[1];
    else if (/^\t\},?\s*$/.test(line)) id = null;
  }
}
if (Object.keys(moveTypes).length < 800) throw new Error(`Only ${Object.keys(moveTypes).length} move types found; moves.ts layout may have changed.`);

// Special-case forms that aren't real options for a player's Pokémon: Cosplay
// Pikachu (all costumes), the Let's Go partner forms, and Totems (boss-only
// in Sun/Moon). Arceus's and Silvally's type forms go too: only the type
// changes, never the stats. Each maps to the page that links to it should land on.
const DROP = new Map([
  ...["pikachucosplay", "pikachurockstar", "pikachubelle", "pikachupopstar", "pikachuphd", "pikachulibre", "pikachustarter"]
    .map((id) => [id, "pikachu"]),
  ["eeveestarter", "eevee"],
]);
const dropTarget = (id, s) =>
  DROP.get(id) ||
  (/(^|-)Totem$/.test(s.forme || "") ? toID(s.name.replace(/-Totem$/, "")) : null) ||
  (["Arceus", "Silvally"].includes(s.baseSpecies) && s.forme ? toID(s.baseSpecies) : null);

const pokemon = [];
const abilities = {};
const missing = new Set();
const dropped = new Map(); // dropped id -> id of the page it redirects to

for (const [id, s] of Object.entries(species)) {
  // Skipped: fan-made CAP Pokémon (negative dex numbers), Pokéstar Studios props
  // (<= -5000), MissingNo. (0), and cosmetic forms, which have no stats of their
  // own because they share the base form's.
  if (!(s.num > 0) || !s.baseStats) continue;
  const target = dropTarget(id, s);
  if (target) { dropped.set(id, target); continue; }
  const b = s.baseStats;
  const abs = ABILITY_SLOTS.filter(([k]) => s.abilities?.[k]).map(([k, kind]) => ({
    name: s.abilities[k],
    kind,
  }));
  for (const a of abs) {
    if (a.name in abilities) continue;
    const t = abilityText[toID(a.name)];
    const desc = t?.desc || t?.shortDesc;
    if (desc) abilities[a.name] = tidy(desc);
    else missing.add(a.name);
  }
  // Battle-only forms (Mega, Primal, Gmax, Zygarde-Complete, ...) never appear on
  // a team list; record the form they change from so move usage can use it.
  // (Not `changesFrom`: Showdown also sets that for out-of-battle form changes
  // like Rotom-Heat, which team lists name directly.)
  const battleOnly = Array.isArray(s.battleOnly) ? s.battleOnly[0] : s.battleOnly;
  const megaOrPrimal = s.requiredItem && /^(Mega|Primal)/.test(s.forme || "") ? s.baseSpecies : null;
  const from = battleOnly || megaOrPrimal;

  pokemon.push({
    id,
    name: s.name,
    num: s.num, // used only for ordering
    base: s.baseSpecies || s.name,
    forme: s.forme || "",
    ...(from ? { from: toID(from) } : {}),
    // The item that makes this form (Mega Stones, Primal orbs): a Mega uses its base
    // Pokémon's usage only if that usage includes this item.
    ...(from && s.requiredItem ? { item: s.requiredItem } : {}),
    types: s.types,
    weight: s.weightkg, // kg
    stats: [b.hp, b.atk, b.def, b.spa, b.spd, b.spe],
    abilities: abs,
  });
}

pokemon.sort((a, b) => a.num - b.num || (a.forme ? 1 : 0) - (b.forme ? 1 : 0));

// Fold away forms that add nothing: same types, base stats and abilities as an
// earlier form of the same Pokémon (Pikachu's caps, Vivillon patterns, Genesect
// drives, Squawkabilly colors, most Gigantamax forms, ...). The kept form lists
// the folded ids as aliases, so old links and team-list ids still find it.
const kept = [];
const keptBySig = new Map();
const foldedInto = new Map();
for (const p of pokemon) {
  const sig = JSON.stringify([p.base, p.types, p.stats, p.abilities]);
  const twin = keptBySig.get(sig);
  if (twin) {
    (twin.aliases ||= []).push(p.id);
    foldedInto.set(p.id, twin.id);
  } else {
    keptBySig.set(sig, p);
    kept.push(p);
  }
}
for (const p of kept) if (p.from && foldedInto.has(p.from)) p.from = foldedInto.get(p.from);

// Dropped forms become aliases of the page they redirect to.
const keptById = new Map(kept.map((p) => [p.id, p]));
for (const [id, target] of dropped) {
  const page = keptById.get(foldedInto.get(target) || target);
  if (!page) throw new Error(`${id} redirects to ${target}, which isn't in the data`);
  (page.aliases ||= []).push(id);
}

await mkdir("data", { recursive: true });
await writeFile("data/pokedex.json", JSON.stringify({ abilities, moveTypes, pokemon: kept }) + "\n");
console.log(
  `Wrote ${kept.length} Pokémon (skipped ${Object.keys(species).length - pokemon.length - dropped.size}, ` +
    `dropped ${dropped.size} special forms, folded ${pokemon.length - kept.length} identical forms), ` +
    `${Object.keys(abilities).length} ability descriptions and ${Object.keys(moveTypes).length} move types.`
);
if (missing.size) console.warn(`No description found for: ${[...missing].join(", ")}`);

// ---------- Champions movepools (for the damage calculator's move picker) ----------
// Pokémon Champions has its own movepools; Showdown keeps them in its "champions" mod.
// Forms that aren't listed (Megas, most cosmetic forms) use their base Pokémon's movepool.
try {
  const learnsets = parse(await load(3));
  const out = {};
  for (const [id, entry] of Object.entries(learnsets)) {
    const moves = new Set(Object.keys((entry && entry.learnset) || {}));
    if (entry && entry.inherit) {
      const base = species[id] && species[id].baseSpecies && toID(species[id].baseSpecies);
      for (const m of Object.keys((base && learnsets[base] && learnsets[base].learnset) || {})) moves.add(m);
    }
    if (moves.size) out[id] = [...moves].sort();
  }
  if (Object.keys(out).length < 100) throw new Error(`only ${Object.keys(out).length} movepools found`);
  await writeFile("data/learnsets.json", JSON.stringify({ source: "Pokémon Showdown, champions mod", pokemon: out }) + "\n");
  console.log(`Wrote Champions movepools for ${Object.keys(out).length} Pokémon.`);
} catch (e) {
  // Keep the previous file rather than failing the whole data build.
  console.warn(`Champions movepools not updated: ${e.message}`);
}
