<#
.SYNOPSIS
  Update Christmas Games Night on the VM in one go.

.DESCRIPTION
  1. Checks GitHub for new commits (does nothing if there are none).
  2. Stops the service and backs up the database to data\backups\update-<time>\.
  3. Pulls the new code (and reinstalls packages only if they changed).
  4. Starts the service and checks it answers.
  5. If anything fails, rolls the code back to the previous version and restarts it.

  Data (teams, results, pictures) lives in data\ and is never touched by the update.

.EXAMPLE
  # On the VM, elevated PowerShell:
  powershell -ExecutionPolicy Bypass -File C:\apps\christmas\scripts\update.ps1

.EXAMPLE
  # From your laptop, over SSH (see DEPLOY.md, "Remote updates over SSH"):
  ssh christmas-vm "powershell -ExecutionPolicy Bypass -File C:\apps\christmas\scripts\update.ps1"
#>
param(
  [string]$AppDir = (Split-Path -Parent $PSScriptRoot),
  [string]$Service = 'ChristmasGames',
  [int]$Port = 4200,
  [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
Set-Location $AppDir

function Invoke-Git {
  git @args
  if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed (exit $LASTEXITCODE)" }
}

function Install-Packages {
  npm ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
}

function Wait-AppUp {
  for ($i = 0; $i -lt 20; $i++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$Port/api/session"
      if ($r.StatusCode -eq 200) { return $true }
    } catch { }
    Start-Sleep -Seconds 1
  }
  return $false
}

Write-Host 'Checking GitHub for updates...'
Invoke-Git fetch --quiet origin $Branch
$old = (git rev-parse HEAD).Trim()
$new = (git rev-parse "origin/$Branch").Trim()
if ($old -eq $new) {
  Write-Host "Already up to date ($($old.Substring(0, 7))). Nothing to do." -ForegroundColor Green
  exit 0
}

Write-Host 'Changes to apply:'
git log --oneline "$old..$new"
$packagesChanged = [bool](git diff --name-only $old $new -- package.json package-lock.json)

Write-Host "Stopping $Service..."
Stop-Service $Service

$dataDir = Join-Path $AppDir 'data'
if (Test-Path (Join-Path $dataDir 'games.db')) {
  $backup = Join-Path $dataDir ("backups\update-" + (Get-Date -Format 'yyyy-MM-dd_HHmmss'))
  New-Item -ItemType Directory -Force $backup | Out-Null
  Copy-Item (Join-Path $dataDir 'games.db*') $backup
  Write-Host "Data backed up to $backup"
}

try {
  Invoke-Git merge --ff-only "origin/$Branch"
  if ($packagesChanged) {
    Write-Host 'Packages changed, installing...'
    Install-Packages
  }
  Start-Service $Service
  if (-not (Wait-AppUp)) { throw 'The app did not come back up within 20 seconds.' }
  Write-Host "Updated to $($new.Substring(0, 7)) and running. Reload the TV and phone pages to pick up any screen changes." -ForegroundColor Green
}
catch {
  Write-Host "Update failed: $_" -ForegroundColor Red
  Write-Host "Rolling back to $($old.Substring(0, 7))..." -ForegroundColor Yellow
  Stop-Service $Service -ErrorAction SilentlyContinue
  git reset --hard $old | Out-Null
  if ($packagesChanged) { Install-Packages }
  Start-Service $Service
  if (Wait-AppUp) {
    Write-Host 'Rolled back: the previous version is running again. Data was not touched.' -ForegroundColor Yellow
  } else {
    Write-Host 'Still not running. Last log lines:' -ForegroundColor Red
    Get-Content (Join-Path $AppDir 'games.log') -Tail 20 -ErrorAction SilentlyContinue
  }
  exit 1
}
