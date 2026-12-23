"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Moon, Sun, Terminal } from "lucide-react";
import { BoardPanel } from "./BoardPanel";
import { ControlBar } from "./ControlBar";
import { MatchHistory } from "./MatchHistory";
import { SearchTelemetry } from "./SearchTelemetry";
import { GopherWasmPool } from "@/lib/gopher-client";
import { StockfishWasmClient } from "@/lib/stockfish-client";
import { classifyMove } from "@/lib/move-quality";
import type {
  BoardArrow,
  DepthStats,
  EngineSettings,
  MoveRecord,
  PositionAnalysis,
  SearchResult,
  Side,
  StockfishLine,
} from "@/lib/types";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const DEFAULT_SETTINGS: EngineSettings = {
  mode: "human-vs-gopher",
  humanSide: "w",
  gopherDepth: 5,
  gopherBlackDepth: 4,
  gopherThreads: 1,
  stockfishElo: 1400,
  stockfishDepth: 10,
  stockfishMoveTimeMs: 300,
  stockfishThreads: 1,
  analysisDepth: 11,
  autoAnalyze: true,
  showPvArrows: true,
  showBestMoveArrow: true,
};

function getGameOverText(chess: Chess): string | null {
  if (chess.isCheckmate()) {
    return chess.turn() === "w" ? "Checkmate — Black wins (0–1)" : "Checkmate — White wins (1–0)";
  }
  if (chess.isStalemate()) return "Draw — Stalemate (½–½)";
  if (chess.isThreefoldRepetition()) return "Draw — Threefold repetition (½–½)";
  if (chess.isInsufficientMaterial()) return "Draw — Insufficient material (½–½)";
  if (chess.isDraw()) return "Draw — 50-move rule (½–½)";
  return null;
}

export function ChessStudio() {
  const [settings, setSettings] = useState<EngineSettings>(DEFAULT_SETTINGS);
  const [orientation, setOrientation] = useState<Side>("w");
  const [history, setHistory] = useState<MoveRecord[]>([]);
  const [viewPly, setViewPly] = useState<number | null>(null);

  const [isSearching, setIsSearching] = useState(false);
  const [searchingLabel, setSearchingLabel] = useState<string>("");
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [liveDepths, setLiveDepths] = useState<DepthStats[]>([]);
  const [latestGopherResult, setLatestGopherResult] = useState<SearchResult | null>(null);
  const [hoveredPv, setHoveredPv] = useState<string[] | null>(null);
  const [analyzingCount, setAnalyzingCount] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [engineError, setEngineError] = useState<string | null>(null);

  const [maxHardwareThreads, setMaxHardwareThreads] = useState(4);
  const [stockfishMultiThreaded, setStockfishMultiThreaded] = useState(false);
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [systemDark, setSystemDark] = useState(false);

  // Track OS color scheme changes so the toggle button always reflects the active theme.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const isDarkActive = theme === "dark" || (theme === "system" && systemDark);

  // Mutable refs for Web Worker pools & cancellation guards.
  const gopherRef = useRef<GopherWasmPool | null>(null);
  const sfOpponentRef = useRef<StockfishWasmClient | null>(null);
  const sfAnalyzerRef = useRef<StockfishWasmClient | null>(null);
  const analysisCacheRef = useRef<Map<string, PositionAnalysis>>(new Map());
  const sessionIdRef = useRef(0);
  const searchingRef = useRef(false);
  const historyRef = useRef<MoveRecord[]>([]);
  const settingsRef = useRef<EngineSettings>(settings);

  historyRef.current = history;
  settingsRef.current = settings;

  // Detect browser hardwareConcurrency & Cross-Origin Isolation once on mount.
  useEffect(() => {
    const cores = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 16));
    setMaxHardwareThreads(cores);
    const defaultThreads = Math.min(2, cores);
    setSettings((prev) => ({ ...prev, gopherThreads: defaultThreads }));

    const isolated =
      typeof window !== "undefined" &&
      window.crossOriginIsolated &&
      typeof SharedArrayBuffer !== "undefined";
    setStockfishMultiThreaded(isolated);

    const gopher = new GopherWasmPool();
    const sfOpp = new StockfishWasmClient();
    const sfAna = new StockfishWasmClient();

    gopherRef.current = gopher;
    sfOpponentRef.current = sfOpp;
    sfAnalyzerRef.current = sfAna;

    // Pre-warm Gopher WASM Worker 0 and background Stockfish analyzer.
    gopher.ensureWorkers(defaultThreads).catch((err) => {
      setEngineError(`Failed to initialize Gopher WASM: ${err instanceof Error ? err.message : String(err)}`);
    });
    sfAna.init(1).catch(() => {
      // Non-fatal: analyzer will retry on first move.
    });

    return () => {
      sessionIdRef.current++;
      gopher.dispose();
      sfOpp.dispose();
      sfAna.dispose();
    };
  }, []);

  // Apply manual theme attribute to <html> when toggled.
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") {
      root.removeAttribute("data-theme");
    } else {
      root.setAttribute("data-theme", theme);
    }
  }, [theme]);

  const liveFen = history.length > 0 ? history[history.length - 1].fenAfter : START_FEN;
  const liveChess = useMemo(() => new Chess(liveFen), [liveFen]);
  const gameOverText = useMemo(() => getGameOverText(liveChess), [liveChess]);
  const isGameOver = gameOverText !== null;

  const currentPly = viewPly === null ? history.length : Math.min(viewPly, history.length);
  const isViewingHistory = currentPly < history.length;
  const displayedFen = currentPly === 0 ? START_FEN : history[currentPly - 1].fenAfter;
  const displayedRecord = currentPly > 0 ? history[currentPly - 1] : null;

  // Background Stockfish evaluation & Chess.com-style move classification.
  const enqueueMoveAnalysis = useCallback((record: MoveRecord, sessionId: number) => {
    const analyzer = sfAnalyzerRef.current;
    if (!analyzer || !settingsRef.current.autoAnalyze) return;

    const depth = settingsRef.current.analysisDepth;
    setAnalyzingCount((c) => c + 1);

    const getAnalysis = async (fen: string): Promise<PositionAnalysis> => {
      const cacheKey = `${depth}:${fen}`;
      const cached = analysisCacheRef.current.get(cacheKey);
      if (cached) return cached;
      const res = await analyzer.analyzePosition(fen, depth);
      analysisCacheRef.current.set(cacheKey, res);
      return res;
    };

    (async () => {
      try {
        const before = await getAnalysis(record.fenBefore);
        if (sessionIdRef.current !== sessionId) return;

        // If the move resulted in checkmate or stalemate, synthesize terminal eval.
        const afterChess = new Chess(record.fenAfter);
        let after: PositionAnalysis;
        if (afterChess.isCheckmate()) {
          const whiteWon = afterChess.turn() === "b";
          after = {
            fen: record.fenAfter,
            depth,
            best: {
              multipv: 1,
              depth,
              scoreWhiteCp: whiteWon ? 10000 : -10000,
              isMate: true,
              mateWhiteIn: whiteWon ? 1 : -1,
              pv: [],
              bestMove: "",
              nodes: 0,
              nps: 0,
            },
          };
        } else if (afterChess.isDraw()) {
          after = {
            fen: record.fenAfter,
            depth,
            best: {
              multipv: 1,
              depth,
              scoreWhiteCp: 0,
              isMate: false,
              pv: [],
              bestMove: "",
              nodes: 0,
              nps: 0,
            },
          };
        } else {
          after = await getAnalysis(record.fenAfter);
        }

        if (sessionIdRef.current !== sessionId) return;

        const evaluation = classifyMove({
          mover: record.color,
          playedUci: record.uci,
          fenBefore: record.fenBefore,
          fenAfter: record.fenAfter,
          analysisBefore: before,
          analysisAfter: after,
        });

        setHistory((prev) =>
          prev.map((m) => (m.ply === record.ply ? { ...m, evaluation } : m))
        );
      } catch {
        // Ignore cancelled analysis
      } finally {
        setAnalyzingCount((c) => Math.max(0, c - 1));
      }
    })();
  }, []);

  const commitMove = useCallback(
    (
      from: string,
      to: string,
      promotion: string | undefined,
      playedBy: "human" | "gopher" | "stockfish",
      extras?: { gopherResult?: SearchResult; stockfishInfo?: StockfishLine }
    ): boolean => {
      const currentHistory = historyRef.current;
      const fenBefore =
        currentHistory.length > 0 ? currentHistory[currentHistory.length - 1].fenAfter : START_FEN;

      const chess = new Chess(fenBefore);
      let moveObj;
      try {
        moveObj = chess.move({ from, to, promotion });
      } catch {
        return false;
      }
      if (!moveObj) return false;

      const uci = `${moveObj.from}${moveObj.to}${moveObj.promotion ?? ""}`;
      const ply = currentHistory.length + 1;
      const moveNumber = Math.ceil(ply / 2);

      const record: MoveRecord = {
        ply,
        moveNumber,
        color: moveObj.color as Side,
        uci,
        san: moveObj.san,
        from: moveObj.from,
        to: moveObj.to,
        fenBefore,
        fenAfter: chess.fen(),
        playedBy,
        gopherResult: extras?.gopherResult,
        stockfishInfo: extras?.stockfishInfo,
      };

      const sid = sessionIdRef.current;
      setHistory((prev) => [...prev, record]);
      setViewPly(null);
      setAnnouncement(`${moveObj.color === "w" ? "White" : "Black"} played ${moveObj.san}`);

      if (extras?.gopherResult) {
        setLatestGopherResult(extras.gopherResult);
      }

      enqueueMoveAnalysis(record, sid);
      return true;
    },
    [enqueueMoveAnalysis]
  );

  // Trigger a single engine move for whichever side is currently to move.
  const runEngineTurn = useCallback(async () => {
    if (searchingRef.current) return;
    const currentHistory = historyRef.current;
    const fen =
      currentHistory.length > 0 ? currentHistory[currentHistory.length - 1].fenAfter : START_FEN;
    const chess = new Chess(fen);
    if (chess.isGameOver()) {
      setIsAutoPlaying(false);
      return;
    }

    const s = settingsRef.current;
    const sideToMove = chess.turn() as Side;
    const sid = sessionIdRef.current;

    // Determine which engine plays this turn.
    let actor: "gopher" | "stockfish" | null = null;
    if (s.mode === "human-vs-gopher" && sideToMove !== s.humanSide) {
      actor = "gopher";
    } else if (s.mode === "gopher-vs-gopher") {
      actor = "gopher";
    } else if (s.mode === "gopher-vs-stockfish") {
      actor = sideToMove === "w" ? "gopher" : "stockfish";
    }
    if (!actor) return;

    searchingRef.current = true;
    setIsSearching(true);
    setLiveDepths([]);
    setEngineError(null);

    try {
      if (actor === "gopher") {
        const pool = gopherRef.current;
        if (!pool) return;
        const depth =
          s.mode === "gopher-vs-gopher" && sideToMove === "b"
            ? s.gopherBlackDepth
            : s.gopherDepth;

        setSearchingLabel(`Gopher (${sideToMove === "w" ? "White" : "Black"}) depth ${depth}`);

        // Pass full UCI move history from startpos so Gopher tracks 3-fold repetitions accurately!
        const moveHistoryUci = currentHistory.map((m) => m.uci);
        const res = await pool.search({
          fen: "",
          moves: moveHistoryUci,
          maxDepth: depth,
          threads: s.gopherThreads,
          onDepth: (ds) => {
            if (sessionIdRef.current !== sid) return;
            setLiveDepths((prev) => [...prev, ds]);
          },
        });

        if (sessionIdRef.current !== sid) return;

        if (res.best_move && res.best_move.length >= 4) {
          commitMove(
            res.best_move.slice(0, 2),
            res.best_move.slice(2, 4),
            res.best_move.slice(4, 5) || undefined,
            "gopher",
            { gopherResult: res }
          );
        }
      } else {
        const sf = sfOpponentRef.current;
        if (!sf) return;
        setSearchingLabel(
          `Stockfish 19 (${s.stockfishElo >= 3200 ? "Max" : `${s.stockfishElo} Elo`})`
        );

        const { bestMove, info } = await sf.searchMove({
          fen,
          elo: s.stockfishElo,
          moveTimeMs: s.stockfishMoveTimeMs,
          threads: s.stockfishThreads,
        });

        if (sessionIdRef.current !== sid) return;

        if (bestMove && bestMove.length >= 4) {
          commitMove(
            bestMove.slice(0, 2),
            bestMove.slice(2, 4),
            bestMove.slice(4, 5) || undefined,
            "stockfish",
            { stockfishInfo: info }
          );
        }
      }
    } catch (err) {
      if (sessionIdRef.current === sid) {
        setEngineError(err instanceof Error ? err.message : String(err));
        setIsAutoPlaying(false);
      }
    } finally {
      if (sessionIdRef.current === sid) {
        searchingRef.current = false;
        setIsSearching(false);
        setSearchingLabel("");
      }
    }
  }, [commitMove]);

  // Automatically trigger Gopher's reply in Play vs Gopher, or next move in Auto-Play mode.
  useEffect(() => {
    if (isGameOver || isSearching) return;

    if (settings.mode === "human-vs-gopher") {
      if (liveChess.turn() !== settings.humanSide) {
        const timer = setTimeout(() => {
          void runEngineTurn();
        }, 120);
        return () => clearTimeout(timer);
      }
    } else if (isAutoPlaying) {
      const timer = setTimeout(() => {
        void runEngineTurn();
      }, 280);
      return () => clearTimeout(timer);
    }
  }, [
    history.length,
    isGameOver,
    isSearching,
    isAutoPlaying,
    settings.mode,
    settings.humanSide,
    liveChess,
    runEngineTurn,
  ]);

  // Keyboard shortcuts for match traversal (←, →, Home, End) and Flip (F).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIsAutoPlaying(false);
        setViewPly((p) => Math.max(0, (p ?? historyRef.current.length) - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setViewPly((p) => {
          const next = (p ?? historyRef.current.length) + 1;
          return next >= historyRef.current.length ? null : next;
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        setIsAutoPlaying(false);
        setViewPly(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setViewPly(null);
      } else if (e.key === "f" || e.key === "F") {
        setOrientation((o) => (o === "w" ? "b" : "w"));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const stopActiveSearch = useCallback(() => {
    sessionIdRef.current++;
    searchingRef.current = false;
    setIsSearching(false);
    setIsAutoPlaying(false);
    setSearchingLabel("");
    gopherRef.current?.stop();
    sfOpponentRef.current?.stop();
  }, []);

  const handleNewGame = useCallback(() => {
    stopActiveSearch();
    historyRef.current = [];
    setHistory([]);
    setViewPly(null);
    setLiveDepths([]);
    setLatestGopherResult(null);
    setEngineError(null);
    setAnalyzingCount(0);
    void gopherRef.current?.reset();
  }, [stopActiveSearch]);

  const handleUndo = useCallback(() => {
    if (history.length === 0 || isSearching) return;
    sessionIdRef.current++;
    setIsAutoPlaying(false);
    // In Play vs Gopher, step back to the human's turn (usually 2 plies).
    const removeCount =
      settings.mode === "human-vs-gopher" && history.length >= 2 && liveChess.turn() === settings.humanSide
        ? 2
        : 1;
    const nextHistory = history.slice(0, Math.max(0, history.length - removeCount));
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setViewPly(null);
  }, [history, isSearching, settings.mode, settings.humanSide, liveChess]);

  const handleSettingsChange = useCallback(
    (patch: Partial<EngineSettings>) => {
      // Stop running matches if switching mode or playing side.
      if (patch.mode && patch.mode !== settingsRef.current.mode) {
        stopActiveSearch();
        if (patch.mode === "gopher-vs-stockfish") {
          setOrientation("w");
        }
      }
      if (patch.humanSide && patch.humanSide !== settingsRef.current.humanSide) {
        setOrientation(patch.humanSide);
      }
      setSettings((prev) => ({ ...prev, ...patch }));
    },
    [stopActiveSearch]
  );

  const handleHumanMove = useCallback(
    (from: string, to: string, promotion?: string) => {
      if (isViewingHistory || isSearching || isGameOver) return false;
      if (settings.mode !== "human-vs-gopher") return false;
      if (liveChess.turn() !== settings.humanSide) return false;
      return commitMove(from, to, promotion, "human");
    },
    [isViewingHistory, isSearching, isGameOver, settings.mode, settings.humanSide, liveChess, commitMove]
  );

  // Determine which Gopher telemetry snapshot to show in the observatory.
  const telemetryResult = useMemo(() => {
    if (isViewingHistory && displayedRecord?.gopherResult) {
      return displayedRecord.gopherResult;
    }
    if (displayedRecord?.gopherResult) {
      return displayedRecord.gopherResult;
    }
    return latestGopherResult;
  }, [isViewingHistory, displayedRecord, latestGopherResult]);

  // Determine evaluation for the vertical bar (prefer Stockfish analysis of viewed ply).
  const evalState = useMemo(() => {
    if (currentPly === 0) {
      return { cp: 20, isMate: false, mateWhite: undefined as number | undefined };
    }
    // Walk backwards from currentPly to find the most recent evaluated move.
    for (let i = currentPly - 1; i >= 0; i--) {
      const ev = history[i].evaluation;
      if (ev) {
        return {
          cp: ev.evalAfterWhiteCp,
          isMate: ev.evalAfterIsMate,
          mateWhite: ev.evalAfterMateWhite,
        };
      }
    }
    // Fallback to Gopher's own evaluation if Stockfish hasn't finished yet.
    const rec = history[currentPly - 1];
    if (rec?.gopherResult) {
      const sign = rec.color === "w" ? 1 : -1;
      return {
        cp: rec.gopherResult.score_cp * sign,
        isMate: rec.gopherResult.is_mate,
        mateWhite:
          rec.gopherResult.is_mate && rec.gopherResult.mate_in !== undefined
            ? rec.gopherResult.mate_in * sign
            : undefined,
      };
    }
    return { cp: 0, isMate: false, mateWhite: undefined };
  }, [currentPly, history]);

  // Build board arrows: Hovered PV > Stockfish Best Move (for mistakes/inaccuracies) > Live PV.
  const boardArrows = useMemo<BoardArrow[]>(() => {
    const arrows: BoardArrow[] = [];

    const pushUciArrow = (uci: string, color: string, opacity: number) => {
      if (!uci || uci.length < 4) return;
      arrows.push({ from: uci.slice(0, 2), to: uci.slice(2, 4), color, opacity });
    };

    if (hoveredPv && hoveredPv.length > 0) {
      pushUciArrow(hoveredPv[0], "#2563eb", 0.85);
      if (hoveredPv[1]) pushUciArrow(hoveredPv[1], "#d97706", 0.6);
      if (hoveredPv[2]) pushUciArrow(hoveredPv[2], "#2563eb", 0.4);
      return arrows;
    }

    // Show Stockfish's recommended best move arrow if inspecting a suboptimal move.
    if (
      settings.showBestMoveArrow &&
      displayedRecord?.evaluation &&
      displayedRecord.evaluation.bestMoveUci &&
      displayedRecord.evaluation.bestMoveUci !== displayedRecord.uci &&
      ["inaccuracy", "mistake", "blunder"].includes(displayedRecord.evaluation.classification)
    ) {
      pushUciArrow(displayedRecord.evaluation.bestMoveUci, "#10b981", 0.82);
    }

    // Show live PV arrows while Gopher is searching, or Gopher's anticipated reply after its move.
    if (settings.showPvArrows) {
      if (isSearching && !isViewingHistory && liveDepths.length > 0) {
        const pv = liveDepths[liveDepths.length - 1].pv;
        if (pv[0]) pushUciArrow(pv[0], "#2563eb", 0.8);
        if (pv[1]) pushUciArrow(pv[1], "#d97706", 0.55);
      } else if (displayedRecord?.gopherResult?.pv && displayedRecord.gopherResult.pv.length > 1) {
        // After Gopher played pv[0], pv[1] is the expected opponent reply on displayedFen!
        pushUciArrow(displayedRecord.gopherResult.pv[1], "#d97706", 0.55);
      }
    }

    return arrows;
  }, [
    hoveredPv,
    settings.showBestMoveArrow,
    settings.showPvArrows,
    displayedRecord,
    isSearching,
    isViewingHistory,
    liveDepths,
  ]);

  const topPlayerLabel = useMemo(() => {
    const topSide: Side = orientation === "w" ? "b" : "w";
    return describePlayer(topSide, settings);
  }, [orientation, settings]);

  const bottomPlayerLabel = useMemo(() => {
    return describePlayer(orientation, settings);
  }, [orientation, settings]);

  const isBoardInteractive =
    !isViewingHistory &&
    !isSearching &&
    !isGameOver &&
    settings.mode === "human-vs-gopher" &&
    liveChess.turn() === settings.humanSide;

  const observedSingleThreadNps = useMemo(() => {
    const s = latestGopherResult?.stats;
    if (!s || s.duration_ms < 20 || s.nps <= 0) return undefined;
    const threads = Math.max(1, s.threads);
    const speedup = 1 + (threads - 1) * 0.58;
    return s.nps / speedup;
  }, [latestGopherResult]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Minimalist Top Header */}
      <header className="border-b border-[var(--border-hairline)] bg-[var(--surface-card)]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[var(--text-primary)] text-[var(--surface-card)] flex items-center justify-center font-mono text-sm font-bold shrink-0">
              g
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight truncate">
                gopher <span className="font-normal text-[var(--text-muted)]">/ chess search observatory</span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-[11px] font-mono text-[var(--text-muted)]">
            <span className="hidden md:inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--surface-subtle)] border border-[var(--border-hairline)]">
              <Terminal className="w-3 h-3" />
              Go WASM + Stockfish 19
            </span>
            <button
              type="button"
              onClick={() => setTheme(isDarkActive ? "light" : "dark")}
              aria-label="Toggle color theme"
              title="Toggle light / dark theme"
              className="p-2 rounded-lg border border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)] text-[var(--text-primary)] cursor-pointer"
            >
              {isDarkActive ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        <ControlBar
          settings={settings}
          onChange={handleSettingsChange}
          currentFen={liveFen}
          observedSingleThreadNps={observedSingleThreadNps}
          maxHardwareThreads={maxHardwareThreads}
          stockfishMultiThreaded={stockfishMultiThreaded}
          isSearching={isSearching}
          isAutoPlaying={isAutoPlaying}
          canUndo={history.length > 0}
          isGameOver={isGameOver}
          onToggleAutoPlay={() => {
            setViewPly(null);
            setIsAutoPlaying((a) => !a);
          }}
          onStepEngine={() => {
            setViewPly(null);
            void runEngineTurn();
          }}
          onStopSearch={stopActiveSearch}
          onNewGame={handleNewGame}
          onUndo={handleUndo}
          onFlipBoard={() => setOrientation((o) => (o === "w" ? "b" : "w"))}
        />

        {engineError && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300"
          >
            {engineError}
          </div>
        )}

        {/* Primary 2-Column Studio Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Column: Board + Player Headers */}
          <div className="xl:col-span-6 space-y-2.5">
            {/* Top player nameplate */}
            <div className="max-w-[600px] mx-auto flex items-center justify-between px-1 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full border border-[var(--border-hairline)] ${
                    orientation === "w" ? "bg-[#1c1f24]" : "bg-[#ffffff]"
                  }`}
                />
                <span className="font-medium">{topPlayerLabel}</span>
              </div>
              {isSearching && searchingLabel && (
                <span className="font-mono text-[11px] text-[var(--accent)] animate-pulse">
                  {searchingLabel}…
                </span>
              )}
            </div>

            <BoardPanel
              fen={displayedFen}
              orientation={orientation}
              interactive={isBoardInteractive}
              lastMove={
                displayedRecord ? { from: displayedRecord.from, to: displayedRecord.to } : null
              }
              moveBadge={
                displayedRecord?.evaluation
                  ? {
                      square: displayedRecord.to,
                      classification: displayedRecord.evaluation.classification,
                    }
                  : null
              }
              arrows={boardArrows}
              evalWhiteCp={evalState.cp}
              evalIsMate={evalState.isMate}
              evalMateWhite={evalState.mateWhite}
              onMove={handleHumanMove}
            />

            {/* Bottom player nameplate + Game status */}
            <div className="max-w-[600px] mx-auto flex items-center justify-between px-1 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full border border-[var(--border-hairline)] ${
                    orientation === "w" ? "bg-[#ffffff]" : "bg-[#1c1f24]"
                  }`}
                />
                <span className="font-medium">{bottomPlayerLabel}</span>
              </div>

              <div className="font-mono text-[11px] text-[var(--text-muted)]">
                {gameOverText ? (
                  <span className="font-semibold text-[var(--text-primary)]">{gameOverText}</span>
                ) : isViewingHistory ? (
                  <button
                    type="button"
                    onClick={() => setViewPly(null)}
                    className="text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Viewing ply {currentPly} · Return to live
                  </button>
                ) : (
                  <span>{liveChess.turn() === "w" ? "White to move" : "Black to move"}</span>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Search Observatory + Match History */}
          <aside className="xl:col-span-6 space-y-5">
            <SearchTelemetry
              result={telemetryResult}
              liveDepths={liveDepths}
              isSearching={isSearching}
              isViewingHistory={isViewingHistory}
              configuredThreads={settings.gopherThreads}
              showPvArrows={settings.showPvArrows}
              onTogglePvArrows={() =>
                setSettings((prev) => ({ ...prev, showPvArrows: !prev.showPvArrows }))
              }
              onHoverPv={setHoveredPv}
            />

            <MatchHistory
              history={history}
              currentPly={currentPly}
              analyzingCount={analyzingCount}
              showBestMoveArrow={settings.showBestMoveArrow}
              onToggleBestMoveArrow={() =>
                setSettings((prev) => ({ ...prev, showBestMoveArrow: !prev.showBestMoveArrow }))
              }
              onSelectPly={(ply) => {
                setIsAutoPlaying(false);
                setViewPly(ply >= history.length ? null : ply);
              }}
            />
          </aside>
        </div>
      </main>

      {/* Centralized polite screen-reader announcement region */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
}

function describePlayer(side: Side, settings: EngineSettings): string {
  const colorLabel = side === "w" ? "White" : "Black";
  if (settings.mode === "human-vs-gopher") {
    if (side === settings.humanSide) return `You (${colorLabel})`;
    return `Gopher WASM · d=${settings.gopherDepth} · ${settings.gopherThreads}T`;
  }
  if (settings.mode === "gopher-vs-gopher") {
    const d = side === "w" ? settings.gopherDepth : settings.gopherBlackDepth;
    return `Gopher (${colorLabel}) · d=${d} · ${settings.gopherThreads}T`;
  }
  // gopher-vs-stockfish
  if (side === "w") {
    return `Gopher WASM · d=${settings.gopherDepth} · ${settings.gopherThreads}T`;
  }
  const eloLabel = settings.stockfishElo >= 3200 ? "Max" : `${settings.stockfishElo} Elo`;
  return `Stockfish 19 WASM · ${eloLabel}`;
}
