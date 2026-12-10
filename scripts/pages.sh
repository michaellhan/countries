#!/bin/bash
# Copy index.html into one folder per page so every screen has a real URL (GitHub Pages has no SPA
# fallback). Pages are listed here and in site/app.js (PAGE and runPath).
set -euo pipefail
D="$1"
for p in leaderboard login u replay time daily shortcuts typing stats route settings help regional sequence standard abbreviations weakness cumulative; do
  mkdir -p "$D/$p"
  cp "$D/index.html" "$D/$p/index.html"
done
