$ErrorActionPreference = 'Stop'

function Show-Help {
    Write-Output @'
Usage: .\run.ps1 [build|start|dev|help|default]

  default   Build the frontend, migrate the database, and start FastAPI (no argument).
  build     Build the frontend into frontend/dist.
  start     Migrate the database and start FastAPI using an existing frontend build.
  dev       Migrate the database and run FastAPI and Vite with reload.
  help      Show this help (also -h or --help).
'@
}

function Initialize-Frontend {
    if (!(Test-Path -LiteralPath 'frontend/node_modules/.bin/vite.cmd' -PathType Leaf)) {
        npm.cmd --prefix frontend ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Could not install frontend dependencies.' }
    }
}

function Build-Frontend {
    Initialize-Frontend
    npm.cmd --prefix frontend run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
}

function Initialize-Backend {
    if (!(Test-Path -LiteralPath $python)) {
        python -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw 'Could not initialize Python environment.' }
    }
    & $python -m pip show wealth-wallet | Out-Null
    if ($LASTEXITCODE -eq 0) {
        & $python -c "from importlib.util import find_spec; import sys; sys.exit(not all(find_spec(name) for name in ('cryptography', 'psycopg', 'psycopg_binary', 'pymysql', 'sqlcipher3')))"
    }
    if ($LASTEXITCODE -ne 0) {
        & $python -m pip install -e './backend'
        if ($LASTEXITCODE -ne 0) { throw 'Could not install backend dependencies.' }
    }
    & $python -m alembic -c backend/alembic.ini upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }
}

function Start-Backend {
    if (!(Test-Path -LiteralPath 'frontend/dist/index.html' -PathType Leaf)) {
        throw 'Frontend build is missing. Run .\run.ps1 build or .\run.ps1 default first.'
    }
    Initialize-Backend
    & $python -m app.start
    if ($LASTEXITCODE -ne 0) { throw 'Wealth Wallet exited with an error.' }
}

$mode = 'default'
if ($args.Count -eq 1) { $mode = $args[0] }
if ($args.Count -gt 1 -or $mode -cnotin @('default', 'build', 'start', 'dev', 'help', '-h', '--help')) {
    [Console]::Error.WriteLine('Expected one supported command.')
    Show-Help
    exit 2
}
if ($mode -in @('help', '-h', '--help')) {
    Show-Help
    exit 0
}

$project = Split-Path -Parent $PSScriptRoot
$python = Join-Path $project '.venv\Scripts\python.exe'
$originalPythonPath = $env:PYTHONPATH
Push-Location -LiteralPath $project
try {
    $env:PYTHONPATH = Join-Path $project 'backend'
    switch ($mode) {
        'build' { Build-Frontend }
        'start' { Start-Backend }
        'dev' {
            Initialize-Frontend
            Initialize-Backend
            & $python scripts/dev-local.py
            exit $LASTEXITCODE
        }
        'default' {
            Build-Frontend
            Start-Backend
        }
    }
} finally {
    $env:PYTHONPATH = $originalPythonPath
    Pop-Location
}
exit 0
