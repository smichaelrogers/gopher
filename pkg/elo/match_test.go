package elo

import (
	"bytes"
	"context"
	"math"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestComputeElo(t *testing.T) {
	// 50% score -> 0 Elo difference.
	s := MatchSummary{Games: 20, Wins: 8, Draws: 4, Losses: 8}
	s.ComputeElo(1500)
	if math.Abs(s.EloDiff) > 0.01 {
		t.Errorf("expected 0 EloDiff for 50%% score, got %f", s.EloDiff)
	}
	if !s.HasEstElo || math.Abs(s.Estimated-1500) > 0.01 {
		t.Errorf("expected Estimated Elo 1500, got %f", s.Estimated)
	}

	// 75% score -> ~+190.8 Elo difference.
	s2 := MatchSummary{Games: 20, Wins: 15, Draws: 0, Losses: 5}
	s2.ComputeElo(1400)
	if s2.EloDiff < 185 || s2.EloDiff > 195 {
		t.Errorf("expected ~+191 EloDiff for 75%% score, got %f", s2.EloDiff)
	}
	if s2.EloError95 <= 0 {
		t.Errorf("expected positive 95%% CI error margin, got %f", s2.EloError95)
	}
}

func TestRunMatchEndToEndSelfPlay(t *testing.T) {
	// Compile the gopher binary into a temp dir and play a fast 2-game UCI match
	// against itself to verify the full subprocess UCI match loop & PGN export.
	bin := filepath.Join(t.TempDir(), "gopher-test-bin")
	build := exec.Command("go", "build", "-o", bin, "../../cmd/gopher")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("failed building gopher binary: %v\n%s", err, string(out))
	}

	var logBuf bytes.Buffer
	summary, err := RunMatch(context.Background(), MatchConfig{
		OpponentPath:  bin,
		Games:         2,
		GopherDepth:   2,
		GopherThreads: 1,
		GopherHashMB:  4,
		OpponentDepth: 1,
		MaxPlies:      40, // cap plies to keep unit test fast
		Verbose:       true,
	}, &logBuf)
	if err != nil {
		t.Fatalf("RunMatch failed: %v", err)
	}
	if summary.Games != 2 {
		t.Errorf("expected 2 games played, got %d", summary.Games)
	}
	if summary.PGN == "" {
		t.Error("expected non-empty PGN output")
	}
}
