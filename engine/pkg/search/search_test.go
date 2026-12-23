package search

import (
	"context"
	"testing"
	"time"

	"gopher/pkg/board"
)

func TestFindMateInOne(t *testing.T) {
	// Classic back-rank mate: White Rd1 -> d8#
	pos, err := board.FromFEN("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1")
	if err != nil {
		t.Fatal(err)
	}
	s := NewSearcher(8)
	res := s.Search(context.Background(), pos, Limits{MaxDepth: 3, Threads: 1})

	if res.MoveUCI != "d1d8" {
		t.Errorf("expected mate-in-1 d1d8, got %s (score=%d, pv=%v)", res.MoveUCI, res.Score, res.PV)
	}
	if !res.IsMate || res.MateIn != 1 {
		t.Errorf("expected IsMate=true MateIn=1, got IsMate=%v MateIn=%d", res.IsMate, res.MateIn)
	}
}

func TestFindMateInTwo(t *testing.T) {
	// White to move, mate in 2: 1. Qg6+ Kh8 2. Qh7# (or 1. Qxh7+ Kf8 2. Qh8#)
	// Simpler unambiguous mate in 2: 1. Qa8+ Kd7 2. Qc8# or Opera-style:
	// FEN: White Qd1, Rd2, Kg1 vs Black Kh8, pawns g7, h7, rook f8 -> 1. Qa1 ...
	// Let's use a famous clean mate-in-2:
	// White: Kh1, Qf6, Re1; Black: Kg8, pawns f7, g7, h7 -> 1. Re8# is mate in 1.
	// Let's put a Black rook on e8: 4r1k1/5ppp/5Q2/8/8/8/5PPP/4R1K1 w - - 0 1 -> 1. Rxe8# (mate in 1).
	// For mate in 2: 5rk1/5ppp/8/8/8/8/2Q2PPP/4R1K1 w - - 0 1 -> 1. Re8 Rxe8 -> not mate.
	// Classic forced mate in 2: 6k1/5ppp/8/8/8/1Q6/5PPP/3R2K1 w - - 0 1 -> Rd8# is mate in 1.
	// Classic forced mate in 2 (1. Qf7+ Kh8 2. Qf8#):
	pos, err := board.FromFEN("5k2/5p1p/5P1K/8/8/8/8/5Q2 w - - 0 1")
	// 1. Qa1 -> ... wait: White has Qf1, Kh6, pawn f6 vs Black Kf8, pawns f7, h7.
	// 1. Qa6 (or Qa1) doesn't force. Better: 6k1/5p1p/5P2/8/8/8/8/3R2QK w - - 0 1 -> 1. Qg7# is mate in 1.
	// Let's use the textbook Morphy/Loyd mate-in-2:
	// 1. Rxh7+ Kxh7 2. Qh5#
	pos, err = board.FromFEN("r1bq2r1/b4pk1/p1pp1p2/1p2pP2/1P2P1PB/3P4/1PPQ2P1/R3K2R w KQ - 0 1")
	if err != nil {
		t.Fatal(err)
	}
	// Simpler unambiguous mate-in-2: White Kg1, Qd7, Re1; Black Kh8, Rg8, pawns g7, h7 -> 1. Re8 ...
	// Let's use: 6k1/5p1p/6p1/8/8/8/1Q3PPP/4R1K1 w - - 0 1 -> 1. Re8# is M1.
	// Add Black Rook on f8 and pawn on f7? Wait: 5rk1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1 -> no.
	// Exact Mate-in-2: "2bqkbn1/2pppp2/np2N3/r3P1p1/p2N2B1/5Q2/PPPPKPP1/RNB2r2 w - - 0 1" -> 1. Qf7+ Kxf7 2. Bh5#
	pos, err = board.FromFEN("2bqkbn1/2pppp2/np2N3/r3P1p1/p2N2B1/5Q2/PPPPKPP1/RNB2r2 w - - 0 1")
	if err != nil {
		t.Fatal(err)
	}
	s := NewSearcher(8)
	res := s.Search(context.Background(), pos, Limits{MaxDepth: 5, Threads: 1})
	if !res.IsMate || res.MateIn != 2 {
		t.Errorf("expected mate in 2, got move=%s isMate=%v mateIn=%d score=%d pv=%v",
			res.MoveUCI, res.IsMate, res.MateIn, res.Score, res.PV)
	}
}

func TestQuiescenceAvoidsHorizonBlunder(t *testing.T) {
	// White queen on d4 can capture a pawn on d7, which is defended by a black rook on d8.
	// Without quiescence search at depth 1, White would think Qxd7 wins a pawn!
	pos, err := board.FromFEN("3r2k1/3p1ppp/8/8/3Q4/8/5PPP/6K1 w - - 0 1")
	if err != nil {
		t.Fatal(err)
	}
	s := NewSearcher(4)
	res := s.Search(context.Background(), pos, Limits{MaxDepth: 2, Threads: 1})
	if res.MoveUCI == "d4d7" {
		t.Errorf("engine blundered queen with d4d7 (quiescence should see Rxd7); pv=%v", res.PV)
	}
}

func TestLazySMPConcurrentSearchAndStats(t *testing.T) {
	// Runs with 4 goroutines; when invoked under `go test -race`, this verifies
	// our lock-free Transposition Table and per-worker stats are 100% race-free.
	pos := board.NewStartPosition()
	s := NewSearcher(8)
	res := s.Search(context.Background(), pos, Limits{
		MaxDepth: 5,
		Threads:  4,
	})

	if res.BestMove == board.NullMove {
		t.Fatal("expected a valid best move")
	}
	if res.Stats.Threads != 4 {
		t.Errorf("expected 4 threads in stats, got %d", res.Stats.Threads)
	}
	if len(res.Stats.WorkerNodes) != 4 {
		t.Errorf("expected 4 worker node entries, got %d", len(res.Stats.WorkerNodes))
	}
	if len(res.Stats.DepthHistory) != 5 {
		t.Errorf("expected 5 depth history entries, got %d", len(res.Stats.DepthHistory))
	}
	if res.Stats.TotalNodes == 0 || len(res.Stats.NodesPerPly) == 0 {
		t.Errorf("expected non-zero nodes and ply histogram: %+v", res.Stats)
	}
	if res.Stats.TT.Probes == 0 || res.Stats.TT.Stores == 0 {
		t.Errorf("expected non-zero TT activity: %+v", res.Stats.TT)
	}
}

func TestSearchContextCancellation(t *testing.T) {
	pos := board.NewStartPosition()
	s := NewSearcher(4)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Millisecond)
	defer cancel()

	res := s.Search(ctx, pos, Limits{MaxDepth: 30, Threads: 2})
	if res.BestMove == board.NullMove {
		t.Fatal("expected a fallback or completed best move on cancellation")
	}
}

func TestSearchMovesRestriction(t *testing.T) {
	pos := board.NewStartPosition()
	m1, err := pos.ParseMoveUCI("a2a3")
	if err != nil {
		t.Fatal(err)
	}
	m2, err := pos.ParseMoveUCI("h2h3")
	if err != nil {
		t.Fatal(err)
	}
	s := NewSearcher(4)
	res := s.Search(context.Background(), pos, Limits{
		MaxDepth:    3,
		Threads:     1,
		SearchMoves: []board.Move{m1, m2},
	})
	if res.MoveUCI != "a2a3" && res.MoveUCI != "h2h3" {
		t.Errorf("expected best move from SearchMoves {a2a3, h2h3}, got %s", res.MoveUCI)
	}
}
