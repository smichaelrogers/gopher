package stats

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestStatsFinalizeAndJSON(t *testing.T) {
	s := &SearchStats{
		SearchNodes: 800,
		QNodes:      200,
		DurationMs:  100,
		MaxDepth:    4,
		SelDepth:    7,
		Threads:     2,
		WorkerNodes: []uint64{600, 400},
		NodesPerPly: []uint64{1, 20, 150, 629, 0, 0},
		TT: TTStats{
			Probes:    500,
			Hits:      125,
			ExactHits: 50,
		},
		Cutoffs: CutoffStats{
			BetaCutoffs:      100,
			FirstMoveCutoffs: 90,
		},
		DepthHistory: []DepthStats{
			{Depth: 1, DeltaNodes: 20, Nodes: 20, PV: []string{"e2e4"}},
			{Depth: 2, DeltaNodes: 100, Nodes: 120, PV: []string{"d2d4", "d7d5"}, PVChanged: true},
		},
	}

	s.Finalize()

	if s.TotalNodes != 1000 {
		t.Errorf("TotalNodes = %d, want 1000", s.TotalNodes)
	}
	if s.NPS != 10000 {
		t.Errorf("NPS = %d, want 10000", s.NPS)
	}
	if s.TT.HitRatePct != 25.0 {
		t.Errorf("TT.HitRatePct = %f, want 25.0", s.TT.HitRatePct)
	}
	if s.Cutoffs.FirstMoveRatePct != 90.0 {
		t.Errorf("FirstMoveRatePct = %f, want 90.0", s.Cutoffs.FirstMoveRatePct)
	}
	if s.EffectiveBranchingFactor != 5.0 {
		t.Errorf("EBF = %f, want 5.0", s.EffectiveBranchingFactor)
	}
	if len(s.NodesPerPly) != 4 {
		t.Errorf("expected trailing zeros trimmed, got len %d", len(s.NodesPerPly))
	}

	// Verify JSON serialization works cleanly (for future HTTP API / WASM).
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}
	if !strings.Contains(string(raw), `"effective_branching_factor":5`) {
		t.Errorf("unexpected JSON output: %s", string(raw))
	}

	report := s.FormatReport()
	if !strings.Contains(report, "Principal Variation by Depth") || !strings.Contains(report, "Nodes per Ply") {
		t.Errorf("report missing expected sections:\n%s", report)
	}
}
