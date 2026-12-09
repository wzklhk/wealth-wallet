#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x .venv/bin/python ]]; then
  python3 -m venv .venv
fi
export PYTHONPATH="$PWD/backend${PYTHONPATH:+:$PYTHONPATH}"
if ! .venv/bin/python -m pip show wealth-wallet >/dev/null 2>&1; then
  .venv/bin/python -m pip install -e ./backend
fi
if [[ ! -x frontend/node_modules/.bin/vite ]]; then
  npm --prefix frontend ci --no-audit --no-fund
fi
npm --prefix frontend run build
.venv/bin/python -m alembic -c backend/alembic.ini upgrade head
exec .venv/bin/python -m app.start
