package uci

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"

	"gopher/pkg/board"
	"gopher/pkg/engine"
	"gopher/pkg/search"
	"gopher/pkg/stats"
)

const (
	EngineName   = "Gopher"
	EngineAuthor = "Gopher Chess Team"
)

// Handler implements the Universal Chess Interface (UCI) protocol over any
// io.Reader / io.Writer pair, making it easy to drive from stdin/stdout or
// from in-memory pipes in unit tests.
type Handler struct {
	eng       *engine.Engine
	in        io.Reader
	out       io.Writer
	outMu     sync.Mutex
	showStats bool

	searchMu     sync.Mutex
	searchCancel context.CancelFunc
	searchDone   chan struct{}
}

// NewHandler creates a UCI protocol handler wrapping eng.
func NewHandler(eng *engine.Engine, in io.Reader, out io.Writer, showStats bool) *Handler {
	return &Handler{
		eng:       eng,
		in:        in,
		out:       out,
		showStats: showStats,
	}
}

func (h *Handler) writeln(format string, args ...any) {
	h.outMu.Lock()
	defer h.outMu.Unlock()
	fmt.Fprintf(h.out, format+"\n", args...)
}

// Run reads UCI commands line-by-line until "quit" or EOF.
func (h *Handler) Run() error {
	scanner := bufio.NewScanner(h.in)
	// Increase buffer size to handle very long `position startpos moves ...` lines.
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		if h.handleLine(line) {
			return scanner.Err()
		}
	}
	// If stdin reached EOF without an explicit "quit" or "stop" (e.g. piped input),
	// wait for any active search to finish instead of cancelling it prematurely.
	h.waitSearch()
	return scanner.Err()
}

// handleLine processes a single UCI command and returns true if the loop should exit.
func (h *Handler) handleLine(line string) bool {
	tokens := strings.Fields(line)
	if len(tokens) == 0 {
		return false
	}

	switch tokens[0] {
	case "uci":
		h.writeln("id name %s", EngineName)
		h.writeln("id author %s", EngineAuthor)
		h.writeln("option name Hash type spin default 16 min 1 max 1024")
		h.writeln("option name Threads type spin default %d min 1 max 64", h.eng.Threads())
		h.writeln("option name ShowStats type check default %v", h.showStats)
		h.writeln("uciok")

	case "isready":
		h.writeln("readyok")

	case "setoption":
		h.handleSetOption(tokens[1:])

	case "ucinewgame":
		h.stopSearch()
		h.eng.Reset()

	case "position":
		h.stopSearch()
		if err := h.handlePosition(tokens[1:]); err != nil {
			h.writeln("info string error: %v", err)
		}

	case "go":
		h.stopSearch()
		h.handleGo(tokens[1:])

	case "stop":
		h.stopSearch()

	case "quit":
		h.stopSearch()
		return true

	// Helpful non-standard debugging commands supported by many UCI engines.
	case "d":
		pos := h.eng.Position()
		h.writeln("%s", pos.Render(false))
		h.writeln("FEN: %s", pos.FEN())
		h.writeln("Hash: %016x", pos.Hash)

	case "perft":
		depth := 3
		if len(tokens) >= 2 {
			if d, err := strconv.Atoi(tokens[1]); err == nil && d >= 0 {
				depth = d
			}
		}
		start := time.Now()
		nodes := h.eng.Position().Perft(depth)
		elapsed := time.Since(start)
		h.writeln("info string perft(%d) = %d nodes in %v", depth, nodes, elapsed)
	}

	return false
}

func (h *Handler) handleSetOption(args []string) {
	// Format: setoption name <Name> [value <Value>]
	var nameParts, valueParts []string
	inName, inValue := false, false
	for _, tok := range args {
		switch strings.ToLower(tok) {
		case "name":
			inName, inValue = true, false
		case "value":
			inName, inValue = false, true
		default:
			if inName {
				nameParts = append(nameParts, tok)
			} else if inValue {
				valueParts = append(valueParts, tok)
			}
		}
	}
	name := strings.ToLower(strings.Join(nameParts, " "))
	val := strings.Join(valueParts, " ")

	switch name {
	case "hash":
		if mb, err := strconv.Atoi(val); err == nil && mb >= 1 {
			h.stopSearch()
			h.eng.SetHashSizeMB(mb)
		}
	case "threads":
		if n, err := strconv.Atoi(val); err == nil && n >= 1 {
			h.stopSearch()
			h.eng.SetThreads(n)
		}
	case "showstats":
		h.showStats = strings.EqualFold(val, "true") || val == "1"
	}
}

func (h *Handler) handlePosition(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("missing position arguments")
	}

	var fen string
	movesIdx := -1

	if args[0] == "startpos" {
		fen = ""
		for i := 1; i < len(args); i++ {
			if args[i] == "moves" {
				movesIdx = i + 1
				break
			}
		}
	} else if args[0] == "fen" {
		end := len(args)
		for i := 1; i < len(args); i++ {
			if args[i] == "moves" {
				end = i
				movesIdx = i + 1
				break
			}
		}
		fen = strings.Join(args[1:end], " ")
	} else {
		return fmt.Errorf("expected 'startpos' or 'fen', got %q", args[0])
	}

	var moves []string
	if movesIdx != -1 && movesIdx <= len(args) {
		moves = args[movesIdx:]
	}
	return h.eng.ApplyMovesUCI(fen, moves)
}

func (h *Handler) handleGo(args []string) {
	var (
		lim       search.Limits
		wtime     int
		btime     int
		winc      int
		binc      int
		movestogo int
		infinite  bool
	)

	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "depth":
			if i+1 < len(args) {
				i++
				lim.MaxDepth, _ = strconv.Atoi(args[i])
			}
		case "movetime":
			if i+1 < len(args) {
				i++
				if ms, err := strconv.Atoi(args[i]); err == nil && ms > 0 {
					lim.MoveTime = time.Duration(ms) * time.Millisecond
				}
			}
		case "nodes":
			if i+1 < len(args) {
				i++
				lim.MaxNodes, _ = strconv.ParseUint(args[i], 10, 64)
			}
		case "wtime":
			if i+1 < len(args) {
				i++
				wtime, _ = strconv.Atoi(args[i])
			}
		case "btime":
			if i+1 < len(args) {
				i++
				btime, _ = strconv.Atoi(args[i])
			}
		case "winc":
			if i+1 < len(args) {
				i++
				winc, _ = strconv.Atoi(args[i])
			}
		case "binc":
			if i+1 < len(args) {
				i++
				binc, _ = strconv.Atoi(args[i])
			}
		case "movestogo":
			if i+1 < len(args) {
				i++
				movestogo, _ = strconv.Atoi(args[i])
			}
		case "infinite":
			infinite = true
		}
	}

	// Simple, conservative time management when playing on a clock.
	if !infinite && lim.MoveTime == 0 && lim.MaxDepth == 0 && lim.MaxNodes == 0 {
		pos := h.eng.Position()
		remMs, incMs := wtime, winc
		if pos.SideToMove == board.Black {
			remMs, incMs = btime, binc
		}
		if remMs > 0 {
			divisor := 30
			if movestogo > 0 && movestogo < divisor {
				divisor = movestogo
			}
			alloc := remMs/divisor + incMs/2
			// Never spend more than 1/3 of remaining clock, and keep a 30ms safety buffer.
			maxAlloc := remMs/3 - 30
			if maxAlloc < 10 {
				maxAlloc = 10
			}
			if alloc > maxAlloc {
				alloc = maxAlloc
			}
			if alloc < 10 {
				alloc = 10
			}
			lim.MoveTime = time.Duration(alloc) * time.Millisecond
		}
	}
	if infinite {
		lim.MaxDepth = search.MaxPly - 1
	}

	lim.OnDepth = func(ds stats.DepthStats) {
		scoreStr := fmt.Sprintf("cp %d", ds.Score)
		if ds.IsMate {
			scoreStr = fmt.Sprintf("mate %d", ds.MateIn)
		}
		h.writeln("info depth %d seldepth %d score %s nodes %d nps %d time %d pv %s",
			ds.Depth, ds.SelDepth, scoreStr, ds.Nodes, ds.NPS, ds.ElapsedMs, strings.Join(ds.PV, " "))
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})

	h.searchMu.Lock()
	h.searchCancel = cancel
	h.searchDone = done
	h.searchMu.Unlock()

	go func() {
		defer close(done)
		defer cancel()

		res := h.eng.Search(ctx, lim)
		if h.showStats {
			for _, line := range strings.Split(strings.TrimSpace(res.Stats.FormatReport()), "\n") {
				h.writeln("info string %s", line)
			}
		}
		best := res.MoveUCI
		if best == "" {
			best = "0000"
		}
		h.writeln("bestmove %s", best)
	}()
}

func (h *Handler) stopSearch() {
	h.searchMu.Lock()
	cancel := h.searchCancel
	done := h.searchDone
	h.searchCancel = nil
	h.searchDone = nil
	h.searchMu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
}

func (h *Handler) waitSearch() {
	h.searchMu.Lock()
	done := h.searchDone
	h.searchMu.Unlock()

	if done != nil {
		<-done
	}
}
