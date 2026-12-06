# Loads KEY=VALUE lines from the app's .env into this PowerShell process only.
# Values already set in the environment win. Nothing is printed, so secrets never reach the console.
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env'
if (Test-Path $envFile) {
  foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*#' -or $line -notmatch '=') { continue }
    $name, $value = $line -split '=', 2
    $name = $name.Trim().TrimStart([char]0xFEFF)
    $value = $value.Trim().Trim('"').Trim("'")
    if ($name -match '^[A-Za-z_][A-Za-z0-9_]*$' -and $value -and -not [Environment]::GetEnvironmentVariable($name, 'Process')) {
      Set-Item -LiteralPath "Env:$name" -Value $value
    }
  }
}
