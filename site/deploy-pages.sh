#!/usr/bin/env bash
# Build the static site and deploy it to Cloudflare Pages (project "break-glass-soroban", URL
# break-glass-soroban.pages.dev; the name break-glass.pages.dev belongs to someone else).
# Deploying makes the site public. It runs only with CONFIRM_PUBLIC=1, after the owner has decided on public hosting.
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment (never written to a file).
# Usage: CONFIRM_PUBLIC=1 ./deploy-pages.sh [--preview]
set -euo pipefail
cd "$(dirname "$0")"
PROJECT="${PAGES_PROJECT:-break-glass-soroban}"
BRANCH=main
[[ "${1:-}" == "--preview" ]] && BRANCH=preview
npm ci --no-audit --no-fund
npm run build
npx playwright test tests/offline.spec.ts
if [[ "${CONFIRM_PUBLIC:-}" != "1" ]]; then
  echo "Built dist/ ($(du -sh dist | cut -f1)). Not deployed: set CONFIRM_PUBLIC=1 to publish to ${PROJECT}.pages.dev." >&2
  exit 0
fi
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}" "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID}"
npx --yes wrangler@4 pages project list | grep -qE "(^|[│| ])${PROJECT}([│| ]|$)" || npx --yes wrangler@4 pages project create "$PROJECT" --production-branch main --force  # --force: classic Pages, not the Workers delegation (wrangler 4.16x); needed only when creating
npx --yes wrangler@4 pages deploy dist --project-name "$PROJECT" --branch "$BRANCH" --commit-dirty=true
