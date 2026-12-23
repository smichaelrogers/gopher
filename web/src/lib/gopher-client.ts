import type { DepthStats, SearchResult, SearchStats } from "./types";

interface WorkerHandle {
  worker: Worker;
  ready: Promise<void>;
}

interface SingleSearchOptions {
  fen: string;
  moves?: string[];
  maxDepth: number;
  moveTimeMs?: number;
  searchMoves?: string[];
  onDepth?: (ds: DepthStats) => void;
}

/**
 * GopherWasmPool manages 1..N persistent Web Workers, each hosting an isolated
 * instance of the Go WebAssembly chess engine (gopher.wasm).
 *
 * Why a Web Worker Pool?
 * Go's `GOOS=js GOARCH=wasm` runtime executes on a single thread per WASM
 * instance (no native pthreads yet). When the user selects Threads > 1, this
 * pool dispatches root-move slices across N real browser Web Workers in
 * parallel — unlocking genuine multi-core NPS scaling and real per-worker node
 * telemetry in the browser.
 */
export class GopherWasmPool {
  private pool: WorkerHandle[] = [];
  private reqCounter = 0;
  private activeCancel: (() => void) | null = null;
  private hashMB = 16;

  async ensureWorkers(count: number, hashMB = 16): Promise<void> {
    const target = Math.max(1, Math.min(count, 16));
    this.hashMB = hashMB;

    while (this.pool.length < target) {
      this.pool.push(this.spawnWorker());
    }

    // Wait for all needed workers to finish WASM instantiation.
    await Promise.all(this.pool.slice(0, target).map((h) => h.ready));
  }

  private spawnWorker(): WorkerHandle {
    const worker = new Worker("/wasm/gopher-worker.js");
    const ready = new Promise<void>((resolve, reject) => {
      const onMsg = (ev: MessageEvent) => {
        if (ev.data?.type === "ready") {
          worker.removeEventListener("message", onMsg);
          worker.postMessage({ type: "init", id: ++this.reqCounter, hashMB: this.hashMB });
          resolve();
        } else if (ev.data?.type === "error") {
          worker.removeEventListener("message", onMsg);
          reject(new Error(ev.data.error || "Failed to boot gopher-worker"));
        }
      };
      worker.addEventListener("message", onMsg);
    });
    return { worker, ready };
  }

  stop(): void {
    if (this.activeCancel) {
      this.activeCancel();
      this.activeCancel = null;
    }
    for (const h of this.pool) {
      h.worker.postMessage({ type: "stop" });
    }
  }

  async reset(): Promise<void> {
    this.stop();
    for (const h of this.pool) {
      h.worker.postMessage({ type: "reset", id: ++this.reqCounter });
    }
  }

  dispose(): void {
    this.stop();
    for (const h of this.pool) {
      h.worker.terminate();
    }
    this.pool = [];
  }

  private getLegalMoves(handle: WorkerHandle, fen: string, moves: string[]): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const setId = ++this.reqCounter;
      const lmId = ++this.reqCounter;

      const onMsg = (ev: MessageEvent) => {
        const msg = ev.data;
        if (msg?.id === setId && msg.type === "error") {
          handle.worker.removeEventListener("message", onMsg);
          reject(new Error(msg.error));
        } else if (msg?.id === lmId && msg.type === "legalMoves") {
          handle.worker.removeEventListener("message", onMsg);
          resolve(msg.moves as string[]);
        } else if (msg?.id === lmId && msg.type === "error") {
          handle.worker.removeEventListener("message", onMsg);
          reject(new Error(msg.error));
        }
      };

      handle.worker.addEventListener("message", onMsg);
      handle.worker.postMessage({ type: "setPosition", id: setId, fen, moves });
      handle.worker.postMessage({ type: "legalMoves", id: lmId });
    });
  }

  private runOnWorker(handle: WorkerHandle, opts: SingleSearchOptions): Promise<SearchResult> {
    return new Promise((resolve, reject) => {
      const id = ++this.reqCounter;
      const onMsg = (ev: MessageEvent) => {
        const msg = ev.data;
        if (!msg || msg.id !== id) return;
        if (msg.type === "depth" && opts.onDepth) {
          opts.onDepth(msg.depthStats as DepthStats);
        } else if (msg.type === "result") {
          handle.worker.removeEventListener("message", onMsg);
          resolve(msg.result as SearchResult);
        } else if (msg.type === "error") {
          handle.worker.removeEventListener("message", onMsg);
          reject(new Error(msg.error || "Search error"));
        }
      };
      handle.worker.addEventListener("message", onMsg);
      handle.worker.postMessage({
        type: "search",
        id,
        fen: opts.fen,
        moves: opts.moves || [],
        maxDepth: opts.maxDepth,
        moveTimeMs: opts.moveTimeMs || 0,
        searchMoves: opts.searchMoves || [],
      });
    });
  }

  /**
   * Executes a search with configurable thread count.
   * - threads === 1 (or shallow depth <= 3): runs directly on Worker 0.
   * - threads > 1 & depth > 3: runs fast depth 1..3 warm-up on Worker 0, then
   *   partitions root moves round-robin across N Web Workers in parallel!
   */
  async search(opts: {
    fen: string;
    moves?: string[];
    maxDepth: number;
    moveTimeMs?: number;
    threads: number;
    onDepth?: (ds: DepthStats) => void;
  }): Promise<SearchResult> {
    const requestedThreads = Math.max(1, Math.min(opts.threads, 16));
    await this.ensureWorkers(requestedThreads, this.hashMB);

    let cancelled = false;
    this.activeCancel = () => {
      cancelled = true;
    };

    const moves = opts.moves || [];

    // Single-threaded or very shallow search: run directly on Worker 0.
    if (requestedThreads === 1 || opts.maxDepth <= 3) {
      const res = await this.runOnWorker(this.pool[0], {
        fen: opts.fen,
        moves,
        maxDepth: opts.maxDepth,
        moveTimeMs: opts.moveTimeMs,
        onDepth: opts.onDepth,
      });
      this.activeCancel = null;
      return { ...res, parallel_mode: "single-worker" };
    }

    const startTime = performance.now();
    const legalMoves = await this.getLegalMoves(this.pool[0], opts.fen, moves);
    if (legalMoves.length <= 1 || cancelled) {
      const res = await this.runOnWorker(this.pool[0], {
        fen: opts.fen,
        moves,
        maxDepth: opts.maxDepth,
        moveTimeMs: opts.moveTimeMs,
        onDepth: opts.onDepth,
      });
      this.activeCancel = null;
      return { ...res, parallel_mode: "single-worker" };
    }

    // Step 1: Quick shallow warm-up on Worker 0 (depth 1..3) to establish move order
    // and stream early iterative deepening depth telemetry immediately.
    const warmupDepth = Math.min(3, opts.maxDepth - 1);
    const warmupHistory: DepthStats[] = [];
    const warmupRes = await this.runOnWorker(this.pool[0], {
      fen: opts.fen,
      moves,
      maxDepth: warmupDepth,
      onDepth: (ds) => {
        warmupHistory.push(ds);
        opts.onDepth?.(ds);
      },
    });

    if (cancelled) {
      this.activeCancel = null;
      return { ...warmupRes, parallel_mode: "single-worker" };
    }

    // Order legal moves so the warm-up best move goes to Worker 0 first.
    const orderedMoves = [
      ...(warmupRes.best_move && legalMoves.includes(warmupRes.best_move)
        ? [warmupRes.best_move]
        : []),
      ...legalMoves.filter((m) => m !== warmupRes.best_move),
    ];

    const activeWorkerCount = Math.min(requestedThreads, orderedMoves.length);
    const buckets: string[][] = Array.from({ length: activeWorkerCount }, () => []);
    orderedMoves.forEach((m, idx) => {
      buckets[idx % activeWorkerCount].push(m);
    });

    // Step 2: Run remaining iterative deepening depths in parallel across Web Workers.
    const combinedHistory: DepthStats[] = [...warmupHistory];
    let prevBestMove = warmupRes.best_move;
    let prevCumNodes = warmupRes.stats.total_nodes;
    let latestWorkerResults: SearchResult[] = [];

    for (let d = warmupDepth + 1; d <= opts.maxDepth; d++) {
      if (cancelled) break;

      const workerPromises = buckets.map((bucket, idx) =>
        this.runOnWorker(this.pool[idx], {
          fen: opts.fen,
          moves,
          maxDepth: d,
          moveTimeMs: opts.moveTimeMs,
          searchMoves: bucket,
        })
      );

      latestWorkerResults = await Promise.all(workerPromises);

      // Pick the best move across all workers for depth d.
      const winner = pickBestWorkerResult(latestWorkerResults);
      const elapsedMs = Math.max(1, Math.round(performance.now() - startTime));
      const iterNodes = latestWorkerResults.reduce((acc, r) => acc + r.stats.total_nodes, 0);
      const totalNodes = warmupRes.stats.total_nodes + iterNodes;
      const deltaNodes = Math.max(1, totalNodes - prevCumNodes);
      prevCumNodes = totalNodes;

      const maxSelDepth = Math.max(...latestWorkerResults.map((r) => r.stats.sel_depth));
      const pvChanged = winner.best_move !== prevBestMove;
      prevBestMove = winner.best_move;

      const ds: DepthStats = {
        depth: d,
        sel_depth: maxSelDepth,
        score_cp: winner.score_cp,
        is_mate: winner.is_mate,
        mate_in: winner.mate_in,
        nodes: totalNodes,
        delta_nodes: deltaNodes,
        elapsed_ms: elapsedMs,
        nps: Math.round((totalNodes * 1000) / elapsedMs),
        pv: winner.pv,
        best_move: winner.best_move,
        pv_changed: pvChanged,
      };

      combinedHistory.push(ds);
      opts.onDepth?.(ds);

      // Early exit on forced mate found within current depth.
      if (winner.is_mate && winner.mate_in && Math.abs(winner.mate_in) * 2 <= d) {
        break;
      }
    }

    this.activeCancel = null;

    if (latestWorkerResults.length === 0) {
      return { ...warmupRes, parallel_mode: "single-worker" };
    }

    const finalWinner = pickBestWorkerResult(latestWorkerResults);
    const totalWallMs = Math.max(1, Math.round(performance.now() - startTime));
    const mergedStats = mergeWorkerStats(
      latestWorkerResults,
      warmupRes.stats,
      combinedHistory,
      totalWallMs,
      activeWorkerCount
    );

    return {
      best_move: finalWinner.best_move,
      score_cp: finalWinner.score_cp,
      is_mate: finalWinner.is_mate,
      mate_in: finalWinner.mate_in,
      pv: finalWinner.pv,
      stats: mergedStats,
      parallel_mode: "multi-worker-root-split",
    };
  }
}

function pickBestWorkerResult(results: SearchResult[]): SearchResult {
  let best = results[0];
  for (let i = 1; i < results.length; i++) {
    const cand = results[i];
    if (cand.score_cp > best.score_cp) {
      best = cand;
    } else if (cand.score_cp === best.score_cp && cand.pv.length > best.pv.length) {
      best = cand;
    }
  }
  return best;
}

function mergeWorkerStats(
  workerResults: SearchResult[],
  warmup: SearchStats,
  depthHistory: DepthStats[],
  durationMs: number,
  threads: number
): SearchStats {
  let searchNodes = warmup.search_nodes;
  let qNodes = warmup.q_nodes;
  let selDepth = warmup.sel_depth;
  const maxDepth = depthHistory.length > 0 ? depthHistory[depthHistory.length - 1].depth : warmup.max_depth;

  const maxPlyLen = Math.max(
    warmup.nodes_per_ply.length,
    warmup.q_nodes_per_ply.length,
    ...workerResults.map((r) => Math.max(r.stats.nodes_per_ply.length, r.stats.q_nodes_per_ply.length))
  );
  const nodesPerPly = new Array<number>(maxPlyLen).fill(0);
  const qNodesPerPly = new Array<number>(maxPlyLen).fill(0);

  for (let i = 0; i < warmup.nodes_per_ply.length; i++) nodesPerPly[i] += warmup.nodes_per_ply[i];
  for (let i = 0; i < warmup.q_nodes_per_ply.length; i++) qNodesPerPly[i] += warmup.q_nodes_per_ply[i];

  const workerNodes: number[] = [];

  const tt = {
    probes: warmup.tt.probes,
    hits: warmup.tt.hits,
    exact_hits: warmup.tt.exact_hits,
    lower_hits: warmup.tt.lower_hits,
    upper_hits: warmup.tt.upper_hits,
    stores: warmup.tt.stores,
    overwrites: warmup.tt.overwrites,
    hashfull_permille: warmup.tt.hashfull_permille,
    hit_rate_pct: 0,
  };

  const cutoffs = {
    beta_cutoffs: warmup.cutoffs.beta_cutoffs,
    first_move_cutoffs: warmup.cutoffs.first_move_cutoffs,
    first_move_rate_pct: 0,
    killer_cutoffs: warmup.cutoffs.killer_cutoffs,
    stand_pat_cutoffs: warmup.cutoffs.stand_pat_cutoffs,
    null_move_cutoffs: warmup.cutoffs.null_move_cutoffs,
    futility_cutoffs: warmup.cutoffs.futility_cutoffs,
    lmr_reductions: warmup.cutoffs.lmr_reductions,
    lmr_researches: warmup.cutoffs.lmr_researches,
    aspiration_researches: warmup.cutoffs.aspiration_researches,
  };

  workerResults.forEach((r, idx) => {
    const s = r.stats;
    searchNodes += s.search_nodes;
    qNodes += s.q_nodes;
    workerNodes.push(s.total_nodes + (idx === 0 ? warmup.total_nodes : 0));
    if (s.sel_depth > selDepth) selDepth = s.sel_depth;

    for (let i = 0; i < s.nodes_per_ply.length; i++) nodesPerPly[i] += s.nodes_per_ply[i];
    for (let i = 0; i < s.q_nodes_per_ply.length; i++) qNodesPerPly[i] += s.q_nodes_per_ply[i];

    tt.probes += s.tt.probes;
    tt.hits += s.tt.hits;
    tt.exact_hits += s.tt.exact_hits;
    tt.lower_hits += s.tt.lower_hits;
    tt.upper_hits += s.tt.upper_hits;
    tt.stores += s.tt.stores;
    tt.overwrites += s.tt.overwrites;
    tt.hashfull_permille = Math.max(tt.hashfull_permille, s.tt.hashfull_permille);

    cutoffs.beta_cutoffs += s.cutoffs.beta_cutoffs;
    cutoffs.first_move_cutoffs += s.cutoffs.first_move_cutoffs;
    cutoffs.killer_cutoffs += s.cutoffs.killer_cutoffs;
    cutoffs.stand_pat_cutoffs += s.cutoffs.stand_pat_cutoffs;
    cutoffs.null_move_cutoffs += s.cutoffs.null_move_cutoffs;
    cutoffs.futility_cutoffs += s.cutoffs.futility_cutoffs;
    cutoffs.lmr_reductions += s.cutoffs.lmr_reductions;
    cutoffs.lmr_researches += s.cutoffs.lmr_researches;
    cutoffs.aspiration_researches += s.cutoffs.aspiration_researches;
  });

  const totalNodes = searchNodes + qNodes;
  tt.hit_rate_pct = tt.probes > 0 ? (100 * tt.hits) / tt.probes : 0;
  cutoffs.first_move_rate_pct =
    cutoffs.beta_cutoffs > 0 ? (100 * cutoffs.first_move_cutoffs) / cutoffs.beta_cutoffs : 0;

  let ebf = 0;
  if (depthHistory.length >= 2) {
    const prev = depthHistory[depthHistory.length - 2].delta_nodes;
    const curr = depthHistory[depthHistory.length - 1].delta_nodes;
    if (prev > 0 && curr > 0) ebf = curr / prev;
  }

  return {
    total_nodes: totalNodes,
    search_nodes: searchNodes,
    q_nodes: qNodes,
    q_node_pct: totalNodes > 0 ? (100 * qNodes) / totalNodes : 0,
    duration_ms: durationMs,
    nps: Math.round((totalNodes * 1000) / Math.max(1, durationMs)),
    max_depth: maxDepth,
    sel_depth: selDepth,
    effective_branching_factor: ebf,
    threads,
    worker_nodes: workerNodes,
    nodes_per_ply: nodesPerPly,
    q_nodes_per_ply: qNodesPerPly,
    depth_history: depthHistory,
    tt,
    cutoffs,
  };
}
