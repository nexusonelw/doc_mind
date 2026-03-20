#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -z "${GH_TOKEN:-}" && -z "${GITHUB_TOKEN:-}" ]]; then
  echo "GH_TOKEN or GITHUB_TOKEN is required."
  exit 1
fi

export GITHUB_TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
export GH_TOKEN="${GH_TOKEN:-$GITHUB_TOKEN}"
export CI=true

echo "==> Running semantic-release (version bump + changelog + GitHub release)"
npx semantic-release

OS="$(uname -s)"
case "$OS" in
  Darwin)
    echo "==> Building and publishing macOS packages"
    npm run release:mac
    ;;
  Linux)
    echo "==> Building and publishing Linux packages"
    npm run release:linux
    ;;
  MINGW*|MSYS*|CYGWIN*)
    echo "==> Building and publishing Windows packages"
    npm run release:win
    ;;
  *)
    echo "Unsupported OS: $OS"
    exit 1
    ;;
esac

echo "Done."
