"use client";

import React, { useMemo, useState } from "react";
import { Activity, Cpu, GitBranch, Info, Layers, Scissors, X } from "lucide-react";
import type { DepthStats, SearchResult } from "@/lib/types";

interface SearchTelemetryProps {
  result: SearchResult | null;
  liveDepths: DepthStats[];
  isSearching: boolean;
  isViewingHistory: boolean;
  configuredThreads: number;
  showPvArrows: boolean;
  onTogglePvArrows: () => void;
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

  const activeDepthHistory =
    isSearching && liveDepths.length > 0 ? liveDepths : result?.stats.depth_history ?? [];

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
      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
            Search Telemetry
          </h2>
          {isSearching && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--accent)]/15 text-[var(--accent)]">
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
              Searching
            </span>
          )}
          {!isSearching && isViewingHistory && result && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--surface-subtle)] text-[var(--text-muted)]">
              Historical Snapshot
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onTogglePvArrows}
          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
            showPvArrows
              ? "border-[var(--accent)]/50 bg-[var(--accent)]/10 text-[var(--text-primary)]"
              : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          PV Arrows: {showPvArrows ? "On" : "Off"}
        </button>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-3 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)]/35">
        <MetricCell
          label="Depth / Sel"
          value={
            latestDepth
              ? `${latestDepth.depth} / ${latestDepth.sel_depth}`
              : stats
                ? `${stats.max_depth} / ${stats.sel_depth}`
                : "—"
          }
          sub="nominal / q"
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
          sub={stats ? `${stats.q_node_pct.toFixed(0)}% qsearch` : "visited"}
        />
        <MetricCell
          label="Speed"
          value={
            isSearching && latestDepth
              ? formatCompact(latestDepth.nps)
              : stats
                ? formatCompact(stats.nps)
                : "—"
          }
          sub={stats ? `${stats.duration_ms} ms` : "nodes / sec"}
        />
        <MetricCell
          label="Branching"
          value={
            stats && stats.effective_branching_factor > 0
              ? stats.effective_branching_factor.toFixed(2)
              : "—"
          }
          sub="raw ≈ 35.0"
          highlight
        />
        <MetricCell
          label="Threads"
          value={`${stats?.threads ?? configuredThreads}`}
          sub={(stats?.threads ?? configuredThreads) > 1 ? "root-split" : "single"}
        />
      </div>

      {/* Sub-Tabs */}
      <div
        role="tablist"
        aria-label="Search telemetry views"
        className="flex border-b border-[var(--border-hairline)] px-4 gap-5"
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
      <div className="p-3.5 space-y-3">
        {!latestDepth && !stats ? (
          <div className="py-8 text-center space-y-2">
            <Activity className="w-5 h-5 mx-auto text-[var(--text-muted)] opacity-60" />
            <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto leading-relaxed">
              Play a move or step an engine match to inspect Gopher&apos;s iterative deepening,
              Principal Variation flips, ply distribution, and alpha-beta pruning.
            </p>
          </div>
        ) : (
          <>
            {/* TAB 1: PRINCIPAL VARIATION & ITERATIVE DEEPENING */}
            {tab === "pv" && (
              <div className="space-y-3.5">
                {latestDepth && (
                  <div
                    className="rounded-md bg-[var(--surface-subtle)]/75 px-3 py-2.5 space-y-1.5"
                    onMouseEnter={() => onHoverPv?.(latestDepth.pv)}
                    onMouseLeave={() => onHoverPv?.(null)}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[var(--text-muted)]">
                        Best Line · Depth {latestDepth.depth}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-[var(--accent)]">
                        {formatScore(latestDepth.score_cp, latestDepth.is_mate, latestDepth.mate_in)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono text-xs">
                      {latestDepth.pv.map((mv, idx) => (
                        <span
                          key={`${mv}-${idx}`}
                          className={`px-2 py-0.5 rounded-[5px] ${
                            idx === 0
                              ? "bg-[var(--accent)]/18 text-[var(--text-primary)] font-semibold ring-1 ring-[var(--accent)]/40"
                              : "bg-[var(--surface-card)]/80 text-[var(--text-muted)]"
                          }`}
                        >
                          {idx + 1}. {mv}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Iterative Deepening Progression Table */}
                <div className="overflow-x-auto max-h-[175px] overflow-y-auto thin-scroll">
                  <table className="w-full text-xs border-collapse font-mono tabular-nums">
                    <caption className="sr-only">
                      Iterative deepening principal variation progression by depth
                    </caption>
                    <thead>
                      <tr className="text-[10px] font-sans uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                        <th scope="col" className="py-1.5 px-2 text-left font-medium">Depth</th>
                        <th scope="col" className="py-1.5 px-2 text-right font-medium">Score</th>
                        <th scope="col" className="py-1.5 px-2 text-right font-medium">Nodes</th>
                        <th scope="col" className="py-1.5 px-2 text-right font-medium">Time</th>
                        <th scope="col" className="py-1.5 px-2 text-left font-medium">PV (hover to preview)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeDepthHistory.map((d) => (
                        <tr
                          key={d.depth}
                          onMouseEnter={() => onHoverPv?.(d.pv)}
                          onMouseLeave={() => onHoverPv?.(null)}
                          className="border-b border-[var(--border-hairline)]/45 last:border-0 hover:bg-[var(--surface-subtle)]/65 transition-colors"
                        >
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            <span className="font-semibold">{d.depth}</span>
                            <span className="text-[var(--text-muted)]">/{d.sel_depth}</span>
                            {d.pv_changed && (
                              <span
                                title="Engine changed its best move at this depth"
                                className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-sans font-semibold bg-[var(--accent)]/18 text-[var(--accent)]"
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
                          <td className="py-1.5 px-2 text-[11px] text-[var(--text-muted)] truncate max-w-[220px]">
                            <span className="text-[var(--text-primary)] font-semibold">
                              {d.pv[0] ?? d.best_move}
                            </span>{" "}
                            {d.pv.slice(1, 6).join(" ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <EducationalNote>
                  <strong>Iterative deepening</strong> searches depths 1, 2, 3… in order so each
                  shallow pass seeds the Transposition Table and killer moves for the next ply.
                  Rows marked <strong>FLIP</strong> show where looking deeper refuted the prior
                  best move.
                </EducationalNote>
              </div>
            )}

            {/* TAB 2: NODE DISTRIBUTION PER PLY & WORKERS */}
            {tab === "nodes" && stats && (
              <div className="space-y-4">
                <figure className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <figcaption className="font-medium text-[var(--text-muted)]">
                      Nodes per Ply · Horizon at Ply {stats.max_depth}
                    </figcaption>
                    <div className="flex items-center gap-3 text-[11px]">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs"
                          style={{ backgroundColor: "var(--accent)" }}
                        />
                        Negamax ({formatCompact(stats.search_nodes)})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs"
                          style={{ backgroundColor: "var(--accent-secondary)" }}
                        />
                        Quiescence ({formatCompact(stats.q_nodes)})
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1 max-h-[210px] overflow-y-auto thin-scroll pr-1">
                    {plyData.map((p) => {
                      const sPct = (p.search / maxPlyTotal) * 100;
                      const qPct = (p.qsearch / maxPlyTotal) * 100;
                      const isHorizon = p.ply === stats.max_depth;
                      return (
                        <div key={p.ply} className="flex items-center gap-2 font-mono text-[11px]">
                          <span
                            className={`w-11 shrink-0 text-right tabular-nums ${
                              isHorizon ? "font-bold text-[var(--accent)]" : "text-[var(--text-muted)]"
                            }`}
                          >
                            ply {p.ply}
                          </span>
                          <div className="flex-1 h-3.5 rounded-[4px] bg-[var(--surface-subtle)] overflow-hidden flex">
                            {p.search > 0 && (
                              <div
                                style={{
                                  width: `${Math.max(1, sPct)}%`,
                                  backgroundColor: "var(--accent)",
                                }}
                                className="h-full transition-[width] duration-300"
                                title={`Ply ${p.ply} Negamax: ${p.search.toLocaleString()}`}
                              />
                            )}
                            {p.qsearch > 0 && (
                              <div
                                style={{
                                  width: `${Math.max(1, qPct)}%`,
                                  backgroundColor: "var(--accent-secondary)",
                                }}
                                className="h-full transition-[width] duration-300"
                                title={`Ply ${p.ply} Quiescence: ${p.qsearch.toLocaleString()}`}
                              />
                            )}
                          </div>
                          <span className="w-14 shrink-0 text-right text-[var(--text-muted)] tabular-nums">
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
                      <span className="font-medium text-[var(--text-muted)] inline-flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5" />
                        Browser Worker Load ({stats.worker_nodes.length}{" "}
                        {stats.worker_nodes.length === 1 ? "Thread" : "Threads"})
                      </span>
                      <span className="font-mono text-[var(--text-muted)]">
                        {result?.parallel_mode === "multi-worker-root-split"
                          ? "Root-Split Workers"
                          : "Single WASM Worker"}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {stats.worker_nodes.map((wn, idx) => {
                        const share = stats.total_nodes > 0 ? (100 * wn) / stats.total_nodes : 0;
                        return (
                          <div
                            key={idx}
                            className="rounded-md bg-[var(--surface-subtle)]/75 px-2.5 py-1.5"
                          >
                            <div className="flex items-center justify-between font-mono text-[11px]">
                              <span className="text-[var(--text-muted)]">W{idx}</span>
                              <span className="font-semibold tabular-nums">{formatCompact(wn)}</span>
                            </div>
                            <div className="mt-1 h-1.5 rounded-full bg-[var(--border-hairline)] overflow-hidden">
                              <div
                                style={{ width: `${share}%`, backgroundColor: "var(--accent)" }}
                                className="h-full rounded-full"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <EducationalNote>
                  <strong>Horizon effect:</strong> Quiescence nodes spike at ply {stats.max_depth}{" "}
                  because Gopher keeps resolving captures and promotions past nominal depth until
                  the board is tactically quiet.
                </EducationalNote>
              </div>
            )}

            {/* TAB 3: PRUNING, MOVE ORDERING & TRANSPOSITION TABLE */}
            {tab === "pruning" && stats && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Move Ordering & Alpha-Beta */}
                  <div className="space-y-2.5">
                    <h3 className="text-[11px] font-medium text-[var(--text-muted)]">
                      Alpha-Beta &amp; Move Ordering
                    </h3>
                    <BarStat
                      label="First-Move Beta Cutoffs"
                      value={`${stats.cutoffs.first_move_rate_pct.toFixed(1)}%`}
                      pct={stats.cutoffs.first_move_rate_pct}
                      color="var(--accent)"
                      detail={`${formatCompact(stats.cutoffs.first_move_cutoffs)} / ${formatCompact(stats.cutoffs.beta_cutoffs)} cutoffs`}
                    />
                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                      <MiniKV label="Killer Cutoffs" value={formatCompact(stats.cutoffs.killer_cutoffs)} />
                      <MiniKV label="Q Stand-Pat" value={formatCompact(stats.cutoffs.stand_pat_cutoffs)} />
                    </div>
                  </div>

                  {/* Transposition Table */}
                  <div className="space-y-2.5">
                    <h3 className="text-[11px] font-medium text-[var(--text-muted)]">
                      Transposition Table (Zobrist)
                    </h3>
                    <BarStat
                      label="TT Hit Rate"
                      value={`${stats.tt.hit_rate_pct.toFixed(1)}%`}
                      pct={stats.tt.hit_rate_pct}
                      color="var(--accent-secondary)"
                      detail={`${formatCompact(stats.tt.hits)} / ${formatCompact(stats.tt.probes)} probes`}
                    />
                    <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                      <MiniKV label="Exact" value={formatCompact(stats.tt.exact_hits)} />
                      <MiniKV label="Lower (β)" value={formatCompact(stats.tt.lower_hits)} />
                      <MiniKV label="Hashfull" value={`${(stats.tt.hashfull_permille / 10).toFixed(1)}%`} />
                    </div>
                  </div>
                </div>

                {/* Modern Speculative Pruning Counters */}
                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                  <h3 className="text-[11px] font-medium text-[var(--text-muted)]">
                    Speculative Pruning &amp; Reductions
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                    <MiniKV
                      label="Null-Move (NMP)"
                      value={formatCompact(stats.cutoffs.null_move_cutoffs)}
                      hint="Free-move β"
                    />
                    <MiniKV
                      label="Rev. Futility"
                      value={formatCompact(stats.cutoffs.futility_cutoffs)}
                      hint="Near-leaf prune"
                    />
                    <MiniKV
                      label="LMR Reduced"
                      value={formatCompact(stats.cutoffs.lmr_reductions)}
                      hint={
                        lmrSuccessPct !== null
                          ? `${lmrSuccessPct.toFixed(1)}% kept`
                          : "Late quiets"
                      }
                    />
                    <MiniKV
                      label="Aspiration"
                      value={formatCompact(stats.cutoffs.aspiration_researches)}
                      hint="Re-searches"
                    />
                  </div>
                </div>

                <EducationalNote>
                  Strong move ordering (TT → MVV-LVA → Killers → History) triggers immediate beta
                  cutoffs, while <strong>Null-Move Pruning</strong> and <strong>LMR</strong> shrink
                  the effective branching factor from ~35 down to ~2.
                </EducationalNote>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function MetricCell({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div className="px-3 py-2">
      <div className="text-[10px] font-medium text-[var(--text-muted)]">{label}</div>
      <div
        className={`font-mono text-sm font-semibold tabular-nums mt-0.5 ${
          highlight ? "text-[var(--accent)]" : ""
        }`}
      >
        {value}
      </div>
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
      className={`inline-flex items-center gap-1.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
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
      <div className="h-2 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
        <div
          style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: color }}
          className="h-full rounded-full transition-[width] duration-300"
        />
      </div>
      <div className="font-mono text-[10px] text-[var(--text-muted)]">{detail}</div>
    </div>
  );
}

function MiniKV({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md bg-[var(--surface-subtle)]/75 px-2.5 py-1.5">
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
    <div className="flex items-start gap-2 rounded-md bg-[var(--surface-subtle)]/55 px-3 py-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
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
