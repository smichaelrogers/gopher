"use client";

import React, { useMemo, useState } from "react";
import { Activity, Cpu, GitBranch, Info, Layers, Scissors, X } from "lucide-react";
import type { DepthStats, SearchResult } from "@/lib/types";

interface SearchTelemetryProps {
  /** Final (or historical selected-move) Gopher search result. */
  result: SearchResult | null;
  /** Live depth-by-depth stream while Gopher is actively searching. */
  liveDepths: DepthStats[];
  isSearching: boolean;
  isViewingHistory: boolean;
  configuredThreads: number;
  showPvArrows: boolean;
  onTogglePvArrows: () => void;
  /** Allows hovering a PV line to preview its arrows on the board. */
  onHoverPv?: (pv: string[] | null) => void;
}

type InspectorTab = "pv" | "nodes" | "pruning";

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatScore(scoreCp: number, isMate: boolean, mateIn?: number): string {
  if (isMate && mateIn !== undefined) {
    return mateIn > 0 ? `+M${mateIn}` : `-M${Math.abs(mateIn)}`;
  }
  const pawns = scoreCp / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(2)}`;
}

export function SearchTelemetry({
  result,
  liveDepths,
  isSearching,
  isViewingHistory,
  configuredThreads,
  showPvArrows,
  onTogglePvArrows,
  onHoverPv,
}: SearchTelemetryProps) {
  const [tab, setTab] = useState<InspectorTab>("pv");

  const activeDepthHistory = isSearching && liveDepths.length > 0
    ? liveDepths
    : result?.stats.depth_history ?? [];

  const latestDepth =
    activeDepthHistory.length > 0 ? activeDepthHistory[activeDepthHistory.length - 1] : null;

  const stats = result?.stats ?? null;

  const plyData = useMemo(() => {
    if (!stats) return [];
    const maxLen = Math.max(stats.nodes_per_ply.length, stats.q_nodes_per_ply.length);
    const items: { ply: number; search: number; qsearch: number; total: number }[] = [];
    for (let i = 0; i < maxLen; i++) {
      const s = stats.nodes_per_ply[i] ?? 0;
      const q = stats.q_nodes_per_ply[i] ?? 0;
      if (s === 0 && q === 0) continue;
      items.push({ ply: i, search: s, qsearch: q, total: s + q });
    }
    return items;
  }, [stats]);

  const maxPlyTotal = useMemo(
    () => Math.max(1, ...plyData.map((p) => p.total)),
    [plyData]
  );

  const lmrSuccessPct = useMemo(() => {
    if (!stats || stats.cutoffs.lmr_reductions === 0) return null;
    const kept = stats.cutoffs.lmr_reductions - stats.cutoffs.lmr_researches;
    return (100 * Math.max(0, kept)) / stats.cutoffs.lmr_reductions;
  }, [stats]);

  return (
    <section
      aria-label="Gopher search telemetry"
      className="rounded-none border border-[var(--border-hairline)] bg-[var(--surface-card)] flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Search Telemetry
            </h2>
            {isSearching && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] text-[10px] font-mono bg-blue-500/15 text-blue-600 dark:text-blue-400">
                <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                Searching
              </span>
            )}
            {!isSearching && isViewingHistory && result && (
              <span className="px-1.5 py-0.5 rounded-[2px] text-[10px] font-mono bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                Historical Snapshot
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Inside Gopher&apos;s Alpha-Beta, PVS, NMP, LMR &amp; Quiescence search
          </p>
        </div>

        <button
          type="button"
          onClick={onTogglePvArrows}
          className={`px-2.5 py-1 rounded-[2px] text-[11px] font-medium border transition-colors cursor-pointer ${
            showPvArrows
              ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text-primary)]"
              : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          PV Arrows: {showPvArrows ? "On" : "Off"}
        </button>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)]/40">
        <MetricCell
          label="Depth / Sel"
          value={
            latestDepth
              ? `${latestDepth.depth} / ${latestDepth.sel_depth}`
              : stats
                ? `${stats.max_depth} / ${stats.sel_depth}`
                : "—"
          }
          sub="nominal / quiescence"
        />
        <MetricCell
          label="Nodes"
          value={
            isSearching && latestDepth
              ? formatCompact(latestDepth.nodes)
              : stats
                ? formatCompact(stats.total_nodes)
                : "—"
          }
          sub={stats ? `${stats.q_node_pct.toFixed(0)}% quiescence` : "total visited"}
        />
        <MetricCell
          label="Speed (NPS)"
          value={
            isSearching && latestDepth
              ? formatCompact(latestDepth.nps)
              : stats
                ? formatCompact(stats.nps)
                : "—"
          }
          sub={stats ? `${stats.duration_ms} ms wall` : "nodes / sec"}
        />
        <MetricCell
          label="Branching (b_eff)"
          value={
            stats && stats.effective_branching_factor > 0
              ? stats.effective_branching_factor.toFixed(2)
              : "—"
          }
          sub="raw chess ≈ 35.0"
        />
        <MetricCell
          label="Threads"
          value={`${stats?.threads ?? configuredThreads}`}
          sub={
            (stats?.threads ?? configuredThreads) > 1
              ? "Web Worker root-split"
              : "Single WASM Worker"
          }
        />
      </div>

      {/* Sub-Tabs */}
      <div
        role="tablist"
        aria-label="Search telemetry views"
        className="flex border-b border-[var(--border-hairline)] px-3 pt-2 gap-1"
      >
        <TabButton
          active={tab === "pv"}
          onClick={() => setTab("pv")}
          icon={<GitBranch className="w-3.5 h-3.5" />}
          label="Principal Variation"
        />
        <TabButton
          active={tab === "nodes"}
          onClick={() => setTab("nodes")}
          icon={<Layers className="w-3.5 h-3.5" />}
          label="Node Distribution"
        />
        <TabButton
          active={tab === "pruning"}
          onClick={() => setTab("pruning")}
          icon={<Scissors className="w-3.5 h-3.5" />}
          label="Pruning & TT"
        />
      </div>

      {/* Tab Content */}
      <div className="p-4 space-y-4">
        {!latestDepth && !stats ? (
          <div className="py-10 text-center space-y-2">
            <Activity className="w-6 h-6 mx-auto text-[var(--text-muted)] opacity-60" />
            <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
              Make a move or start an engine match to watch Gopher&apos;s iterative deepening,
              Principal Variation flips, ply distribution, and alpha-beta pruning live.
            </p>
          </div>
        ) : (
          <>
            {/* TAB 1: PRINCIPAL VARIATION & ITERATIVE DEEPENING */}
            {tab === "pv" && (
              <div className="space-y-4">
                {/* Highlighted Best PV Line */}
                {latestDepth && (
                  <div
                    className="rounded-none border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 p-3 space-y-2"
                    onMouseEnter={() => onHoverPv?.(latestDepth.pv)}
                    onMouseLeave={() => onHoverPv?.(null)}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Principal Variation (Depth {latestDepth.depth})
                      </span>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatScore(latestDepth.score_cp, latestDepth.is_mate, latestDepth.mate_in)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono text-xs">
                      {latestDepth.pv.map((mv, idx) => (
                        <span
                          key={`${mv}-${idx}`}
                          className={`px-2 py-0.5 rounded-[2px] border ${
                            idx === 0
                              ? "border-[var(--accent)] bg-[var(--accent)]/15 font-semibold text-[var(--text-primary)]"
                              : "border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-muted)]"
                          }`}
                        >
                          {idx + 1}. {mv}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Iterative Deepening Progression Table */}
                <div className="overflow-x-auto thin-scroll">
                  <table className="w-full text-xs border-collapse font-mono tabular-nums">
                    <caption className="sr-only">
                      Iterative deepening principal variation progression by depth
                    </caption>
                    <thead>
                      <tr className="text-[10px] font-sans uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                        <th scope="col" className="py-1.5 px-2 text-left">Depth</th>
                        <th scope="col" className="py-1.5 px-2 text-right">Score</th>
                        <th scope="col" className="py-1.5 px-2 text-right">Nodes</th>
                        <th scope="col" className="py-1.5 px-2 text-right">Time</th>
                        <th scope="col" className="py-1.5 px-2 text-left">PV Line (hover to preview)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeDepthHistory.map((d) => (
                        <tr
                          key={d.depth}
                          onMouseEnter={() => onHoverPv?.(d.pv)}
                          onMouseLeave={() => onHoverPv?.(null)}
                          className="border-b border-[var(--border-hairline)]/40 last:border-0 hover:bg-[var(--surface-subtle)]/70 transition-colors"
                        >
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            <span className="font-semibold">{d.depth}</span>
                            <span className="text-[var(--text-muted)]">/{d.sel_depth}</span>
                            {d.pv_changed && (
                              <span
                                title="Engine changed its best move at this depth"
                                className="ml-1.5 px-1 py-0.5 rounded text-[9px] font-sans font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400"
                              >
                                FLIP
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right whitespace-nowrap">
                            {formatScore(d.score_cp, d.is_mate, d.mate_in)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-[var(--text-muted)] whitespace-nowrap">
                            {formatCompact(d.nodes)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-[var(--text-muted)] whitespace-nowrap">
                            {d.elapsed_ms}ms
                          </td>
                          <td className="py-1.5 px-2 text-[11px] text-[var(--text-muted)] truncate max-w-[260px]">
                            <span className="text-[var(--text-primary)] font-semibold">
                              {d.pv[0] ?? d.best_move}
                            </span>{" "}
                            {d.pv.slice(1, 7).join(" ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <EducationalNote>
                  <strong>Why search depth 1, 2, 3… instead of jumping straight to depth N?</strong>{" "}
                  Each shallow pass fills the Transposition Table and killer moves so the next
                  deeper pass searches the best move first — triggering early alpha-beta cutoffs.
                  Rows marked <strong>FLIP</strong> show moments where looking one ply deeper
                  refuted the previous best move.
                </EducationalNote>
              </div>
            )}

            {/* TAB 2: NODE DISTRIBUTION PER PLY & WORKERS */}
            {tab === "nodes" && stats && (
              <div className="space-y-4">
                <figure className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <figcaption className="font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Nodes per Ply (Horizon at Ply {stats.max_depth})
                    </figcaption>
                    <div className="flex items-center gap-3 text-[11px]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#3b82f6]" />
                        Negamax ({formatCompact(stats.search_nodes)})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#d97706]" />
                        Quiescence ({formatCompact(stats.q_nodes)})
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1 max-h-[260px] overflow-y-auto thin-scroll pr-1">
                    {plyData.map((p) => {
                      const sPct = (p.search / maxPlyTotal) * 100;
                      const qPct = (p.qsearch / maxPlyTotal) * 100;
                      const isHorizon = p.ply === stats.max_depth;
                      return (
                        <div key={p.ply} className="flex items-center gap-2 font-mono text-[11px]">
                          <span
                            className={`w-12 shrink-0 text-right tabular-nums ${
                              isHorizon
                                ? "font-bold text-amber-600 dark:text-amber-400"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            ply {p.ply}
                          </span>
                          <div className="flex-1 h-4 rounded-none bg-[var(--surface-subtle)] overflow-hidden flex">
                            {p.search > 0 && (
                              <div
                                style={{ width: `${Math.max(1, sPct)}%` }}
                                className="h-full bg-[#3b82f6] transition-[width] duration-300"
                                title={`Ply ${p.ply} Negamax: ${p.search.toLocaleString()}`}
                              />
                            )}
                            {p.qsearch > 0 && (
                              <div
                                style={{ width: `${Math.max(1, qPct)}%` }}
                                className="h-full bg-[#d97706] transition-[width] duration-300"
                                title={`Ply ${p.ply} Quiescence: ${p.qsearch.toLocaleString()}`}
                              />
                            )}
                          </div>
                          <span className="w-16 shrink-0 text-right text-[var(--text-muted)] tabular-nums">
                            {formatCompact(p.total)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </figure>

                {/* Worker / Thread Load Distribution */}
                {stats.worker_nodes && stats.worker_nodes.length > 0 && (
                  <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold uppercase tracking-wider text-[var(--text-muted)] inline-flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5" />
                        Browser Worker Load ({stats.worker_nodes.length}{" "}
                        {stats.worker_nodes.length === 1 ? "Thread" : "Threads"})
                      </span>
                      <span className="font-mono text-[var(--text-muted)]">
                        {result?.parallel_mode === "multi-worker-root-split"
                          ? "Root-Split Web Workers"
                          : "Single WASM Worker"}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {stats.worker_nodes.map((wn, idx) => {
                        const share = stats.total_nodes > 0 ? (100 * wn) / stats.total_nodes : 0;
                        return (
                          <div
                            key={idx}
                            className="rounded-none border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 px-2.5 py-1.5"
                          >
                            <div className="flex items-center justify-between font-mono text-[11px]">
                              <span className="text-[var(--text-muted)]">W{idx}</span>
                              <span className="font-semibold tabular-nums">{formatCompact(wn)}</span>
                            </div>
                            <div className="mt-1 h-1.5 rounded-none bg-[var(--border-hairline)] overflow-hidden">
                              <div
                                style={{ width: `${share}%` }}
                                className="h-full bg-[var(--accent)]"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <EducationalNote>
                  <strong>Why do Quiescence nodes spike at ply {stats.max_depth}?</strong> Stopping
                  evaluation abruptly at fixed depth creates the <em>horizon effect</em> (e.g.,
                  capturing a pawn right before your queen is recaptured). Quiescence search
                  continues examining captures and promotions until the board is tactically calm.
                  In native Go, threads share a lock-free TT via Lazy SMP; in browser WASM, Gopher
                  partitions root moves across parallel Web Workers.
                </EducationalNote>
              </div>
            )}

            {/* TAB 3: PRUNING, MOVE ORDERING & TRANSPOSITION TABLE */}
            {tab === "pruning" && stats && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Move Ordering & Alpha-Beta */}
                  <div className="rounded-none border border-[var(--border-hairline)] p-3 space-y-2.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Alpha-Beta &amp; Move Ordering
                    </h3>
                    <BarStat
                      label="First-Move Beta Cutoffs"
                      value={`${stats.cutoffs.first_move_rate_pct.toFixed(1)}%`}
                      pct={stats.cutoffs.first_move_rate_pct}
                      color="#10b981"
                      detail={`${formatCompact(stats.cutoffs.first_move_cutoffs)} / ${formatCompact(stats.cutoffs.beta_cutoffs)}`}
                    />
                    <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                      <MiniKV label="Killer Cutoffs" value={formatCompact(stats.cutoffs.killer_cutoffs)} />
                      <MiniKV label="Q Stand-Pat" value={formatCompact(stats.cutoffs.stand_pat_cutoffs)} />
                    </div>
                  </div>

                  {/* Transposition Table */}
                  <div className="rounded-none border border-[var(--border-hairline)] p-3 space-y-2.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Transposition Table (Zobrist)
                    </h3>
                    <BarStat
                      label="TT Hit Rate"
                      value={`${stats.tt.hit_rate_pct.toFixed(1)}%`}
                      pct={stats.tt.hit_rate_pct}
                      color="#3b82f6"
                      detail={`${formatCompact(stats.tt.hits)} / ${formatCompact(stats.tt.probes)} probes`}
                    />
                    <div className="grid grid-cols-3 gap-1.5 pt-1 font-mono text-[11px]">
                      <MiniKV label="Exact" value={formatCompact(stats.tt.exact_hits)} />
                      <MiniKV label="Lower (β)" value={formatCompact(stats.tt.lower_hits)} />
                      <MiniKV label="Hashfull" value={`${(stats.tt.hashfull_permille / 10).toFixed(1)}%`} />
                    </div>
                  </div>
                </div>

                {/* Modern Speculative Pruning Counters */}
                <div className="rounded-none border border-[var(--border-hairline)] p-3 space-y-2.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Speculative Pruning &amp; Reductions
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                    <MiniKV
                      label="Null-Move (NMP)"
                      value={formatCompact(stats.cutoffs.null_move_cutoffs)}
                      hint="Free-move β cutoffs"
                    />
                    <MiniKV
                      label="Rev. Futility"
                      value={formatCompact(stats.cutoffs.futility_cutoffs)}
                      hint="Static near-leaf prunes"
                    />
                    <MiniKV
                      label="LMR Reduced"
                      value={formatCompact(stats.cutoffs.lmr_reductions)}
                      hint={
                        lmrSuccessPct !== null
                          ? `${lmrSuccessPct.toFixed(1)}% confirmed (${stats.cutoffs.lmr_researches} re-searched)`
                          : "Late quiet moves"
                      }
                    />
                    <MiniKV
                      label="Aspiration Retry"
                      value={formatCompact(stats.cutoffs.aspiration_researches)}
                      hint="Window widenings"
                    />
                  </div>
                </div>

                <EducationalNote>
                  <strong>How Gopher cuts branching factor from ~35 down to ~2:</strong> Good move
                  ordering (TT move → MVV-LVA captures → Killer moves → History) causes immediate
                  beta cutoffs. On top of that, <strong>Null-Move Pruning</strong> proves positions
                  are winning even if you pass your turn, and <strong>LMR</strong> searches late
                  quiet moves shallower, only re-searching at full depth when a move surprises alpha.
                </EducationalNote>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function MetricCell({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="px-3 py-2.5">
      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
        {label}
      </div>
      <div className="font-mono text-sm font-semibold tabular-nums mt-0.5">{value}</div>
      <div className="text-[10px] text-[var(--text-muted)] truncate">{sub}</div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
        active
          ? "border-[var(--accent)] text-[var(--text-primary)]"
          : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function BarStat({
  label,
  value,
  pct,
  color,
  detail,
}: {
  label: string;
  value: string;
  pct: number;
  color: string;
  detail: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-[var(--text-primary)]">{label}</span>
        <span className="font-mono text-xs font-semibold tabular-nums">{value}</span>
      </div>
      <div className="h-2 rounded-none bg-[var(--surface-subtle)] overflow-hidden">
        <div
          style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: color }}
          className="h-full rounded-none transition-[width] duration-300"
        />
      </div>
      <div className="font-mono text-[10px] text-[var(--text-muted)]">{detail}</div>
    </div>
  );
}

function MiniKV({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-none bg-[var(--surface-subtle)]/60 px-2.5 py-1.5">
      <div className="font-sans text-[10px] text-[var(--text-muted)]">{label}</div>
      <div className="font-mono text-xs font-semibold tabular-nums mt-0.5">{value}</div>
      {hint && <div className="font-sans text-[10px] text-[var(--text-muted)] truncate">{hint}</div>}
    </div>
  );
}

function EducationalNote({ children }: { children: React.ReactNode }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="flex items-start gap-2 rounded-none border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 px-3 py-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent)]" />
      <p className="flex-1">{children}</p>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss note"
        title="Dismiss note"
        className="p-0.5 rounded hover:bg-[var(--surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
