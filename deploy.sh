#!/usr/bin/env bash
# Build the static site and publish ONLY the build output.
# Never upload the source tree: browsers cannot execute .ts files, and S3 would
# serve them with a bogus MIME type (e.g. text/vnd.trolltech.linguist).
set -euo pipefail
cd "$(dirname "$0")"

BUCKET="${BUCKET:-calc.cognotik.com}"
DISTRIBUTION_ID="${DISTRIBUTION_ID:-E1SORAMD2NOJ2F}"
OUT="site-dist"

npm install
npm run build:site

if ! ls "$OUT"/index.html >/dev/null 2>&1; then
  echo "Build did not produce $OUT/index.html" >&2
  exit 1
fi

# Hashed assets (JS, CSS): cache forever. --delete also removes stale files from
# earlier source-tree uploads (*.ts, src/, tests/, ...). error.html is managed by Terraform.
aws s3 sync "$OUT/" "s3://$BUCKET/" \
  --delete \
  --exclude "*.html" \
  --exclude "docs/*.md" \
  --exclude "datacalc.mjs" \
  --exclude "error.html" \
  --cache-control "public, max-age=31536000, immutable"

# Unhashed Markdown docs: revalidate on deploy.
aws s3 sync "$OUT/docs/" "s3://$BUCKET/docs/" \
  --exclude "*" \
  --include "*.md" \
  --content-type "text/markdown; charset=utf-8" \
  --cache-control "no-cache"

# Standalone Node.js CLI bundle: revalidate on deploy.
if [ -f "$OUT/datacalc.mjs" ]; then
  aws s3 cp "$OUT/datacalc.mjs" "s3://$BUCKET/datacalc.mjs" \
    --content-type "application/javascript; charset=utf-8" \
    --cache-control "no-cache"
fi

# HTML: always revalidate so new deploys show up immediately.
aws s3 sync "$OUT/" "s3://$BUCKET/" \
  --exclude "*" \
  --include "*.html" \
  --exclude "error.html" \
  --content-type "text/html; charset=utf-8" \
  --cache-control "no-cache"

aws cloudfront create-invalidation \
  --no-cli-pager \
  --distribution-id "$DISTRIBUTION_ID" \
  --paths "/*"