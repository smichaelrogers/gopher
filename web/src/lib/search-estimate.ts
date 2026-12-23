import { Chess } from "chess.js";

export interface SearchTimeEstimate {
  seconds: number;
  label: string;
  phaseLabel: string;
  legalMoves: number;
  estimatedBEff: number;
  severity: "instant" | "fast" | "moderate" | "slow" | "extreme";
}

const PHASE_WEIGHTS: Record<string, number> = {
  n: 1,
  b: 1,
  r: 2,
  q: 4,
};

/**
 * Estimates wall-clock search time for Gopher WASM at a given depth, thread
 * count, and board state. Factors in:
 *  - Remaining material phase (middlegame quiescence load vs sparse endgames)
 *  - Legal move count (immediate branching factor; 1 legal move exits at d=2)
 *  - Web Worker root-split thread scaling (sub-linear due to root split overhead)
 *  - Optional observed single-worker NPS calibrated from recent searches
 */
export function estimateGopherSearchTime(params: {
  depth: number;
  threads: number;
  fen: string;
  observedSingleThreadNps?: number;
}): SearchTimeEstimate {
  const { depth, threads, fen, observedSingleThreadNps } = params;

  let legalMoves = 20;
  let phase = 24;
  let isGameOver = false;

  try {
    const chess = new Chess(fen);
    isGameOver = chess.isGameOver();
    legalMoves = isGameOver ? 0 : chess.moves().length;

    phase = 0;
    const placement = fen.split(" ")[0];
    for (const ch of placement) {
      const w = PHASE_WEIGHTS[ch.toLowerCase()];
      if (w) phase += w;
    }
    phase = Math.min(24, phase);
  } catch {
    // Keep defaults if FEN is invalid.
  }

  const phaseRatio = phase / 24;
  let phaseLabel = "Middlegame";
  if (phase >= 22) phaseLabel = "Opening";
  else if (phase >= 14) phaseLabel = "Middlegame";
  else if (phase >= 7) phaseLabel = "Late Middlegame";
  else if (phase >= 1) phaseLabel = "Endgame";
  else phaseLabel = "Pawn Endgame";

  if (isGameOver || legalMoves === 0) {
    return {
      seconds: 0,
      label: "0 ms",
      phaseLabel,
      legalMoves: 0,
      estimatedBEff: 1,
      severity: "instant",
    };
  }

  // Gopher exits early at depth 2 when there is only a single forced legal move.
  if (legalMoves === 1) {
    return {
      seconds: 0.005,
      label: "< 10 ms (forced)",
      phaseLabel,
      legalMoves: 1,
      estimatedBEff: 1,
      severity: "instant",
    };
  }

  // Estimate effective branching factor with NMP + LMR + PVS + RFP.
  const mobilityFactor = Math.max(0.45, Math.min(1.4, legalMoves / 28));
  const estimatedBEff =
    phase === 0
      ? 1.55 + 0.25 * mobilityFactor
      : 1.5 + 0.42 * phaseRatio + 0.22 * mobilityFactor;

  // Calibrate single-worker Go WASM throughput (typical browser ~150k–260k NPS).
  const singleNps = observedSingleThreadNps
    ? Math.max(70_000, Math.min(650_000, observedSingleThreadNps))
    : 185_000;

  // Root-split Web Worker parallelism scales sub-linearly and caps at legalMoves.
  const usableThreads = depth <= 3 ? 1 : Math.min(Math.max(1, threads), legalMoves);
  const parallelSpeedup = 1 + (usableThreads - 1) * 0.58;
  const effectiveNps = singleNps * parallelSpeedup;

  // Anchor node count at depth 5 (startpos ≈ 11k–13k nodes in Gopher WASM).
  const baseD5Nodes = 12_500 * (0.5 + 0.5 * phaseRatio) * (0.58 + 0.42 * mobilityFactor);
  const estNodes = Math.max(20, baseD5Nodes * Math.pow(estimatedBEff, depth - 5));
  const seconds = estNodes / effectiveNps;

  let severity: SearchTimeEstimate["severity"];
  if (seconds < 0.25) severity = "instant";
  else if (seconds < 3) severity = "fast";
  else if (seconds < 30) severity = "moderate";
  else if (seconds < 300) severity = "slow";
  else severity = "extreme";

  return {
    seconds,
    label: formatEstimatedDuration(seconds),
    phaseLabel,
    legalMoves,
    estimatedBEff,
    severity,
  };
}

export function formatEstimatedDuration(seconds: number): string {
  if (seconds < 0.01) return "< 10 ms";
  if (seconds < 1) return `~${Math.round(seconds * 1000)} ms`;
  if (seconds < 10) return `~${seconds.toFixed(1)} s`;
  if (seconds < 60) return `~${Math.round(seconds)} s`;

  const minutes = seconds / 60;
  if (minutes < 10) return `~${minutes.toFixed(1)} min`;
  if (minutes < 60) return `~${Math.round(minutes)} min`;

  const hours = minutes / 60;
  if (hours < 24) return `~${hours < 10 ? hours.toFixed(1) : Math.round(hours)} hr`;

  const days = hours / 24;
  if (days < 365) return `~${days < 10 ? days.toFixed(1) : Math.round(days)} days`;

  const years = days / 365;
  if (years < 100) return `~${years.toFixed(1)} yr`;
  return "> 100 yr";
}
