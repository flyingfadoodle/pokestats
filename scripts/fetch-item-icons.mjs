// Downloads an icon for every item in data/usage.json into items/, once each.
// First choice: the item art Limitless VGC shows next to the item (current-game style,
// recorded by build-usage.mjs in usage.itemImages) -> items/<id>.webp.
// Fallback: Pokémon Showdown's sprite library (github.com/smogon/sprites) -> items/<id>.png.
// data/item-icons.json maps each item id to the file type it has ("webp" or "png").
//
// Usage: node scripts/fetch-item-icons.mjs
// Environment variables (all optional):
//   ITEM_ICONS   Showdown base URL (only changed for testing)

import { readFile, writeFile, mkdir, access, rm } from "node:fs/promises";

const SHOWDOWN = (process.env.ITEM_ICONS ||
  "https://raw.githubusercontent.com/smogon/sprites/master/src/minisprites/items").replace(/\/$/, "");
const DIR = "items";
const INDEX = "data/item-icons.json";

// Names Limitless VGC spells differently from the games.
const ALIASES = { "Fightium Z": "Fightinium Z" };

const toID = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
// "Choice Scarf" -> "ichoice_scarf", "Garchompite Z" -> "igarchompite_z"
const showdownName = (name) =>
  "i" + name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[ \-]/g, "_").replace(/[^a-z0-9_]/g, "");
const exists = (p) => access(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(url, check) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": "pokestats (github.com/flyingfadoodle/pokestats)" } });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return check(buf) ? buf : null;
  } catch {
    return null;
  }
}
const isWebp = (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
const isPng = (b) => b.length > 8 && b.toString("latin1", 1, 4) === "PNG";

const usage = JSON.parse(await readFile("data/usage.json", "utf8"));
const images = usage.itemImages || {};
const names = [...new Set(Object.values(usage.pokemon).flatMap((u) => (u.items || []).map(([n]) => n)))].sort();

let index = { have: {} };
try { index = JSON.parse(await readFile(INDEX, "utf8")); } catch {}
for (const [id, v] of Object.entries(index.have)) if (v === true) index.have[id] = "png"; // older index format
await mkdir(DIR, { recursive: true });

let fromLimitless = 0, fromShowdown = 0;
const missing = [];
for (const name of names) {
  const id = toID(name);
  if (index.have[id] === "webp" && (await exists(`${DIR}/${id}.webp`))) continue; // already the preferred art
  // Prefer Limitless's art when it has some, even over an existing Showdown icon.
  if (images[id]) {
    await sleep(150);
    const buf = await download(images[id], isWebp);
    if (buf) {
      await writeFile(`${DIR}/${id}.webp`, buf);
      await rm(`${DIR}/${id}.png`, { force: true });
      index.have[id] = "webp";
      fromLimitless++;
      continue;
    }
  }
  if (index.have[id] === "png" && (await exists(`${DIR}/${id}.png`))) continue;
  await sleep(100);
  const buf = await download(`${SHOWDOWN}/${showdownName(ALIASES[name] || name)}.png`, isPng);
  if (buf) {
    await writeFile(`${DIR}/${id}.png`, buf);
    index.have[id] = "png";
    fromShowdown++;
  } else {
    missing.push(name);
  }
}

await writeFile(INDEX, JSON.stringify(index) + "\n");
const counts = Object.values(index.have).reduce((a, v) => ((a[v] = (a[v] || 0) + 1), a), {});
console.log(`Item icons: ${fromLimitless} from Limitless VGC, ${fromShowdown} from Showdown this run.`);
console.log(`${names.length} items in use: ${counts.webp || 0} with Limitless art, ${counts.png || 0} with Showdown icons, ${missing.length} without.`);
if (missing.length) console.log(`No icon found for: ${missing.join(", ")}`);
