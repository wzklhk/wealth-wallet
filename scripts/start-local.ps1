$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $project
try {
    $python = Join-Path $project '.venv\Scripts\python.exe'
    if (!(Test-Path -LiteralPath $python)) {
        python -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw 'Could not initialize Python environment.' }
    }
    $env:PYTHONPATH = Join-Path $project 'backend'
    & $python -m pip show wealth-wallet | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & $python -m pip install -e './backend'
        if ($LASTEXITCODE -ne 0) { throw 'Could not install backend dependencies.' }
    }
    if (!(Test-Path -LiteralPath 'frontend/node_modules/.bin/vite.cmd')) {
        npm.cmd --prefix frontend ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Could not install frontend dependencies.' }
    }
    npm.cmd --prefix frontend run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    & $python -m alembic -c backend/alembic.ini upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }
    & $python -m app.start
    if ($LASTEXITCODE -ne 0) { throw 'Wealth Wallet failed to start.' }
} finally {
    Pop-Location
}
