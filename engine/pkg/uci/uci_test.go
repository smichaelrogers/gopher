package uci

import (
	"bufio"
	"io"
	"strings"
	"testing"

	"gopher/pkg/engine"
)

func TestUCIProtocolSession(t *testing.T) {
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()

	eng := engine.New(8, 1)
	h := NewHandler(eng, inR, outW, false)

	done := make(chan error, 1)
	go func() {
		err := h.Run()
		_ = outW.Close()
		done <- err
	}()

	send := func(cmd string) {
		if _, err := io.WriteString(inW, cmd+"\n"); err != nil {
			t.Fatalf("write %q failed: %v", cmd, err)
		}
	}

	var output strings.Builder
	scanner := bufio.NewScanner(outR)
	readUntil := func(prefix string) {
		for scanner.Scan() {
			line := scanner.Text()
			output.WriteString(line + "\n")
			if strings.HasPrefix(line, prefix) {
				return
			}
		}
		t.Fatalf("EOF reached before seeing %q; output so far:\n%s", prefix, output.String())
	}

	send("uci")
	readUntil("uciok")

	send("setoption name Hash value 8")
	send("setoption name Threads value 2")
	send("setoption name ShowStats value true")
	send("isready")
	readUntil("readyok")

	send("ucinewgame")
	send("position startpos moves e2e4 e7e5")
	send("go depth 3")
	readUntil("bestmove ")

	send("quit")
	_ = inW.Close()

	if err := <-done; err != nil {
		t.Fatalf("UCI Run failed: %v", err)
	}

	resp := output.String()
	expectedTokens := []string{
		"id name Gopher",
		"uciok",
		"readyok",
		"info depth 1",
		"info depth 3",
		"info string ================ Gopher Search Statistics ================",
		"bestmove ",
	}
	for _, tok := range expectedTokens {
		if !strings.Contains(resp, tok) {
			t.Errorf("expected UCI output to contain %q, got:\n%s", tok, resp)
		}
	}
}
