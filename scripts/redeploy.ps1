# Conway redeploy, fully non-interactive. Reads FORGE_EMAIL / FORGE_API_TOKEN / CONWAY_SITE from .env.
#   powershell -ExecutionPolicy Bypass -File scripts/redeploy.ps1            # build, lint, deploy
#   powershell -ExecutionPolicy Bypass -File scripts/redeploy.ps1 -Upgrade   # also upgrade installs (after scope changes)
#   powershell -ExecutionPolicy Bypass -File scripts/redeploy.ps1 -Environment production   # what the judges' installation link uses
param([ValidateSet('development', 'staging', 'production')][string]$Environment = 'development', [switch]$Upgrade, [switch]$SkipLint)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
. "$PSScriptRoot\load-env.ps1"

function Step($text) { Write-Host "`n== $text ==" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }

if (-not $env:FORGE_EMAIL -or -not $env:FORGE_API_TOKEN) {
  throw 'FORGE_EMAIL and FORGE_API_TOKEN are empty. Fill them in .env (see .env.example).'
}

Step 'Checking login'
npx forge whoami
Check 'Login (check FORGE_EMAIL and FORGE_API_TOKEN in .env)'

Step 'Building the UI'
npm run ui:build
Check 'UI build'

if (-not $SkipLint) {
  Step 'Linting'
  npx forge lint
  Check 'forge lint'
}

Step "Deploying to the $Environment environment"
npx forge deploy -e $Environment --non-interactive
Check 'forge deploy'

if ($Upgrade) {
  $site = if ($env:CONWAY_SITE) { $env:CONWAY_SITE } else { throw 'Set CONWAY_SITE in .env' }
  foreach ($product in 'jira', 'confluence') {
    Step "Upgrading the $product installation on $site"
    npx forge install --upgrade --site $site --product $product -e $Environment --confirm-scopes --non-interactive
    Check "$product upgrade"
  }
}

Write-Host "`nDeployed to $Environment." -ForegroundColor Green
if ($Environment -eq 'production') {
  Write-Host 'Installation link: developer.atlassian.com/console/myapps > Conway > Distribution > Edit > Sharing > Save, then copy the link into JUDGE_TESTING.md.' -ForegroundColor DarkGray
}
