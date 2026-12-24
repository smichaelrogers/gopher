"use client";

import React, { useMemo } from "react";
import {
  Clock,
  Cpu,
  FlipVertical2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Square,
  Undo2,
} from "lucide-react";
import { estimateGopherSearchTime } from "@/lib/search-estimate";
import type { EngineSettings, GameMode, Side } from "@/lib/types";

interface ControlBarProps {
  settings: EngineSettings;
  onChange: (patch: Partial<EngineSettings>) => void;
  currentFen: string;
  observedSingleThreadNps?: number;
  maxHardwareThreads: number;
  stockfishMultiThreaded: boolean;
  isSearching: boolean;
  isAutoPlaying: boolean;
  canUndo: boolean;
  isGameOver: boolean;
  onToggleAutoPlay: () => void;
  onStepEngine: () => void;
  onStopSearch: () => void;
  onNewGame: () => void;
  onUndo: () => void;
  onFlipBoard: () => void;
}

const MODES: { id: GameMode; label: string; short: string }[] = [
  { id: "human-vs-gopher", label: "Play vs Gopher", short: "Human vs Gopher" },
  { id: "gopher-vs-gopher", label: "Gopher Self-Play", short: "Gopher vs Gopher" },
  { id: "gopher-vs-stockfish", label: "Gopher vs Stockfish", short: "vs Stockfish 19" },
];

export function ControlBar({
  settings,
  onChange,
  currentFen,
  observedSingleThreadNps,
  maxHardwareThreads,
  stockfishMultiThreaded,
  isSearching,
  isAutoPlaying,
  canUndo,
  isGameOver,
  onToggleAutoPlay,
  onStepEngine,
  onStopSearch,
  onNewGame,
  onUndo,
  onFlipBoard,
}: ControlBarProps) {
  const isEngineMatch = settings.mode !== "human-vs-gopher";

  const gopherEst = useMemo(
    () =>
      estimateGopherSearchTime({
        depth: settings.gopherDepth,
        threads: settings.gopherThreads,
        fen: currentFen,
        observedSingleThreadNps,
      }),
    [settings.gopherDepth, settings.gopherThreads, currentFen, observedSingleThreadNps]
  );

  const gopherBlackEst = useMemo(
    () =>
      estimateGopherSearchTime({
        depth: settings.gopherBlackDepth,
        threads: settings.gopherThreads,
        fen: currentFen,
        observedSingleThreadNps,
      }),
    [settings.gopherBlackDepth, settings.gopherThreads, currentFen, observedSingleThreadNps]
  );

  const estColorClass = (severity: ReturnType<typeof estimateGopherSearchTime>["severity"]) => {
    switch (severity) {
      case "extreme":
        return "text-red-600 dark:text-red-400";
      case "slow":
        return "text-orange-600 dark:text-orange-400";
      case "moderate":
        return "text-amber-600 dark:text-amber-400";
      default:
        return "text-[var(--text-muted)]";
    }
  };

  return (
    <section
      aria-label="Match and engine controls"
      className="rounded-none border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3 space-y-3"
    >
      {/* Top Row: Mode selector + Action buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="Game mode"
          className="inline-flex rounded-none border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5"
        >
          {MODES.map((m) => {
            const active = settings.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChange({ mode: m.id })}
                className={`px-3 py-1.5 text-xs font-medium rounded-[2px] transition-colors cursor-pointer ${
                  active
                    ? "bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isEngineMatch && (
            <>
              <button
                type="button"
                onClick={onToggleAutoPlay}
                disabled={isGameOver}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[2px] text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                  isAutoPlaying
                    ? "bg-amber-600 text-white hover:bg-amber-700"
                    : "bg-[var(--text-primary)] text-[var(--surface-card)] hover:opacity-90"
                }`}
              >
                {isAutoPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isAutoPlaying ? "Pause Match" : "Start Match"}
              </button>
              <button
                type="button"
                onClick={onStepEngine}
                disabled={isSearching || isAutoPlaying || isGameOver}
                title="Play one engine move"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-40"
              >
                <SkipForward className="w-3.5 h-3.5" />
                Step
              </button>
            </>
          )}

          {isSearching && (
            <button
              type="button"
              onClick={onStopSearch}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] text-xs font-medium border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop
            </button>
          )}

          {settings.mode === "human-vs-gopher" && (
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo || isSearching}
              title="Undo last turn"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo
            </button>
          )}

          <button
            type="button"
            onClick={onFlipBoard}
            title="Flip board (F)"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)] cursor-pointer"
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
            Flip
          </button>

          <button
            type="button"
            onClick={onNewGame}
            title="Reset board and start a new game"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            New
          </button>
        </div>
      </div>

      {/* Bottom Row: Strength & Thread Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[var(--border-hairline)]">
        {/* Human side selector (only in Play vs Gopher) */}
        {settings.mode === "human-vs-gopher" && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Play As
            </span>
            <div className="flex gap-1.5">
              {(["w", "b"] as Side[]).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => onChange({ humanSide: side })}
                  className={`flex-1 py-1 text-xs font-medium rounded-[2px] border transition-colors cursor-pointer ${
                    settings.humanSide === side
                      ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text-primary)]"
                      : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {side === "w" ? "White" : "Black"}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Gopher Depth (1..24) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="gopher-depth"
              className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
            >
              {settings.mode === "gopher-vs-gopher" ? "Gopher (W) Depth" : "Gopher Depth"}
            </label>
            <span className="font-mono text-xs font-semibold tabular-nums">
              d={settings.gopherDepth}
            </span>
          </div>
          <input
            id="gopher-depth"
            type="range"
            min={1}
            max={24}
            value={settings.gopherDepth}
            onChange={(e) => onChange({ gopherDepth: Number(e.target.value) })}
            className="w-full cursor-pointer"
          />
          <p
            className={`text-[10px] font-mono tabular-nums flex items-center gap-1 ${estColorClass(gopherEst.severity)}`}
            title={`Estimated for ${gopherEst.phaseLabel} (${gopherEst.legalMoves} legal moves, b_eff ≈ ${gopherEst.estimatedBEff.toFixed(2)}, ${settings.gopherThreads}T)`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span className="truncate">
              Est. {gopherEst.label} · {gopherEst.phaseLabel} ({gopherEst.legalMoves} moves)
            </span>
          </p>
        </div>

        {/* Second Gopher Depth in Self-Play (1..24) */}
        {settings.mode === "gopher-vs-gopher" && (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="gopher-black-depth"
                className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
              >
                Gopher (B) Depth
              </label>
              <span className="font-mono text-xs font-semibold tabular-nums">
                d={settings.gopherBlackDepth}
              </span>
            </div>
            <input
              id="gopher-black-depth"
              type="range"
              min={1}
              max={24}
              value={settings.gopherBlackDepth}
              onChange={(e) => onChange({ gopherBlackDepth: Number(e.target.value) })}
              className="w-full cursor-pointer"
            />
            <p
              className={`text-[10px] font-mono tabular-nums flex items-center gap-1 ${estColorClass(gopherBlackEst.severity)}`}
              title={`Estimated for ${gopherBlackEst.phaseLabel} (${gopherBlackEst.legalMoves} legal moves, b_eff ≈ ${gopherBlackEst.estimatedBEff.toFixed(2)}, ${settings.gopherThreads}T)`}
            >
              <Clock className="w-3 h-3 shrink-0" />
              <span className="truncate">
                Est. {gopherBlackEst.label} · {gopherBlackEst.phaseLabel}
              </span>
            </p>
          </div>
        )}

        {/* Stockfish Strength (in Gopher vs Stockfish mode) */}
        {settings.mode === "gopher-vs-stockfish" && (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sf-elo"
                className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
              >
                Stockfish Strength
              </label>
              <span className="font-mono text-xs font-semibold tabular-nums">
                {settings.stockfishElo >= 3200 ? "Max" : `${settings.stockfishElo} Elo`}
              </span>
            </div>
            <input
              id="sf-elo"
              type="range"
              min={1320}
              max={3200}
              step={40}
              value={settings.stockfishElo}
              onChange={(e) => onChange({ stockfishElo: Number(e.target.value) })}
              className="w-full cursor-pointer"
            />
            <p className="text-[10px] text-[var(--text-muted)]">
              UCI_LimitStrength (1320–3190 Elo, 3200 = Full)
            </p>
          </div>
        )}

        {/* Gopher Web Worker Threads */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] inline-flex items-center gap-1">
              <Cpu className="w-3 h-3" />
              Gopher Threads
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              max {maxHardwareThreads}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Decrease Gopher threads"
              disabled={settings.gopherThreads <= 1}
              onClick={() => onChange({ gopherThreads: Math.max(1, settings.gopherThreads - 1) })}
              className="w-7 h-7 rounded-[2px] border border-[var(--border-hairline)] flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-sm font-semibold tabular-nums min-w-[2.5ch] text-center">
              {settings.gopherThreads}
            </span>
            <button
              type="button"
              aria-label="Increase Gopher threads"
              disabled={settings.gopherThreads >= maxHardwareThreads}
              onClick={() =>
                onChange({
                  gopherThreads: Math.min(maxHardwareThreads, settings.gopherThreads + 1),
                })
              }
              className="w-7 h-7 rounded-[2px] border border-[var(--border-hairline)] flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] text-[var(--text-muted)] leading-tight">
              {settings.gopherThreads === 1 ? "Single WASM" : "Parallel Workers"}
            </span>
          </div>
        </div>

        {/* Stockfish Threads (or Analysis Depth in non-SF modes) */}
        {settings.mode === "gopher-vs-stockfish" ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] inline-flex items-center gap-1">
                <Cpu className="w-3 h-3" />
                SF Threads
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {stockfishMultiThreaded ? "COOP/COEP" : "1T fallback"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease Stockfish threads"
                disabled={!stockfishMultiThreaded || settings.stockfishThreads <= 1}
                onClick={() =>
                  onChange({ stockfishThreads: Math.max(1, settings.stockfishThreads - 1) })
                }
                className="w-7 h-7 rounded-[2px] border border-[var(--border-hairline)] flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-sm font-semibold tabular-nums min-w-[2.5ch] text-center">
                {stockfishMultiThreaded ? settings.stockfishThreads : 1}
              </span>
              <button
                type="button"
                aria-label="Increase Stockfish threads"
                disabled={
                  !stockfishMultiThreaded ||
                  settings.stockfishThreads >= Math.min(8, maxHardwareThreads)
                }
                onClick={() =>
                  onChange({
                    stockfishThreads: Math.min(
                      Math.min(8, maxHardwareThreads),
                      settings.stockfishThreads + 1
                    ),
                  })
                }
                className="w-7 h-7 rounded-[2px] border border-[var(--border-hairline)] flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <span className="text-[10px] text-[var(--text-muted)] leading-tight">
                {stockfishMultiThreaded ? "WASM pthreads" : "Single-thread"}
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sf-analysis-depth"
                className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
              >
                Reviewer Depth
              </label>
              <span className="font-mono text-xs font-semibold tabular-nums">
                SF d={settings.analysisDepth}
              </span>
            </div>
            <input
              id="sf-analysis-depth"
              type="range"
              min={8}
              max={16}
              value={settings.analysisDepth}
              onChange={(e) => onChange({ analysisDepth: Number(e.target.value) })}
              className="w-full cursor-pointer"
            />
            <p className="text-[10px] text-[var(--text-muted)]">
              Stockfish depth for classifying blunders &amp; best moves
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
