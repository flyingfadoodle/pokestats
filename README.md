# PokéStats

Look up any Pokémon's base stats, its abilities and what they do, and which moves it runs in current VGC tournaments.

**Live:** https://flyingfadoodle.github.io/pokestats/

## Data

**Stats and abilities.** `scripts/build-data.mjs` builds `data/pokedex.json` from two [Pokémon Showdown](https://github.com/smogon/pokemon-showdown) files: `data/pokedex.ts` (stats and abilities) and `data/text/abilities.ts` (ability descriptions). Left out:

- fan-made CAP Pokémon
- Pokéstar Studios props and MissingNo.
- cosmetic forms, which share their base form's stats (Furfrou trims, Alcremie flavors, ...)
- special-case forms: Cosplay Pikachu, the Let's Go partner Pikachu and Eevee, Totems, and Arceus's and Silvally's type forms (only the type differs)
- forms identical in types, base stats and abilities to another form of the same Pokémon (Pikachu's caps, Vivillon patterns, Genesect drives, most Gigantamax forms, ...). Links and team-list ids for these still lead to the matching form.

**Move usage.** `scripts/build-usage.mjs` builds `data/usage.json` from [Limitless VGC](https://limitlessvgc.com), the database of official tournaments (Regionals, Internationals, Worlds). For each Pokémon it saves the top 6 moves with the share of sets running each, the number of teams, and the format. It prefers Pokémon Champions' newest regulation once that has at least 500 official team lists, and the previous one until then (today: Reg M-C). A Pokémon with data in that regulation shows it; others show the latest format they appeared in. Repo variables `USAGE_FORMAT` (pin a regulation, e.g. `M-C`) and `USAGE_MIN_TEAMS` change this.

Team lists name Megas and other battle-only forms by their base Pokémon (Mega Charizard Y is Charizard holding the stone), so those forms use the base Pokémon's usage. A few Megas also have their own pages from older formats; the one in the preferred regulation, or else the newer one, wins. Pokémon that only appeared at events without published team sheets have no moves, and the page says so.

**Sprites.** `scripts/fetch-sprites.mjs` downloads each Pokémon's sprite once from [MetaVGC](https://metavgc.com)'s image server into `sprites/`, and `data/sprites.json` lists which forms have one. Later runs only fetch new entries, and retry missing ones monthly. A form without its own sprite shows its Pokémon's.

**Item icons.** `scripts/fetch-item-icons.mjs` downloads an icon for every item in the usage data into `items/`: the current-game item art Limitless VGC shows next to each item (`.webp`), or, for items it has no image for, the icon from Pokémon Showdown's sprite library ([smogon/sprites](https://github.com/smogon/sprites), `.png`). `data/item-icons.json` records which one each item has.

## Updating

A GitHub Action (`.github/workflows/refresh-data.yml`) runs every Monday, after weekend tournaments: it rebuilds the Pokédex data and move usage, downloads any new sprites, and commits whatever changed. You can also run it from the Actions tab ("Refresh data").

Optional settings, under **Settings → Secrets and variables → Actions → Variables**:

| Variable | What it does |
|---|---|
| `USAGE_FORMAT` | Pin the regulation for move usage, e.g. `M-C`. Blank: the newest regulation with enough teams. |
| `USAGE_MIN_TEAMS` | Official team lists a new regulation needs before it takes over (default 500). |

To rebuild locally:

```sh
node scripts/build-data.mjs
node scripts/build-usage.mjs
node scripts/fetch-sprites.mjs
node scripts/fetch-item-icons.mjs
```

## Links

Each Pokémon has one page, e.g. `#raichu`, with its forms (Megas, regional forms and others) as tabs. A form link such as `#raichualola` opens that tab. Press `/` to jump to the search box.

Unofficial fan project. Pokémon is a trademark of Nintendo, Game Freak and Creatures.

## Damage calculator

`calc/` is PokéStats' own damage calculator page for Pokémon Champions, linked from the header.
The page and its design are ours; the damage math is Pokémon Showdown's open-source engine
([@smogon/calc](https://github.com/smogon/damage-calc), MIT license, see `calc/LICENSE`), bundled
as `calc/engine.js`. Each Pokémon starts on Showdown's Champions VGC set when there is one
(`data/calc-sets.json`), otherwise on its most used moves and item from Limitless VGC with a
standard spread. Abilities that set weather or terrain set it automatically, and holding a Mega
Stone turns on Mega Evolution. The move picker only offers moves the Pokémon can learn in
Champions (`data/learnsets.json`, from Showdown's champions mod, refreshed by the weekly job). Each profile has a "Damage calc" button (for Pokémon in Champions,
listed in `data/calc-roster.json`) that opens the calculator with that form as the attacker;
a Mega tab opens its base Pokémon holding the stone with Mega Evolution on.

`node scripts/build-calc.mjs` rebuilds the engine and sets from the latest damage-calc (to pick up
new mechanics or a new regulation). The weekly job does not run it; that's done by hand.

## Quiz

`quiz/` holds the quizzes, linked from the header: Speed duel (Tailwind, Trick Room, Choice Scarf,
paralysis, stat stages and weather speed abilities), Speed tiers (rank five by base Speed on a
draggable ladder; ties count either way), Mega Speed, Base stats (multiple choice), Does it KO?
(clear yes/no cases only, in singles and doubles, with spread moves) and Can it learn it?, plus
a Mixed quiz where you choose which kinds appear, and flashcard decks (progress kept in the
browser). Questions draw on the current top 20 / top 50 Pokémon by usage, or everything in
Champions. Speed and damage use the same engine and starting sets as the damage calculator, so
answers match it. Speed and damage questions are staged on a singles or doubles battlefield with
sprites, held items, the move and its targets, and animated weather, terrain, Trick Room and
Tailwind; Mega Speed has its own reveal.
