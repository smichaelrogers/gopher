"use client";

import React, { useEffect, useMemo, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Sparkles,
} from "lucide-react";
import { CLASSIFICATION_META, cpToWhiteWinPct, formatEvalScore } from "@/lib/move-quality";
import type { MoveClassification, MoveRecord } from "@/lib/types";

interface MatchHistoryProps {
  history: MoveRecord[];
  /** Currently viewed ply (0 = startpos, 1..history.length = after ply N). */
  currentPly: number;
  analyzingCount: number;
  showBestMoveArrow: boolean;
  onToggleBestMoveArrow: () => void;
  onSelectPly: (ply: number) => void;
}

const SUMMARY_BADGES: MoveClassification[] = [
  "brilliant",
  "great",
  "best",
  "inaccuracy",
  "mistake",
  "blunder",
];

export function MatchHistory({
  history,
  currentPly,
  analyzingCount,
  showBestMoveArrow,
  onToggleBestMoveArrow,
  onSelectPly,
}: MatchHistoryProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Scroll only inside the move-history box (never scrolling the outer page viewport)
  // when viewing the live latest move.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (currentPly === history.length && el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [history.length, currentPly]);

  // Group plies into full-move pairs: [moveNumber, whiteMove?, blackMove?].
  const rows = useMemo(() => {
    const out: { moveNumber: number; white?: MoveRecord; black?: MoveRecord }[] = [];
    for (const m of history) {
      if (m.color === "w") {
        out.push({ moveNumber: m.moveNumber, white: m });
      } else {
        const last = out[out.length - 1];
        if (last && last.moveNumber === m.moveNumber && !last.black) {
          last.black = m;
        } else {
          out.push({ moveNumber: m.moveNumber, black: m });
        }
      }
    }
    return out;
  }, [history]);

  // Aggregate accuracy & move quality counts for White and Black.
  const accuracySummary = useMemo(() => {
    const acc = { wSum: 0, wCnt: 0, bSum: 0, bCnt: 0 };
    const counts: Record<MoveClassification, number> = {
      brilliant: 0,
      great: 0,
      best: 0,
      excellent: 0,
      good: 0,
      inaccuracy: 0,
      mistake: 0,
      blunder: 0,
    };
    for (const m of history) {
      if (!m.evaluation) continue;
      counts[m.evaluation.classification]++;
      if (m.color === "w") {
        acc.wSum += m.evaluation.accuracy;
        acc.wCnt++;
      } else {
        acc.bSum += m.evaluation.accuracy;
        acc.bCnt++;
      }
    }
    return {
      whiteAcc: acc.wCnt > 0 ? acc.wSum / acc.wCnt : null,
      blackAcc: acc.bCnt > 0 ? acc.bSum / acc.bCnt : null,
      counts,
    };
  }, [history]);

  const selectedRecord = currentPly > 0 ? history[currentPly - 1] : null;

  // Build SVG advantage sparkline points (ply 0 = 50% baseline, then each analyzed ply).
  const sparkline = useMemo(() => {
    const pts: { ply: number; pct: number; classification?: MoveClassification }[] = [
      { ply: 0, pct: 50 },
    ];
    let lastPct = 50;
    for (const m of history) {
      if (m.evaluation) {
        lastPct = cpToWhiteWinPct(
          m.evaluation.evalAfterWhiteCp,
          m.evaluation.evalAfterIsMate,
          m.evaluation.evalAfterMateWhite
        );
      }
      pts.push({
        ply: m.ply,
        pct: lastPct,
        classification: m.evaluation?.classification,
      });
    }
    return pts;
  }, [history]);

  return (
    <section
      aria-label="Match history and Stockfish move review"
      className="rounded-none border border-[var(--border-hairline)] bg-[var(--surface-card)] flex flex-col overflow-hidden"
    >
      {/* Header + Accuracy */}
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            Match History &amp; Review
          </h2>
          <p className="text-[11px] text-[var(--text-muted)]">
            {analyzingCount > 0
              ? `Stockfish analyzing (${analyzingCount} queued)…`
              : history.length === 0
                ? "Play a move or start an engine match"
                : `${history.length} plies · Click any move or use ← / →`}
          </p>
        </div>

        {(accuracySummary.whiteAcc !== null || accuracySummary.blackAcc !== null) && (
          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span
              className="px-2 py-0.5 rounded-[2px] bg-[var(--surface-subtle)] border border-[var(--border-hairline)]"
              title="White Stockfish accuracy"
            >
              W {accuracySummary.whiteAcc !== null ? `${accuracySummary.whiteAcc.toFixed(1)}%` : "—"}
            </span>
            <span
              className="px-2 py-0.5 rounded-[2px] bg-[var(--surface-subtle)] border border-[var(--border-hairline)]"
              title="Black Stockfish accuracy"
            >
              B {accuracySummary.blackAcc !== null ? `${accuracySummary.blackAcc.toFixed(1)}%` : "—"}
            </span>
          </div>
        )}
      </div>

      {/* Advantage Graph Sparkline */}
      {history.length > 0 && (
        <figure className="px-4 pt-3 pb-2 border-b border-[var(--border-hairline)]">
          <figcaption className="sr-only">
            Evaluation advantage chart over the course of the match. Click any ply to jump to that
            position.
          </figcaption>
          <div className="relative h-16 w-full rounded-none overflow-hidden bg-[#1e2127] border border-[var(--border-hairline)]">
            <svg
              viewBox="0 0 300 64"
              preserveAspectRatio="none"
              className="w-full h-full block"
              role="img"
              aria-label="Game advantage graph"
            >
              {/* 50% balance line */}
              <line x1="0" y1="32" x2="300" y2="32" stroke="#525866" strokeDasharray="3 3" strokeWidth="0.8" />
              {sparkline.length >= 2 && (
                <>
                  <polygon
                    fill="#f1efe9"
                    fillOpacity="0.9"
                    points={[
                      `0,64`,
                      ...sparkline.map((pt, i) => {
                        const x = (i / (sparkline.length - 1)) * 300;
                        const y = 64 - (pt.pct / 100) * 64;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      }),
                      `300,64`,
                    ].join(" ")}
                  />
                  {/* Current ply vertical cursor */}
                  <line
                    x1={((currentPly / Math.max(1, history.length)) * 300).toFixed(1)}
                    y1="0"
                    x2={((currentPly / Math.max(1, history.length)) * 300).toFixed(1)}
                    y2="64"
                    stroke="var(--accent)"
                    strokeWidth="2"
                  />
                </>
              )}
            </svg>
            {/* Clickable invisible ply columns for instant scrubbing */}
            <div className="absolute inset-0 flex">
              {sparkline.map((pt) => (
                <button
                  key={pt.ply}
                  type="button"
                  onClick={() => onSelectPly(pt.ply)}
                  title={
                    pt.ply === 0
                      ? "Start position"
                      : `Ply ${pt.ply}: ${history[pt.ply - 1]?.san ?? ""}`
                  }
                  aria-label={`Jump to ply ${pt.ply}`}
                  className="flex-1 h-full cursor-pointer hover:bg-blue-500/15 focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
                />
              ))}
            </div>
          </div>

          {/* Classification counts strip */}
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {SUMMARY_BADGES.map((cls) => {
              const count = accuracySummary.counts[cls];
              if (count === 0) return null;
              const meta = CLASSIFICATION_META[cls];
              return (
                <span
                  key={cls}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono ${meta.bgClass} ${meta.textClass}`}
                >
                  <span className="font-bold">{meta.symbol}</span>
                  <span>{count}</span>
                </span>
              );
            })}
          </div>
        </figure>
      )}

      {/* Selected Move Diagnostic Card */}
      {selectedRecord && (
        <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-xs font-semibold">
                {selectedRecord.moveNumber}.
                {selectedRecord.color === "b" ? ".." : ""} {selectedRecord.san}
              </span>
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--surface-card)] border border-[var(--border-hairline)] text-[var(--text-muted)]">
                {selectedRecord.playedBy}
              </span>
              {selectedRecord.evaluation && (
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-semibold ${
                    CLASSIFICATION_META[selectedRecord.evaluation.classification].bgClass
                  } ${CLASSIFICATION_META[selectedRecord.evaluation.classification].textClass}`}
                >
                  <span>{CLASSIFICATION_META[selectedRecord.evaluation.classification].symbol}</span>
                  <span>{CLASSIFICATION_META[selectedRecord.evaluation.classification].label}</span>
                </span>
              )}
            </div>

            {selectedRecord.evaluation && (
              <span className="font-mono text-xs font-semibold tabular-nums">
                {formatEvalScore(
                  selectedRecord.evaluation.evalAfterWhiteCp,
                  selectedRecord.evaluation.evalAfterIsMate,
                  selectedRecord.evaluation.evalAfterMateWhite
                )}
              </span>
            )}
          </div>

          {selectedRecord.evaluation ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>
                {CLASSIFICATION_META[selectedRecord.evaluation.classification].description}
                {selectedRecord.evaluation.winPctLoss >= 1 && (
                  <span className="font-mono ml-1">
                    (−{selectedRecord.evaluation.winPctLoss.toFixed(1)}% win chance)
                  </span>
                )}
              </span>

              {selectedRecord.evaluation.bestMoveUci &&
                selectedRecord.evaluation.bestMoveUci !== selectedRecord.uci && (
                  <button
                    type="button"
                    onClick={onToggleBestMoveArrow}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    Best: {selectedRecord.evaluation.bestMoveSan ?? selectedRecord.evaluation.bestMoveUci}
                    {showBestMoveArrow ? " (arrow on)" : " (show arrow)"}
                  </button>
                )}
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Waiting for Stockfish evaluation…
            </p>
          )}
        </div>
      )}

      {/* Scrollable Move Table */}
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-[170px] max-h-[260px] overflow-y-auto thin-scroll px-2 py-2"
      >
        {rows.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)] py-8">
            No moves played yet.
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <caption className="sr-only">Game move list</caption>
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                <th scope="col" className="py-1 px-2 text-left w-10 font-medium">
                  #
                </th>
                <th scope="col" className="py-1 px-2 text-left font-medium">
                  White
                </th>
                <th scope="col" className="py-1 px-2 text-left font-medium">
                  Black
                </th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {rows.map((row) => (
                <tr key={row.moveNumber} className="border-b border-[var(--border-hairline)]/40 last:border-0">
                  <th scope="row" className="py-1 px-2 text-left text-[var(--text-muted)] font-normal">
                    {row.moveNumber}.
                  </th>
                  <td className="py-0.5 px-1">
                    {row.white && (
                      <MoveButton
                        record={row.white}
                        active={currentPly === row.white.ply}
                        onClick={() => onSelectPly(row.white!.ply)}
                      />
                    )}
                  </td>
                  <td className="py-0.5 px-1">
                    {row.black && (
                      <MoveButton
                        record={row.black}
                        active={currentPly === row.black.ply}
                        onClick={() => onSelectPly(row.black!.ply)}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Traversal Controls */}
      <div className="px-3 py-2 border-t border-[var(--border-hairline)] flex items-center justify-between bg-[var(--surface-subtle)]/40">
        <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
          Ply {currentPly} / {history.length}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Jump to start position"
            disabled={currentPly === 0}
            onClick={() => onSelectPly(0)}
            className="p-1.5 rounded-[2px] hover:bg-[var(--surface-subtle)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Previous move"
            disabled={currentPly === 0}
            onClick={() => onSelectPly(Math.max(0, currentPly - 1))}
            className="p-1.5 rounded-[2px] hover:bg-[var(--surface-subtle)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Next move"
            disabled={currentPly >= history.length}
            onClick={() => onSelectPly(Math.min(history.length, currentPly + 1))}
            className="p-1.5 rounded-[2px] hover:bg-[var(--surface-subtle)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Jump to latest position"
            disabled={currentPly >= history.length}
            onClick={() => onSelectPly(history.length)}
            className="p-1.5 rounded-[2px] hover:bg-[var(--surface-subtle)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  );
}

function MoveButton({
  record,
  active,
  onClick,
}: {
  record: MoveRecord;
  active: boolean;
  onClick: () => void;
}) {
  const cls = record.evaluation?.classification;
  const meta = cls ? CLASSIFICATION_META[cls] : null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-[2px] text-left transition-colors cursor-pointer ${
        active
          ? "bg-[var(--accent)]/15 text-[var(--text-primary)] ring-1 ring-[var(--accent)]/40"
          : "hover:bg-[var(--surface-subtle)] text-[var(--text-primary)]"
      }`}
    >
      <span className="truncate">{record.san}</span>
      {meta && (
        <span
          style={{ color: meta.color }}
          className="text-[11px] font-bold shrink-0"
          title={meta.label}
        >
          {meta.symbol}
        </span>
      )}
    </button>
  );
}
