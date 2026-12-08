# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- Primary on the home page: the owner's friends, sent a link, landing for the first time with no setup. Their job is to play "name all 196 countries" right away and see how fast they can go.
- The owner: a speedrunner training for a sub-1:47 run of JetPunk's Countries of the World quiz, using drills, route and analytics daily.

## Product Purpose
A practice site for JetPunk's Countries of the World quiz at michael-han.com/countries. Answers are accepted exactly as on JetPunk (same 196 countries, same spellings, same instant matching and prefix collisions), so practice transfers to the real quiz. Success: a friend presses Enter and is typing within a second; the owner's times drop.

## Positioning
Matching is identical to JetPunk's engine, and the site computes the shortest valid type-in per country and a route that avoids prefix collisions (UK fires inside UKRAINE, CONGO credits both Congos), tuned to the player's own measured typing speed.

## Operating Context
- Keyboard only during a run: the answer box keeps focus; letters always type. Played on laptops/desktops.
- Runs are short and repeated many times in a row; instant restart matters more than anything else.
- Stats live locally (IndexedDB) and sync via a random sync key to a Cloudflare Worker + D1.

## Capabilities and Constraints
- Modes: standard (all 196, 15:00), regional, abbreviations (type-in drill), sequence (route in order), weakness, cumulative.
- Analytics: PRs, splits vs target, WPM, keystroke efficiency, per-country recall, hesitations, mastery.
- Every screen has its own URL under /countries/ (stats/, route/, settings/, help/, standard/, regional/, sequence/, abbreviations/, weakness/, cumulative/).
- Keybinds (confirmed by the owner 2026-12-07): home Enter = start all 196, number keys = modes; in a run Esc = instant restart; results R or Enter = play again, Esc = home. No letter shortcuts for page navigation (links instead).
- Vanilla JS, no build step; static files on GitHub Pages.

## Brand Commitments
- Not affiliated with JetPunk; do not use JetPunk's branding. Name: "Countries Speedrun".

## Evidence on Hand
- No leaderboards, user counts, or friend results exist; do not invent any.
- Map: Natural Earth 1:50m (public domain).

## Product Principles
1. Zero friction to the first keystroke.
2. Nothing on screen competes with the answer box during a run.
3. Exact JetPunk behaviour; never "nicer" matching that breaks transfer.
4. Depth (drills, stats) is one step away, never in the way.
