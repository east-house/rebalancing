#!/usr/bin/env bash
# Expire old publication audit records in the `closeprice` R2 bucket.
#
# Every report commit writes `report-publications/{product}/releases/{releaseId}.json` as an
# audit copy of the manifest. Nothing reads these files: the Worker and the pipelines read
# `current.json` and the content-addressed `objects/` only. The rules below delete release
# audit files 90 days after they were written. They never match `current.json` or `objects/`.
#
# Usage (needs `npx wrangler login` or CLOUDFLARE_API_TOKEN with R2 edit permission):
#   bash scripts/r2-lifecycle.sh          # show current rules, then add the three rules
#   bash scripts/r2-lifecycle.sh --list   # show current rules only
set -euo pipefail

BUCKET="${R2_BUCKET_NAME:-closeprice}"
RETENTION_DAYS="${RELEASE_RETENTION_DAYS:-90}"

npx wrangler r2 bucket lifecycle list "$BUCKET"
if [[ "${1:-}" == "--list" ]]; then exit 0; fi

for product in morning portfolio trading; do
  npx wrangler r2 bucket lifecycle add "$BUCKET" "expire-${product}-release-audit" \
    "report-publications/${product}/releases/" --expire-days "$RETENTION_DAYS" --force
done

npx wrangler r2 bucket lifecycle list "$BUCKET"
