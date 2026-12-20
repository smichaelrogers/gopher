package cli

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"

	"gopher/pkg/board"
	"gopher/pkg/engine"
	"gopher/pkg/search"
	"gopher/pkg/stats"
)

// PlayConfig configures an interactive terminal chess session.
type PlayConfig struct {
	Depth      int         // Search depth (controls difficulty; e.g. 1=beginner .. 7+=strong)
	HumanColor board.Color // Which side the user plays
	Threads    int         // Lazy SMP goroutines
	HashMB     int         // Transposition table size in MB
	ShowStats  bool        // Print detailed search statistics after every engine move
	UseUnicode bool        // Render Unicode chess glyphs instead of ASCII letters
}

// RunPlay starts an interactive terminal chess game against Gopher.
func RunPlay(cfg PlayConfig, in io.Reader, out io.Writer) error {
	if cfg.Depth < 1 {
		cfg.Depth = 4
	}
	if cfg.Threads < 1 {
		cfg.Threads = 1
	}
	if cfg.HashMB < 1 {
		cfg.HashMB = 16
	}

	eng := engine.New(cfg.HashMB, cfg.Threads)
	var moveHistory []string
	var lastStats *stats.SearchStats

	scanner := bufio.NewScanner(in)

	fmt.Fprintf(out, "\nWelcome to Gopher Chess!\n")
	fmt.Fprintf(out, "You are playing %s | Difficulty depth: %d | Threads: %d | Stats: %v\n",
		cfg.HumanColor, cfg.Depth, cfg.Threads, cfg.ShowStats)
	fmt.Fprintf(out, "Enter moves in UCI format (e.g. e2e4, e7e8q) or type 'help' for commands.\n\n")

	for {
		pos := eng.Position()
		fmt.Fprint(out, pos.Render(cfg.UseUnicode))

		status := eng.Status()
		if status.Over {
			fmt.Fprintf(out, "\nGame Over: %s (%s)\n", status.Result, status.Reason)
			return nil
		}
		if status.InCheck {
			fmt.Fprintf(out, "Check!\n")
		}

		// Engine's turn.
		if pos.SideToMove != cfg.HumanColor {
			fmt.Fprintf(out, "\nGopher is thinking (depth %d, %d thread(s))...\n", cfg.Depth, eng.Threads())
			res := eng.Search(context.Background(), search.Limits{
				MaxDepth: cfg.Depth,
				Threads:  eng.Threads(),
			})
			lastStats = &res.Stats

			if _, err := eng.ApplyMoveUCI(res.MoveUCI); err != nil {
				return fmt.Errorf("engine produced illegal move %q: %w", res.MoveUCI, err)
			}
			moveHistory = append(moveHistory, res.MoveUCI)

			scoreStr := fmt.Sprintf("%+d cp", res.Score)
			if res.IsMate {
				scoreStr = fmt.Sprintf("mate in %d", res.MateIn)
			}
			fmt.Fprintf(out, "Gopher plays: %s (eval: %s, %d nodes, %d nps, %d ms)\n\n",
				res.MoveUCI, scoreStr, res.Stats.TotalNodes, res.Stats.NPS, res.Stats.DurationMs)

			if cfg.ShowStats {
				fmt.Fprintln(out, res.Stats.FormatReport())
			}
			continue
		}

		// Human's turn.
		fmt.Fprintf(out, "Your move (%s) > ", cfg.HumanColor)
		if !scanner.Scan() {
			return scanner.Err()
		}
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}

		fields := strings.Fields(line)
		cmd := strings.ToLower(fields[0])

		switch cmd {
		case "quit", "exit", "q":
			fmt.Fprintln(out, "Thanks for playing!")
			return nil

		case "help", "h", "?":
			printHelp(out)

		case "moves":
			legal := eng.LegalMoves()
			sort.Strings(legal)
			fmt.Fprintf(out, "Legal moves (%d): %s\n\n", len(legal), strings.Join(legal, " "))

		case "depth":
			if len(fields) < 2 {
				fmt.Fprintf(out, "Current search depth: %d (usage: depth <1..12>)\n\n", cfg.Depth)
				continue
			}
			d, err := strconv.Atoi(fields[1])
			if err != nil || d < 1 || d > 20 {
				fmt.Fprintln(out, "Please specify a depth between 1 and 20.")
				continue
			}
			cfg.Depth = d
			fmt.Fprintf(out, "Difficulty depth set to %d.\n\n", cfg.Depth)

		case "threads":
			if len(fields) < 2 {
				fmt.Fprintf(out, "Current threads: %d (usage: threads <1..64>)\n\n", eng.Threads())
				continue
			}
			n, err := strconv.Atoi(fields[1])
			if err != nil || n < 1 || n > 64 {
				fmt.Fprintln(out, "Please specify a thread count between 1 and 64.")
				continue
			}
			eng.SetThreads(n)
			fmt.Fprintf(out, "Threads set to %d.\n\n", n)

		case "stats":
			cfg.ShowStats = !cfg.ShowStats
			fmt.Fprintf(out, "Automatic search statistics display: %v\n\n", cfg.ShowStats)

		case "laststats":
			if lastStats == nil {
				fmt.Fprintln(out, "No engine search has run yet.")
			} else {
				fmt.Fprintln(out, lastStats.FormatReport())
			}

		case "fen":
			fmt.Fprintf(out, "FEN: %s\n\n", eng.FEN())

		case "undo":
			if len(moveHistory) == 0 {
				fmt.Fprintln(out, "No moves to undo.")
				continue
			}
			// Undo back to the human's previous turn (typically 2 plies).
			remove := 2
			if len(moveHistory) < 2 {
				remove = 1
			}
			moveHistory = moveHistory[:len(moveHistory)-remove]
			if err := eng.ApplyMovesUCI("", moveHistory); err != nil {
				return err
			}
			fmt.Fprintln(out, "Undid last turn.")

		default:
			if _, err := eng.ApplyMoveUCI(cmd); err != nil {
				fmt.Fprintf(out, "Invalid move %q (%v). Type 'moves' to see legal moves.\n\n", cmd, err)
				continue
			}
			moveHistory = append(moveHistory, cmd)
			fmt.Fprintln(out)
		}
	}
}

func printHelp(out io.Writer) {
	fmt.Fprintln(out, `Commands:
  <move>       Play a move in UCI notation (e.g. e2e4, g1f3, e1g1, e7e8q)
  depth <N>    Adjust engine difficulty by setting search depth (1..20)
  threads <N>  Adjust Lazy SMP goroutine count (1..64)
  stats        Toggle printing detailed performance stats after each move
  laststats    Show full statistics report from the last engine search
  moves        List all legal moves in the current position
  undo         Take back the last turn
  fen          Print the current position FEN
  quit         Exit the game`)
}
