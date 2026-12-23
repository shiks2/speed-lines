# Speed Lines installer for Windows (PowerShell).
# This script clones the project, installs dependencies, builds the UI and starts
# the app. Read it before running: https://github.com/shiks2/speed-lines
$ErrorActionPreference = "Stop"

function Require-Command($name, $hint) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
        Write-Host "$name not found. $hint" -ForegroundColor Yellow
        exit 1
    }
}

Require-Command "uv" "Install it with: winget install --id=astral-sh.uv -e"
Require-Command "git" "Install it from https://git-scm.com/download/win"
Require-Command "npm" "Install Node.js 20+ from https://nodejs.org"

$dest = Join-Path $HOME "speed-lines"
if (Test-Path (Join-Path $dest ".git")) {
    Write-Host "Updating existing checkout in $dest"
    git -C $dest pull --ff-only
} else {
    Write-Host "Cloning Speed Lines into $dest"
    git clone https://github.com/shiks2/speed-lines.git $dest
}
Set-Location $dest

Write-Host "Installing Python dependencies..."
uv sync
Write-Host "Installing Firefox for Playwright..."
uv run playwright install firefox
Write-Host "Building the web UI..."
Push-Location frontend
npm install
npm run build
Pop-Location

Write-Host "Starting Speed Lines on http://127.0.0.1:8000" -ForegroundColor Green
uv run python run.py
