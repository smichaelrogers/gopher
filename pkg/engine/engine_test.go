package engine

import (
	"context"
	"encoding/json"
	"testing"

	"gopher/pkg/search"
)

func TestEngineFacadeAndJSON(t *testing.T) {
	eng := New(8, 2)
	if len(eng.LegalMoves()) != 20 {
		t.Fatalf("expected 20 legal moves at startpos, got %d", len(eng.LegalMoves()))
	}

	if _, err := eng.ApplyMoveUCI("e2e4"); err != nil {
		t.Fatalf("ApplyMoveUCI(e2e4) failed: %v", err)
	}

	res := eng.Search(context.Background(), search.Limits{MaxDepth: 3})
	if res.MoveUCI == "" || res.MoveUCI == "0000" {
		t.Fatalf("expected valid move, got %q", res.MoveUCI)
	}

	// Ensure SearchResult (with embedded SearchStats) serializes cleanly to JSON
	// for future HTTP API / WASM consumers.
	data, err := json.Marshal(res)
	if err != nil {
		t.Fatalf("json.Marshal(Result) failed: %v", err)
	}
	if len(data) == 0 {
		t.Fatal("expected non-empty JSON")
	}

	// Verify checkmate detection (Fool's Mate).
	if err := eng.ApplyMovesUCI("", []string{"f2f3", "e7e5", "g2g4", "d8h4"}); err != nil {
		t.Fatal(err)
	}
	st := eng.Status()
	if !st.Over || st.Result != "0-1" || st.Reason != "checkmate" {
		t.Errorf("expected Fool's Mate (0-1 checkmate), got %+v", st)
	}
}
