import type { PositionAnalysis, StockfishLine } from "./types";

/**
 * StockfishWasmClient wraps a Stockfish 19 WebAssembly Web Worker speaking UCI.
 *
 * Automatically chooses the multi-threaded pthreads build (`stockfish-19-lite.js`)
 * when Cross-Origin Isolation (`window.crossOriginIsolated`) is active, and
 * gracefully falls back to `stockfish-19-lite-single.js` otherwise.
 */
export class StockfishWasmClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private listeners = new Set<(line: string) => void>();
  private queue: Promise<void> = Promise.resolve();
  private multiThreaded = false;
  private activeThreads = 1;

  get isMultiThreaded(): boolean {
    return this.multiThreaded;
  }

  get threads(): number {
    return this.activeThreads;
  }

  async init(threads = 1): Promise<void> {
    if (this.readyPromise) {
      await this.readyPromise;
      await this.setThreads(threads);
      return;
    }

    const canUseThreads =
      typeof window !== "undefined" &&
      window.crossOriginIsolated &&
      typeof SharedArrayBuffer !== "undefined";

    this.multiThreaded = canUseThreads;
    const workerUrl = canUseThreads
      ? "/stockfish/stockfish-19-lite.js"
      : "/stockfish/stockfish-19-lite-single.js";

    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (ev: MessageEvent) => {
      const data = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
      for (const line of data.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        for (const fn of this.listeners) {
          fn(trimmed);
        }
      }
    };

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Stockfish WASM init timeout")), 15000);
      const onLine = (line: string) => {
        if (line === "uciok") {
          clearTimeout(timeout);
          this.listeners.delete(onLine);
          resolve();
        }
      };
      this.listeners.add(onLine);
      this.send("uci");
    });

    await this.readyPromise;
    await this.setThreads(threads);
    await this.isReady();
  }

  private send(cmd: string): void {
    this.worker?.postMessage(cmd);
  }

  private isReady(): Promise<void> {
    return new Promise<void>((resolve) => {
      const onLine = (line: string) => {
        if (line === "readyok") {
          this.listeners.delete(onLine);
          resolve();
        }
      };
      this.listeners.add(onLine);
      this.send("isready");
    });
  }

  async setThreads(n: number): Promise<void> {
    const clamped = this.multiThreaded ? Math.max(1, Math.min(n, 8)) : 1;
    this.activeThreads = clamped;
    if (this.multiThreaded && this.worker) {
      this.send(`setoption name Threads value ${clamped}`);
      await this.isReady();
    }
  }

  stop(): void {
    this.send("stop");
  }

  dispose(): void {
    this.send("quit");
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.listeners.clear();
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /**
   * Searches for a move to play in a match (e.g., Gopher vs Stockfish).
   * Supports UCI_LimitStrength + UCI_Elo (1320..3190) or Full Strength (>= 3200).
   */
  searchMove(opts: {
    fen: string;
    elo?: number; // 1320..3190, or >= 3200 for full strength
    depth?: number;
    moveTimeMs?: number;
    threads?: number;
    onInfo?: (line: StockfishLine) => void;
  }): Promise<{ bestMove: string; info: StockfishLine }> {
    return this.enqueue(async () => {
      await this.init(opts.threads ?? this.activeThreads);

      this.send("setoption name MultiPV value 1");
      if (opts.elo && opts.elo < 3200) {
        const clampedElo = Math.max(1320, Math.min(3190, Math.round(opts.elo)));
        this.send("setoption name UCI_LimitStrength value true");
        this.send(`setoption name UCI_Elo value ${clampedElo}`);
      } else {
        this.send("setoption name UCI_LimitStrength value false");
      }
      await this.isReady();

      const sideToMove = fenSideToMove(opts.fen);

      return new Promise<{ bestMove: string; info: StockfishLine }>((resolve) => {
        let latestInfo: StockfishLine = {
          multipv: 1,
          depth: 0,
          scoreWhiteCp: 0,
          isMate: false,
          pv: [],
          bestMove: "",
          nodes: 0,
          nps: 0,
        };

        const onLine = (line: string) => {
          if (line.startsWith("info ") && line.includes(" score ")) {
            const parsed = parseInfoLine(line, sideToMove);
            if (parsed) {
              latestInfo = parsed;
              opts.onInfo?.(parsed);
            }
          } else if (line.startsWith("bestmove ")) {
            this.listeners.delete(onLine);
            const parts = line.split(/\s+/);
            const bestMove = parts[1] || latestInfo.bestMove || "";
            latestInfo.bestMove = bestMove;
            resolve({ bestMove, info: latestInfo });
          }
        };

        this.listeners.add(onLine);
        this.send(`position fen ${opts.fen}`);
        if (opts.moveTimeMs && opts.moveTimeMs > 0) {
          this.send(`go movetime ${opts.moveTimeMs}`);
        } else {
          this.send(`go depth ${opts.depth ?? 10}`);
        }
      });
    });
  }

  /**
   * Evaluates a position at full Stockfish strength with MultiPV=2 so the move
   * classifier knows both the #1 best move and the #2 alternative (needed to
   * identify "Great" only-moves and "Brilliant" sacrifices).
   */
  analyzePosition(fen: string, depth = 12): Promise<PositionAnalysis> {
    return this.enqueue(async () => {
      await this.init(1);
      this.send("setoption name UCI_LimitStrength value false");
      this.send("setoption name MultiPV value 2");
      await this.isReady();

      const sideToMove = fenSideToMove(fen);

      return new Promise<PositionAnalysis>((resolve) => {
        const linesByPv = new Map<number, StockfishLine>();

        const onLine = (line: string) => {
          if (line.startsWith("info ") && line.includes(" score ")) {
            const parsed = parseInfoLine(line, sideToMove);
            if (parsed) {
              linesByPv.set(parsed.multipv, parsed);
            }
          } else if (line.startsWith("bestmove ")) {
            this.listeners.delete(onLine);
            const parts = line.split(/\s+/);
            const bm = parts[1] || "";

            const best = linesByPv.get(1) ?? {
              multipv: 1,
              depth,
              scoreWhiteCp: 0,
              isMate: false,
              pv: bm ? [bm] : [],
              bestMove: bm,
              nodes: 0,
              nps: 0,
            };
            if (!best.bestMove && bm) best.bestMove = bm;

            resolve({
              fen,
              depth: best.depth || depth,
              best,
              second: linesByPv.get(2),
            });
          }
        };

        this.listeners.add(onLine);
        this.send(`position fen ${fen}`);
        this.send(`go depth ${depth}`);
      });
    });
  }
}

function fenSideToMove(fen: string): "w" | "b" {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === "b" ? "b" : "w";
}

function parseInfoLine(line: string, sideToMove: "w" | "b"): StockfishLine | null {
  const tokens = line.split(/\s+/);
  let depth = 0;
  let multipv = 1;
  let nodes = 0;
  let nps = 0;
  let scoreCp = 0;
  let isMate = false;
  let mateIn: number | undefined;
  let pv: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "depth" && i + 1 < tokens.length) {
      depth = parseInt(tokens[++i], 10) || 0;
    } else if (tok === "multipv" && i + 1 < tokens.length) {
      multipv = parseInt(tokens[++i], 10) || 1;
    } else if (tok === "nodes" && i + 1 < tokens.length) {
      nodes = parseInt(tokens[++i], 10) || 0;
    } else if (tok === "nps" && i + 1 < tokens.length) {
      nps = parseInt(tokens[++i], 10) || 0;
    } else if (tok === "score" && i + 2 < tokens.length) {
      const kind = tokens[++i];
      const val = parseInt(tokens[++i], 10) || 0;
      if (kind === "cp") {
        scoreCp = val;
        isMate = false;
      } else if (kind === "mate") {
        isMate = true;
        mateIn = val;
        scoreCp = val > 0 ? 10000 - Math.abs(val) * 10 : -10000 + Math.abs(val) * 10;
      }
    } else if (tok === "pv") {
      pv = tokens.slice(i + 1);
      break;
    }
  }

  if (pv.length === 0 && depth === 0) return null;

  // Normalize score from side-to-move perspective to White's perspective.
  const sign = sideToMove === "w" ? 1 : -1;
  return {
    multipv,
    depth,
    scoreWhiteCp: scoreCp * sign,
    isMate,
    mateWhiteIn: isMate && mateIn !== undefined ? mateIn * sign : undefined,
    pv,
    bestMove: pv[0] || "",
    nodes,
    nps,
  };
}
