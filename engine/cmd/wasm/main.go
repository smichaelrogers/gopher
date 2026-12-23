//go:build js && wasm

// Package main compiles the Gopher chess engine to WebAssembly (GOOS=js GOARCH=wasm)
// for running inside a browser Web Worker.
//
// It exposes a clean JS API on globalThis.__gopher:
//   - init(hashMB)
//   - reset()
//   - setPosition(fen, movesJSON)
//   - legalMoves() -> JSON string[]
//   - status() -> JSON GameStatus
//   - staticEval() -> number (centipawns)
//   - searchAsync(optionsJSON, onDepthFn, onDoneFn)
//   - stop()
package main

import (
	"context"
	"encoding/json"
	"sync"
	"syscall/js"
	"time"

	"gopher/pkg/board"
	"gopher/pkg/engine"
	"gopher/pkg/search"
	"gopher/pkg/stats"
)

type searchOptions struct {
	MaxDepth    int      `json:"maxDepth"`
	MoveTimeMs  int      `json:"moveTimeMs"`
	MaxNodes    uint64   `json:"maxNodes"`
	Threads     int      `json:"threads"`
	SearchMoves []string `json:"searchMoves"`
}

var (
	eng        *engine.Engine
	searchMu   sync.Mutex
	cancelFunc context.CancelFunc
)

func main() {
	eng = engine.New(16, 1)

	api := js.Global().Get("Object").New()
	api.Set("init", js.FuncOf(jsInit))
	api.Set("reset", js.FuncOf(jsReset))
	api.Set("setPosition", js.FuncOf(jsSetPosition))
	api.Set("legalMoves", js.FuncOf(jsLegalMoves))
	api.Set("status", js.FuncOf(jsStatus))
	api.Set("staticEval", js.FuncOf(jsStaticEval))
	api.Set("searchAsync", js.FuncOf(jsSearchAsync))
	api.Set("stop", js.FuncOf(jsStop))

	js.Global().Set("__gopher", api)

	// Notify the hosting Web Worker if it registered a readiness callback.
	if onReady := js.Global().Get("__gopherOnReady"); onReady.Type() == js.TypeFunction {
		onReady.Invoke()
	}

	// Keep the Go WASM runtime alive indefinitely.
	select {}
}

func jsInit(_ js.Value, args []js.Value) any {
	hashMB := 16
	if len(args) >= 1 && args[0].Type() == js.TypeNumber {
		hashMB = args[0].Int()
	}
	stopActiveSearch()
	eng = engine.New(hashMB, 1)
	return true
}

func jsReset(_ js.Value, _ []js.Value) any {
	stopActiveSearch()
	eng.Reset()
	return true
}

func jsSetPosition(_ js.Value, args []js.Value) any {
	stopActiveSearch()
	fen := ""
	if len(args) >= 1 && args[0].Type() == js.TypeString {
		fen = args[0].String()
	}
	var moves []string
	if len(args) >= 2 && args[1].Type() == js.TypeString && args[1].String() != "" {
		if err := json.Unmarshal([]byte(args[1].String()), &moves); err != nil {
			return err.Error()
		}
	}
	if err := eng.ApplyMovesUCI(fen, moves); err != nil {
		return err.Error()
	}
	return ""
}

func jsLegalMoves(_ js.Value, _ []js.Value) any {
	raw, _ := json.Marshal(eng.LegalMoves())
	return string(raw)
}

func jsStatus(_ js.Value, _ []js.Value) any {
	raw, _ := json.Marshal(eng.Status())
	return string(raw)
}

func jsStaticEval(_ js.Value, _ []js.Value) any {
	return eng.StaticEval()
}

func jsStop(_ js.Value, _ []js.Value) any {
	stopActiveSearch()
	return true
}

func stopActiveSearch() {
	searchMu.Lock()
	cancel := cancelFunc
	cancelFunc = nil
	searchMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func jsSearchAsync(_ js.Value, args []js.Value) any {
	if len(args) < 3 {
		return "searchAsync requires (optionsJSON, onDepth, onDone)"
	}
	optsRaw := args[0].String()
	onDepth := args[1]
	onDone := args[2]

	var opts searchOptions
	if err := json.Unmarshal([]byte(optsRaw), &opts); err != nil {
		onDone.Invoke(`{"error":` + mustJSON(err.Error()) + `}`)
		return nil
	}

	stopActiveSearch()

	// Resolve optional SearchMoves into board.Move values against current position.
	var restrictMoves []board.Move
	if len(opts.SearchMoves) > 0 {
		pos := eng.Position()
		for _, u := range opts.SearchMoves {
			if m, err := pos.ParseMoveUCI(u); err == nil {
				restrictMoves = append(restrictMoves, m)
			}
		}
	}

	ctx, cancel := context.WithCancel(context.Background())
	searchMu.Lock()
	cancelFunc = cancel
	searchMu.Unlock()

	lim := search.Limits{
		MaxDepth:    opts.MaxDepth,
		MoveTime:    time.Duration(opts.MoveTimeMs) * time.Millisecond,
		MaxNodes:    opts.MaxNodes,
		Threads:     1, // Browser parallelism is coordinated across Web Workers
		SearchMoves: restrictMoves,
	}

	if onDepth.Type() == js.TypeFunction {
		lim.OnDepth = func(ds stats.DepthStats) {
			if raw, err := json.Marshal(ds); err == nil {
				onDepth.Invoke(string(raw))
			}
		}
	}

	// Run asynchronously in a goroutine so the JS Worker event loop remains
	// responsive to incoming "stop" messages while Go is searching.
	go func() {
		defer func() {
			searchMu.Lock()
			cancelFunc = nil
			searchMu.Unlock()
			cancel()
		}()

		res := eng.Search(ctx, lim)
		raw, err := json.Marshal(res)
		if err != nil {
			onDone.Invoke(`{"error":` + mustJSON(err.Error()) + `}`)
			return
		}
		if onDone.Type() == js.TypeFunction {
			onDone.Invoke(string(raw))
		}
	}()

	return nil
}

func mustJSON(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
