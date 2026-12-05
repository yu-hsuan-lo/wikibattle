#!/bin/sh
# Deploy the site. Usage: ./deploy.sh dev   (preview at dev.wikibattle.pages.dev)
#                         ./deploy.sh main  (production)
# Stamps a build number into index.html and version.txt so that open tabs
# running an older build reload themselves (see checkBuild in index.html).
# After a production deploy, every other deployment (older versions and previews)
# is deleted, so only https://wikibattle.pages.dev and the new deployment's own URL remain.
set -e
cd "$(dirname "$0")"
W=/c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler
branch="${1:-dev}"
v=$(date +%Y%m%d%H%M%S)
sed -i "s/^const BUILD='[^']*';/const BUILD='$v';/" public/index.html
printf '%s\n' "$v" > public/version.txt
out=$($W pages deploy --branch "$branch" --commit-dirty=true 2>&1) || { printf '%s\n' "$out"; exit 1; }
printf '%s\n' "$out" | tail -2
[ "$branch" = main ] || exit 0

# keep only the deployment just made: its id starts with the hash in the URL wrangler printed
keep=$(printf '%s\n' "$out" | grep -oE 'https://[0-9a-f]{8}\.wikibattle\.pages\.dev' | head -1 | sed 's#https://##; s#\..*##')
[ -n "$keep" ] || { echo "could not read the new deployment id; skipped cleanup"; exit 0; }
for id in $($W pages deployment list --project-name wikibattle 2>/dev/null | grep -oE '^│ [0-9a-f-]{36}' | tr -d '│ '); do
  case "$id" in "$keep"*) continue ;; esac
  $W pages deployment delete "$id" --project-name wikibattle --force >/dev/null 2>&1 && echo "removed old deployment $id"
done
