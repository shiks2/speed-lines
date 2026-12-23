#!/usr/bin/env bash
# Speed Lines installer for macOS and Linux.
# This script clones the project, installs dependencies, builds the UI and starts
# the app. Read it before running: https://github.com/shiks2/speed-lines
set -euo pipefail

for cmd in uv git npm; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        case "$cmd" in
            uv)  echo "uv not found. Install it with: curl -LsSf https://astral.sh/uv/install.sh | sh" >&2 ;;
            git) echo "git not found. Install it with your package manager." >&2 ;;
            npm) echo "npm not found. Install Node.js 20+ from https://nodejs.org" >&2 ;;
        esac
        exit 1
    fi
done

dest="${SPEED_LINES_HOME:-$HOME/speed-lines}"
if [ -d "$dest/.git" ]; then
    echo "Updating existing checkout in $dest"
    git -C "$dest" pull --ff-only
else
    echo "Cloning Speed Lines into $dest"
    git clone https://github.com/shiks2/speed-lines.git "$dest"
fi
cd "$dest"

echo "Installing Python dependencies..."
uv sync
echo "Installing Firefox for Playwright..."
uv run playwright install firefox
echo "Building the web UI..."
(cd frontend && npm install && npm run build)

echo "Starting Speed Lines on http://127.0.0.1:8000"
uv run python run.py
