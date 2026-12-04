// Downloads Pokémon sprites from MetaVGC's image server into sprites/<id>.webp,
// once each. Later runs only fetch entries that are new, and retry ones that
// weren't found after RETRY_DAYS. data/sprites.json lists which ids have a file.
//
// Usage: node scripts/fetch-sprites.mjs
// Environment variables (all optional):
//   SPRITE_CDN   base URL (only changed for testing)
//   DELAY_MS     pause between requests (default 300)

import { readFile, writeFile, mkdir, access } from "node:fs/promises";

const CDN = (process.env.SPRITE_CDN || "https://cdn.metavgc.com/pokemon").replace(/\/$/, "");
const DELAY_MS = Number(process.env.DELAY_MS ?? 300);
const RETRY_DAYS = 30;
const DIR = "sprites";
const INDEX = "data/sprites.json";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p).then(() => true, () => false);
const today = new Date().toISOString().slice(0, 10);

// "Farfetch’d" -> "farfetchd", "Mr. Mime" -> "mr-mime", "Tauros-Paldea-Combat" -> "tauros-paldea-combat"
const slugify = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/['’.:%]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// MetaVGC names gender forms in full and a few forms differently.
function candidates(p) {
  const slug = slugify(p.name);
  const list = [slug];
  if (!p.forme && hasFemaleForm.has(p.base)) list.push(`${slug}-male`); // indeedee -> indeedee-male
  if (/-f$/.test(slug)) list.push(slug.replace(/-f$/, "-female"));
  if (/-m$/.test(slug)) list.push(slug.replace(/-m$/, "-male"));
  if (p.base === "Squawkabilly" && p.forme) list.push(`${slug}-plumage`);
  if (p.forme && p.forme.includes("-")) list.push(slug.split("-").slice(0, 2).join("-")); // e.g. necrozma-dusk
  if (p.forme) list.push(`${slug}-standard`); // darmanitan-galar -> darmanitan-galar-standard
  return [...new Set(list)];
}

async function tryFetch(slug) {
  const res = await fetch(`${CDN}/${slug}/sprite.webp`, {
    headers: { "User-Agent": "pokestats (github.com/flyingfadoodle/pokestats)" },
  });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  const buf = Buffer.from(await res.arrayBuffer());
  // A real WebP starts with "RIFF....WEBP"; anything else (an HTML error page) doesn't count.
  if (!(buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP")) {
    if (/image/.test(type)) return buf;
    return null;
  }
  return buf;
}

const dex = JSON.parse(await readFile("data/pokedex.json", "utf8"));
const hasFemaleForm = new Set(dex.pokemon.filter((p) => p.forme === "F").map((p) => p.base));
let index = { have: {}, missing: {} };
try { index = JSON.parse(await readFile(INDEX, "utf8")); } catch {}
await mkdir(DIR, { recursive: true });

let fetched = 0, missingNow = 0, skipped = 0, errors = 0;
for (const p of dex.pokemon) {
  const file = `${DIR}/${p.id}.webp`;
  if (index.have[p.id] && (await exists(file))) { skipped++; continue; }
  const lastMiss = index.missing[p.id];
  if (lastMiss && (Date.parse(today) - Date.parse(lastMiss)) / 86400e3 < RETRY_DAYS) { skipped++; continue; }

  let got = null, from = null, failed = false;
  for (const slug of candidates(p)) {
    await sleep(DELAY_MS);
    try {
      got = await tryFetch(slug);
    } catch (err) {
      console.warn(`${p.name} (${slug}): ${err.message}`);
      errors++;
      failed = true; // server trouble: don't mark as missing, try again next run
      break;
    }
    if (got) { from = slug; break; }
  }
  if (got) {
    await writeFile(file, got);
    index.have[p.id] = from;
    delete index.missing[p.id];
    fetched++;
  } else if (!failed) {
    index.missing[p.id] = today;
    missingNow++;
  }
}

await writeFile(INDEX, JSON.stringify(index) + "\n");
console.log(`Sprites: ${fetched} downloaded, ${skipped} already done or recently missing, ${missingNow} not on the server, ${errors} errors.`);
console.log(`${Object.keys(index.have).length} of ${dex.pokemon.length} Pokédex entries have a sprite.`);
const miss = Object.keys(index.missing);
if (miss.length) console.log(`No sprite (the page falls back to the base form's): ${miss.join(", ")}`);
