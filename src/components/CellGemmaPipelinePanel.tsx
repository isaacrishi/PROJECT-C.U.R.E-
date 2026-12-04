import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type {
  CellGemmaGeminiInterpretation,
  CellGemmaGroundingAudit,
  CellGemmaRunResult,
} from '../services/cellGemmaService';

interface CellGemmaPipelinePanelProps {
  runResult: CellGemmaRunResult | null;
  cellGemmaLoading: boolean;
  interpretation: CellGemmaGeminiInterpretation | null;
  interpretationMeta: {
    modelUsed: string;
    tokensUsed: number;
    latencyMs: number;
    failoverTriggered?: boolean;
    failoverNote?: string;
    groundingAudit?: CellGemmaGroundingAudit;
  } | null;
  interpreting: boolean;
  interpretationError: string;
  onRetryInterpret: () => void;
  onOpenSettings: () => void;
}

const FATE_BADGE_STYLES: Record<
  CellGemmaGeminiInterpretation['tumor_fate_assessment']['status'],
  { label: string; className: string }
> = {
  weakened: {
    label: 'Tumor Weakened / Pro-Apoptotic',
    className: 'bg-rose-950/60 border-rose-700/70 text-rose-300',
  },
  immunotherapy_sensitized: {
    label: 'Immunotherapy / CAR-T Sensitized',
    className: 'bg-emerald-950/60 border-emerald-700/70 text-emerald-300',
  },
  adapted: {
    label: 'Adaptive Resistance / Escape Signal',
    className: 'bg-amber-950/60 border-amber-700/70 text-amber-300',
  },
  mixed: {
    label: 'Mixed Stress & Adaptation Response',
    className: 'bg-cyan-950/60 border-cyan-700/70 text-cyan-300',
  },
};

export const CellGemmaPipelinePanel: React.FC<CellGemmaPipelinePanelProps> = ({
  runResult,
  cellGemmaLoading,
  interpretation,
  interpretationMeta,
  interpreting,
  interpretationError,
  onRetryInterpret,
  onOpenSettings,
}) => {
  const [rawOpen, setRawOpen] = useState(true);

  if (cellGemmaLoading && !runResult) {
    return (
      <section className="border border-cyan-900/60 bg-[#0D131F] rounded-md p-4 flex items-center gap-3 text-xs font-mono text-cyan-300">
        <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
        <span>Stage 1 · Querying CellGemma (google/cellgemma-e4b) for perturbation gene-expression shifts...</span>
      </section>
    );
  }

  if (!runResult) return null;

  const upregulated = runResult.decoded_expression
    .filter((d) => d.log_fold_change >= 0)
    .sort((a, b) => b.log_fold_change - a.log_fold_change);
  const downregulated = runResult.decoded_expression
    .filter((d) => d.log_fold_change < 0)
    .sort((a, b) => a.log_fold_change - b.log_fold_change);

  const maxAbsLfc = Math.max(
    1,
    ...runResult.decoded_expression.map((d) => Math.abs(d.log_fold_change))
  );

  const fateStyle = interpretation
    ? FATE_BADGE_STYLES[interpretation.tumor_fate_assessment.status] ?? FATE_BADGE_STYLES.mixed
    : null;

  return (
    <section className="space-y-4">
      {/* Stage 2B: CellGemma Plain-English Biological Interpreter */}
      <div className="border border-cyan-900/60 bg-[#0D131F] rounded-md p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
            <div>
              <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
                CellGemma Plain-English Biological Interpretation
              </h2>
              <p className="text-[10.5px] font-mono text-slate-400">
                Stage 2 Interpreter · Strictly translating CellGemma ({runResult.model_version}) shifts for{' '}
                <span className="text-cyan-300">{runResult.request.perturbation_value}</span> on{' '}
                <span className="text-slate-200">{runResult.request.cell_line}</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {fateStyle && (
              <span className={`px-2 py-0.5 border rounded font-mono text-[10px] font-semibold ${fateStyle.className}`}>
                {fateStyle.label}
              </span>
            )}
            <button
              type="button"
              onClick={onRetryInterpret}
              disabled={interpreting || cellGemmaLoading}
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-700 hover:border-cyan-500 rounded text-[11px] font-mono text-slate-300 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 text-cyan-400 ${interpreting ? 'animate-spin' : ''}`} />
              {interpreting ? 'Translating...' : 'Re-Interpret'}
            </button>
          </div>
        </div>

        {interpreting && (
          <div className="p-3 bg-[#070B12] border border-cyan-900/50 rounded flex items-center gap-2.5 font-mono text-[11px] text-cyan-300">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>
              Translating {runResult.raw_ranked_shifts.length} exact CellGemma gene shifts through the Pathology
              Reasoning Engine for plain-English pathway &amp; immunotherapy vulnerability narration...
            </span>
          </div>
        )}

        {interpretationError && !interpreting && (
          <div className="p-3 bg-rose-950/30 border border-rose-800/60 rounded flex flex-wrap items-center justify-between gap-2 text-rose-300">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Biological Interpreter Unavailable</div>
                <div className="text-[11px] text-rose-200/90 mt-0.5">{interpretationError}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onRetryInterpret}
              className="px-2.5 py-1 text-[11px] font-mono border border-rose-700 hover:border-rose-400 rounded text-rose-200"
            >
              Retry
            </button>
          </div>
        )}

        {interpretation && !interpreting && (
          <div className="space-y-3">
            <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-1.5">
              <div className="text-sm font-semibold text-slate-100">{interpretation.headline}</div>
              <p className="text-xs text-slate-300 leading-relaxed">{interpretation.plain_english_summary}</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {/* Triggered Pathways */}
              <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-wider text-cyan-400">
                  Triggered Biological Pathways
                </div>
                <div className="space-y-2">
                  {interpretation.triggered_pathways.map((p, idx) => (
                    <div key={idx} className="pb-2 border-b border-slate-800/70 last:border-0 last:pb-0 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-slate-200">{p.pathway}</span>
                        <span className="font-mono text-[10px] text-cyan-300">
                          {p.supporting_genes.join(', ')}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{p.explanation}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Tumor Fate & Immunotherapy / CAR-T Vulnerability */}
              <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3" /> Tumor Fate &amp; Immunotherapy / CAR-T Vulnerability
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {interpretation.tumor_fate_assessment.summary}
                </p>
                <div className="p-2 bg-emerald-950/20 border border-emerald-900/50 rounded text-[11px] text-emerald-200 leading-relaxed">
                  <span className="font-mono text-[10px] uppercase text-emerald-400 block mb-0.5">
                    Immunotherapy / CAR-T Readout
                  </span>
                  {interpretation.tumor_fate_assessment.immunotherapy_vulnerability}
                </div>
              </div>

              {/* Next Combination & Wet-Lab Validation Steps */}
              <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-wider text-purple-300 flex items-center gap-1">
                  <FlaskConical className="w-3 h-3" /> Suggested Combinations &amp; Wet-Lab Steps
                </div>
                <div className="space-y-1">
                  <div className="text-[10px] font-mono text-slate-400">Next Combination Candidates:</div>
                  <ul className="list-disc list-inside text-[11px] text-slate-300 space-y-0.5">
                    {interpretation.next_steps.combination_suggestions.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1 pt-1 border-t border-slate-800/70">
                  <div className="text-[10px] font-mono text-slate-400">Wet-Lab Validation Assays:</div>
                  <ul className="list-disc list-inside text-[11px] text-slate-300 space-y-0.5">
                    {interpretation.next_steps.wet_lab_validations.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {interpretationMeta && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500 pt-1 border-t border-slate-800/70">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    Narrated by {interpretationMeta.modelUsed} · {interpretationMeta.tokensUsed} tokens ·{' '}
                    {interpretationMeta.latencyMs} ms
                  </span>
                  {interpretationMeta.groundingAudit && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                        interpretationMeta.groundingAudit.strictlyGrounded
                          ? 'border-emerald-800/70 bg-emerald-950/35 text-emerald-300'
                          : 'border-amber-800/70 bg-amber-950/35 text-amber-300'
                      }`}
                      title={
                        interpretationMeta.groundingAudit.strictlyGrounded
                          ? 'Every cited supporting gene was verified against CellGemma raw output.'
                          : `Stripped off-list gene(s): ${interpretationMeta.groundingAudit.ungroundedGenesRemoved.join(', ')}`
                      }
                    >
                      <CheckCircle2 className="w-2.5 h-2.5" />
                      {interpretationMeta.groundingAudit.strictlyGrounded
                        ? `Grounded: ${interpretationMeta.groundingAudit.citedGenes.length} cited genes verified in CellGemma output`
                        : `Grounded Audit: stripped ${interpretationMeta.groundingAudit.ungroundedGenesRemoved.length} off-list gene(s)`}
                    </span>
                  )}
                </div>
                {interpretationMeta.failoverNote && (
                  <span className="text-amber-400">{interpretationMeta.failoverNote}</span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible CellGemma Raw Output Panel */}
      <div className="border border-slate-800/90 bg-[#0D131F] rounded-md overflow-hidden text-xs">
        <button
          type="button"
          onClick={() => setRawOpen((v) => !v)}
          className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-900/40 transition-colors text-left"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-semibold tracking-wider text-slate-200 uppercase">CellGemma Raw Output</span>
            <span className="font-mono text-[10.5px] text-cyan-300 px-1.5 py-0.5 bg-cyan-950/50 border border-cyan-900/60 rounded">
              {runResult.model_version}
            </span>
            <span
              className={`inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                runResult.mode === 'local'
                  ? 'border-emerald-800/70 bg-emerald-950/40 text-emerald-300'
                  : 'border-amber-800/70 bg-amber-950/40 text-amber-300'
              }`}
            >
              {runResult.mode === 'local' ? <Wifi className="w-2.5 h-2.5" /> : <WifiOff className="w-2.5 h-2.5" />}
              {runResult.mode === 'local' ? 'Local Connected' : 'Preview Mode'}
            </span>
            {runResult.mode === 'local' && runResult.device && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900/70 text-cyan-300">
                {runResult.device}
              </span>
            )}
            {runResult.mode === 'local' && typeof runResult.cached === 'boolean' && (
              <span
                className={`inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                  runResult.cached
                    ? 'border-cyan-800/70 bg-cyan-950/40 text-cyan-300'
                    : 'border-slate-700 bg-slate-900/70 text-slate-300'
                }`}
              >
                <Zap className="w-2.5 h-2.5" />
                {runResult.cached ? 'LRU Cache Hit' : 'Live Inference'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 font-mono text-[10.5px] text-slate-400">
            <span>
              +{upregulated.length} up / -{downregulated.length} down · {runResult.latencyMs} ms
            </span>
            {rawOpen ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </div>
        </button>

        {rawOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-3">
            {runResult.fallbackReason && (
              <div className="p-2 bg-amber-950/25 border border-amber-800/50 rounded flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-amber-300">
                <span>{runResult.fallbackReason}</span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="underline hover:text-amber-200"
                >
                  Configure Endpoint
                </button>
              </div>
            )}

            {/* Ranked Shift Tokens */}
            <div className="space-y-1">
              <div className="font-mono text-[10px] uppercase text-slate-400">raw_ranked_shifts</div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                {runResult.raw_ranked_shifts.map((shift, idx) => {
                  const isUp = !shift.startsWith('-');
                  return (
                    <span
                      key={`${shift}-${idx}`}
                      className={`px-2 py-0.5 rounded border ${
                        isUp
                          ? 'bg-emerald-950/40 border-emerald-800/70 text-emerald-300'
                          : 'bg-rose-950/40 border-rose-800/70 text-rose-300'
                      }`}
                    >
                      {shift}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Upregulated vs Downregulated Log-Fold Change Breakdown */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Top Upregulated (+GENE) */}
              <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-2">
                <div className="flex items-center justify-between font-mono text-[10.5px] text-emerald-400 border-b border-slate-800 pb-1">
                  <span>Top Upregulated (+GENE)</span>
                  <span>log2FC</span>
                </div>
                {upregulated.length === 0 ? (
                  <div className="text-[11px] text-slate-500 font-mono">No upregulated genes in this shift profile.</div>
                ) : (
                  <div className="space-y-1.5 font-mono text-[11px]">
                    {upregulated.map((item) => {
                      const pct = Math.min(100, (Math.abs(item.log_fold_change) / maxAbsLfc) * 100);
                      return (
                        <div key={item.gene} className="space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="text-emerald-300 font-semibold">+{item.gene}</span>
                            <span className="text-slate-200 tabular-nums">+{item.log_fold_change.toFixed(2)}</span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-900 rounded overflow-hidden">
                            <div className="h-full bg-emerald-500/80 rounded" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Top Downregulated (-GENE) */}
              <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-2">
                <div className="flex items-center justify-between font-mono text-[10.5px] text-rose-400 border-b border-slate-800 pb-1">
                  <span>Top Downregulated (-GENE)</span>
                  <span>log2FC</span>
                </div>
                {downregulated.length === 0 ? (
                  <div className="text-[11px] text-slate-500 font-mono">No downregulated genes in this shift profile.</div>
                ) : (
                  <div className="space-y-1.5 font-mono text-[11px]">
                    {downregulated.map((item) => {
                      const pct = Math.min(100, (Math.abs(item.log_fold_change) / maxAbsLfc) * 100);
                      return (
                        <div key={item.gene} className="space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="text-rose-300 font-semibold">-{item.gene}</span>
                            <span className="text-slate-200 tabular-nums">{item.log_fold_change.toFixed(2)}</span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-900 rounded overflow-hidden">
                            <div className="h-full bg-rose-500/80 rounded" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
