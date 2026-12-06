#!/bin/sh
# Deploy the site: one Worker serving the page (public/) and the battle rooms (src/). Usage:
#   ./deploy.sh dev          test copy, Worker wikibattle-dev at wikibattle-dev.yu-hsuan-lo.workers.dev; its rooms are separate from production
#   ./deploy.sh main         production, Worker wikibattle at wikibattle.yu-hsuan-lo.workers.dev
#   ./deploy.sh dev-remove   delete the test copy (and its address) when testing is done
# public/ is copied to .build/ and a build number is stamped there (BUILD in app.js and version.txt), so open tabs
# running an older build reload themselves (see checkBuild in app.js) while the source stays untouched.
# Production requires a clean git tree; the version is tagged with the commit, so `wrangler versions list` shows
# which commit went live. Cloudflare keeps earlier versions for `wrangler rollback`; with preview_urls off
# none of them has an address of its own.
set -e
cd "$(dirname "$0")"
W=${WRANGLER:-/c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler} # set WRANGLER to use another wrangler
[ -x "$W" ] || [ -n "$WRANGLER" ] || W="npx wrangler"
case "${1:-dev}" in
  main) env= ;;
  dev) env=dev ;;
  dev-remove) exec $W delete --env dev ;;
  *) echo "usage: ./deploy.sh dev | main | dev-remove"; exit 1 ;;
esac
if [ -z "$env" ] && [ -n "$(git status --porcelain)" ]; then
  echo "正式部署前，請先以 git commit 提交所有變更："; git status --short; exit 1
fi
v=$(date +%Y%m%d%H%M%S)
rm -rf .build && cp -r public .build
sed -i "s/^const BUILD='[^']*';/const BUILD='$v';/" .build/app.js
grep -q "^const BUILD='$v';" .build/app.js || { echo "could not stamp BUILD in app.js"; exit 1; }
printf '%s\n' "$v" > .build/version.txt
tag=$(git rev-parse --short HEAD)$([ -z "$(git status --porcelain)" ] || echo -dirty)
$W deploy --env="$env" --assets .build --tag "$tag" --message "build $v, $(git log -1 --format=%s | cut -c1-80)"
