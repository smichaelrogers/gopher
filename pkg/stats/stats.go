package stats

import (
	"fmt"
	"strings"
)

// DepthStats records the engine's state at the end of a single iterative
// deepening iteration. Tracking this history reveals how the Principal Variation
// (PV) and score evolve as the search looks deeper.
type DepthStats struct {
	Depth      int      `json:"depth"`
	SelDepth   int      `json:"sel_depth"`
	Score      int      `json:"score_cp"`
	IsMate     bool     `json:"is_mate"`
	MateIn     int      `json:"mate_in,omitempty"`
	Nodes      uint64   `json:"nodes"`
	DeltaNodes uint64   `json:"delta_nodes"`
	ElapsedMs  int64    `json:"elapsed_ms"`
	NPS        uint64   `json:"nps"`
	PV         []string `json:"pv"`
	BestMove   string   `json:"best_move"`
	PVChanged  bool     `json:"pv_changed"` // True if the best move changed from the previous depth
}

// TTStats summarizes Transposition Table efficiency.
type TTStats struct {
	Probes           uint64  `json:"probes"`
	Hits             uint64  `json:"hits"`
	ExactHits        uint64  `json:"exact_hits"`
	LowerHits        uint64  `json:"lower_hits"`
	UpperHits        uint64  `json:"upper_hits"`
	Stores           uint64  `json:"stores"`
	Overwrites       uint64  `json:"overwrites"`
	HashFullPermille int     `json:"hashfull_permille"`
	HitRatePct       float64 `json:"hit_rate_pct"`
}

// CutoffStats measures alpha-beta pruning, reductions, and move ordering efficiency.
// A high FirstMoveRatePct indicates strong move ordering.
type CutoffStats struct {
	BetaCutoffs         uint64  `json:"beta_cutoffs"`
	FirstMoveCutoffs    uint64  `json:"first_move_cutoffs"`
	FirstMoveRatePct    float64 `json:"first_move_rate_pct"`
	KillerCutoffs       uint64  `json:"killer_cutoffs"`
	StandPatCutoffs     uint64  `json:"stand_pat_cutoffs"`
	NullMoveCutoffs     uint64  `json:"null_move_cutoffs"`
	FutilityCutoffs     uint64  `json:"futility_cutoffs"`
	LMRReductions       uint64  `json:"lmr_reductions"`
	LMRReSearches       uint64  `json:"lmr_researches"`
	AspirationResearches uint64 `json:"aspiration_researches"`
}

// SearchStats is a complete, JSON-serializable telemetry snapshot of a search.
// It is designed to be displayed in the terminal CLI or returned directly by
// a future HTTP API or WebAssembly (WASM) bridge.
type SearchStats struct {
	TotalNodes               uint64       `json:"total_nodes"`
	SearchNodes              uint64       `json:"search_nodes"`
	QNodes                   uint64       `json:"q_nodes"`
	QNodePct                 float64      `json:"q_node_pct"`
	DurationMs               int64        `json:"duration_ms"`
	NPS                      uint64       `json:"nps"`
	MaxDepth                 int          `json:"max_depth"`
	SelDepth                 int          `json:"sel_depth"`
	EffectiveBranchingFactor float64      `json:"effective_branching_factor"`
	Threads                  int          `json:"threads"`
	WorkerNodes              []uint64     `json:"worker_nodes"`
	NodesPerPly              []uint64     `json:"nodes_per_ply"`
	QNodesPerPly             []uint64     `json:"q_nodes_per_ply"`
	DepthHistory             []DepthStats `json:"depth_history"`
	TT                       TTStats      `json:"tt"`
	Cutoffs                  CutoffStats  `json:"cutoffs"`
}

// Finalize computes derived percentages, NPS, and effective branching factor.
func (s *SearchStats) Finalize() {
	s.TotalNodes = s.SearchNodes + s.QNodes
	if s.TotalNodes > 0 {
		s.QNodePct = 100.0 * float64(s.QNodes) / float64(s.TotalNodes)
	}
	if s.DurationMs > 0 {
		s.NPS = s.TotalNodes * 1000 / uint64(s.DurationMs)
	} else {
		s.NPS = s.TotalNodes * 1000
	}
	if s.TT.Probes > 0 {
		s.TT.HitRatePct = 100.0 * float64(s.TT.Hits) / float64(s.TT.Probes)
	}
	if s.Cutoffs.BetaCutoffs > 0 {
		s.Cutoffs.FirstMoveRatePct = 100.0 * float64(s.Cutoffs.FirstMoveCutoffs) / float64(s.Cutoffs.BetaCutoffs)
	}

	// Trim trailing zero plies for compact JSON/CLI output.
	s.NodesPerPly = trimTrailingZeros(s.NodesPerPly)
	s.QNodesPerPly = trimTrailingZeros(s.QNodesPerPly)

	// Estimate effective branching factor from the last two completed depths.
	if n := len(s.DepthHistory); n >= 2 {
		prev := s.DepthHistory[n-2].DeltaNodes
		curr := s.DepthHistory[n-1].DeltaNodes
		if prev > 0 && curr > 0 {
			s.EffectiveBranchingFactor = float64(curr) / float64(prev)
		}
	}
}

func trimTrailingZeros(xs []uint64) []uint64 {
	end := len(xs)
	for end > 0 && xs[end-1] == 0 {
		end--
	}
	return xs[:end]
}

// FormatReport renders a human-readable multi-line breakdown of the search
// statistics suitable for terminal display.
func (s *SearchStats) FormatReport() string {
	var sb strings.Builder
	sb.WriteString("================ Gopher Search Statistics ================\n")
	sb.WriteString(fmt.Sprintf("Time: %d ms | Depth: %d (seldepth %d) | Threads: %d\n",
		s.DurationMs, s.MaxDepth, s.SelDepth, s.Threads))
	sb.WriteString(fmt.Sprintf("Nodes: %d total (%d search, %d qsearch [%.1f%%]) | NPS: %d\n",
		s.TotalNodes, s.SearchNodes, s.QNodes, s.QNodePct, s.NPS))
	if s.EffectiveBranchingFactor > 0 {
		sb.WriteString(fmt.Sprintf("Effective Branching Factor (last ply): %.2f\n", s.EffectiveBranchingFactor))
	}

	sb.WriteString(fmt.Sprintf("Alpha-Beta Cutoffs: %d total | First-move cutoff rate: %.1f%% | Killer cutoffs: %d | Q-StandPat: %d\n",
		s.Cutoffs.BetaCutoffs, s.Cutoffs.FirstMoveRatePct, s.Cutoffs.KillerCutoffs, s.Cutoffs.StandPatCutoffs))
	sb.WriteString(fmt.Sprintf("Pruning & Reductions: Null-Move: %d | Rev-Futility: %d | LMR: %d (re-searched: %d) | Aspiration re-searches: %d\n",
		s.Cutoffs.NullMoveCutoffs, s.Cutoffs.FutilityCutoffs, s.Cutoffs.LMRReductions, s.Cutoffs.LMRReSearches, s.Cutoffs.AspirationResearches))

	sb.WriteString(fmt.Sprintf("Transposition Table: %d probes, %d hits (%.1f%%) [exact:%d lower:%d upper:%d] | stores:%d overwrites:%d | hashfull: %.1f%%\n",
		s.TT.Probes, s.TT.Hits, s.TT.HitRatePct,
		s.TT.ExactHits, s.TT.LowerHits, s.TT.UpperHits,
		s.TT.Stores, s.TT.Overwrites, float64(s.TT.HashFullPermille)/10.0))

	if len(s.WorkerNodes) > 1 {
		sb.WriteString("Worker Goroutines (Lazy SMP): ")
		for i, wn := range s.WorkerNodes {
			if i > 0 {
				sb.WriteString(", ")
			}
			sb.WriteString(fmt.Sprintf("W%d=%d", i, wn))
		}
		sb.WriteByte('\n')
	}

	if len(s.DepthHistory) > 0 {
		sb.WriteString("\n--- Principal Variation by Depth ---\n")
		sb.WriteString(fmt.Sprintf("%-5s %-8s %-9s %-10s %-8s %-5s %s\n",
			"Depth", "SelDepth", "Score", "Nodes", "Time(ms)", "Flip", "PV"))
		for _, d := range s.DepthHistory {
			scoreStr := fmt.Sprintf("%+d cp", d.Score)
			if d.IsMate {
				scoreStr = fmt.Sprintf("mate %d", d.MateIn)
			}
			flip := ""
			if d.PVChanged {
				flip = "*"
			}
			sb.WriteString(fmt.Sprintf("%-5d %-8d %-9s %-10d %-8d %-5s %s\n",
				d.Depth, d.SelDepth, scoreStr, d.Nodes, d.ElapsedMs, flip, strings.Join(d.PV, " ")))
		}
	}

	if len(s.NodesPerPly) > 0 {
		sb.WriteString("\n--- Nodes per Ply ---\n")
		maxLen := len(s.NodesPerPly)
		if len(s.QNodesPerPly) > maxLen {
			maxLen = len(s.QNodesPerPly)
		}
		for ply := 0; ply < maxLen; ply++ {
			var sn, qn uint64
			if ply < len(s.NodesPerPly) {
				sn = s.NodesPerPly[ply]
			}
			if ply < len(s.QNodesPerPly) {
				qn = s.QNodesPerPly[ply]
			}
			if sn == 0 && qn == 0 {
				continue
			}
			sb.WriteString(fmt.Sprintf("  ply %2d: %9d search | %9d qsearch\n", ply, sn, qn))
		}
	}

	sb.WriteString("==========================================================\n")
	return sb.String()
}
