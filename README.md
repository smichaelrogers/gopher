# Gopher Chess Monorepo

A readable, array-based Go chess engine paired with a Next.js + WebAssembly Observatory web application that runs both **Gopher** and **Stockfish 19** directly in the browser.

## Repository Layout

```text
gopher/
├── engine/                 # Pure Go chess engine (zero external dependencies)
│   ├── cmd/gopher/         # Native CLI (UCI, terminal play, Elo match runner, Perft)
│   ├── cmd/wasm/           # Go WebAssembly bridge (GOOS=js GOARCH=wasm)
│   └── pkg/                # board, eval, stats, search, engine, uci, cli, elo
├── web/                    # Next.js + React + Tailwind v4 Web App
│   ├── public/wasm/        # Compiled gopher.wasm, wasm_exec.js, gopher-worker.js
│   ├── public/stockfish/   # Stockfish 19 WASM (multi-threaded + single-thread fallback)
│   └── src/                # Interactive board, Search Observatory, Match History & Classifier
├── scripts/
│   ├── build-wasm.sh       # Compiles engine/cmd/wasm -> web/public/wasm/gopher.wasm
│   └── sync-stockfish.sh   # Copies Stockfish 19 WASM workers into web/public/stockfish/
└── Makefile
```

## Running the Web Application

```bash
# 1. Install frontend dependencies
cd web && pnpm install && cd ..

# 2. Compile Gopher WASM, sync Stockfish 19 WASM, and start Next.js
make dev
```

Open [http://localhost:3000](http://localhost:3000):
- **Play vs Gopher**: Play White or Black with live adjustable search depth (`d=1..10`) and browser Web Worker threads (`1..N`).
- **Gopher Self-Play**: Watch Gopher play itself (even with asymmetric depths for White vs Black).
- **Gopher vs Stockfish 19**: Pit Gopher against in-browser Stockfish 19 WASM with configurable Stockfish Elo (`1320–3190` or full strength) and multi-threaded WASM pthreads (enabled automatically via COOP/COEP headers).
- **Search Observatory**: Inspect live iterative deepening Principal Variations (with PV flip markers and board arrows), Search vs. Quiescence ply node histograms, Worker load distribution, First-Move beta cutoff efficiency, Transposition Table hit rates, Null-Move Pruning, Reverse Futility, and LMR confirmation rates.
- **Match History & Move Classification**: Traverse any move (`←`/`→`, `Home`/`End`, or click the advantage sparkline) to inspect Chess.com-style move classifications (`!!`, `!`, `★`, `✓`, `○`, `?!`, `?`, `??`), accuracy percentages, Stockfish best-move arrows, and historical Gopher search snapshots.

## Running the Native Go CLI & Tests

```bash
make test           # Run full Go test suite with -race detector
make cli            # Build engine/gopher binary
./engine/gopher play -depth 6 -threads 4 -stats
./engine/gopher uci -hash 32 -threads 4
```
