// Downloads an icon for every item in data/usage.json into items/<id>.png, from
// Pokémon Showdown's sprite library (github.com/smogon/sprites), once each.
// data/item-icons.json lists which item ids have one.
//
// Usage: node scripts/fetch-item-icons.mjs
// Environment variables (all optional):
//   ITEM_ICONS   base URL (only changed for testing)

import { readFile, writeFile, mkdir, access } from "node:fs/promises";

const BASE = (process.env.ITEM_ICONS ||
  "https://raw.githubusercontent.com/smogon/sprites/master/src/minisprites/items").replace(/\/$/, "");
const DIR = "items";
const INDEX = "data/item-icons.json";

// Names Limitless VGC spells differently from the games.
const ALIASES = { "Fightium Z": "Fightinium Z" };

const toID = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
// "Choice Scarf" -> "ichoice_scarf", "Garchompite Z" -> "igarchompite_z"
const fileName = (name) =>
  "i" + name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[ \-]/g, "_").replace(/[^a-z0-9_]/g, "");
const exists = (p) => access(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const usage = JSON.parse(await readFile("data/usage.json", "utf8"));
const names = [...new Set(Object.values(usage.pokemon).flatMap((u) => (u.items || []).map(([n]) => n)))].sort();

let index = { have: {} };
try { index = JSON.parse(await readFile(INDEX, "utf8")); } catch {}
await mkdir(DIR, { recursive: true });

let fetched = 0;
const missing = [];
for (const name of names) {
  const id = toID(name);
  const file = `${DIR}/${id}.png`;
  if (index.have[id] && (await exists(file))) continue;
  await sleep(100);
  const res = await fetch(`${BASE}/${fileName(ALIASES[name] || name)}.png`);
  const buf = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  // A real PNG starts with \x89PNG.
  if (buf && buf.length > 8 && buf.toString("latin1", 1, 4) === "PNG") {
    await writeFile(file, buf);
    index.have[id] = true;
    fetched++;
  } else {
    missing.push(name);
  }
}

await writeFile(INDEX, JSON.stringify(index) + "\n");
console.log(`Item icons: ${fetched} downloaded; ${Object.keys(index.have).length} of ${names.length} items have one.`);
if (missing.length) console.log(`No icon found for: ${missing.join(", ")}`);
