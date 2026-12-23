import { Chess } from "chess.js";
import type { MoveClassification, MoveEvaluation, PositionAnalysis, Side } from "./types";

export interface ClassificationMeta {
  label: string;
  symbol: string;
  color: string;
  bgClass: string;
  textClass: string;
  badgeBg: string;
  description: string;
}

export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta> = {
  brilliant: {
    label: "Brilliant",
    symbol: "!!",
    color: "#1baca6",
    bgClass: "bg-teal-500/15 border-teal-500/40",
    textClass: "text-teal-600 dark:text-teal-400",
    badgeBg: "#1baca6",
    description: "A strong tactical sacrifice that maintains or seizes a decisive advantage.",
  },
  great: {
    label: "Great",
    symbol: "!",
    color: "#4a8fe7",
    bgClass: "bg-sky-500/15 border-sky-500/40",
    textClass: "text-sky-600 dark:text-sky-400",
    badgeBg: "#4a8fe7",
    description: "The only strong move in a critical position where alternatives drop sharply.",
  },
  best: {
    label: "Best",
    symbol: "★",
    color: "#6b9e47",
    bgClass: "bg-emerald-500/15 border-emerald-500/40",
    textClass: "text-emerald-700 dark:text-emerald-400",
    badgeBg: "#6b9e47",
    description: "Matches Stockfish's top engine recommendation.",
  },
  excellent: {
    label: "Excellent",
    symbol: "✓",
    color: "#81b64c",
    bgClass: "bg-lime-500/15 border-lime-500/40",
    textClass: "text-lime-700 dark:text-lime-400",
    badgeBg: "#81b64c",
    description: "Nearly as strong as the engine's top choice (<2.5% expected points lost).",
  },
  good: {
    label: "Good",
    symbol: "○",
    color: "#7c9473",
    bgClass: "bg-stone-500/10 border-stone-500/30",
    textClass: "text-stone-600 dark:text-stone-400",
    badgeBg: "#7c9473",
    description: "A solid move that keeps the position within 5.5% of best play.",
  },
  inaccuracy: {
    label: "Inaccuracy",
    symbol: "?!",
    color: "#d9a520",
    bgClass: "bg-amber-500/15 border-amber-500/40",
    textClass: "text-amber-700 dark:text-amber-400",
    badgeBg: "#e0a82e",
    description: "A slight slip that concedes 5.5%–10.5% expected winning chances.",
  },
  mistake: {
    label: "Mistake",
    symbol: "?",
    color: "#e68126",
    bgClass: "bg-orange-500/15 border-orange-500/40",
    textClass: "text-orange-700 dark:text-orange-400",
    badgeBg: "#e68126",
    description: "A significant error giving away 10.5%–20% winning chances.",
  },
  blunder: {
    label: "Blunder",
    symbol: "??",
    color: "#ca3431",
    bgClass: "bg-red-500/15 border-red-500/40",
    textClass: "text-red-700 dark:text-red-400",
    badgeBg: "#ca3431",
    description: "A severe error losing >20% winning chances or allowing forced mate.",
  },
};

/**
 * Converts a centipawn evaluation (White's perspective) into White's Expected
 * Win Percentage [0, 100] using the Lichess / Chess.com logistic model.
 */
export function cpToWhiteWinPct(cp: number, isMate = false, mateWhite?: number): number {
  if (isMate && mateWhite !== undefined) {
    if (mateWhite > 0) return 100;
    if (mateWhite < 0) return 0;
  }
  const clamped = Math.max(-2000, Math.min(2000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/**
 * Converts Expected Win% loss into a single-move accuracy score [0, 100].
 */
export function winLossToAccuracy(winPctLoss: number): number {
  const loss = Math.max(0, winPctLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function countMaterial(fen: string, color: Side): number {
  const boardPart = fen.split(" ")[0];
  let total = 0;
  for (const ch of boardPart) {
    if (color === "w" && ch >= "A" && ch <= "Z") {
      total += PIECE_VALUES[ch.toLowerCase()] ?? 0;
    } else if (color === "b" && ch >= "a" && ch <= "z") {
      total += PIECE_VALUES[ch] ?? 0;
    }
  }
  return total;
}

/**
 * Heuristic check for whether a played move leaves a piece offered as a tactical
 * sacrifice (e.g., moving a valuable piece onto a square attacked by a cheaper
 * opponent piece or where Stockfish's best reply captures material).
 */
function looksLikeSacrifice(
  fenBefore: string,
  fenAfter: string,
  mover: Side,
  stockfishReplyUci: string | undefined
): boolean {
  if (!stockfishReplyUci || stockfishReplyUci.length < 4) return false;
  try {
    const chessAfter = new Chess(fenAfter);
    const from = stockfishReplyUci.slice(0, 2);
    const to = stockfishReplyUci.slice(2, 4);
    const promo = stockfishReplyUci.slice(4, 5) || undefined;
    const reply = chessAfter.move({ from, to, promotion: promo });
    if (!reply || !reply.captured) return false;

    // Compare mover's material after opponent's best capture reply vs before.
    const matBefore = countMaterial(fenBefore, mover) - countMaterial(fenBefore, mover === "w" ? "b" : "w");
    const matAfterReply =
      countMaterial(chessAfter.fen(), mover) -
      countMaterial(chessAfter.fen(), mover === "w" ? "b" : "w");

    // Mover is down >= 2 points of material after the best reply (real sacrifice).
    return matAfterReply <= matBefore - 2;
  } catch {
    return false;
  }
}

function uciToSan(fen: string, uci: string): string | undefined {
  if (!uci || uci.length < 4) return undefined;
  try {
    const c = new Chess(fen);
    const m = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.slice(4, 5) || undefined,
    });
    return m?.san;
  } catch {
    return undefined;
  }
}

/**
 * Classifies a move in Chess.com style using Stockfish evaluations immediately
 * before and after the move.
 */
export function classifyMove(params: {
  mover: Side;
  playedUci: string;
  fenBefore: string;
  fenAfter: string;
  analysisBefore: PositionAnalysis;
  analysisAfter: PositionAnalysis;
}): MoveEvaluation {
  const { mover, playedUci, fenBefore, fenAfter, analysisBefore, analysisAfter } = params;

  const whiteBefore = cpToWhiteWinPct(
    analysisBefore.best.scoreWhiteCp,
    analysisBefore.best.isMate,
    analysisBefore.best.mateWhiteIn
  );
  const whiteAfter = cpToWhiteWinPct(
    analysisAfter.best.scoreWhiteCp,
    analysisAfter.best.isMate,
    analysisAfter.best.mateWhiteIn
  );

  const winPctBefore = mover === "w" ? whiteBefore : 100 - whiteBefore;
  const winPctAfter = mover === "w" ? whiteAfter : 100 - whiteAfter;
  const winPctLoss = Math.max(0, winPctBefore - winPctAfter);

  const bestMoveUci = analysisBefore.best.bestMove;
  const isEngineTopMove = playedUci.toLowerCase() === bestMoveUci.toLowerCase();

  // Compute gap to second-best move (MultiPV 2) to detect "Great" / "Brilliant" moves.
  let secondMoveGap = 0;
  if (analysisBefore.second) {
    const whiteSecond = cpToWhiteWinPct(
      analysisBefore.second.scoreWhiteCp,
      analysisBefore.second.isMate,
      analysisBefore.second.mateWhiteIn
    );
    const moverSecond = mover === "w" ? whiteSecond : 100 - whiteSecond;
    secondMoveGap = Math.max(0, winPctBefore - moverSecond);
  }

  let classification: MoveClassification;

  // Check if mover blundered directly into a forced checkmate against them.
  const blunderedIntoMate =
    analysisAfter.best.isMate &&
    analysisAfter.best.mateWhiteIn !== undefined &&
    ((mover === "w" && analysisAfter.best.mateWhiteIn < 0) ||
      (mover === "b" && analysisAfter.best.mateWhiteIn > 0)) &&
    !(
      analysisBefore.best.isMate &&
      analysisBefore.best.mateWhiteIn !== undefined &&
      ((mover === "w" && analysisBefore.best.mateWhiteIn < 0) ||
        (mover === "b" && analysisBefore.best.mateWhiteIn > 0))
    );

  if (blunderedIntoMate || winPctLoss > 20) {
    classification = "blunder";
  } else if (winPctLoss > 10.5) {
    classification = "mistake";
  } else if (winPctLoss > 5.5) {
    classification = "inaccuracy";
  } else if (isEngineTopMove || winPctLoss <= 0.5) {
    const isSac = looksLikeSacrifice(fenBefore, fenAfter, mover, analysisAfter.best.bestMove);
    if (isSac && winPctAfter >= 55 && (secondMoveGap >= 8 || isEngineTopMove)) {
      classification = "brilliant";
    } else if (isEngineTopMove && secondMoveGap >= 12 && winPctAfter >= 40) {
      classification = "great";
    } else {
      classification = "best";
    }
  } else if (winPctLoss <= 2.5) {
    classification = "excellent";
  } else {
    classification = "good";
  }

  return {
    classification,
    winPctBefore,
    winPctAfter,
    winPctLoss,
    evalAfterWhiteCp: analysisAfter.best.scoreWhiteCp,
    evalAfterIsMate: analysisAfter.best.isMate,
    evalAfterMateWhite: analysisAfter.best.mateWhiteIn,
    bestMoveUci,
    bestMoveSan: uciToSan(fenBefore, bestMoveUci),
    accuracy: winLossToAccuracy(winPctLoss),
  };
}

/**
 * Formats a White-normalized score into compact chess notation ("+1.4", "-0.3", "M3").
 */
export function formatEvalScore(cp: number, isMate?: boolean, mateWhite?: number): string {
  if (isMate && mateWhite !== undefined && mateWhite !== 0) {
    const prefix = mateWhite > 0 ? "+" : "-";
    return `${prefix}M${Math.abs(mateWhite)}`;
  }
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}
