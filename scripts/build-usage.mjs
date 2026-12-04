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
//   USAGE_FORMAT     pin the format to prefer, as Limitless names it (e.g. "M-C").
//                    Blank: the newest Pokémon Champions regulation (M-A, M-B, ...)
//                    with at least USAGE_MIN_TEAMS official team lists.
//   USAGE_MIN_TEAMS  teams a new regulation needs before it takes over (default 500)
// A Pokémon with data in the preferred format shows that; others their latest format.

import { readFile, writeFile, mkdir } from "node:fs/promises";

const SITE = (process.env.LIMITLESS_VGC || "https://limitlessvgc.com").replace(/\/$/, "");
const DELAY_MS = Number(process.env.DELAY_MS ?? 1000);
const PINNED = (process.env.USAGE_FORMAT || "").trim();
const MIN_TEAMS = Number(process.env.USAGE_MIN_TEAMS || 500);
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

  const moves = usageTable(html, "Moves");
  const items = usageTable(html, "Items");

  // The format dropdown lists "<option value="m-c">Regulation Set M-C - 325</option>" per format,
  // newest first; the count is the number of teams. Use the option for the format shown.
  let formatName = head[1].trim();
  let teams = null;
  const opt = optionFor(html, head[1].trim());
  if (opt) {
    formatName = opt.name;
    teams = opt.teams;
  }
  const from = html.search(/No format selected/i);
  if (teams === null && from >= 0 && from < head.index) {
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
  // Every item is kept (the page shows the top 6): a Mega's stone can sit below 6th.
  return { format: head[1].trim(), formatName, teams, latest, moves: moves.slice(0, TOP_MOVES), items };
}

// A usage table: <th colspan=4>Moves</th> ... <tbody> <tr><td>1</td><td>Protect</td><td>63.38%</td></tr> ...
// Returns [[name, percent], ...], highest first. Skips placeholder rows ("Held Item:", "No data available.").
// Also records each row's image (Limitless shows current-game item art) in rowImages.
const rowImages = {};
function usageTable(html, title) {
  const at = html.search(new RegExp(`<th[^>]*>\\s*${title}\\s*</th>`, "i"));
  const body = at < 0 ? null : html.slice(at).match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  const rows = [];
  for (const [, row] of body ? body[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) : []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => text(c[1]));
    const pct = cells.map((c) => c.match(/^([\d.]+)\s*%$/)).find(Boolean);
    const name = cells.find((c) => c && !/^\d+$/.test(c) && !/%$/.test(c));
    if (name && pct && !/:$/.test(name) && !/no data/i.test(name)) {
      rows.push([name, Number(pct[1])]);
      const img = row.match(/<img[^>]*src="([^"]+)"/i);
      if (img && title === "Items") rowImages[toID(name)] = new URL(img[1], SITE + "/").href;
    }
  }
  return rows.sort((a, b) => b[1] - a[1]);
}

// Every "<option value="m-c">Regulation Set M-C - 325</option>" on a page.
function allOptions(html) {
  return [...html.matchAll(/<option[^>]*value="([^"]+)"[^>]*>([\s\S]*?)<\/option>/gi)]
    .map(([, value, label]) => ({ value, t: text(label).match(/^(.*)\s-\s(\d+)$/) }))
    .filter((o) => o.t)
    .map((o) => ({ code: o.value.toUpperCase(), name: o.t[1].trim(), teams: Number(o.t[2]) }));
}

function optionFor(html, code) {
  const esc = code.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = html.match(new RegExp(`<option[^>]*value="${esc}"[^>]*>([\\s\\S]*?)</option>`, "i"));
  if (!m) return null;
  const t = text(m[1]).match(/^(.*)\s-\s(\d+)$/);
  return t ? { name: t[1].trim(), teams: Number(t[2]) } : null;
}

// ---------- run ----------
const dex = JSON.parse(await readFile("data/pokedex.json", "utf8"));
const dexIds = new Set(dex.pokemon.map((p) => p.id));
const aliasOf = new Map(dex.pokemon.flatMap((p) => (p.aliases || []).map((a) => [a, p.id])));
const canonical = (id) => aliasOf.get(id) || id;

const slugs = await listPokemon();
console.log(`limitlessvgc.com lists ${slugs.length} Pokémon across all formats.`);
if (slugs.length === 0) throw new Error("No Pokémon found on the rankings pages; the page layout may have changed.");

const out = { updated: new Date().toISOString().slice(0, 10), source: "limitlessvgc.com", preferred: "", pokemon: {} };
const unmatched = [];
let noData = 0;
let failed = 0;
let switched = 0;

// Pass 1: each Pokémon's default page (its latest format), plus its team counts per format.
const pages = [];
const teamsByFormat = new Map(); // format code -> appearances summed over all Pokémon (= 6 x teams)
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
  const options = allOptions(html);
  for (const o of options) teamsByFormat.set(o.code, (teamsByFormat.get(o.code) || 0) + o.teams);
  pages.push({ slug, u, codes: new Set(options.map((o) => o.code)) });
}

// Which format to prefer: the pinned one, or the newest Champions regulation with enough teams.
const regs = [...teamsByFormat.keys()].filter((c) => /^M-[A-Z]$/.test(c)).sort().reverse();
const teamsIn = (c) => Math.round((teamsByFormat.get(c) || 0) / 6);
const PREFERRED = PINNED || regs.find((c) => teamsIn(c) >= MIN_TEAMS)
  || [...regs].sort((a, b) => teamsIn(b) - teamsIn(a))[0] || ""; // none big enough yet: the largest
console.log(`Champions regulations: ${regs.map((c) => `${c} ~${teamsIn(c)} teams`).join(", ") || "none"}.`);
console.log(`Preferring ${PREFERRED || "each Pokémon's latest format"}${PINNED ? " (pinned)" : ` (newest with ${MIN_TEAMS}+ teams)`}.`);
out.preferred = PREFERRED;

// Pass 2: switch to the preferred format where a Pokémon has data in it but shows a newer one.
for (const { slug, u: shown, codes } of pages) {
  let u = shown;
  if (PREFERRED && u.format !== PREFERRED && codes.has(PREFERRED)) {
    await sleep(DELAY_MS);
    try {
      const pref = parsePokemonPage(await get(`/pokemon/${slug}?format=${PREFERRED.toLowerCase()}`));
      if (pref && pref.format === PREFERRED) { u = pref; switched++; }
    } catch (err) {
      console.warn(`${slug}: couldn't load ${PREFERRED} (${err.message}); keeping ${u.format}`);
    }
  }
  const id = canonical(toID(slug));
  if (!dexIds.has(id)) unmatched.push(slug);
  // Two Limitless pages can fold into one of ours (identical forms); keep the bigger sample.
  if (out.pokemon[id] && (out.pokemon[id].teams || 0) >= (u.teams || 0)) continue;
  out.pokemon[id] = u;
}

const got = Object.keys(out.pokemon).length;
const noMoves = Object.values(out.pokemon).filter((u) => !u.moves.length).length;
const inPref = Object.values(out.pokemon).filter((u) => u.format === out.preferred).length;
console.log(`Usage for ${got} Pokémon (${noMoves} of them with no recorded moves); ${noData} pages had no usage data; ${failed} failed.`);
console.log(`${inPref} show ${out.preferred} (${switched} switched to it from a newer format); the rest show their latest format.`);
if (unmatched.length) console.warn(`Not in the Pokédex data (kept under their own id): ${unmatched.join(", ")}`);
if (got < slugs.length / 2) throw new Error("Fewer than half the pages parsed; not overwriting data/usage.json.");

await mkdir("data", { recursive: true });
out.itemImages = rowImages;
await writeFile("data/usage.json", JSON.stringify(out) + "\n");
