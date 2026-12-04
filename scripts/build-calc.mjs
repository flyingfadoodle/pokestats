#!/usr/bin/env node
// Copies Pokémon Showdown's damage calculator (MIT, github.com/smogon/damage-calc) into calc/.
//
//   node scripts/build-calc.mjs [path-to-existing-clone]
//
// Without a path it clones the latest version, builds it, and copies the built site in.
// It then makes the copy stand on its own:
//   - removes Showdown's Google Analytics tag (it would report our visitors to their account)
//   - adds a bar linking back to PokéStats and crediting Showdown + its license
//   - downloads every outside script/stylesheet the pages load (CDN libraries, random battle
//     sets) into calc/ext/<host>/<path> and points the pages there, so nothing loads from
//     another site.
// If an outside file can't be downloaded, the copy from the previous run is reused.
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "calc");
const PAGES = ["index", "champions", "randoms", "oms", "honkalculate"];
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: ["ignore", "inherit", "inherit"] });

// ---------- 1. get and build the calculator ----------
let src = process.argv[2];
if (!src) {
  src = fs.mkdtempSync(path.join(os.tmpdir(), "damage-calc-"));
  run(`git clone --depth 1 https://github.com/smogon/damage-calc "${src}"`);
}
src = path.resolve(src);
if (!fs.existsSync(path.join(src, "dist", "champions.html"))) {
  run("npm ci --no-audit --no-fund", src);
  run("npm ci --no-audit --no-fund", path.join(src, "calc"));
  run("node build", src);
}
const dist = path.join(src, "dist");
let commit = "";
try { commit = execSync("git log -1 --format=%h", { cwd: src }).toString().trim(); } catch {}

// ---------- 2. copy into a fresh folder ----------
const NEW = OUT + ".new";
fs.rmSync(NEW, { recursive: true, force: true });
for (const dir of ["css", "img", "js", "calc"]) fs.cpSync(path.join(dist, dir), path.join(NEW, dir), { recursive: true });
fs.rmSync(path.join(NEW, "calc", "test"), { recursive: true, force: true });
(function prune(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) prune(p);
    else if (e.name.endsWith(".map") || e.name.endsWith(".d.ts")) fs.rmSync(p);
  }
})(NEW);
fs.copyFileSync(path.join(src, "LICENSE"), path.join(NEW, "LICENSE"));

// ---------- 3. outside files → calc/ext ----------
const localFor = (url) => {
  const u = new URL(url);
  return path.posix.join("ext", u.hostname, decodeURIComponent(u.pathname));
};
const fetched = new Map(); // url -> local path, or null if unavailable
async function grab(url) {
  url = url.split("#")[0].replace(/\?$/, "");
  if (fetched.has(url)) return fetched.get(url);
  const rel = localFor(url);
  const dest = path.join(NEW, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let ok = false;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (r.ok) { fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); ok = true; }
    else console.warn(`  ${url}: HTTP ${r.status}`);
  } catch (e) { console.warn(`  ${url}: ${e.cause?.code || e.message}`); }
  if (!ok) {
    const prev = path.join(OUT, rel);
    if (fs.existsSync(prev)) { fs.copyFileSync(prev, dest); ok = true; console.warn(`    kept the previous copy`); }
  }
  fetched.set(url, ok ? rel : null);
  if (ok && dest.endsWith(".css")) {
    // stylesheets can pull in images or other stylesheets by relative path
    const css = fs.readFileSync(dest, "utf8");
    for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      if (/^(data:|#)/.test(m[1])) continue;
      await grab(new URL(m[1], url).href);
    }
  }
  return ok ? rel : null;
}

// ---------- 4. patch the pages ----------
const bar = `<div class="pokestats-bar" style="background:#e3350d;color:#fff;font:14px/1.4 sans-serif;padding:8px 14px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
    <a href="../" style="color:#fff;font-weight:600;text-decoration:none">&larr; Pok&eacute;Stats</a>
    <span style="opacity:.85">A copy of <a href="https://calc.pokemonshowdown.com/" style="color:#fff">Pok&eacute;mon Showdown's damage calculator</a>, used under its <a href="LICENSE" style="color:#fff">MIT license</a>.</span>
</div>
`;
const missing = [];
for (const name of PAGES) {
  let s = fs.readFileSync(path.join(dist, name + ".html"), "utf8");
  // Google Analytics: the loader tag, then the inline script that sets it up
  s = s.replace(/\s*<!-- Global site tag \(gtag\.js\)[\s\S]*?<\/script>\s*<script>[\s\S]*?<\/script>/, "");
  s = s.replace(/\s*<script[^>]*googletagmanager[^>]*><\/script>/g, "");
  if (/gtag\(|googletagmanager/.test(s)) throw new Error(`${name}.html: analytics still present`);
  s = s.replace(/(<body[^>]*>\n?)/, (m) => m + bar);

  // outside scripts, stylesheets and @imports (links in <a> tags are left alone)
  const refs = [
    ...[...s.matchAll(/<script[^>]*\ssrc="((?:https?:)?\/\/[^"]+)"/g)].map((m) => m[1]),
    ...[...s.matchAll(/<link[^>]*\shref="((?:https?:)?\/\/[^"]+)"/g)].filter((m) => /stylesheet/.test(m[0])).map((m) => m[1]),
    ...[...s.matchAll(/@import\s+url\(\s*["']?((?:https?:)?\/\/[^"')]+)/g)].map((m) => m[1]),
  ];
  for (const ref of refs) {
    const url = ref.startsWith("//") ? "https:" + ref : ref;
    const rel = await grab(url);
    if (rel) s = s.split(ref).join("./" + rel);
    else missing.push(`${name}.html: ${url}`);
  }
  fs.writeFileSync(path.join(NEW, name + ".html"), s);
}

fs.writeFileSync(path.join(NEW, "SOURCE.txt"),
  `Pokémon Showdown damage calculator, https://github.com/smogon/damage-calc${commit ? " @ " + commit : ""}\n` +
  `Copied by scripts/build-calc.mjs. Licensed under the MIT license (see LICENSE).\n`);

// ---------- 5. swap in ----------
fs.rmSync(OUT, { recursive: true, force: true });
fs.renameSync(NEW, OUT);
console.log(`Calculator copied${commit ? " (" + commit + ")" : ""}: ${PAGES.length} pages, ${[...fetched.values()].filter(Boolean).length} outside files stored locally.`);
if (missing.length) {
  console.warn(`Could not store ${missing.length} outside file(s); those pages still load them from the original site:\n  ` + missing.join("\n  "));
}
