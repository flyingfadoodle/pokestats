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

**Move usage.** `scripts/build-usage.mjs` builds `data/usage.json` from the published team lists of VGC tournaments on [Limitless](https://play.limitlesstcg.com). For each Pokémon it counts how many teams ran it and the share of those sets that ran each move. It uses Pokémon Champions' newest regulation once that has at least 500 official team lists, and the previous one until then (today: Reg M-C). A Pokémon with data in that regulation shows it; others show the latest format they appeared in. Repo variables `USAGE_FORMAT` (pin a regulation, e.g. `M-C`) and `USAGE_MIN_TEAMS` change this.

New regulations often start before Limitless adds a format for them, so organizers tag those events with the previous format or CUSTOM. The script therefore also counts events tagged M-something or CUSTOM whose name gives the regulation ("Reg M-D", "REG MD", "Champions-MD" and so on). The Action log lists every tournament it counted.

Mega, Primal, Gmax and other battle-only forms show the usage of the form they change from, since that's what team lists name.

**Sprites.** `scripts/fetch-sprites.mjs` downloads each Pokémon's sprite once from [MetaVGC](https://metavgc.com)'s image server into `sprites/`, and `data/sprites.json` lists which forms have one. Later runs only fetch new entries, and retry missing ones monthly. A form without its own sprite shows its Pokémon's.

## Updating

A GitHub Action (`.github/workflows/refresh-data.yml`) rebuilds both files every day and commits them if anything changed. You can also run it from the Actions tab.

Settings, under **Settings → Secrets and variables → Actions**:

| Name | Kind | What it does |
|---|---|---|
| `REGULATION` | variable | Regulation to count, e.g. `M-D`. Change it when a new one starts. |
| `USAGE_DAYS` | variable | Days to look back (default 30). |
| `USAGE_MIN_PLAYERS` | variable | Smallest tournament to count (default 32). |
| `LIMITLESS_KEY` | secret | Limitless API key, if you have one. |

To rebuild locally:

```sh
node scripts/build-data.mjs
node scripts/build-usage.mjs
```

## Links

Each Pokémon has one page, e.g. `#raichu`, with its forms (Megas, regional forms and others) as tabs. A form link such as `#raichualola` opens that tab. Press `/` to jump to the search box.

Unofficial fan project. Pokémon is a trademark of Nintendo, Game Freak and Creatures.
