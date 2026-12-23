export type Side = "w" | "b";

export type GameMode = "human-vs-gopher" | "gopher-vs-gopher" | "gopher-vs-stockfish";

export interface DepthStats {
  depth: number;
  sel_depth: number;
  score_cp: number;
  is_mate: boolean;
  mate_in?: number;
  nodes: number;
  delta_nodes: number;
  elapsed_ms: number;
  nps: number;
  pv: string[];
  best_move: string;
  pv_changed: boolean;
}

export interface TTStats {
  probes: number;
  hits: number;
  exact_hits: number;
  lower_hits: number;
  upper_hits: number;
  stores: number;
  overwrites: number;
  hashfull_permille: number;
  hit_rate_pct: number;
}

export interface CutoffStats {
  beta_cutoffs: number;
  first_move_cutoffs: number;
  first_move_rate_pct: number;
  killer_cutoffs: number;
  stand_pat_cutoffs: number;
  null_move_cutoffs: number;
  futility_cutoffs: number;
  lmr_reductions: number;
  lmr_researches: number;
  aspiration_researches: number;
}

export interface SearchStats {
  total_nodes: number;
  search_nodes: number;
  q_nodes: number;
  q_node_pct: number;
  duration_ms: number;
  nps: number;
  max_depth: number;
  sel_depth: number;
  effective_branching_factor: number;
  threads: number;
  worker_nodes: number[];
  nodes_per_ply: number[];
  q_nodes_per_ply: number[];
  depth_history: DepthStats[];
  tt: TTStats;
  cutoffs: CutoffStats;
}

export interface SearchResult {
  best_move: string;
  score_cp: number;
  is_mate: boolean;
  mate_in?: number;
  pv: string[];
  stats: SearchStats;
  /** Indicates which parallel strategy ran (single WASM worker vs multi-worker root split). */
  parallel_mode?: "single-worker" | "multi-worker-root-split";
}

export interface StockfishLine {
  multipv: number;
  depth: number;
  scoreWhiteCp: number; // Always normalized to White's perspective (+ = White better)
  isMate: boolean;
  mateWhiteIn?: number; // Positive = White mates in N, Negative = Black mates in N
  pv: string[];
  bestMove: string;
  nodes: number;
  nps: number;
}

export interface PositionAnalysis {
  fen: string;
  depth: number;
  /** Top line (MultiPV 1), normalized to White's perspective. */
  best: StockfishLine;
  /** Second-best line (MultiPV 2) if available, used to detect Great / Brilliant moves. */
  second?: StockfishLine;
}

export type MoveClassification =
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder";

export interface MoveEvaluation {
  classification: MoveClassification;
  winPctBefore: number; // Mover's win% before the move
  winPctAfter: number; // Mover's win% after the move
  winPctLoss: number; // Positive means mover lost winning chances
  evalAfterWhiteCp: number;
  evalAfterIsMate: boolean;
  evalAfterMateWhite?: number;
  bestMoveUci: string;
  bestMoveSan?: string;
  accuracy: number; // 0..100
}

export interface MoveRecord {
  ply: number; // 1-based ply index (1 = White's 1st move, 2 = Black's 1st move)
  moveNumber: number;
  color: Side;
  uci: string;
  san: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  playedBy: "human" | "gopher" | "stockfish";
  /** Gopher telemetry captured if Gopher played this move. */
  gopherResult?: SearchResult;
  /** Stockfish match telemetry if Stockfish played this move. */
  stockfishInfo?: StockfishLine;
  /** Background Stockfish quality analysis (populated asynchronously). */
  evaluation?: MoveEvaluation;
}

export interface BoardArrow {
  from: string;
  to: string;
  color: string;
  opacity?: number;
  label?: string;
}

export interface EngineSettings {
  mode: GameMode;
  humanSide: Side;
  // Gopher controls
  gopherDepth: number; // 1..24
  gopherBlackDepth: number; // Used in Gopher vs Gopher mode (1..24)
  gopherThreads: number; // 1..maxHardwareConcurrency
  // Stockfish opponent controls
  stockfishElo: number; // 1320..3190 (3200 = Full Strength)
  stockfishDepth: number; // 4..18
  stockfishMoveTimeMs: number;
  stockfishThreads: number; // 1..maxHardwareConcurrency (active when crossOriginIsolated)
  // Analysis & UI
  analysisDepth: number; // Background Stockfish move classifier depth (8..16)
  autoAnalyze: boolean;
  showPvArrows: boolean;
  showBestMoveArrow: boolean;
}
