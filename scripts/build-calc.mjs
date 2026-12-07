#!/usr/bin/env node
// Builds the damage calculator's engine and preset sets from Pokémon Showdown's
// damage calculator (MIT license, github.com/smogon/damage-calc).
//
//   node scripts/build-calc.mjs [path-to-existing-clone]
//
// Writes:
//   calc/engine.js        the calculation engine (@smogon/calc, Champions mechanics included),
//                         bundled into one file that defines a global `Calc`
//   calc/LICENSE          Showdown's MIT license, which has to travel with the engine
//   data/calc-sets.json   Showdown's Champions VGC / Battle Stadium sets (stat points,
//                         nature, item, ability, moves), used as each Pokémon's starting set
//
// The page itself (calc/index.html) is PokéStats' own; only the math comes from Showdown.
// Not part of the weekly job: run it by hand to pick up new mechanics or sets.
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: ["ignore", "inherit", "inherit"] });

let src = process.argv[2];
if (!src) {
  src = fs.mkdtempSync(path.join(os.tmpdir(), "damage-calc-"));
  run(`git clone --depth 1 https://github.com/smogon/damage-calc "${src}"`);
}
src = path.resolve(src);
const commit = execSync("git log -1 --format=%h", { cwd: src }).toString().trim();

// ---------- engine ----------
// Bundle straight from the core modules: the package's index.ts expects a CommonJS
// `exports` object and breaks when bundled for the browser.
const entry = path.join(src, "calc", "src", "_pokestats_entry.ts");
fs.writeFileSync(entry, [
  "export {calculate} from './calc';",
  "export {Pokemon} from './pokemon';",
  "export {Move} from './move';",
  "export {Field, Side} from './field';",
  "export {Generations} from './data/index';",
  "export {toID} from './util';",
  "export {getFinalSpeed} from './mechanics/util';",
].join("\n"));
const out = path.join(os.tmpdir(), "pokestats-calc-engine.js");
try {
  run(`npx --yes esbuild@0.24 "${entry}" --bundle --format=iife --global-name=Calc --minify --target=es2019 --outfile="${out}"`, src);
} finally {
  fs.rmSync(entry, { force: true });
}
fs.mkdirSync(path.join(ROOT, "calc"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "calc", "engine.js"),
  `/* Damage calculation engine from Pokémon Showdown's damage calculator (@smogon/calc),\n` +
  `   github.com/smogon/damage-calc @ ${commit}. MIT license: see LICENSE in this folder. */\n` +
  fs.readFileSync(out, "utf8"));
fs.copyFileSync(path.join(src, "LICENSE"), path.join(ROOT, "calc", "LICENSE"));

// ---------- roster ----------
// Which Pokémon the calculator knows (Champions), so profiles only offer "Damage calc" for those.
{
  const vm = await import("node:vm");
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "calc", "engine.js"), "utf8") + ";this.Calc = Calc;", ctx);
  const ids = [];
  for (const s of ctx.Calc.Generations.get(0).species) ids.push(ctx.Calc.toID(s.name));
  fs.writeFileSync(path.join(ROOT, "data", "calc-roster.json"), JSON.stringify({ source: `github.com/smogon/damage-calc @ ${commit}`, species: ids.sort() }));
  console.log(`Calculator roster: ${ids.length} Pokémon.`);
}

// ---------- sets ----------
const raw = fs.readFileSync(path.join(src, "src", "js", "data", "sets", "champions.js"), "utf8");
const setdex = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
const sets = {};
let count = 0;
for (const [species, byName] of Object.entries(setdex)) {
  for (const [name, set] of Object.entries(byName)) {
    // Doubles (VGC) first, then Battle Stadium singles; Smogon OU sets don't fit Champions play.
    const m = /^(VGC|BSS)\b.*?Reg [A-Z]-[A-Z]\s+(.*)$/.exec(name) || /^(VGC|BSS)\s+(.*)$/.exec(name);
    if (!m) continue;
    (sets[species] ||= []).push({
      name: m[2].trim() || name,
      format: m[1],
      nature: set.nature,
      ability: set.ability,
      item: set.item,
      sps: set.sps || {},
      moves: set.moves || [],
    });
    count++;
  }
}
for (const list of Object.values(sets)) list.sort((a, b) => (a.format === b.format ? 0 : a.format === "VGC" ? -1 : 1));
fs.writeFileSync(path.join(ROOT, "data", "calc-sets.json"),
  JSON.stringify({ source: `github.com/smogon/damage-calc @ ${commit}`, sets }));

console.log(`Calculator engine built from damage-calc ${commit}; ${count} sets for ${Object.keys(sets).length} Pokémon.`);
