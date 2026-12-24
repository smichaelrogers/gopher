"use client";

import React, { useMemo } from "react";
import { Clock, Cpu, Minus, Plus } from "lucide-react";
import { estimateGopherSearchTime } from "@/lib/search-estimate";
import type { EngineSettings, Side } from "@/lib/types";

interface ControlBarProps {
  settings: EngineSettings;
  onChange: (patch: Partial<EngineSettings>) => void;
  currentFen: string;
  observedSingleThreadNps?: number;
  maxHardwareThreads: number;
  stockfishMultiThreaded: boolean;
}

/**
 * Compact, serene Engine Settings dock rendered directly beneath the board so
 * the chessboard stays anchored at the top of the viewport while every depth,
 * strength, and thread control remains one click away.
 */
export function ControlBar({
  settings,
  onChange,
  currentFen,
  observedSingleThreadNps,
  maxHardwareThreads,
  stockfishMultiThreaded,
}: ControlBarProps) {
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
        return "text-amber-700 dark:text-amber-400";
      default:
        return "text-[var(--text-muted)]";
    }
  };

  return (
    <section
      aria-label="Engine strength and thread controls"
      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-3 items-start">
        {/* Human side selector (only in Play vs Gopher) */}
        {settings.mode === "human-vs-gopher" && (
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-[var(--text-muted)]">
              Play As
            </span>
            <div className="flex gap-1 p-0.5 rounded-md bg-[var(--surface-subtle)]">
              {(["w", "b"] as Side[]).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => onChange({ humanSide: side })}
                  className={`flex-1 py-1 text-xs font-medium rounded-[5px] transition-colors cursor-pointer ${
                    settings.humanSide === side
                      ? "bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
              className="text-[11px] font-medium text-[var(--text-muted)]"
            >
              {settings.mode === "gopher-vs-gopher" ? "Gopher (W) Depth" : "Gopher Depth"}
            </label>
            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--accent)]">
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
              {gopherEst.label} · {gopherEst.phaseLabel}
            </span>
          </p>
        </div>

        {/* Second Gopher Depth in Self-Play (1..24) */}
        {settings.mode === "gopher-vs-gopher" && (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="gopher-black-depth"
                className="text-[11px] font-medium text-[var(--text-muted)]"
              >
                Gopher (B) Depth
              </label>
              <span className="font-mono text-xs font-semibold tabular-nums text-[var(--accent)]">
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
                {gopherBlackEst.label} · {gopherBlackEst.phaseLabel}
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
                className="text-[11px] font-medium text-[var(--text-muted)]"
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
            <p className="text-[10px] text-[var(--text-muted)] truncate">
              UCI_LimitStrength (1320–3190, Max)
            </p>
          </div>
        )}

        {/* Gopher Web Worker Threads */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-muted)] inline-flex items-center gap-1">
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
              className="w-7 h-7 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-sm font-semibold tabular-nums min-w-[2ch] text-center">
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
              className="w-7 h-7 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] text-[var(--text-muted)] truncate">
              {settings.gopherThreads === 1 ? "Single WASM" : "Workers"}
            </span>
          </div>
        </div>

        {/* Stockfish Threads (in vs Stockfish) or Reviewer Depth (Play / Self-Play) */}
        {settings.mode === "gopher-vs-stockfish" ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-muted)] inline-flex items-center gap-1">
                <Cpu className="w-3 h-3" />
                SF Threads
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {stockfishMultiThreaded ? "COOP/COEP" : "1T"}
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
                className="w-7 h-7 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-sm font-semibold tabular-nums min-w-[2ch] text-center">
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
                className="w-7 h-7 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 flex items-center justify-center hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-35"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <span className="text-[10px] text-[var(--text-muted)] truncate">
                {stockfishMultiThreaded ? "pthreads" : "Fallback"}
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sf-analysis-depth"
                className="text-[11px] font-medium text-[var(--text-muted)]"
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
            <p className="text-[10px] text-[var(--text-muted)] truncate">
              Stockfish move review depth
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
