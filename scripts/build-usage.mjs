// Builds data/usage.json: which moves each Pokémon runs at official VGC tournaments
// (Regionals, Internationals, Worlds), from Limitless VGC (limitlessvgc.com).
//
// With no format selected, a Pokémon's page on limitlessvgc.com shows usage
// statistics for the latest format it appeared in: the current regulation for
// Pokémon in it, an older one otherwise. That's what this collects, so every
// Pokémon that has ever been on an official tournament team gets moves.
//
// Usage: node scripts/build-usage.mjs
// Environment variables (all optional):
//   LIMITLESS_VGC    site base URL (only changed for testing)
//   DELAY_MS         pause between page requests (default 1000)

import { readFile, writeFile, mkdir } from "node:fs/promises";

const SITE = (process.env.LIMITLESS_VGC || "https://limitlessvgc.com").replace(/\/$/, "");
const DELAY_MS = Number(process.env.DELAY_MS ?? 1000);
const TOP_MOVES = 6;
const MAX_LIST_PAGES = 30;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const toID = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&eacute;/g, "é").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const text = (html) => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

async function get(path, tries = 4) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(SITE + path, {
      headers: { "User-Agent": "pokestats (github.com/flyingfadoodle/pokestats)", Accept: "text/html" },
    });
    if (res.ok) return res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < tries) {
      const wait = Number(res.headers.get("retry-after")) * 1000 || 3000 * attempt;
      console.warn(`HTTP ${res.status} on ${path}, retrying in ${wait / 1000}s`);
      await sleep(wait);
      continue;
    }
    throw new Error(`HTTP ${res.status} on ${path}`);
  }
}

// ---------- 1. every Pokémon that has appeared at an official tournament ----------
async function listPokemon() {
  const slugs = new Set();
  for (let page = 1; page <= MAX_LIST_PAGES; page++) {
    const html = await get(`/pokemon/?format=all&show=100&page=${page}`);
    let fresh = 0;
    for (const [, slug] of html.matchAll(/href="(?:https?:\/\/[^"/]+)?\/pokemon\/([a-z0-9-]+)\/?"/g)) {
      if (!slugs.has(slug)) { slugs.add(slug); fresh++; }
    }
    if (fresh === 0) break; // past the last page
    await sleep(DELAY_MS);
  }
  return [...slugs];
}

// ---------- 2. one Pokémon's page ----------
// Returns { format, formatName, teams, moves: [[name, percent], ...] }, or null if the
// Pokémon has never been on an official team. `moves` is empty when it was, but the
// event recorded no moves (older events without open team sheets).
function parsePokemonPage(html) {
  // e.g. <h2>Usage Statistics (M-C)</span></h2> (the stray </span> is in the real page).
  // Pages with no data have a bare "Usage Statistics" heading.
  const head = html.match(/Usage Statistics\s*\(([^)<]+)\)/i);
  if (!head) return null; // "No data available."

  // The Moves table: <th colspan=4>Moves</th> ... <tbody> <tr><td>1</td><td>Protect</td><td>63.38%</td></tr> ...
  const movesAt = html.search(/<th[^>]*>\s*Moves\s*<\/th>/i);
  const body = movesAt < 0 ? null : html.slice(movesAt).match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  const moves = [];
  for (const [, row] of body ? body[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) : []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => text(c[1]));
    const pct = cells.map((c) => c.match(/^([\d.]+)\s*%$/)).find(Boolean);
    const name = cells.find((c) => c && !/^\d+$/.test(c) && !/%$/.test(c));
    if (name && pct) moves.push([name, Number(pct[1])]);
  }

  // Format list, newest first: "No format selected. Regulation Set M-C - 325 Regulation Set M-B - 19 ..."
  // The first entry is the format the statistics are for, and its count is the number of teams.
  let formatName = head[1].trim();
  let teams = null;
  const from = html.search(/No format selected/i);
  if (from >= 0 && from < head.index) {
    const parts = text(html.slice(from, head.index)).replace(/^No format selected\.?/i, "").split(/\s-\s(\d+)\b/);
    if (parts.length >= 3 && parts[0].trim()) {
      formatName = parts[0].trim();
      teams = Number(parts[1]);
    }
  }
  // Date of the Pokémon's most recent result: "Latest results ... 28th November 2026 - Regional Stuttgart".
  // Lets the page pick the newer of a battle-only form's old page and its base form's.
  let latest = null;
  const res = html.indexOf("Latest results");
  if (res >= 0) {
    const d = text(html.slice(res, res + 3000)).match(/\b(\d{1,2})(?:st|nd|rd|th)\s+([A-Z][a-z]+)\s+(\d{4})\b/);
    const month = d && MONTHS.indexOf(d[2]);
    if (d && month >= 0) latest = `${d[3]}-${String(month + 1).padStart(2, "0")}-${d[1].padStart(2, "0")}`;
  }
  moves.sort((a, b) => b[1] - a[1]);
  return { format: head[1].trim(), formatName, teams, latest, moves: moves.slice(0, TOP_MOVES) };
}

// ---------- run ----------
const dex = JSON.parse(await readFile("data/pokedex.json", "utf8"));
const dexIds = new Set(dex.pokemon.map((p) => p.id));
const aliasOf = new Map(dex.pokemon.flatMap((p) => (p.aliases || []).map((a) => [a, p.id])));
const canonical = (id) => aliasOf.get(id) || id;

const slugs = await listPokemon();
console.log(`limitlessvgc.com lists ${slugs.length} Pokémon across all formats.`);
if (slugs.length === 0) throw new Error("No Pokémon found on the rankings pages; the page layout may have changed.");

const out = { updated: new Date().toISOString().slice(0, 10), source: "limitlessvgc.com", pokemon: {} };
const unmatched = [];
let noData = 0;
let failed = 0;

for (const slug of slugs) {
  await sleep(DELAY_MS);
  let html;
  try {
    html = await get(`/pokemon/${slug}`);
  } catch (err) {
    console.warn(`Skipping ${slug}: ${err.message}`);
    failed++;
    continue;
  }
  const u = parsePokemonPage(html);
  if (!u) { noData++; continue; }
  const id = canonical(toID(slug));
  if (!dexIds.has(id)) unmatched.push(slug);
  // Two Limitless pages can fold into one of ours (identical forms); keep the bigger sample.
  if (out.pokemon[id] && (out.pokemon[id].teams || 0) >= (u.teams || 0)) continue;
  out.pokemon[id] = u;
}

const got = Object.keys(out.pokemon).length;
const noMoves = Object.values(out.pokemon).filter((u) => !u.moves.length).length;
console.log(`Usage for ${got} Pokémon (${noMoves} of them with no recorded moves); ${noData} pages had no usage data; ${failed} failed.`);
if (unmatched.length) console.warn(`Not in the Pokédex data (kept under their own id): ${unmatched.join(", ")}`);
if (got < slugs.length / 2) throw new Error("Fewer than half the pages parsed; not overwriting data/usage.json.");

await mkdir("data", { recursive: true });
await writeFile("data/usage.json", JSON.stringify(out) + "\n");
