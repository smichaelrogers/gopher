#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/web/node_modules/stockfish/bin"
OUT_DIR="$ROOT_DIR/web/public/stockfish"

if [ ! -d "$SRC_DIR" ]; then
  SRC_DIR="$ROOT_DIR/web/node_modules/stockfish/src"
fi

mkdir -p "$OUT_DIR"

# Copy both lite multi-threaded (requires COOP/COEP SharedArrayBuffer) and lite
# single-threaded fallback builds so Stockfish works in every browser context.
for file in \
  stockfish-19-lite.js \
  stockfish-19-lite.wasm \
  stockfish-19-lite-single.js \
  stockfish-19-lite-single.wasm
do
  if [ -f "$SRC_DIR/$file" ]; then
    cp "$SRC_DIR/$file" "$OUT_DIR/$file"
    echo "Synced $file"
  fi
done
