#!/usr/bin/env bash
set -euo pipefail

show_help() {
    cat <<'EOF'
Usage: bash run.sh [build|start|dev|help|default]

  default   Build the frontend, migrate the database, and start FastAPI (no argument).
  build     Build the frontend into frontend/dist.
  start     Migrate the database and start FastAPI using an existing frontend build.
  dev       Migrate the database and run FastAPI and Vite with reload.
  help      Show this help (also -h or --help).
EOF
}

if (( $# > 1 )); then
    echo 'Expected one supported command.' >&2
    show_help >&2
    exit 2
fi

cd -- "$(dirname -- "$0")/.."
python=.venv/bin/python
system_python=python3
backend_path="$PWD/backend"
path_separator=:
case "$OSTYPE" in
    msys*|cygwin*)
        python=.venv/Scripts/python.exe
        system_python=python
        backend_path=backend
        path_separator=';'
        ;;
esac

initialize_frontend() {
    if [[ ! -f frontend/node_modules/.bin/vite ]]; then
        npm --prefix frontend ci --no-audit --no-fund
    fi
}

build_frontend() {
    initialize_frontend
    npm --prefix frontend run build
}

initialize_backend() {
    if [[ ! -x "$python" ]]; then
        "$system_python" -m venv .venv
    fi
    export PYTHONPATH="$backend_path${PYTHONPATH:+$path_separator$PYTHONPATH}"
    if ! "$python" -m pip show wealth-wallet >/dev/null 2>&1 ||
        ! "$python" -c 'from importlib.util import find_spec; import sys; sys.exit(not all(find_spec(name) for name in ("cryptography", "psycopg", "psycopg_binary", "pymysql", "sqlcipher3")))' >/dev/null 2>&1; then
        "$python" -m pip install -e ./backend
    fi
    "$python" -m alembic -c backend/alembic.ini upgrade head
}

start_backend() {
    if [[ ! -f frontend/dist/index.html ]]; then
        echo 'Frontend build is missing. Run bash run.sh build or bash run.sh default first.' >&2
        exit 1
    fi
    initialize_backend
    exec "$python" -m app.start
}

case "${1-default}" in
    build) build_frontend ;;
    start) start_backend ;;
    dev)
        initialize_frontend
        initialize_backend
        exec "$python" scripts/dev-local.py
        ;;
    help|-h|--help) show_help ;;
    default)
        build_frontend
        start_backend
        ;;
    *)
        echo 'Expected one supported command.' >&2
        show_help >&2
        exit 2
        ;;
esac
