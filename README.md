# gopher

A minimalistic chess engine written in pure Go (zero external dependencies). Designed for clarity, maintainability, rich search telemetry, and future portability to APIs and wasm. 

Fast, low resource usage, easily extensible. Built for exploring search space enhancements, engine design, and performance.

## Features

- **Array-Based Board Representation (`pkg/board`)**: Compact `[64]Piece` 8x8 array (64 bytes, fits in a single CPU cache line), cached king squares, incremental Zobrist hashing, full chess rules (castling, en passant, promotions, 50-move rule, repetition, insufficient material), and Perft verification.
- **Tapered Evaluation (`pkg/eval`)**: PeSTO-inspired middlegame/endgame Piece-Square Tables blended smoothly by remaining material phase, plus bishop pair bonus.
- **Alpha-Beta Search & Optimizations (`pkg/search`)**:
  - Iterative deepening
  - Negamax with Alpha-Beta pruning
  - Quiescence search (captures & promotions with stand-pat) to avoid the horizon effect
  - Check extensions
  - Lock-free, race-detector-clean Transposition Table (`sync/atomic` XOR verification)
  - Move ordering: TT/PV move → MVV-LVA captures → Promotions → Killer moves (2 per ply) → History heuristic, using lazy incremental selection
  - Triangular Principal Variation (PV) table
- **Concurrent Search with Goroutines (Lazy SMP)**:
  - Traditional parallel alpha-beta algorithms (like YBWC) require complex tree-splitting locks and work-stealing queues.
  - Gopher uses **Lazy SMP** (the same practical parallelization strategy used by Stockfish): worker goroutines each own a private cloned board, killer/history/PV tables, and local counters, sharing *only* the lock-free Transposition Table and an atomic stop flag.
  - Helper goroutines search at slightly staggered depths to populate the shared TT with bounds and best moves, delivering real speedups with ~40 lines of readable, 100% `-race`-clean Go.
  - Setting `-threads 1` runs single-threaded for seamless WebAssembly compatibility.
- **Extensive Telemetry (`pkg/stats`)**:
  - Total / search / quiescence nodes, NPS, selective depth, effective branching factor
  - Nodes per ply histogram (both main search and quiescence)
  - PV evolution across iterative deepening depths (highlights PV/best-move flips with `*`)
  - Alpha-beta beta cutoffs, first-move cutoff rate (move ordering efficiency), killer cutoffs, stand-pat cutoffs
  - Transposition Table probes, hits (exact/lower/upper), hit rate, stores, overwrites, hashfull‰
  - Per-goroutine worker node counts in Lazy SMP mode
  - Fully JSON-serializable for future API / WASM integration.
- **UCI Compatible (`pkg/uci`)**: Works with standard GUIs (CuteChess, Arena, BanksiaGUI) and CLI tools.
- **Interactive Terminal Play (`pkg/cli`)**: Play against Gopher in the terminal with adjustable search depth, Unicode/ASCII board, undo, legal move list, and live stats toggle.
- **Automated Elo Testing vs Stockfish (`pkg/elo`)**: Built-in UCI match runner that alternates colors, configures Stockfish's `UCI_LimitStrength` / `UCI_Elo`, computes Elo difference with a 95% confidence interval, and exports PGNs.

## Quick Start

```bash
git clone git@github.com:smichaelrogers/gopher.git
cd gopher
go build -o gopher ./cmd/gopher
```

### 1. Play in the Terminal
```bash
./gopher play -depth 5 -threads 2 -stats
```
During play, type UCI moves (`e2e4`, `g1f3`, `e7e8q`) or commands: `depth <N>`, `threads <N>`, `stats`, `laststats`, `moves`, `undo`, `fen`, `help`, `quit`.

### 2. Run in UCI Mode
```bash
./gopher           # default mode is UCI
./gopher uci -hash 32 -threads 4 -stats
```

### 3. Measure Elo Against Stockfish
```bash
# replace /usr/bin/stockfish with stockfish path
./gopher elo -stockfish /usr/bin/stockfish -games 20 -depth 5 -threads 2 -opp-elo 1350 -pgn match.pgn
```

### 4. Run Perft Benchmark
```bash
./gopher perft -depth 5
```

### 5. Run the Full Test Suite (with Race Detector)
```bash
go test -race -v ./...
```

## Future API / WebAssembly (WASM) Usage

The core packages (`pkg/board`, `pkg/eval`, `pkg/stats`, `pkg/search`, `pkg/engine`) have **zero OS or terminal dependencies**. To expose Gopher over HTTP or compile it to WASM (`GOOS=js GOARCH=wasm`), import `gopher/pkg/engine`:

```go
eng := engine.New(16, 1) // 16MB hash, 1 thread (WASM-friendly)
eng.ApplyMoveUCI("e2e4")
res := eng.Search(ctx, search.Limits{MaxDepth: 5})
// json.Marshal(res) returns best_move, score_cp, pv, and full SearchStats!
```
