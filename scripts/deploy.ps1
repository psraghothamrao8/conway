# Conway deploy helper (Windows PowerShell 5.1+).
# Reads FORGE_EMAIL / FORGE_API_TOKEN / CONWAY_SITE from .env if present, otherwise asks.
# They live only in this PowerShell process.
# Get a token at https://id.atlassian.com/manage-profile/security/api-tokens
param([string]$Site = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
. "$PSScriptRoot\load-env.ps1"

function Step($text) { Write-Host "`n== $text ==" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }

if (-not $env:FORGE_EMAIL) { $env:FORGE_EMAIL = Read-Host 'Atlassian account email' }
if (-not $env:FORGE_API_TOKEN) {
  $secure = Read-Host 'Atlassian API token (input hidden)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $env:FORGE_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

Step 'Checking login'
npx forge whoami
Check 'Login (check the email and API token)'

if ((Get-Content manifest.yml -Raw) -match '00000000-0000-0000-0000-000000000000') {
  Step 'Registering the app (answer the prompts)'
  npx forge register Conway
  Check 'forge register'
}

Step 'Building the UI'
npm run ui:build
Check 'UI build'

Step 'Linting'
npx forge lint
Check 'forge lint'

Step 'Deploying to the development environment'
npx forge deploy -e development --non-interactive
Check 'forge deploy'

$site = if ($Site) { $Site } elseif ($env:CONWAY_SITE) { $env:CONWAY_SITE } else { Read-Host "`nYour Atlassian site (for example yourname.atlassian.net)" }
Step 'Installing on Jira (review the scopes, then confirm)'
npx forge install --site $site --product jira -e development
Check 'Jira install'

Step 'Installing on Confluence (needed to publish the Readiness Brief)'
npx forge install --site $site --product confluence -e development
Check 'Confluence install'

Write-Host "`nDone. In Jira open Apps > Conway. In Rovo chat pick the Conway agent." -ForegroundColor Green
Write-Host "To redeploy later in this same window: npm run ui:build; npx forge deploy -e development" -ForegroundColor DarkGray
