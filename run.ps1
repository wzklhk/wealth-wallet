$ErrorActionPreference = 'Stop'

& (Join-Path $PSScriptRoot 'scripts\start-local.ps1') @args
exit $LASTEXITCODE
