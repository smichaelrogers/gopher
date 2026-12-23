package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"gopher/pkg/board"
	"gopher/pkg/cli"
	"gopher/pkg/elo"
	"gopher/pkg/engine"
	"gopher/pkg/uci"
)

func main() {
	// Default to UCI mode when invoked with no subcommand so GUIs (CuteChess,
	// Arena, BanksiaGUI, lichess-bot) can run the `gopher` binary directly.
	if len(os.Args) < 2 {
		runUCI(nil)
		return
	}

	sub := strings.ToLower(os.Args[1])
	switch sub {
	case "uci":
		runUCI(os.Args[2:])
	case "play":
		runPlay(os.Args[2:])
	case "elo":
		runElo(os.Args[2:])
	case "perft":
		runPerft(os.Args[2:])
	case "help", "-h", "--help":
		printUsage()
	default:
		// If flags were passed directly (e.g. `gopher --stats`), treat as UCI mode.
		if strings.HasPrefix(sub, "-") {
			runUCI(os.Args[1:])
			return
		}
		fmt.Fprintf(os.Stderr, "Unknown subcommand %q\n\n", sub)
		printUsage()
		os.Exit(1)
	}
}

func printUsage() {
	fmt.Print(`Gopher - A readable, array-based Go chess engine

Usage:
  gopher [uci] [flags]      Run in UCI protocol mode (default)
  gopher play  [flags]      Play an interactive game in the terminal
  gopher elo   [flags]      Run an automated Elo match against Stockfish (or any UCI engine)
  gopher perft [flags]      Run Perft move-generation benchmark

Run 'gopher <subcommand> -h' for flags specific to each mode.
`)
}

func runUCI(args []string) {
	fs := flag.NewFlagSet("uci", flag.ExitOnError)
	hashMB := fs.Int("hash", 16, "Transposition Table size in MB")
	threads := fs.Int("threads", 1, "Number of Lazy SMP worker goroutines")
	showStats := fs.Bool("stats", false, "Emit detailed search statistics as UCI info strings")
	_ = fs.Parse(args)

	eng := engine.New(*hashMB, *threads)
	handler := uci.NewHandler(eng, os.Stdin, os.Stdout, *showStats)
	if err := handler.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "UCI error: %v\n", err)
		os.Exit(1)
	}
}

func runPlay(args []string) {
	fs := flag.NewFlagSet("play", flag.ExitOnError)
	depth := fs.Int("depth", 4, "Engine difficulty via search depth (1=easy .. 7+=strong)")
	colorStr := fs.String("color", "white", "Your color: white or black")
	threads := fs.Int("threads", 1, "Number of Lazy SMP worker goroutines")
	hashMB := fs.Int("hash", 16, "Transposition Table size in MB")
	showStats := fs.Bool("stats", false, "Print detailed performance statistics after each engine move")
	ascii := fs.Bool("ascii", false, "Use ASCII letters instead of Unicode chess symbols")
	_ = fs.Parse(args)

	humanColor := board.White
	if strings.EqualFold(*colorStr, "black") || strings.EqualFold(*colorStr, "b") {
		humanColor = board.Black
	}

	cfg := cli.PlayConfig{
		Depth:      *depth,
		HumanColor: humanColor,
		Threads:    *threads,
		HashMB:     *hashMB,
		ShowStats:  *showStats,
		UseUnicode: !*ascii,
	}
	if err := cli.RunPlay(cfg, os.Stdin, os.Stdout); err != nil {
		fmt.Fprintf(os.Stderr, "Play error: %v\n", err)
		os.Exit(1)
	}
}

func runElo(args []string) {
	fs := flag.NewFlagSet("elo", flag.ExitOnError)
	stockfish := fs.String("stockfish", "stockfish", "Path to Stockfish (or any UCI engine) binary")
	games := fs.Int("games", 10, "Number of games to play (colors alternate)")
	depth := fs.Int("depth", 4, "Gopher search depth (set 0 to use -movetime)")
	moveTimeMs := fs.Int("movetime", 0, "Gopher movetime in ms (used if -depth is 0)")
	threads := fs.Int("threads", 1, "Gopher Lazy SMP threads")
	hashMB := fs.Int("hash", 16, "Gopher Transposition Table size in MB")
	oppElo := fs.Int("opp-elo", 1350, "Stockfish UCI_Elo limit (0 to disable UCI_LimitStrength)")
	oppDepth := fs.Int("opp-depth", 0, "Opponent fixed depth (0 to use -opp-movetime)")
	oppTimeMs := fs.Int("opp-movetime", 100, "Opponent movetime in ms")
	maxPlies := fs.Int("max-plies", 250, "Adjudicate draw after this many plies")
	pgnPath := fs.String("pgn", "", "Optional output file to save games in PGN format")
	_ = fs.Parse(args)

	cfg := elo.MatchConfig{
		OpponentPath:     *stockfish,
		Games:            *games,
		GopherDepth:      *depth,
		GopherMoveTime:   time.Duration(*moveTimeMs) * time.Millisecond,
		GopherThreads:    *threads,
		GopherHashMB:     *hashMB,
		OpponentElo:      *oppElo,
		OpponentDepth:    *oppDepth,
		OpponentMoveTime: time.Duration(*oppTimeMs) * time.Millisecond,
		MaxPlies:         *maxPlies,
		PGNOutPath:       *pgnPath,
		Verbose:          true,
	}

	fmt.Printf("Starting %d-game Elo match: Gopher (depth=%d, threads=%d) vs %s (UCI_Elo=%d)\n",
		cfg.Games, cfg.GopherDepth, cfg.GopherThreads, cfg.OpponentPath, cfg.OpponentElo)

	summary, err := elo.RunMatch(context.Background(), cfg, os.Stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Elo match failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Print(summary.Format())
}

func runPerft(args []string) {
	fs := flag.NewFlagSet("perft", flag.ExitOnError)
	depth := fs.Int("depth", 4, "Perft search depth")
	fen := fs.String("fen", board.StartFEN, "FEN position to test")
	divide := fs.Bool("divide", false, "Show per-move node breakdown")
	_ = fs.Parse(args)

	pos, err := board.FromFEN(*fen)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Invalid FEN: %v\n", err)
		os.Exit(1)
	}

	start := time.Now()
	if *divide {
		div := pos.PerftDivide(*depth)
		var total uint64
		for mv, cnt := range div {
			fmt.Printf("%s: %d\n", mv, cnt)
			total += cnt
		}
		elapsed := time.Since(start)
		fmt.Printf("\nTotal: %d nodes in %v\n", total, elapsed)
		return
	}

	nodes := pos.Perft(*depth)
	elapsed := time.Since(start)
	nps := uint64(0)
	if elapsed > 0 {
		nps = uint64(float64(nodes) / elapsed.Seconds())
	}
	fmt.Printf("Perft(%d) = %d nodes in %v (%d nps)\n", *depth, nodes, elapsed, nps)
}
