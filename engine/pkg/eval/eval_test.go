package eval

import (
	"testing"

	"gopher/pkg/board"
)

func TestEvaluateSymmetry(t *testing.T) {
	pos := board.NewStartPosition()
	if score := Evaluate(pos); score != 0 {
		t.Errorf("startpos should evaluate to 0, got %d", score)
	}

	// Vertically symmetric opening: 1. e4 e5 2. Nf3 Nf6
	moves := []string{"e2e4", "e7e5", "g1f3", "g8f6"}
	for _, u := range moves {
		m, err := pos.ParseMoveUCI(u)
		if err != nil {
			t.Fatal(err)
		}
		pos.MakeMove(m)
	}
	if score := Evaluate(pos); score != 0 {
		t.Errorf("symmetric position should evaluate to 0, got %d", score)
	}
}

func TestEvaluateMaterialAdvantage(t *testing.T) {
	// White is up a full queen.
	pos, err := board.FromFEN("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")
	if err != nil {
		t.Fatal(err)
	}
	scoreWhite := Evaluate(pos)
	if scoreWhite < 700 {
		t.Errorf("expected large positive score when White is up a queen, got %d", scoreWhite)
	}

	// Same position with Black to move should be the exact negation.
	posBlack, err := board.FromFEN("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1")
	if err != nil {
		t.Fatal(err)
	}
	scoreBlack := Evaluate(posBlack)
	if scoreBlack != -scoreWhite {
		t.Errorf("expected negated score for Black to move: got %d, want %d", scoreBlack, -scoreWhite)
	}
}
