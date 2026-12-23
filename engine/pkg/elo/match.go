package elo

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"strings"
	"time"

	"gopher/pkg/board"
	"gopher/pkg/engine"
	"gopher/pkg/search"
)

// MatchConfig configures an automated Elo evaluation match between Gopher
// and an external UCI engine (such as Stockfish).
type MatchConfig struct {
	OpponentPath     string        // Path to Stockfish or any UCI engine binary (default "stockfish")
	Games            int           // Number of games to play (colors alternate every game)
	GopherDepth      int           // Gopher search depth (0 to use GopherMoveTime instead)
	GopherMoveTime   time.Duration // Gopher movetime per move (if GopherDepth == 0)
	GopherThreads    int           // Gopher Lazy SMP threads
	GopherHashMB     int           // Gopher TT size in MB
	OpponentElo      int           // If > 0, sets UCI_LimitStrength=true and UCI_Elo=OpponentElo (Stockfish supports 1320..3190)
	OpponentDepth    int           // Optional fixed depth for opponent (0 to use OpponentMoveTime)
	OpponentMoveTime time.Duration // Opponent movetime per move (default 100ms if depth == 0)
	MaxPlies         int           // Adjudicate as draw after MaxPlies (default 250)
	PGNOutPath       string        // Optional path to save all games in PGN format
	Verbose          bool          // Print progress per game
}

// MatchSummary holds the aggregate W/D/L results and statistical Elo estimate.
type MatchSummary struct {
	Games       int
	Wins        int
	Draws       int
	Losses      int
	ScorePct    float64 // (Wins + 0.5*Draws) / Games * 100
	EloDiff     float64 // Estimated Elo difference (Gopher - Opponent)
	EloError95  float64 // +/- 95% confidence interval margin
	Estimated   float64 // OpponentElo + EloDiff (when OpponentElo > 0)
	HasEstElo   bool
	PGN         string
}

// uciClient is a minimal, clean UCI subprocess controller for Stockfish or any
// other UCI-compatible engine.
type uciClient struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout *bufio.Scanner
}

func startUCIClient(binPath string) (*uciClient, error) {
	cmd := exec.Command(binPath)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("failed to start UCI opponent %q: %w", binPath, err)
	}

	c := &uciClient{
		cmd:    cmd,
		stdin:  stdin,
		stdout: bufio.NewScanner(stdoutPipe),
	}
	c.stdout.Buffer(make([]byte, 0, 64*1024), 1024*1024)

	if err := c.send("uci"); err != nil {
		c.close()
		return nil, err
	}
	if err := c.waitFor("uciok"); err != nil {
		c.close()
		return nil, err
	}
	return c, nil
}

func (c *uciClient) send(line string) error {
	_, err := fmt.Fprintln(c.stdin, line)
	return err
}

func (c *uciClient) waitFor(prefix string) error {
	for c.stdout.Scan() {
		if strings.HasPrefix(strings.TrimSpace(c.stdout.Text()), prefix) {
			return nil
		}
	}
	if err := c.stdout.Err(); err != nil {
		return err
	}
	return fmt.Errorf("opponent exited before sending %q", prefix)
}

func (c *uciClient) isReady() error {
	if err := c.send("isready"); err != nil {
		return err
	}
	return c.waitFor("readyok")
}

func (c *uciClient) bestMove(moves []string, depth int, moveTime time.Duration) (string, error) {
	posCmd := "position startpos"
	if len(moves) > 0 {
		posCmd += " moves " + strings.Join(moves, " ")
	}
	if err := c.send(posCmd); err != nil {
		return "", err
	}
	if depth > 0 {
		if err := c.send(fmt.Sprintf("go depth %d", depth)); err != nil {
			return "", err
		}
	} else {
		ms := moveTime.Milliseconds()
		if ms < 10 {
			ms = 100
		}
		if err := c.send(fmt.Sprintf("go movetime %d", ms)); err != nil {
			return "", err
		}
	}

	for c.stdout.Scan() {
		line := strings.TrimSpace(c.stdout.Text())
		if strings.HasPrefix(line, "bestmove ") {
			parts := strings.Fields(line)
			if len(parts) >= 2 {
				return parts[1], nil
			}
			return "", fmt.Errorf("malformed bestmove line: %q", line)
		}
	}
	return "", fmt.Errorf("opponent closed stdout during search")
}

func (c *uciClient) close() {
	_ = c.send("quit")
	_ = c.stdin.Close()
	_ = c.cmd.Wait()
}

// RunMatch plays cfg.Games games between Gopher and the configured UCI opponent
// (default: Stockfish), alternating colors, and computes the Elo difference.
func RunMatch(ctx context.Context, cfg MatchConfig, out io.Writer) (*MatchSummary, error) {
	if cfg.OpponentPath == "" {
		cfg.OpponentPath = "stockfish"
	}
	if cfg.Games < 1 {
		cfg.Games = 10
	}
	if cfg.GopherDepth == 0 && cfg.GopherMoveTime == 0 {
		cfg.GopherDepth = 4
	}
	if cfg.OpponentDepth == 0 && cfg.OpponentMoveTime == 0 {
		cfg.OpponentMoveTime = 100 * time.Millisecond
	}
	if cfg.MaxPlies <= 0 {
		cfg.MaxPlies = 250
	}
	if cfg.GopherThreads < 1 {
		cfg.GopherThreads = 1
	}
	if cfg.GopherHashMB < 1 {
		cfg.GopherHashMB = 16
	}

	opp, err := startUCIClient(cfg.OpponentPath)
	if err != nil {
		return nil, err
	}
	defer opp.close()

	if cfg.OpponentElo > 0 {
		_ = opp.send("setoption name UCI_LimitStrength value true")
		_ = opp.send(fmt.Sprintf("setoption name UCI_Elo value %d", cfg.OpponentElo))
	}
	if err := opp.isReady(); err != nil {
		return nil, err
	}

	gopherEng := engine.New(cfg.GopherHashMB, cfg.GopherThreads)
	summary := &MatchSummary{}
	var pgnBuf strings.Builder

	for g := 1; g <= cfg.Games; g++ {
		if err := ctx.Err(); err != nil {
			break
		}
		gopherEng.Reset()
		_ = opp.send("ucinewgame")
		if err := opp.isReady(); err != nil {
			return nil, err
		}

		gopherColor := board.White
		whiteName, blackName := "Gopher", cfg.OpponentPath
		if g%2 == 0 {
			gopherColor = board.Black
			whiteName, blackName = cfg.OpponentPath, "Gopher"
		}

		pos := board.NewStartPosition()
		var moves []string
		var gameResult, reason string

		for ply := 0; ply < cfg.MaxPlies; ply++ {
			st := engine.CheckGameStatus(pos)
			if st.Over {
				gameResult = st.Result
				reason = st.Reason
				break
			}

			var uciMove string
			if pos.SideToMove == gopherColor {
				_ = gopherEng.ApplyMovesUCI("", moves)
				res := gopherEng.Search(ctx, search.Limits{
					MaxDepth: cfg.GopherDepth,
					MoveTime: cfg.GopherMoveTime,
					Threads:  cfg.GopherThreads,
				})
				uciMove = res.MoveUCI
			} else {
				uciMove, err = opp.bestMove(moves, cfg.OpponentDepth, cfg.OpponentMoveTime)
				if err != nil {
					return nil, fmt.Errorf("game %d opponent move error: %w", g, err)
				}
			}

			m, err := pos.ParseMoveUCI(uciMove)
			if err != nil {
				// Illegal move forfeits the game.
				if pos.SideToMove == board.White {
					gameResult = "0-1"
				} else {
					gameResult = "1-0"
				}
				reason = fmt.Sprintf("illegal move %s", uciMove)
				break
			}
			pos.MakeMove(m)
			moves = append(moves, uciMove)
		}

		if gameResult == "" {
			gameResult = "1/2-1/2"
			reason = "max-plies"
		}

		summary.Games++
		switch {
		case (gameResult == "1-0" && gopherColor == board.White) || (gameResult == "0-1" && gopherColor == board.Black):
			summary.Wins++
		case gameResult == "1/2-1/2":
			summary.Draws++
		default:
			summary.Losses++
		}

		if cfg.Verbose && out != nil {
			fmt.Fprintf(out, "Game %2d/%d | Gopher (%s): %s (%s, %d plies) | Score: +%d =%d -%d\n",
				g, cfg.Games, gopherColor, gameResult, reason, len(moves),
				summary.Wins, summary.Draws, summary.Losses)
		}

		// Record minimal UCI-move PGN entry.
		pgnBuf.WriteString(fmt.Sprintf("[Event \"Gopher Elo Match\"]\n[Round \"%d\"]\n[White \"%s\"]\n[Black \"%s\"]\n[Result \"%s\"]\n\n",
			g, whiteName, blackName, gameResult))
		for i, mv := range moves {
			if i%2 == 0 {
				pgnBuf.WriteString(fmt.Sprintf("%d. ", i/2+1))
			}
			pgnBuf.WriteString(mv + " ")
		}
		pgnBuf.WriteString(gameResult + "\n\n")
	}

	summary.PGN = pgnBuf.String()
	summary.ComputeElo(cfg.OpponentElo)

	if cfg.PGNOutPath != "" {
		if err := os.WriteFile(cfg.PGNOutPath, []byte(summary.PGN), 0o644); err != nil {
			return summary, fmt.Errorf("failed writing PGN: %w", err)
		}
	}

	return summary, nil
}

// ComputeElo populates ScorePct, EloDiff, EloError95, and Estimated from W/D/L.
func (s *MatchSummary) ComputeElo(opponentElo int) {
	if s.Games == 0 {
		return
	}
	n := float64(s.Games)
	score := (float64(s.Wins) + 0.5*float64(s.Draws)) / n
	s.ScorePct = score * 100.0

	s.EloDiff = scoreToElo(score)

	// 95% confidence interval using trinomial variance of W/D/L.
	wRate := float64(s.Wins) / n
	dRate := float64(s.Draws) / n
	lRate := float64(s.Losses) / n
	variance := wRate*math.Pow(1-score, 2) + dRate*math.Pow(0.5-score, 2) + lRate*math.Pow(0-score, 2)
	stdErr := math.Sqrt(variance / n)

	lo := clampScore(score - 1.96*stdErr)
	hi := clampScore(score + 1.96*stdErr)
	s.EloError95 = (scoreToElo(hi) - scoreToElo(lo)) / 2.0

	if opponentElo > 0 {
		s.HasEstElo = true
		s.Estimated = float64(opponentElo) + s.EloDiff
	}
}

func clampScore(s float64) float64 {
	if s < 0.001 {
		return 0.001
	}
	if s > 0.999 {
		return 0.999
	}
	return s
}

func scoreToElo(score float64) float64 {
	s := clampScore(score)
	return -400.0 * math.Log10(1.0/s-1.0)
}

// Format renders a clean human-readable summary of the Elo match.
func (s *MatchSummary) Format() string {
	var sb strings.Builder
	sb.WriteString("\n================ Elo Match Summary ================\n")
	sb.WriteString(fmt.Sprintf("Games: %d | Wins: %d | Draws: %d | Losses: %d (%.1f%%)\n",
		s.Games, s.Wins, s.Draws, s.Losses, s.ScorePct))
	sb.WriteString(fmt.Sprintf("Elo Difference: %+.1f (+/- %.1f at 95%% CI)\n", s.EloDiff, s.EloError95))
	if s.HasEstElo {
		sb.WriteString(fmt.Sprintf("Estimated Gopher Elo: %.0f (+/- %.0f)\n", s.Estimated, s.EloError95))
	}
	sb.WriteString("===================================================\n")
	return sb.String()
}
