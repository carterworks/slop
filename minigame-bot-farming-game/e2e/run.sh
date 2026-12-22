#!/usr/bin/env bash
# Playwright needs the browsers pinned in the Nix flake; re-exec inside `nix develop` when they're absent.
set -euo pipefail
cd "$(dirname "$0")"
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then
  exec nix develop .. -c playwright test "$@"
fi
exec playwright test "$@"
