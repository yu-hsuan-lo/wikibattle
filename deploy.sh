#!/bin/sh
# Deploy the site. Usage: ./deploy.sh dev   (preview at dev.wikibattle.pages.dev; its rooms run on the test server wikibattle-rooms-dev)
#                         ./deploy.sh main  (production)
# public/ is copied to .build/ and a build number is stamped there (BUILD in app.js and version.txt), so open tabs
# running an older build reload themselves (see checkBuild in app.js) while the source stays untouched.
# Production requires a clean git tree and tags the deployed commit deploy-<build>.
# After a production deploy, preview deployments and all production deployments except the new one and the one
# before it are deleted, so the previous version stays available for a one-click rollback in the Cloudflare dashboard.
set -e
cd "$(dirname "$0")"
W=${WRANGLER:-/c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler} # set WRANGLER to use another wrangler
[ -x "$W" ] || [ -n "$WRANGLER" ] || W="npx wrangler"
branch="${1:-dev}"
if [ "$branch" = main ] && [ -n "$(git status --porcelain)" ]; then
  echo "正式部署前，請先以 git commit 提交所有變更："; git status --short; exit 1
fi
v=$(date +%Y%m%d%H%M%S)
rm -rf .build && cp -r public .build
sed -i "s/^const BUILD='[^']*';/const BUILD='$v';/" .build/app.js
grep -q "^const BUILD='$v';" .build/app.js || { echo "could not stamp BUILD in app.js"; exit 1; }
printf '%s\n' "$v" > .build/version.txt
out=$($W pages deploy .build --branch "$branch" --commit-dirty=true 2>&1) || { printf '%s\n' "$out"; exit 1; }
printf '%s\n' "$out" | tail -2
[ "$branch" = main ] || exit 0
git tag "deploy-$v" && echo "tagged deploy-$v"

# keep the deployment just made (its id starts with the hash in the URL wrangler printed) and the previous production one
keep=$(printf '%s\n' "$out" | grep -oE 'https://[0-9a-f]{8}\.wikibattle\.pages\.dev' | head -1 | sed 's#https://##; s#\..*##')
[ -n "$keep" ] || { echo "could not read the new deployment id; skipped cleanup"; exit 0; }
ids() { $W pages deployment list --project-name wikibattle --environment "$1" 2>/dev/null | grep -oE '^│ [0-9a-f-]{36}' | tr -d '│ '; }
prev=
for id in $(ids production); do # newest first
  case "$id" in "$keep"*) continue ;; esac
  if [ -z "$prev" ]; then prev=$id; echo "kept previous deployment $id for rollback"; continue; fi
  $W pages deployment delete "$id" --project-name wikibattle --force >/dev/null 2>&1 && echo "removed old deployment $id"
done
for id in $(ids preview); do
  $W pages deployment delete "$id" --project-name wikibattle --force >/dev/null 2>&1 && echo "removed preview deployment $id"
done
