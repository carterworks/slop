#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
blood build app --target wasm32-unknown-unknown --emit cdylib -o web/bunny.wasm
node tools/pictures.mjs
