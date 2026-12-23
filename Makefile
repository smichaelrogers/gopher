.PHONY: test cli wasm sync-stockfish dev build

test:
	cd engine && go test -race -count=1 ./...

cli:
	cd engine && go build -o gopher ./cmd/gopher

wasm:
	bash scripts/build-wasm.sh

sync-stockfish:
	bash scripts/sync-stockfish.sh

dev: wasm sync-stockfish
	cd web && pnpm dev

build: wasm sync-stockfish
	cd web && pnpm build
