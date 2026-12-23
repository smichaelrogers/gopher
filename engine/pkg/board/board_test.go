package board

import "testing"

func TestFENRoundTrip(t *testing.T) {
	fens := []string{
		StartFEN,
		"r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
		"8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
		"r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
		"rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
		"r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
		"rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
	}

	for _, fen := range fens {
		pos, err := FromFEN(fen)
		if err != nil {
			t.Fatalf("FromFEN(%q) error: %v", fen, err)
		}
		if got := pos.FEN(); got != fen {
			t.Errorf("FEN round-trip mismatch:\n got: %s\nwant: %s", got, fen)
		}
	}
}

func TestPerftSuites(t *testing.T) {
	// Standard chess programming wiki Perft benchmark positions.
	tests := []struct {
		name  string
		fen   string
		depth int
		want  uint64
	}{
		{"Startpos D1", StartFEN, 1, 20},
		{"Startpos D2", StartFEN, 2, 400},
		{"Startpos D3", StartFEN, 3, 8902},
		{"Startpos D4", StartFEN, 4, 197281},
		{"Kiwipete D1", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 1, 48},
		{"Kiwipete D2", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 2, 2039},
		{"Kiwipete D3", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 3, 97862},
		{"Position 3 D3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 3, 2812},
		{"Position 3 D4", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 4, 43238},
		{"Position 4 D3", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 3, 9467},
		{"Position 5 D3", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 3, 62379},
		{"Position 6 D3", "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", 3, 89890},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			pos, err := FromFEN(tc.fen)
			if err != nil {
				t.Fatalf("FromFEN failed: %v", err)
			}
			got := pos.Perft(tc.depth)
			if got != tc.want {
				t.Errorf("Perft(%d) = %d, want %d", tc.depth, got, tc.want)
			}
		})
	}
}

func TestZobristIncrementalConsistency(t *testing.T) {
	// Verify that incremental MakeMove/UnmakeMove Zobrist updates match
	// ComputeHash() from scratch across all legal sequences in Kiwipete (which
	// exercises castling, en passant, promotions, and captures).
	pos, err := FromFEN("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1")
	if err != nil {
		t.Fatal(err)
	}

	var check func(depth int)
	check = func(depth int) {
		if pos.Hash != pos.ComputeHash() {
			t.Fatalf("Zobrist hash mismatch at FEN %s: incremental=%x computed=%x",
				pos.FEN(), pos.Hash, pos.ComputeHash())
		}
		if depth == 0 {
			return
		}
		var ml MoveList
		pos.GenerateLegal(&ml)
		for i := 0; i < ml.Count; i++ {
			m := ml.Moves[i]
			beforeFEN := pos.FEN()
			beforeHash := pos.Hash
			undo := pos.MakeMove(m)
			check(depth - 1)
			pos.UnmakeMove(m, undo)
			if pos.Hash != beforeHash || pos.FEN() != beforeFEN {
				t.Fatalf("UnmakeMove did not restore state for %s", m.UCI())
			}
		}
	}

	check(2)
}

func TestDrawDetection(t *testing.T) {
	// 1. Repetition detection
	pos := NewStartPosition()
	moves := []string{"g1f3", "g8f6", "f3g1", "f6g8"}
	for _, u := range moves {
		m, err := pos.ParseMoveUCI(u)
		if err != nil {
			t.Fatalf("ParseMoveUCI(%s): %v", u, err)
		}
		pos.MakeMove(m)
	}
	if !pos.IsRepetition(1) {
		t.Error("expected 2-fold repetition after returning to startpos")
	}
	if pos.IsRepetition(2) {
		t.Error("did not expect 3-fold repetition yet")
	}
	for _, u := range moves {
		m, _ := pos.ParseMoveUCI(u)
		pos.MakeMove(m)
	}
	if !pos.IsRepetition(2) {
		t.Error("expected 3-fold repetition after second cycle")
	}

	// 2. Insufficient material
	insufficient := []string{
		"4k3/8/8/8/8/8/8/4K3 w - - 0 1",
		"4k3/8/8/8/8/8/3N4/4K3 w - - 0 1",
		"4k3/8/8/8/8/8/3B4/4K3 w - - 0 1",
		"4k3/2b5/8/8/8/8/3B4/4K3 w - - 0 1", // both bishops on light/same squares? c7=(2+6=8 even), d2=(3+1=4 even) -> same color!
	}
	for _, fen := range insufficient {
		p, err := FromFEN(fen)
		if err != nil {
			t.Fatal(err)
		}
		if !p.IsInsufficientMaterial() {
			t.Errorf("expected insufficient material for %s", fen)
		}
	}

	sufficient := []string{
		"4k3/8/8/8/8/8/3P4/4K3 w - - 0 1",
		"4k3/8/8/8/8/8/3R4/4K3 w - - 0 1",
		"4k3/3b4/8/8/8/8/3B4/4K3 w - - 0 1", // opposite colored bishops
	}
	for _, fen := range sufficient {
		p, err := FromFEN(fen)
		if err != nil {
			t.Fatal(err)
		}
		if p.IsInsufficientMaterial() {
			t.Errorf("expected sufficient material for %s", fen)
		}
	}
}
