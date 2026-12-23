package search

import (
	"context"
	"math"
	"sync"
	"sync/atomic"
	"time"

	"gopher/pkg/board"
	"gopher/pkg/eval"
	"gopher/pkg/stats"
)

// lmrTable[depth][moveNumber] precomputes how many plies to reduce late quiet
// moves in Late Move Reductions (LMR). Using a smooth logarithmic formula
// (0.75 + ln(depth)*ln(moveNumber)/2.25) avoids magic-number cliffs while
// keeping the hot loop a single array lookup.
var lmrTable [MaxPly][board.MaxMoves]int

func init() {
	for d := 1; d < MaxPly; d++ {
		for m := 1; m < board.MaxMoves; m++ {
			r := int(0.75 + math.Log(float64(d))*math.Log(float64(m))/2.25)
			if r < 1 {
				r = 1
			}
			lmrTable[d][m] = r
		}
	}
}

const (
	// MaxPly is the maximum search ply depth supported by internal tables.
	MaxPly = 64

	// Infinity bounds the alpha-beta window.
	Infinity = 30000

	// MateScore represents a checkmate; MateScore - ply prefers shorter mates.
	MateScore = 29000

	// MateThreshold separates mate scores from normal centipawn evaluations.
	MateThreshold = 28000

	// DefaultMaxDepth is used if neither depth nor movetime is specified.
	DefaultMaxDepth = 6
)

// Limits controls how deep or how long a search runs.
type Limits struct {
	// MaxDepth limits iterative deepening depth (0 means use DefaultMaxDepth if no time/node limit).
	MaxDepth int

	// MoveTime caps search wall-clock duration (0 means no time cap).
	MoveTime time.Duration

	// MaxNodes caps total nodes searched by the main worker (0 means unlimited).
	MaxNodes uint64

	// Threads sets the number of concurrent Lazy SMP goroutines (<=1 means single-threaded).
	// Single-threaded mode works seamlessly in WebAssembly (WASM) environments.
	Threads int

	// SearchMoves optionally restricts the search at root (ply 0) to this subset
	// of legal moves. Used for UCI `go searchmoves` and multi-worker browser
	// WebAssembly root-split parallelism.
	SearchMoves []board.Move

	// OnDepth is invoked by the main worker after each completed iterative
	// deepening depth (ideal for streaming UCI `info` lines or API progress).
	OnDepth func(stats.DepthStats)
}

// Result is the output of a completed search.
type Result struct {
	BestMove board.Move        `json:"-"`
	MoveUCI  string            `json:"best_move"`
	Score    int               `json:"score_cp"`
	IsMate   bool              `json:"is_mate"`
	MateIn   int               `json:"mate_in,omitempty"`
	PV       []string          `json:"pv"`
	Stats    stats.SearchStats `json:"stats"`
}

// Searcher holds reusable state (the shared Transposition Table) across moves.
type Searcher struct {
	TT *TranspositionTable
}

// NewSearcher creates a Searcher with a Transposition Table of sizeMB megabytes.
func NewSearcher(hashSizeMB int) *Searcher {
	return &Searcher{
		TT: NewTranspositionTable(hashSizeMB),
	}
}

// ResizeHash reallocates the Transposition Table to sizeMB megabytes.
func (s *Searcher) ResizeHash(sizeMB int) {
	s.TT = NewTranspositionTable(sizeMB)
}

// Clear resets the Transposition Table (e.g. between games).
func (s *Searcher) Clear() {
	s.TT.Clear()
}

// worker holds all per-goroutine search state. Keeping killer moves, history
// tables, PV tables, and counters local to each worker eliminates lock
// contention during Lazy SMP parallel search.
type worker struct {
	id          int
	pos         *board.Position
	tt          *TranspositionTable
	stop        *atomic.Bool
	deadline    time.Time
	hasTimeout  bool
	maxNodes    uint64
	searchMoves []board.Move

	// Triangular Principal Variation table: pvTable[ply][0..pvLen[ply]-1]
	// stores the best line found starting at `ply`.
	pvTable [MaxPly][MaxPly]board.Move
	pvLen   [MaxPly]int

	// Killer moves: two quiet moves per ply that caused a beta cutoff.
	killers [MaxPly][2]board.Move

	// History heuristic: history[color][from][to] rewards quiet moves that
	// frequently cause beta cutoffs across the search tree.
	history [2][64][64]int

	// Per-worker telemetry (merged after search ends, zero contention).
	searchNodes      uint64
	qNodes           uint64
	selDepth         int
	nodesPerPly      [MaxPly]uint64
	qNodesPerPly     [MaxPly]uint64
	ttProbes         uint64
	ttHits           uint64
	ttExactHits      uint64
	ttLowerHits      uint64
	ttUpperHits      uint64
	ttStores         uint64
	ttOverwrites     uint64
	betaCutoffs          uint64
	firstMoveCutoffs     uint64
	killerCutoffs        uint64
	standPatCutoffs      uint64
	nullMoveCutoffs      uint64
	futilityCutoffs      uint64
	lmrReductions        uint64
	lmrReSearches        uint64
	aspirationResearches uint64
	aborted              bool
}

// Search finds the best move from pos using iterative deepening, Negamax with
// alpha-beta pruning, quiescence search, and optional Lazy SMP concurrency.
//
// Why Lazy SMP?
// Traditional parallel alpha-beta algorithms (such as Young Brothers Wait Concept)
// require complex split-point synchronization and tree locking. Lazy SMP instead
// launches N goroutines that each search from the root with private local state
// while sharing only the lock-free Transposition Table. Helper goroutines search
// at slightly staggered depths and populate the shared TT with useful bounds and
// best moves, yielding clean, race-free speedups with minimal code complexity.
func (s *Searcher) Search(ctx context.Context, pos *board.Position, lim Limits) Result {
	startTime := time.Now()
	s.TT.NewSearch()

	maxDepth := lim.MaxDepth
	if maxDepth <= 0 {
		if lim.MoveTime > 0 || lim.MaxNodes > 0 {
			maxDepth = MaxPly - 1
		} else {
			maxDepth = DefaultMaxDepth
		}
	}
	if maxDepth >= MaxPly {
		maxDepth = MaxPly - 1
	}

	threads := lim.Threads
	if threads < 1 {
		threads = 1
	}

	var stop atomic.Bool
	var deadline time.Time
	hasTimeout := lim.MoveTime > 0
	if hasTimeout {
		deadline = startTime.Add(lim.MoveTime)
	}

	// Tie context cancellation into our fast atomic stop flag so inner loops
	// only read an atomic bool instead of selecting on ctx.Done() every node.
	stopCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		<-stopCtx.Done()
		stop.Store(true)
	}()

	// Create main worker (id 0) and optional Lazy SMP helper workers (id 1..threads-1).
	workers := make([]*worker, threads)
	for i := 0; i < threads; i++ {
		workers[i] = &worker{
			id:          i,
			pos:         pos.Clone(),
			tt:          s.TT,
			stop:        &stop,
			deadline:    deadline,
			hasTimeout:  hasTimeout,
			maxNodes:    lim.MaxNodes,
			searchMoves: lim.SearchMoves,
		}
	}

	// Launch helper goroutines for Lazy SMP.
	var wg sync.WaitGroup
	for i := 1; i < threads; i++ {
		w := workers[i]
		wg.Add(1)
		go func(w *worker) {
			defer wg.Done()
			// Stagger helper starting depth so helpers explore slightly different
			// subtrees and seed the shared Transposition Table ahead of the main thread.
			startDepth := 1 + (w.id % 2)
			for d := startDepth; d <= maxDepth && !w.stop.Load(); d++ {
				// Slight depth jitter on higher helper IDs widens tactical coverage.
				if w.id%2 == 0 && d > 2 && d%2 == 1 {
					continue
				}
				w.aborted = false
				w.negamax(d, 0, -Infinity, Infinity, true)
				if w.aborted {
					break
				}
			}
		}(w)
	}

	// Run iterative deepening on the main worker (worker 0).
	mainW := workers[0]
	var (
		bestMove      board.Move
		bestScore     int
		bestPV        []string
		depthHistory  []stats.DepthStats
		prevTotalNode uint64
		prevBestMove  string
		completedD    int
	)

	// Pick a fallback legal move immediately in case time expires before depth 1 finishes.
	var rootMoves board.MoveList
	mainW.pos.GenerateLegal(&rootMoves)
	rootMoveCount := rootMoves.Count
	if len(lim.SearchMoves) > 0 {
		rootMoveCount = 0
		for i := 0; i < rootMoves.Count; i++ {
			if moveInSlice(rootMoves.Moves[i], lim.SearchMoves) {
				if bestMove == board.NullMove {
					bestMove = rootMoves.Moves[i]
					bestPV = []string{bestMove.UCI()}
				}
				rootMoveCount++
			}
		}
	} else if rootMoves.Count > 0 {
		bestMove = rootMoves.Moves[0]
		bestPV = []string{bestMove.UCI()}
	}

	for depth := 1; depth <= maxDepth; depth++ {
		if stop.Load() && depth > 1 {
			break
		}
		mainW.aborted = false
		mainW.selDepth = 0

		// Aspiration Windows: from depth 4 onward, search a narrow window around
		// the previous depth's score instead of (-Infinity, +Infinity). If the
		// score falls outside the window, widen exponentially and re-search.
		alpha, beta := -Infinity, Infinity
		delta := 50
		if depth >= 4 && abs(bestScore) < MateThreshold {
			alpha = bestScore - delta
			beta = bestScore + delta
		}

		var score int
		for {
			score = mainW.negamax(depth, 0, alpha, beta, true)
			if mainW.aborted {
				break
			}
			if score <= alpha {
				alpha = maxInt(alpha-delta, -Infinity)
				delta *= 2
				mainW.aspirationResearches++
			} else if score >= beta {
				beta = minInt(beta+delta, Infinity)
				delta *= 2
				mainW.aspirationResearches++
			} else {
				break
			}
			if delta > 500 {
				alpha, beta = -Infinity, Infinity
			}
		}

		// If search was aborted mid-iteration, discard the partial result (unless depth 1).
		if mainW.aborted && depth > 1 {
			break
		}

		completedD = depth
		bestScore = score
		if mainW.pvLen[0] > 0 {
			bestMove = mainW.pvTable[0][0]
			bestPV = make([]string, mainW.pvLen[0])
			for i := 0; i < mainW.pvLen[0]; i++ {
				bestPV[i] = mainW.pvTable[0][i].UCI()
			}
		}

		elapsed := time.Since(startTime)
		elapsedMs := elapsed.Milliseconds()
		totalNodes := mainW.searchNodes + mainW.qNodes
		deltaNodes := totalNodes - prevTotalNode
		prevTotalNode = totalNodes

		var nps uint64
		if elapsedMs > 0 {
			nps = totalNodes * 1000 / uint64(elapsedMs)
		} else {
			nps = totalNodes * 1000
		}

		isMate, mateIn := decodeMateScore(bestScore)
		bestMoveStr := bestMove.UCI()
		pvChanged := depth > 1 && bestMoveStr != prevBestMove
		prevBestMove = bestMoveStr

		ds := stats.DepthStats{
			Depth:      depth,
			SelDepth:   mainW.selDepth,
			Score:      bestScore,
			IsMate:     isMate,
			MateIn:     mateIn,
			Nodes:      totalNodes,
			DeltaNodes: deltaNodes,
			ElapsedMs:  elapsedMs,
			NPS:        nps,
			PV:         bestPV,
			BestMove:   bestMoveStr,
			PVChanged:  pvChanged,
		}
		depthHistory = append(depthHistory, ds)

		if lim.OnDepth != nil {
			lim.OnDepth(ds)
		}

		// Stop early if there is only one legal move (or one restricted root move) and depth >= 2.
		if rootMoveCount == 1 && depth >= 2 {
			break
		}
		// Stop early if we already found a forced checkmate within our search depth.
		if isMate && abs(mateIn)*2 <= depth {
			break
		}
	}

	// Signal all Lazy SMP helper goroutines to stop and wait for them to exit cleanly.
	stop.Store(true)
	cancel()
	wg.Wait()

	// Aggregate telemetry from all workers into the final SearchStats snapshot.
	agg := stats.SearchStats{
		DurationMs:   time.Since(startTime).Milliseconds(),
		MaxDepth:     completedD,
		Threads:      threads,
		WorkerNodes:  make([]uint64, threads),
		NodesPerPly:  make([]uint64, MaxPly),
		QNodesPerPly: make([]uint64, MaxPly),
		DepthHistory: depthHistory,
	}

	for i, w := range workers {
		agg.SearchNodes += w.searchNodes
		agg.QNodes += w.qNodes
		agg.WorkerNodes[i] = w.searchNodes + w.qNodes
		if w.selDepth > agg.SelDepth {
			agg.SelDepth = w.selDepth
		}
		for ply := 0; ply < MaxPly; ply++ {
			agg.NodesPerPly[ply] += w.nodesPerPly[ply]
			agg.QNodesPerPly[ply] += w.qNodesPerPly[ply]
		}
		agg.TT.Probes += w.ttProbes
		agg.TT.Hits += w.ttHits
		agg.TT.ExactHits += w.ttExactHits
		agg.TT.LowerHits += w.ttLowerHits
		agg.TT.UpperHits += w.ttUpperHits
		agg.TT.Stores += w.ttStores
		agg.TT.Overwrites += w.ttOverwrites
		agg.Cutoffs.BetaCutoffs += w.betaCutoffs
		agg.Cutoffs.FirstMoveCutoffs += w.firstMoveCutoffs
		agg.Cutoffs.KillerCutoffs += w.killerCutoffs
		agg.Cutoffs.StandPatCutoffs += w.standPatCutoffs
		agg.Cutoffs.NullMoveCutoffs += w.nullMoveCutoffs
		agg.Cutoffs.FutilityCutoffs += w.futilityCutoffs
		agg.Cutoffs.LMRReductions += w.lmrReductions
		agg.Cutoffs.LMRReSearches += w.lmrReSearches
		agg.Cutoffs.AspirationResearches += w.aspirationResearches
	}
	agg.TT.HashFullPermille = s.TT.HashFullPermille()
	agg.Finalize()

	isMate, mateIn := decodeMateScore(bestScore)
	return Result{
		BestMove: bestMove,
		MoveUCI:  bestMove.UCI(),
		Score:    bestScore,
		IsMate:   isMate,
		MateIn:   mateIn,
		PV:       bestPV,
		Stats:    agg,
	}
}

// shouldStop checks time, node, and cancellation limits periodically (every
// 2048 nodes) so the check adds negligible overhead to the hot loop.
func (w *worker) shouldStop() bool {
	if w.aborted {
		return true
	}
	total := w.searchNodes + w.qNodes
	if total&2047 == 0 {
		if w.stop.Load() {
			w.aborted = true
			return true
		}
		if w.hasTimeout && time.Now().After(w.deadline) {
			w.stop.Store(true)
			w.aborted = true
			return true
		}
		if w.maxNodes > 0 && w.id == 0 && total >= w.maxNodes {
			w.stop.Store(true)
			w.aborted = true
			return true
		}
	}
	return false
}

// negamax implements Minimax in its cleaner symmetric form (Negamax) with
// Alpha-Beta pruning, Principal Variation Search (PVS), Transposition Table
// lookups, Reverse Futility Pruning, Null-Move Pruning, Late Move Reductions
// (LMR), check extensions, and Principal Variation tracking.
func (w *worker) negamax(depth, ply, alpha, beta int, allowNull bool) int {
	w.pvLen[ply] = 0

	if ply > w.selDepth {
		w.selDepth = ply
	}

	if w.shouldStop() {
		return 0
	}

	// Guard against exceeding our fixed-size ply tables.
	if ply >= MaxPly-1 {
		return eval.Evaluate(w.pos)
	}

	// Draw detection inside the search tree (skip at root ply 0 so we still pick a move).
	if ply > 0 {
		if w.pos.IsFiftyMoveDraw() || w.pos.IsRepetition(1) || w.pos.IsInsufficientMaterial() {
			return 0
		}
	}

	// Check extension: extend search by 1 ply when in check so we don't drop into
	// quiescence while under attack or miss forced mates at the horizon.
	inCheck := w.pos.InCheck(w.pos.SideToMove)
	if inCheck && depth < MaxPly-2 {
		depth++
	}

	// Leaf node: drop into Quiescence search to resolve captures and promotions.
	if depth <= 0 {
		return w.quiesce(ply, alpha, beta)
	}

	w.searchNodes++
	w.nodesPerPly[ply]++

	origAlpha := alpha
	isPV := beta-alpha > 1

	// 1. Transposition Table Probe.
	var ttMove board.Move
	w.ttProbes++
	if entry, ok := w.tt.Probe(w.pos.Hash); ok {
		w.ttHits++
		ttMove = entry.BestMove
		// Only take a TT score cutoff at non-root, non-PV nodes (taking exact TT
		// cutoffs at PV nodes can truncate the Principal Variation line).
		if ply > 0 && !isPV && entry.Depth >= depth {
			ttScore := scoreFromTT(entry.Score, ply)
			switch entry.Flag {
			case TTExact:
				w.ttExactHits++
				return ttScore
			case TTLower:
				w.ttLowerHits++
				if ttScore >= beta {
					return ttScore
				}
			case TTUpper:
				w.ttUpperHits++
				if ttScore <= alpha {
					return ttScore
				}
			}
		}
	}

	// 1b. Static Pruning at non-PV, non-check nodes.
	// Reverse Futility Pruning (Static Null-Move Pruning): near the leaves, if
	// our static evaluation is already well above beta, we can prune safely.
	if !isPV && !inCheck && ply > 0 && abs(beta) < MateThreshold {
		if depth <= 3 {
			staticEval := eval.Evaluate(w.pos)
			if staticEval-120*depth >= beta {
				w.futilityCutoffs++
				return staticEval
			}
		}

		// Null-Move Pruning (NMP): if we pass our turn (make a "null move") and
		// our opponent STILL cannot beat beta in a reduced search, our position
		// is overwhelmingly good and we can prune this subtree.
		// Disabled in pure pawn endgames (HasNonPawnMaterial) to avoid zugzwang.
		if allowNull && depth >= 3 && w.pos.HasNonPawnMaterial(w.pos.SideToMove) {
			r := 2
			if depth >= 6 {
				r = 3
			}
			undo := w.pos.MakeNullMove()
			nullScore := -w.negamax(depth-1-r, ply+1, -beta, -beta+1, false)
			w.pos.UnmakeNullMove(undo)

			if w.aborted {
				return 0
			}
			if nullScore >= beta {
				// Avoid returning an unverified mate score from a null-move search.
				if nullScore > MateThreshold {
					nullScore = beta
				}
				w.nullMoveCutoffs++
				return nullScore
			}
		}
	}

	// 2. Generate pseudo-legal moves and score them for move ordering.
	var ml board.MoveList
	w.pos.GeneratePseudoLegal(&ml, false)
	var scores [board.MaxMoves]int
	w.scoreMoves(&ml, &scores, ttMove, ply)

	us := w.pos.SideToMove
	them := us.Opponent()

	bestMove := board.NullMove
	bestScore := -Infinity
	legalMoves := 0

	// 3. Iterate through moves in best-first order via incremental selection.
	for i := 0; i < ml.Count; i++ {
		m := pickBestMove(&ml, &scores, i)

		// If root move restriction is active, skip non-selected root moves.
		if ply == 0 && len(w.searchMoves) > 0 && !moveInSlice(m, w.searchMoves) {
			continue
		}

		undo := w.pos.MakeMove(m)
		if w.pos.IsSquareAttacked(w.pos.KingSq[us], them) {
			w.pos.UnmakeMove(m, undo)
			continue
		}
		legalMoves++

		givesCheck := w.pos.InCheck(them)
		isQuiet := !m.IsCapture() && !m.IsPromotion()

		var score int
		if legalMoves == 1 {
			// Full-window search for the first (best-ordered) move.
			score = -w.negamax(depth-1, ply+1, -beta, -alpha, true)
		} else {
			// Late Move Reductions (LMR): because our move ordering places the
			// strongest moves first, later quiet moves rarely improve alpha.
			// Search them at a reduced depth first; if one unexpectedly beats
			// alpha, verify it with a full-depth search.
			reduction := 0
			if depth >= 3 && legalMoves >= 4 && isQuiet && !inCheck && !givesCheck {
				reduction = lmrTable[depth][legalMoves]
				if isPV {
					reduction--
				}
				// Never reduce directly into quiescence (keep at least depth 1).
				if reduction > depth-2 {
					reduction = depth - 2
				}
				if reduction < 0 {
					reduction = 0
				}
			}

			if reduction > 0 {
				w.lmrReductions++
				score = -w.negamax(depth-1-reduction, ply+1, -alpha-1, -alpha, true)
				if score > alpha && !w.aborted {
					w.lmrReSearches++
					score = -w.negamax(depth-1, ply+1, -alpha-1, -alpha, true)
				}
			} else {
				// Principal Variation Search (PVS): zero-window probe.
				score = -w.negamax(depth-1, ply+1, -alpha-1, -alpha, true)
			}

			// If a zero-window search beat alpha inside a PV node, re-search with
			// the full (alpha, beta) window to find the exact score and PV.
			if score > alpha && score < beta && !w.aborted {
				score = -w.negamax(depth-1, ply+1, -beta, -alpha, true)
			}
		}
		w.pos.UnmakeMove(m, undo)

		if w.aborted {
			return 0
		}

		if score > bestScore {
			bestScore = score
			bestMove = m

			if score > alpha {
				alpha = score

				// Update Principal Variation: prepend m to the child's PV.
				w.pvTable[ply][0] = m
				childLen := w.pvLen[ply+1]
				if childLen > MaxPly-1-ply {
					childLen = MaxPly - 1 - ply
				}
				copy(w.pvTable[ply][1:1+childLen], w.pvTable[ply+1][:childLen])
				w.pvLen[ply] = 1 + childLen

				// Beta cutoff (fail-high): the opponent already has a better
				// option earlier in the tree, so we can prune the rest of this node!
				if alpha >= beta {
					w.betaCutoffs++
					if legalMoves == 1 {
						w.firstMoveCutoffs++
					}
					// Record quiet beta-cutoff moves in Killer & History tables.
					if !m.IsCapture() && !m.IsPromotion() {
						if m == w.killers[ply][0] || m == w.killers[ply][1] {
							w.killerCutoffs++
						}
						if m != w.killers[ply][0] {
							w.killers[ply][1] = w.killers[ply][0]
							w.killers[ply][0] = m
						}
						w.history[us][m.From()][m.To()] += depth * depth
						// Prevent history scores from overflowing past killer move priority.
						if w.history[us][m.From()][m.To()] > 70000 {
							w.ageHistory()
						}
					}
					break
				}
			}
		}
	}

	// 4. Checkmate or Stalemate detection.
	if legalMoves == 0 {
		if inCheck {
			return -MateScore + ply
		}
		return 0
	}

	// 5. Store the result in the Transposition Table (skip root when SearchMoves
	// restricts the root move set so partial root scores never pollute full searches).
	if !(ply == 0 && len(w.searchMoves) > 0) {
		flag := TTExact
		if bestScore <= origAlpha {
			flag = TTUpper
		} else if bestScore >= beta {
			flag = TTLower
		}
		stored, overwritten := w.tt.Store(w.pos.Hash, bestMove, scoreToTT(bestScore, ply), depth, flag)
		if stored {
			w.ttStores++
		}
		if overwritten {
			w.ttOverwrites++
		}
	}

	return bestScore
}

// quiesce extends the search at depth 0 using only captures and promotions
// until the position is "quiet". This prevents the horizon effect (e.g.
// thinking you won a pawn when your queen is about to be recaptured on the next ply).
func (w *worker) quiesce(ply, alpha, beta int) int {
	if ply > w.selDepth {
		w.selDepth = ply
	}
	if w.shouldStop() {
		return 0
	}

	w.qNodes++
	if ply < MaxPly {
		w.qNodesPerPly[ply]++
	}

	// Stand-pat evaluation: assume the side to move can at least decline to
	// make a losing capture and keep the current static evaluation.
	standPat := eval.Evaluate(w.pos)
	if standPat >= beta {
		w.standPatCutoffs++
		return beta
	}
	if standPat > alpha {
		alpha = standPat
	}

	if ply >= MaxPly-1 {
		return standPat
	}

	var ml board.MoveList
	w.pos.GenerateTactical(&ml)
	var scores [board.MaxMoves]int
	w.scoreTacticalMoves(&ml, &scores)

	us := w.pos.SideToMove
	them := us.Opponent()

	for i := 0; i < ml.Count; i++ {
		m := pickBestMove(&ml, &scores, i)

		// Delta Pruning: if capturing this piece plus a 200cp safety margin still
		// cannot raise our score to alpha, skip it (never prune promotions).
		if !m.IsPromotion() {
			victim := w.pos.Squares[m.To()].Type()
			if m.Flag() == board.FlagEnPassant {
				victim = board.Pawn
			}
			if standPat+eval.PieceValue(victim)+200 < alpha {
				continue
			}
		}

		undo := w.pos.MakeMove(m)
		if w.pos.IsSquareAttacked(w.pos.KingSq[us], them) {
			w.pos.UnmakeMove(m, undo)
			continue
		}

		score := -w.quiesce(ply+1, -beta, -alpha)
		w.pos.UnmakeMove(m, undo)

		if w.aborted {
			return 0
		}

		if score >= beta {
			w.betaCutoffs++
			return beta
		}
		if score > alpha {
			alpha = score
		}
	}

	return alpha
}

// scoreMoves assigns heuristic priorities for move ordering:
//  1. Transposition Table / PV move (1,000,000)
//  2. Captures by MVV-LVA: Most Valuable Victim - Least Valuable Attacker (100,000+)
//  3. Promotions (95,000+)
//  4. Killer moves at this ply (90,000 / 80,000)
//  5. Quiet moves by History Heuristic (0..70,000)
func (w *worker) scoreMoves(ml *board.MoveList, scores *[board.MaxMoves]int, ttMove board.Move, ply int) {
	us := w.pos.SideToMove
	k1, k2 := w.killers[ply][0], w.killers[ply][1]

	for i := 0; i < ml.Count; i++ {
		m := ml.Moves[i]
		if m == ttMove && ttMove != board.NullMove {
			scores[i] = 1_000_000
			continue
		}
		if m.IsCapture() {
			victim := w.pos.Squares[m.To()].Type()
			if m.Flag() == board.FlagEnPassant {
				victim = board.Pawn
			}
			attacker := w.pos.Squares[m.From()].Type()
			scores[i] = 100_000 + eval.PieceValue(victim)*10 - eval.PieceValue(attacker)
			if m.IsPromotion() {
				scores[i] += eval.PieceValue(m.Promotion())
			}
			continue
		}
		if m.IsPromotion() {
			scores[i] = 95_000 + eval.PieceValue(m.Promotion())
			continue
		}
		if m == k1 {
			scores[i] = 90_000
		} else if m == k2 {
			scores[i] = 80_000
		} else {
			scores[i] = w.history[us][m.From()][m.To()]
		}
	}
}

func (w *worker) scoreTacticalMoves(ml *board.MoveList, scores *[board.MaxMoves]int) {
	for i := 0; i < ml.Count; i++ {
		m := ml.Moves[i]
		s := 0
		if m.IsCapture() {
			victim := w.pos.Squares[m.To()].Type()
			if m.Flag() == board.FlagEnPassant {
				victim = board.Pawn
			}
			attacker := w.pos.Squares[m.From()].Type()
			s += 100_000 + eval.PieceValue(victim)*10 - eval.PieceValue(attacker)
		}
		if m.IsPromotion() {
			s += 95_000 + eval.PieceValue(m.Promotion())
		}
		scores[i] = s
	}
}

// pickBestMove swaps the highest-scoring move in [start..Count-1] into position
// `start` and returns it. Doing incremental selection avoids sorting moves that
// will be pruned by a beta cutoff anyway.
func pickBestMove(ml *board.MoveList, scores *[board.MaxMoves]int, start int) board.Move {
	bestIdx := start
	bestScore := scores[start]
	for j := start + 1; j < ml.Count; j++ {
		if scores[j] > bestScore {
			bestScore = scores[j]
			bestIdx = j
		}
	}
	if bestIdx != start {
		ml.Moves[start], ml.Moves[bestIdx] = ml.Moves[bestIdx], ml.Moves[start]
		scores[start], scores[bestIdx] = scores[bestIdx], scores[start]
	}
	return ml.Moves[start]
}

// ageHistory halves all history scores to prevent overflow while keeping relative ordering.
func (w *worker) ageHistory() {
	for c := 0; c < 2; c++ {
		for f := 0; f < 64; f++ {
			for t := 0; t < 64; t++ {
				w.history[c][f][t] >>= 1
			}
		}
	}
}

// decodeMateScore translates an internal mate score into UCI mate-in-N moves
// (positive if the side to move mates, negative if getting mated).
func decodeMateScore(score int) (isMate bool, mateIn int) {
	if score > MateThreshold {
		plies := MateScore - score
		return true, (plies + 1) / 2
	}
	if score < -MateThreshold {
		plies := MateScore + score
		return true, -((plies + 1) / 2)
	}
	return false, 0
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func moveInSlice(m board.Move, list []board.Move) bool {
	for _, x := range list {
		if x == m {
			return true
		}
	}
	return false
}
