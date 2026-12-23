#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/web/public/wasm"
mkdir -p "$OUT_DIR"

echo "Building Gopher WASM..."
(
  cd "$ROOT_DIR/engine"
  GOOS=js GOARCH=wasm go build -ldflags="-s -w" -o "$OUT_DIR/gopher.wasm" ./cmd/wasm
)

GOROOT_DIR="$(go env GOROOT)"
if [ -f "$GOROOT_DIR/lib/wasm/wasm_exec.js" ]; then
  cp "$GOROOT_DIR/lib/wasm/wasm_exec.js" "$OUT_DIR/wasm_exec.js"
elif [ -f "$GOROOT_DIR/misc/wasm/wasm_exec.js" ]; then
  cp "$GOROOT_DIR/misc/wasm/wasm_exec.js" "$OUT_DIR/wasm_exec.js"
else
  echo "Error: could not locate Go wasm_exec.js in $GOROOT_DIR" >&2
  exit 1
fi

echo "Built $OUT_DIR/gopher.wasm ($(du -h "$OUT_DIR/gopher.wasm" | cut -f1))"
