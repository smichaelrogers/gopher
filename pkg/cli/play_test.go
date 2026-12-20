package cli

import (
	"bytes"
	"strings"
	"testing"

	"gopher/pkg/board"
)

func TestRunPlayInteractiveCommands(t *testing.T) {
	input := strings.Join([]string{
		"help",
		"moves",
		"depth 2",
		"stats",
		"e2e4",
		"laststats",
		"undo",
		"quit",
	}, "\n") + "\n"

	var out bytes.Buffer
	err := RunPlay(PlayConfig{
		Depth:      2,
		HumanColor: board.White,
		Threads:    1,
		HashMB:     4,
		ShowStats:  false,
		UseUnicode: false,
	}, strings.NewReader(input), &out)
	if err != nil {
		t.Fatalf("RunPlay failed: %v", err)
	}

	got := out.String()
	for _, want := range []string{
		"Welcome to Gopher Chess!",
		"Legal moves (20):",
		"Difficulty depth set to 2.",
		"Gopher plays:",
		"Gopher Search Statistics",
		"Undid last turn.",
		"Thanks for playing!",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("expected play output to contain %q, got:\n%s", want, got)
		}
	}
}
