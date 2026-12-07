# Countries speedrun trainer

Live at **https://www.michael-han.com/countries/**. A trainer for speedrunning JetPunk's
[Countries of the World quiz](https://www.jetpunk.com/quizzes/how-many-countries-can-you-name):
the same 196 answers and the same matching engine, plus drills and analytics aimed at a 1:47 run.

## How answers match (verified against the live quiz, 2026-12-07)
JetPunk upper-cases the input, folds accents, strips spaces and punctuation, and tests every unguessed
answer's patterns on **every input event**. Patterns are prefix rules (`s` = `^VAL`, `c` = contains,
`r` = regex), so an answer fires the instant its letters are complete and every matching answer is
credited at once. Consequences the route accounts for:

- `CONGO` credits both Congos (5 keys for 2 countries).
- `NIGER` fires before `NIGERIA`, `GUINEA` before `GUINEABISSAU`, `DR` (Dominican Republic) before `DRC`,
  and `UK` inside `UKRAINE` (also `THEUKRAINE`): the blocker must be named first.
- 13 countries have type-ins of 3 keys or fewer: `UK DR NZ USA UAE CAR PRC FSM KSA ROK ROC PNG DRC`.

## Data
`data/jetpunk-source.json` is the roster, display names, accepted patterns and region tables as served
in the quiz page. `npm run build` produces:

- `site/data/countries.json`: per country `id, name, region, lat, lon, typeins, accepted, full,
  minKeys, freeKeys, options[]` where each option is `{t: string, k: keys, b: [blocker idx], c: [co-credit
  idx], n: natural spelling}`; plus `regions`, and a default `sequence` (order, steps, keys).
  Shortest type-ins are found by enumerating each pattern's language (`tools/regex-nfa.mjs`), then every
  candidate is checked with the real RegExp engine against all 196 answers for prefix collisions.
- `site/data/map.json`: Miller-projected SVG paths from Natural Earth 1:50m (public domain, via
  `world-atlas`); Tuvalu (absent at 1:50m) is a dot at Funafuti.

`npm test` verifies the engine against the quiz's observed behaviour, re-plays every stored type-in,
brute-forces all 1–4 letter strings against all patterns, types the full route through the matcher,
and checks country centroids against known capitals.

## App
Static ES modules in `site/` (no build step): `engine.js` (matching), `typing.js` (bigram latency model),
`plan.js` (type-in choice and route planning), `stats.js` (analytics), `map.js`, `store.js`
(IndexedDB + sync), `app.js` (UI). Modes: standard, regional, abbreviations, sequence, weakness,
cumulative. Attempts sync to the `countries` Worker + D1 (`worker/`) under a random sync key.

## Deploy
Each screen has its own URL (`/countries/stats/`, `route/`, `settings/`, `help/`, `standard/`,
`regional/?region=africa`, `sequence/?part=3`, `abbreviations/`, `weakness/`, `cumulative/`); the deploy copies
`index.html` into each folder via `scripts/pages.sh`, and `site/app.js` (PAGE, runPath, openPath) maps URL ↔ screen.

`scripts/deploy.sh page` (copies `site/` into the GitHub Pages repo under `countries/`, versioning
every asset by commit), `scripts/deploy.sh api` (Worker), `all` for both.
