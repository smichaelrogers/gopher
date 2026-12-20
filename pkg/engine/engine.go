package engine

import (
	"context"
	"fmt"
	"sync"

	"gopher/pkg/board"
	"gopher/pkg/eval"
	"gopher/pkg/search"
)

// GameStatus describes whether the current position is ongoing, checkmate, or a draw.
type GameStatus struct {
	Over    bool   `json:"over"`
	Result  string `json:"result"` // "*", "1-0", "0-1", "1/2-1/2"
	Reason  string `json:"reason"` // "", "checkmate", "stalemate", "repetition", "fifty-move", "insufficient-material"
	InCheck bool   `json:"in_check"`
}

// Engine is the high-level, transport-agnostic chess engine facade.
//
// It intentionally has zero dependency on os, stdio, or terminal I/O so it can
// be embedded directly into:
//   - the UCI server (pkg/uci)
//   - the interactive terminal UI (pkg/cli)
//   - a future HTTP/JSON API server
//   - a WebAssembly (GOOS=js GOARCH=wasm) browser bundle
type Engine struct {
	mu       sync.RWMutex
	pos      *board.Position
	searcher *search.Searcher
	threads  int
	hashMB   int
}

// New creates a new Engine initialized at the standard starting position.
func New(hashMB, threads int) *Engine {
	if hashMB < 1 {
		hashMB = 16
	}
	if threads < 1 {
		threads = 1
	}
	return &Engine{
		pos:      board.NewStartPosition(),
		searcher: search.NewSearcher(hashMB),
		threads:  threads,
		hashMB:   hashMB,
	}
}

// Reset restores the starting position and clears the Transposition Table.
func (e *Engine) Reset() {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.pos = board.NewStartPosition()
	e.searcher.Clear()
}

// SetFEN sets the board to the given FEN string.
func (e *Engine) SetFEN(fen string) error {
	pos, err := board.FromFEN(fen)
	if err != nil {
		return err
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.pos = pos
	return nil
}

// FEN returns the current position's FEN string.
func (e *Engine) FEN() string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.pos.FEN()
}

// Position returns a safe clone of the current board position.
func (e *Engine) Position() *board.Position {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.pos.Clone()
}

// SetHashSizeMB resizes the Transposition Table.
func (e *Engine) SetHashSizeMB(mb int) {
	if mb < 1 {
		mb = 1
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.hashMB = mb
	e.searcher.ResizeHash(mb)
}

// SetThreads configures the default number of Lazy SMP goroutines.
func (e *Engine) SetThreads(n int) {
	if n < 1 {
		n = 1
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.threads = n
}

// Threads returns the configured thread count.
func (e *Engine) Threads() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.threads
}

// ApplyMoveUCI validates and plays a UCI move (e.g. "e2e4", "e7e8q").
func (e *Engine) ApplyMoveUCI(uci string) (board.Move, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	m, err := e.pos.ParseMoveUCI(uci)
	if err != nil {
		return board.NullMove, err
	}
	e.pos.MakeMove(m)
	return m, nil
}

// ApplyMovesUCI resets to startpos (or fen if non-empty) and applies a sequence of UCI moves.
func (e *Engine) ApplyMovesUCI(fen string, moves []string) error {
	var pos *board.Position
	var err error
	if fen == "" {
		pos = board.NewStartPosition()
	} else {
		pos, err = board.FromFEN(fen)
		if err != nil {
			return err
		}
	}
	for _, u := range moves {
		m, err := pos.ParseMoveUCI(u)
		if err != nil {
			return fmt.Errorf("move %q: %w", u, err)
		}
		pos.MakeMove(m)
	}
	e.mu.Lock()
	e.pos = pos
	e.mu.Unlock()
	return nil
}

// LegalMoves returns all legal moves in UCI notation for the current position.
func (e *Engine) LegalMoves() []string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	var ml board.MoveList
	e.pos.GenerateLegal(&ml)
	out := make([]string, ml.Count)
	for i := 0; i < ml.Count; i++ {
		out[i] = ml.Moves[i].UCI()
	}
	return out
}

// StaticEval returns the static evaluation in centipawns from the side-to-move's perspective.
func (e *Engine) StaticEval() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return eval.Evaluate(e.pos)
}

// Status reports whether the game has ended (checkmate, stalemate, draw) and why.
func (e *Engine) Status() GameStatus {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return CheckGameStatus(e.pos)
}

// CheckGameStatus evaluates terminal game conditions on any Position.
func CheckGameStatus(pos *board.Position) GameStatus {
	inCheck := pos.InCheck(pos.SideToMove)
	var ml board.MoveList
	pos.GenerateLegal(&ml)

	if ml.Count == 0 {
		if inCheck {
			result := "0-1"
			if pos.SideToMove == board.Black {
				result = "1-0"
			}
			return GameStatus{Over: true, Result: result, Reason: "checkmate", InCheck: true}
		}
		return GameStatus{Over: true, Result: "1/2-1/2", Reason: "stalemate", InCheck: false}
	}
	if pos.IsFiftyMoveDraw() {
		return GameStatus{Over: true, Result: "1/2-1/2", Reason: "fifty-move", InCheck: inCheck}
	}
	if pos.IsRepetition(2) {
		return GameStatus{Over: true, Result: "1/2-1/2", Reason: "repetition", InCheck: inCheck}
	}
	if pos.IsInsufficientMaterial() {
		return GameStatus{Over: true, Result: "1/2-1/2", Reason: "insufficient-material", InCheck: inCheck}
	}
	return GameStatus{Over: false, Result: "*", InCheck: inCheck}
}

// Search runs the engine search on the current position and returns the best
// move, PV, score, and full performance statistics.
func (e *Engine) Search(ctx context.Context, lim search.Limits) search.Result {
	e.mu.RLock()
	pos := e.pos.Clone()
	if lim.Threads <= 0 {
		lim.Threads = e.threads
	}
	searcher := e.searcher
	e.mu.RUnlock()

	return searcher.Search(ctx, pos, lim)
}
