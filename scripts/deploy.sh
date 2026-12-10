#!/usr/bin/env bash
# Deploys the countries trainer. Usage: scripts/deploy.sh [page|api|all]   (default: page)
#   page  copies site/ into michaellhan/michaellhan.github.io (folder countries/) and pushes;
#         GitHub Pages serves it at https://www.michael-han.com/countries/ about a minute later.
#         Every .js/.css/.json reference gets ?v=<commit> so Cloudflare's hours-long cache never serves
#         a stale mix of modules.
#   api   `wrangler deploy` of the sync + leaderboard Worker behind /countries/api/* (only when worker/ or
#         site/engine.js, stats.js, typing.js or data/countries.json changed: the Worker bundles them).
# Refuses to run with uncommitted changes in what it ships, since the cache-busting version is the commit.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
WHAT="${1:-page}"
cd "$HERE"
case "$WHAT" in page) SHIPS=(site) ;; api) SHIPS=(worker) ;; *) SHIPS=(site worker) ;; esac
git diff --quiet HEAD -- "${SHIPS[@]}" || { echo "Commit your changes to ${SHIPS[*]} first; not deploying."; exit 1; }
VER="$(git rev-parse --short HEAD)"

deploy_page() {
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' RETURN
  # Blobless, shallow, sparse: fetches only the countries/ folder, not the whole site.
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/michaellhan/michaellhan.github.io.git "$WORK/site"
  git -C "$WORK/site" sparse-checkout set --no-cone /countries/
  rm -rf "$WORK/site/countries"
  mkdir -p "$WORK/site/countries"
  cp -R "$HERE/site/." "$WORK/site/countries/"
  D="$WORK/site/countries"
  sed -E -i '' "s#\?v=dev#?v=$VER#g" "$D/index.html"
  # Module imports: every './x.js' gets the same version so each module loads exactly once.
  for f in "$D"/*.js; do sed -E -i '' "s#from '\./([a-z]+\.js)'#from './\1?v=$VER'#g" "$f"; done
  "$HERE/scripts/pages.sh" "$D"
  cd "$WORK/site"
  git add -A countries
  if git diff --cached --quiet; then
    echo "Page already up to date."
  else
    git commit -q -m "countries: deploy $VER"
    git push -q origin HEAD:main
    echo "Page deployed; https://www.michael-han.com/countries/ updates in about a minute."
  fi
  cd "$HERE"
}

deploy_api() {
  cd "$HERE/worker"
  # Schema changes (all CREATE ... IF NOT EXISTS) go to the remote D1 only when schema.sql changed.
  SUM="$(shasum schema.sql | cut -c1-40)"
  if [ "$(cat .wrangler/schema.applied 2>/dev/null)" != "$SUM" ]; then
    npx wrangler d1 execute countries --remote --file schema.sql -y
    mkdir -p .wrangler && echo "$SUM" > .wrangler/schema.applied
  fi
  npx wrangler deploy
  cd "$HERE"
}

case "$WHAT" in
  page) deploy_page ;;
  api) deploy_api ;;
  all) deploy_api; deploy_page ;;
  *) echo "usage: scripts/deploy.sh [page|api|all]"; exit 1 ;;
esac
git push -q 2>/dev/null || true
