#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x frontend/node_modules/.bin/vite ]]; then
  npm --prefix frontend ci --no-audit --no-fund
fi
npm --prefix frontend run build
