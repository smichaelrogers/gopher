"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { ChessPieceSvg } from "./ChessPieces";
import { CLASSIFICATION_META, cpToWhiteWinPct, formatEvalScore } from "@/lib/move-quality";
import type { BoardArrow, MoveClassification, Side } from "@/lib/types";

interface BoardPanelProps {
  fen: string;
  orientation: Side;
  interactive: boolean;
  lastMove?: { from: string; to: string } | null;
  moveBadge?: { square: string; classification: MoveClassification } | null;
  arrows?: BoardArrow[];
  evalWhiteCp: number;
  evalIsMate?: boolean;
  evalMateWhite?: number;
  onMove: (from: string, to: string, promotion?: string) => boolean;
}

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"] as const;

function squareToGridCoords(sq: string, orientation: Side): { x: number; y: number } {
  const fileIdx = sq.charCodeAt(0) - 97; // 0..7
  const rankIdx = parseInt(sq[1], 10) - 1; // 0..7
  const col = orientation === "w" ? fileIdx : 7 - fileIdx;
  const row = orientation === "w" ? 7 - rankIdx : rankIdx;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

export function BoardPanel({
  fen,
  orientation,
  interactive,
  lastMove,
  moveBadge,
  arrows = [],
  evalWhiteCp,
  evalIsMate,
  evalMateWhite,
  onMove,
}: BoardPanelProps) {
  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string; color: Side } | null>(
    null
  );
  const promoDialogRef = useRef<HTMLDialogElement | null>(null);

  // Clear selection whenever the displayed FEN changes.
  useEffect(() => {
    setSelectedSq(null);
    setDragFrom(null);
  }, [fen]);

  // Open/close native <dialog> when a pawn promotion choice is required.
  useEffect(() => {
    const dialog = promoDialogRef.current;
    if (!dialog) return;
    if (pendingPromo && !dialog.open) {
      dialog.showModal();
    } else if (!pendingPromo && dialog.open) {
      dialog.close();
    }
  }, [pendingPromo]);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const boardGrid = useMemo(() => chess.board(), [chess]);
  const turn = chess.turn() as Side;
  const inCheck = chess.inCheck();

  const kingInCheckSq = useMemo(() => {
    if (!inCheck) return null;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = boardGrid[r][c];
        if (p && p.type === "k" && p.color === turn) {
          return `${FILES[c]}${8 - r}`;
        }
      }
    }
    return null;
  }, [boardGrid, inCheck, turn]);

  const legalTargets = useMemo(() => {
    if (!selectedSq || !interactive) return new Map<string, boolean>();
    const moves = chess.moves({ square: selectedSq as Square, verbose: true });
    const map = new Map<string, boolean>();
    for (const m of moves) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [chess, selectedSq, interactive]);

  const attemptMove = (from: string, to: string) => {
    if (!interactive) return;
    const moves = chess.moves({ square: from as Square, verbose: true });
    const matching = moves.filter((m) => m.to === to);
    if (matching.length === 0) return;

    if (matching.some((m) => m.promotion)) {
      setPendingPromo({ from, to, color: turn });
      return;
    }

    if (onMove(from, to)) {
      setSelectedSq(null);
    }
  };

  const handleSquareClick = (sq: string, pieceColor?: Side) => {
    if (!interactive) return;

    if (selectedSq && legalTargets.has(sq)) {
      attemptMove(selectedSq, sq);
      return;
    }

    if (selectedSq === sq) {
      setSelectedSq(null);
      return;
    }

    if (pieceColor === turn) {
      setSelectedSq(sq);
    } else {
      setSelectedSq(null);
    }
  };

  const orderedRanks = orientation === "w" ? RANKS : [...RANKS].reverse();
  const orderedFiles = orientation === "w" ? FILES : [...FILES].reverse();

  // Compute smooth vertical evaluation bar height (White percentage from bottom).
  const whitePct = cpToWhiteWinPct(evalWhiteCp, evalIsMate, evalMateWhite);
  const evalText = formatEvalScore(evalWhiteCp, evalIsMate, evalMateWhite);
  const whiteAdvantage = evalIsMate
    ? (evalMateWhite ?? 0) > 0
    : evalWhiteCp >= 0;

  return (
    <div className="flex items-stretch gap-2 w-full select-none">
      {/* Vertical Evaluation Bar */}
      <div
        className="relative w-7 shrink-0 rounded-md overflow-hidden border border-[var(--border-hairline)] bg-[#231f1a] flex flex-col justify-end"
        role="meter"
        aria-label="Stockfish position evaluation"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(whitePct)}
        aria-valuetext={evalText}
        title={`Position Evaluation: ${evalText}`}
      >
        <div
          className="w-full bg-[#eae3d5] transition-[height] duration-500 ease-out"
          style={{
            height: `${orientation === "w" ? whitePct : 100 - whitePct}%`,
            order: orientation === "w" ? 2 : 0,
          }}
        />
        <span
          className={`absolute left-0 right-0 text-center font-mono text-[9.5px] tracking-tight font-semibold tabular-nums leading-none px-0.5 ${
            whiteAdvantage
              ? orientation === "w"
                ? "bottom-1.5 text-[#221e19]"
                : "top-1.5 text-[#221e19]"
              : orientation === "w"
                ? "top-1.5 text-[#f2ece0]"
                : "bottom-1.5 text-[#f2ece0]"
          }`}
        >
          {evalText}
        </span>
      </div>

      {/* 8x8 Chess Board */}
      <div className="relative flex-1 aspect-square rounded-lg overflow-hidden border border-[var(--border-hairline)] shadow-[0_8px_28px_rgba(0,0,0,0.16)]">
        <div
          className="grid grid-cols-8 grid-rows-8 w-full h-full"
          role="grid"
          aria-label="Chessboard"
        >
          {orderedRanks.map((rank, rowIdx) =>
            orderedFiles.map((file, colIdx) => {
              const sq = `${file}${rank}`;
              const r = 8 - parseInt(rank, 10);
              const c = file.charCodeAt(0) - 97;
              const piece = boardGrid[r][c];
              const isLight = (r + c) % 2 === 0;
              const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
              const isSelected = selectedSq === sq;
              const isLegalTarget = legalTargets.has(sq);
              const isCaptureTarget = legalTargets.get(sq) === true;
              const isCheckKing = kingInCheckSq === sq;
              const badgeHere = moveBadge && moveBadge.square === sq ? moveBadge : null;

              let bgStyle: string;
              if (isLast) {
                bgStyle = isLight ? "var(--board-last-light)" : "var(--board-last-dark)";
              } else {
                bgStyle = isLight ? "var(--board-light)" : "var(--board-dark)";
              }

              const pieceDesc = piece
                ? `${piece.color === "w" ? "White" : "Black"} ${pieceName(piece.type)}`
                : "Empty";

              return (
                <button
                  key={sq}
                  type="button"
                  onClick={() => handleSquareClick(sq, piece?.color as Side | undefined)}
                  onDragOver={(e) => {
                    if (interactive) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const fromSq = dragFrom || e.dataTransfer.getData("text/plain");
                    setDragFrom(null);
                    if (fromSq && fromSq !== sq) {
                      attemptMove(fromSq, sq);
                    }
                  }}
                  aria-label={`${sq}: ${pieceDesc}${isLegalTarget ? " (legal move)" : ""}`}
                  style={{ backgroundColor: bgStyle }}
                  className={`relative flex items-center justify-center p-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)] ${
                    interactive && (piece?.color === turn || isLegalTarget)
                      ? "cursor-pointer"
                      : "cursor-default"
                  }`}
                >
                  {/* Selected highlight */}
                  {isSelected && (
                    <span
                      className="absolute inset-0 pointer-events-none"
                      style={{ backgroundColor: "var(--board-select)" }}
                    />
                  )}

                  {/* Check radial glow */}
                  {isCheckKing && (
                    <span
                      className="absolute inset-0 pointer-events-none"
                      style={{
                        background:
                          "radial-gradient(circle, rgba(220,38,38,0.75) 0%, rgba(220,38,38,0.2) 65%, transparent 80%)",
                      }}
                    />
                  )}

                  {/* Coordinate labels on left edge & bottom edge */}
                  {colIdx === 0 && (
                    <span
                      aria-hidden="true"
                      style={{ color: isLight ? "var(--board-coord-light)" : "var(--board-coord-dark)" }}
                      className="absolute top-0.5 left-1 font-mono text-[10px] font-semibold leading-none pointer-events-none"
                    >
                      {rank}
                    </span>
                  )}
                  {rowIdx === 7 && (
                    <span
                      aria-hidden="true"
                      style={{ color: isLight ? "var(--board-coord-light)" : "var(--board-coord-dark)" }}
                      className="absolute bottom-0.5 right-1 font-mono text-[10px] font-semibold leading-none pointer-events-none"
                    >
                      {file}
                    </span>
                  )}

                  {/* Chess piece */}
                  {piece && (
                    <span
                      draggable={interactive && piece.color === turn}
                      onDragStart={(e) => {
                        if (!interactive || piece.color !== turn) return;
                        setDragFrom(sq);
                        setSelectedSq(sq);
                        e.dataTransfer.setData("text/plain", sq);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => setDragFrom(null)}
                      className="relative z-10 w-[86%] h-[86%] flex items-center justify-center transition-transform duration-100 active:scale-95"
                    >
                      <ChessPieceSvg color={piece.color} type={piece.type} />
                    </span>
                  )}

                  {/* Legal move indicator */}
                  {isLegalTarget && !isCaptureTarget && (
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: "var(--board-dot)" }}
                      className="absolute z-20 w-[28%] h-[28%] rounded-full pointer-events-none"
                    />
                  )}
                  {isLegalTarget && isCaptureTarget && (
                    <span
                      aria-hidden="true"
                      style={{ borderColor: "var(--board-dot)" }}
                      className="absolute inset-[6%] z-20 rounded-full border-[5px] pointer-events-none"
                    />
                  )}

                  {/* Chess.com-style move quality badge on destination square */}
                  {badgeHere && (
                    <span
                      aria-label={CLASSIFICATION_META[badgeHere.classification].label}
                      title={CLASSIFICATION_META[badgeHere.classification].label}
                      style={{ backgroundColor: CLASSIFICATION_META[badgeHere.classification].badgeBg }}
                      className="absolute -top-0.5 -right-0.5 z-30 min-w-[20px] h-[20px] px-1 rounded-full text-white font-mono text-[10px] font-bold flex items-center justify-center shadow-md ring-2 ring-[var(--surface-card)] pointer-events-none"
                    >
                      {CLASSIFICATION_META[badgeHere.classification].symbol}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* SVG Arrow Overlay (Principal Variation & Stockfish Best Move) */}
        {arrows.length > 0 && (
          <svg
            viewBox="0 0 800 800"
            className="absolute inset-0 w-full h-full pointer-events-none z-20"
            aria-hidden="true"
          >
            {arrows.map((arrow, idx) => {
              const start = squareToGridCoords(arrow.from, orientation);
              const end = squareToGridCoords(arrow.to, orientation);
              const dx = end.x - start.x;
              const dy = end.y - start.y;
              const len = Math.hypot(dx, dy);
              if (len < 1) return null;

              const ux = dx / len;
              const uy = dy / len;
              // Pull back slightly from start and leave room for arrowhead at end.
              const sx = start.x + ux * 16;
              const sy = start.y + uy * 16;
              const ex = end.x - ux * 24;
              const ey = end.y - uy * 24;

              // Arrowhead triangle
              const headLen = 26;
              const headWidth = 17;
              const tipX = end.x - ux * 4;
              const tipY = end.y - uy * 4;
              const baseX = tipX - ux * headLen;
              const baseY = tipY - uy * headLen;
              const perpX = -uy * headWidth;
              const perpY = ux * headWidth;

              return (
                <g key={`${arrow.from}-${arrow.to}-${idx}`} opacity={arrow.opacity ?? 0.78}>
                  <line
                    x1={sx}
                    y1={sy}
                    x2={ex}
                    y2={ey}
                    stroke={arrow.color}
                    strokeWidth="12"
                    strokeLinecap="round"
                  />
                  <polygon
                    points={`${tipX},${tipY} ${baseX + perpX},${baseY + perpY} ${baseX - perpX},${baseY - perpY}`}
                    fill={arrow.color}
                  />
                </g>
              );
            })}
          </svg>
        )}

        {/* Accessible Native <dialog> for Pawn Promotion */}
        <dialog
          ref={promoDialogRef}
          onCancel={() => setPendingPromo(null)}
          aria-labelledby="promo-title"
          className="m-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-primary)] p-4 shadow-xl"
        >
          <h2 id="promo-title" className="text-sm font-semibold mb-3 text-center">
            Promote Pawn
          </h2>
          {pendingPromo && (
            <div className="flex gap-2">
              {(["q", "r", "b", "n"] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => {
                    onMove(pendingPromo.from, pendingPromo.to, pt);
                    setPendingPromo(null);
                    setSelectedSq(null);
                  }}
                  aria-label={`Promote to ${pieceName(pt)}`}
                  className="w-14 h-14 p-1.5 rounded-md border border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-colors"
                >
                  <ChessPieceSvg color={pendingPromo.color} type={pt} />
                </button>
              ))}
            </div>
          )}
        </dialog>
      </div>
    </div>
  );
}

function pieceName(pt: string): string {
  switch (pt) {
    case "p":
      return "Pawn";
    case "n":
      return "Knight";
    case "b":
      return "Bishop";
    case "r":
      return "Rook";
    case "q":
      return "Queen";
    case "k":
      return "King";
    default:
      return "Piece";
  }
}
