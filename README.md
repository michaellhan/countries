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
timed (30/60/120 s), daily, ranked shortcuts, typing. Attempts sync to the `countries` Worker + D1 (`worker/`) under a random sync key, or under your account when signed in.

## Accounts
Email + password, like Monkeytype (`worker/auth.js`; `login/`): PBKDF2-SHA256 (100k iterations) via
WebCrypto, bearer session tokens stored as SHA-256 hashes, 10 wrong passwords per 15 min per email.
An account owns a sync store, so signed-in history follows you across devices; signing up adopts this
browser's history. No email verification or password reset yet. Settings: rename, change password
(signs out other sessions), sign out, delete account (removes runs, scores and synced history).
The admin is the account whose lowercased email hashes to `ADMIN_EMAIL_SHA256` (`worker/wrangler.toml`
`[vars]`; locally `admin@dev.test`): it can remove runs, ban/unban and rename players.

## Leaderboards
`leaderboard/?board=…&period=all|week|day` (UTC days, ISO weeks). Boards: `all`, the six continents,
`time30`/`time60`/`time120` (most countries named before the buzzer, then the earliest last answer),
`shortcuts` (25 random countries that have a shortcut, every other country pre-guessed; time to the last
answer + 2 s per answer longer than the shortest or with a backspace), and `daily` (20 countries seeded
from the UTC date, the same for everyone; today only). Only signed-in runs rank. Every finished run is
sent to `POST /lb/submit`; the Worker (`worker/leaderboard.js`) re-plays it through `site/engine.js`
against the board's countries and rejects it unless every country is credited, the duration matches the
last answer and the keystroke log, and it is no faster than 60 ms per optimal key. Personal bests from
before an account existed are sent once after sign-in.

Profiles (`u/?name=`): personal bests with rank, ranked-run count and time, all-countries trend, recent
runs. Replays (`replay/?id=`) play a ranked run back from its keystroke log at 1/2/4×, and "race this
run" starts the same mode with it as a ghost (live split against the ghost, ghost count, pace graph on
the results screen). Phone keyboards that send no key events are handled through `beforeinput`.

`npm run dev` serves the site and runs the Worker locally against a node:sqlite D1 stand-in
(`tools/dev-server.mjs`, `tools/fake-d1.mjs`) at http://localhost:8790/countries/.

## Deploy
Each screen has its own URL (`/countries/stats/`, `route/`, `settings/`, `help/`, `standard/`,
`regional/?region=africa`, `sequence/?part=3`, `abbreviations/`, `weakness/`, `cumulative/`); the deploy copies
`index.html` into each folder via `scripts/pages.sh`, and `site/app.js` (PAGE, runPath, openPath) maps URL ↔ screen.

`scripts/deploy.sh page` (copies `site/` into the GitHub Pages repo under `countries/`, versioning
every asset by commit), `scripts/deploy.sh api` (Worker), `all` for both.
