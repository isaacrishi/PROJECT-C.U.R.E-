import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Dna,
  Layers,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  CELLGEMMA_CELL_LINES,
  fetchServerCellGemmaStatus,
  type CellGemmaConfig,
  type CellGemmaConnectionStatus,
  type CellGemmaServerStatusResponse,
  type CellularOperationType,
} from '../services/cellGemmaService';
import type { User } from '../types';

const CELLULAR_OPERATIONS: Array<{ value: CellularOperationType; label: string; desc: string }> = [
  {
    value: 'pathology_interpretation',
    label: 'Pathology Interpretation',
    desc: 'End-to-end morphology + CellGemma transcriptomic pathology synthesis',
  },
  {
    value: 'cell_image_interpretation',
    label: 'Cell Image Interpretation',
    desc: 'Interpret segmented histopathology slide features through CellGemma',
  },
  {
    value: 'morphology_analysis',
    label: 'Morphology Analysis',
    desc: 'Cross-correlate nuclear pleomorphism, circularity, and H&E optics with gene shifts',
  },
  {
    value: 'classification',
    label: 'Cellular Classification',
    desc: 'Classify cellular phenotype, proliferative vs apoptotic fate, and resistance state',
  },
  {
    value: 'pattern_recognition',
    label: 'Pattern Recognition',
    desc: 'Identify co-regulated HGNC gene modules and spatial-morphological signatures',
  },
  {
    value: 'biological_reasoning',
    label: 'Cell-Level Biological Reasoning',
    desc: 'Authoritative single-cell mechanistic reasoning without LLM substitution',
  },
];

interface CellGemmaPathologyPanelProps {
  user: User | null;
  activeProjectId: string | null;
  selectedImage: {
    id: string;
    title: string;
    stain_type: string;
    magnification: string;
    tissue_origin: string;
  } | null;
  cellularResult: any | null;
  opticalMetrics: {
    meanLuminance: number;
    hematoxylinIndex: number;
    eosinIndex: number;
    darkNucleiPixelPct: number;
  } | null;
  roiAnnotations: Array<{ label: string; notes: string }>;
  cellGemmaConfig?: CellGemmaConfig;
  cellGemmaStatus?: CellGemmaConnectionStatus;
  onOpenCellGemmaSettings?: () => void;
  onOpenAuth: () => void;
  onSlideAnalyzed?: () => void;
}

export const CellGemmaPathologyPanel: React.FC<CellGemmaPathologyPanelProps> = ({
  user,
  activeProjectId,
  selectedImage,
  cellularResult,
  opticalMetrics,
  roiAnnotations,
  cellGemmaConfig,
  onOpenCellGemmaSettings,
  onOpenAuth,
  onSlideAnalyzed,
}) => {
  const [operation, setOperation] = useState<CellularOperationType>('pathology_interpretation');
  const [cellLine, setCellLine] = useState<string>(CELLGEMMA_CELL_LINES[0].value);
  const [perturbationContext, setPerturbationContext] = useState<string>('');
  const [researchQuestion, setResearchQuestion] = useState<string>('');

  const [serverStatus, setServerStatus] = useState<CellGemmaServerStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  const [running, setRunning] = useState(false);
  const [pipelineError, setPipelineError] = useState<{
    message: string;
    code?: string;
    remediation?: string;
  } | null>(null);
  const [activePipelineResult, setActivePipelineResult] = useState<any | null>(null);
  const [savedReports, setSavedReports] = useState<any[]>([]);

  const refreshMonitor = async () => {
    setStatusLoading(true);
    try {
      const res = await fetchServerCellGemmaStatus(cellGemmaConfig?.endpointUrl);
      setServerStatus(res);
    } catch {
      setServerStatus(null);
    } finally {
      setStatusLoading(false);
    }
  };

  const loadReports = async () => {
    if (!user) {
      setSavedReports([]);
      return;
    }
    try {
      const qs = new URLSearchParams();
      if (selectedImage?.id) qs.set('imageId', selectedImage.id);
      else if (activeProjectId) qs.set('projectId', activeProjectId);
      const q = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiFetch<{ reports: any[] }>(`/api/cellgemma/pathology/reports${q}`);
      setSavedReports(res.reports || []);
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    refreshMonitor();
  }, [cellGemmaConfig?.endpointUrl]);

  useEffect(() => {
    loadReports();
  }, [user?.id, activeProjectId, selectedImage?.id]);

  const handleRunPathologyPipeline = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setRunning(true);
    setPipelineError(null);
    try {
      const morphometry: Record<string, number> = {};
      if (cellularResult) {
        if (typeof cellularResult.cellCount === 'number') morphometry.cellCount = cellularResult.cellCount;
        if (typeof cellularResult.cellDensityPerMm2 === 'number')
          morphometry.cellDensityPerMm2 = cellularResult.cellDensityPerMm2;
        if (typeof cellularResult.nuclearAreaFractionPct === 'number')
          morphometry.nuclearAreaFractionPct = cellularResult.nuclearAreaFractionPct;
        if (typeof cellularResult.summary?.meanAreaUm2 === 'number')
          morphometry.meanAreaUm2 = cellularResult.summary.meanAreaUm2;
        if (typeof cellularResult.summary?.medianAreaUm2 === 'number')
          morphometry.medianAreaUm2 = cellularResult.summary.medianAreaUm2;
        if (typeof cellularResult.summary?.meanDiameterUm === 'number')
          morphometry.meanDiameterUm = cellularResult.summary.meanDiameterUm;
        if (typeof cellularResult.summary?.meanCircularity === 'number')
          morphometry.meanCircularity = cellularResult.summary.meanCircularity;
        if (typeof cellularResult.summary?.meanEccentricity === 'number')
          morphometry.meanEccentricity = cellularResult.summary.meanEccentricity;
        if (typeof cellularResult.summary?.pleomorphismAreaCvPct === 'number')
          morphometry.pleomorphismAreaCvPct = cellularResult.summary.pleomorphismAreaCvPct;
      }
      if (opticalMetrics) {
        morphometry.hematoxylinIndex = opticalMetrics.hematoxylinIndex;
        morphometry.eosinIndex = opticalMetrics.eosinIndex;
        morphometry.darkNucleiPixelPct = opticalMetrics.darkNucleiPixelPct;
        morphometry.meanLuminancePct = opticalMetrics.meanLuminance;
      }

      const res = await fetch('/api/cellgemma/pathology/analyze', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: activeProjectId,
          imageId: selectedImage?.id ?? null,
          operation,
          cellLine,
          tissueOrigin: selectedImage?.tissue_origin || undefined,
          stainType: selectedImage?.stain_type || 'H&E',
          magnification: selectedImage?.magnification || '20x',
          perturbationContext: perturbationContext.trim() || undefined,
          researchQuestion: researchQuestion.trim() || undefined,
          roiAnnotations: roiAnnotations.map((a) => (a.notes ? `${a.label}: ${a.notes}` : a.label)),
          morphometry: Object.keys(morphometry).length > 0 ? morphometry : undefined,
          endpointUrl: cellGemmaConfig?.endpointUrl,
          timeoutMs: cellGemmaConfig?.timeoutMs,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPipelineError({
          message: data.error || `CellGemma pipeline failed (HTTP ${res.status}).`,
          code: data.code,
          remediation: data.remediation,
        });
        await refreshMonitor();
        return;
      }
      setActivePipelineResult(data);
      await Promise.all([loadReports(), refreshMonitor()]);
      onSlideAnalyzed?.();
    } catch (err) {
      setPipelineError({
        message: err instanceof Error ? err.message : 'Unable to reach C.U.R.E. CellGemma pathology endpoint.',
      });
    } finally {
      setRunning(false);
    }
  };

  const handleDeleteReport = async (id: string) => {
    try {
      await apiFetch(`/api/cellgemma/pathology/reports/${id}`, { method: 'DELETE' });
      if (activePipelineResult?.savedReportId === id || activePipelineResult?.report?.reportId === id) {
        setActivePipelineResult(null);
      }
      await loadReports();
    } catch {
      // ignore
    }
  };

  const exportReportJson = (payload: any) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cure-cellgemma-pathology-${payload?.report?.reportId || 'report'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const monitor = serverStatus?.monitor;
  const isConnected = monitor?.status === 'connected';
  const report = activePipelineResult?.report;
  const researchIntel = activePipelineResult?.researchIntelligence;
  const stages = activePipelineResult?.pipelineStages || [];

  return (
    <section className="border border-emerald-800/70 bg-gradient-to-br from-[#0B141D] via-[#0D131F] to-[#081018] rounded-md p-5 space-y-4">
      {/* Architecture Header & Live Local Connection Monitor */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-900/60 pb-3.5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[11px] font-mono text-emerald-400">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>
              CENTRAL AUTHORITATIVE ARCHITECTURE · C.U.R.E. Core → Local CellGemma → Pathology Reasoning Engine → Research Intelligence
            </span>
          </div>
          <h2 className="text-base font-semibold text-slate-100">
            CellGemma Cellular Intelligence &amp; Pathology Reasoning Engine
          </h2>
          <p className="text-xs text-slate-400">
            Local-first execution powered directly by <span className="font-mono text-emerald-300">google/cellgemma-e4b</span>.
            100% on-device cellular reasoning with zero cloud dependency and zero general-LLM substitution.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border font-mono text-[11px] ${
              isConnected
                ? 'border-emerald-700/80 bg-emerald-950/40 text-emerald-300'
                : monitor?.status === 'wrong_service'
                  ? 'border-rose-700/80 bg-rose-950/40 text-rose-300'
                  : 'border-amber-700/80 bg-amber-950/35 text-amber-300'
            }`}
          >
            {isConnected ? <Wifi className="w-3.5 h-3.5 shrink-0" /> : <WifiOff className="w-3.5 h-3.5 shrink-0" />}
            <span>
              {isConnected
                ? `Local CellGemma Online · ${monitor?.device || 'local'} (${monitor?.latencyMs ?? 0}ms)`
                : monitor?.status === 'wrong_service'
                  ? 'Port Conflict (Non-CellGemma Service)'
                  : monitor?.status === 'degraded'
                    ? 'CellGemma Loading / Degraded'
                    : 'Local CellGemma Offline'}
            </span>
          </div>
          <button
            type="button"
            onClick={refreshMonitor}
            disabled={statusLoading}
            className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono border border-slate-700 hover:border-emerald-500 rounded text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${statusLoading ? 'animate-spin' : ''}`} /> Monitor
          </button>
          {onOpenCellGemmaSettings && (
            <button
              type="button"
              onClick={onOpenCellGemmaSettings}
              className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono border border-slate-700 hover:border-cyan-500 rounded text-slate-200"
            >
              <Settings className="w-3 h-3" /> Endpoint
            </button>
          )}
        </div>
      </div>

      {/* Live Connection Monitor Diagnostic Strip when not connected */}
      {monitor && !isConnected && (
        <div className="p-3 border border-amber-800/70 bg-amber-950/20 rounded text-xs space-y-1.5">
          <div className="flex items-center gap-1.5 font-mono text-[11px] text-amber-300 font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              Local CellGemma Connection Monitor ({monitor.endpointOrigin}) — Live Weights Required
            </span>
          </div>
          <p className="text-slate-300 leading-relaxed">{monitor.lastError}</p>
          {monitor.remediation && (
            <div className="font-mono text-[10.5px] text-cyan-300 bg-[#070B12] border border-slate-800 px-2.5 py-1.5 rounded">
              {monitor.remediation}
            </div>
          )}
        </div>
      )}

      {/* Operation & Specimen Context Controls */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
        <div className="space-y-1">
          <label className="text-[11px] font-mono text-slate-400">CellGemma Cellular Operation</label>
          <select
            value={operation}
            onChange={(e) => setOperation(e.target.value as CellularOperationType)}
            className="w-full px-2.5 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
          >
            {CELLULAR_OPERATIONS.map((op) => (
              <option key={op.value} value={op.value}>
                {op.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-mono text-slate-400">Cellular Model / Line Context</label>
          <select
            value={cellLine}
            onChange={(e) => setCellLine(e.target.value)}
            className="w-full px-2.5 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
          >
            {CELLGEMMA_CELL_LINES.map((cl) => (
              <option key={cl.value} value={cl.value}>
                {cl.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-mono text-slate-400">Perturbation / Treatment Context (optional)</label>
          <input
            value={perturbationContext}
            onChange={(e) => setPerturbationContext(e.target.value)}
            placeholder="e.g., Osimertinib 3.2 uM or IFN-gamma"
            className="w-full px-2.5 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-mono text-slate-400">Focused Pathology Question (optional)</label>
          <input
            value={researchQuestion}
            onChange={(e) => setResearchQuestion(e.target.value)}
            placeholder="e.g., Assess pleomorphism & immune state"
            className="w-full px-2.5 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
          />
        </div>
      </div>

      {/* Attached Evidence Summary + Authoritative Run Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#070B12] border border-slate-800 rounded p-3 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-mono text-slate-300">
          <span>
            Slide:{' '}
            <span className="text-cyan-300">{selectedImage ? selectedImage.title : 'Transcriptomic-only (no slide)'}</span>
          </span>
          <span>
            Engine A Morphometry:{' '}
            <span className={cellularResult ? 'text-emerald-300' : 'text-slate-500'}>
              {cellularResult ? `${cellularResult.cellCount} cells attached` : 'Not yet segmented'}
            </span>
          </span>
          <span>
            H&amp;E Optics:{' '}
            <span className={opticalMetrics ? 'text-emerald-300' : 'text-slate-500'}>
              {opticalMetrics ? `H=${opticalMetrics.hematoxylinIndex}` : 'Not measured'}
            </span>
          </span>
          <span>
            ROI Notes: <span className="text-cyan-300">{roiAnnotations.length}</span>
          </span>
        </div>

        <button
          type="button"
          onClick={handleRunPathologyPipeline}
          disabled={running}
          className="flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {running ? 'Running Local CellGemma Pipeline...' : 'Run CellGemma Pathology Reasoning'}
        </button>
      </div>

      {/* Explicit Non-Fabricating Error Banner */}
      {pipelineError && (
        <div className="p-3.5 border border-rose-800/80 bg-rose-950/30 rounded text-xs space-y-1.5">
          <div className="font-mono text-[11px] font-semibold text-rose-300 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {pipelineError.code || 'CELLGEMMA_ERROR'} — Live Local CellGemma Inference Required (No Mock Fallback)
            </span>
          </div>
          <p className="text-rose-200 leading-relaxed">{pipelineError.message}</p>
          {pipelineError.remediation && (
            <div className="font-mono text-[10.5px] text-cyan-300 bg-[#070B12] border border-rose-900/60 px-2.5 py-1.5 rounded">
              Remediation: {pipelineError.remediation}
            </div>
          )}
        </div>
      )}

      {/* Structured Pathology Reasoning Output */}
      {report && (
        <div className="space-y-4 pt-2 border-t border-emerald-900/50">
          {/* 4-Stage Pipeline Trace */}
          {stages.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {stages.map((st: any, idx: number) => (
                <div
                  key={st.stage}
                  className="p-2.5 border border-slate-800 bg-[#070B12] rounded space-y-1 text-[11px]"
                >
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-emerald-400 font-semibold">
                      0{idx + 1} · {st.stage.replace(/_/g, ' ')}
                    </span>
                    <span className="text-slate-400">{st.durationMs}ms</span>
                  </div>
                  <p className="text-slate-300 leading-snug">{st.summary}</p>
                </div>
              ))}
            </div>
          )}

          {/* Executive Summary + Provenance Actions */}
          <div className="border border-emerald-800/60 bg-[#070B12] rounded p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
                  <span className="text-emerald-300 font-semibold">
                    {report.authoritativeModel.modelVersion} ({report.authoritativeModel.device})
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-cyan-300">{report.authoritativeModel.endpointUsed}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">{report.authoritativeModel.inferenceMs} ms</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Non-Fabrication Grounding:{' '}
                    {report.groundingAudit.strictlyGrounded ? 'VERIFIED' : 'AUDITED'}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-slate-100">{report.executiveFindings.headline}</h3>
              </div>

              <button
                type="button"
                onClick={() => exportReportJson(activePipelineResult)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-mono border border-slate-700 hover:border-cyan-500 rounded text-slate-200"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" /> Export Report JSON
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">{report.executiveFindings.structuredSynthesis}</p>

            {/* 4 Quantitative Cellular Drives */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 font-mono text-[11px]">
              <div className="p-2.5 border border-slate-800 bg-[#0A0F18] rounded">
                <div className="text-slate-400 text-[10px]">Apoptosis Drive</div>
                <div className="text-sm font-semibold text-emerald-300 mt-0.5">
                  {(report.quantitativeDrives.apoptosisDrive * 100).toFixed(0)}%
                </div>
              </div>
              <div className="p-2.5 border border-slate-800 bg-[#0A0F18] rounded">
                <div className="text-slate-400 text-[10px]">Cell Stress Drive</div>
                <div className="text-sm font-semibold text-amber-300 mt-0.5">
                  {(report.quantitativeDrives.cellStressDrive * 100).toFixed(0)}%
                </div>
              </div>
              <div className="p-2.5 border border-slate-800 bg-[#0A0F18] rounded">
                <div className="text-slate-400 text-[10px]">Immune Vulnerability</div>
                <div className="text-sm font-semibold text-cyan-300 mt-0.5">
                  {(report.quantitativeDrives.immuneVulnerabilityDrive * 100).toFixed(0)}%
                </div>
              </div>
              <div className="p-2.5 border border-slate-800 bg-[#0A0F18] rounded">
                <div className="text-slate-400 text-[10px]">Adaptive Resistance</div>
                <div className="text-sm font-semibold text-rose-300 mt-0.5">
                  {(report.quantitativeDrives.adaptationResistanceDrive * 100).toFixed(0)}%
                </div>
              </div>
            </div>
          </div>

          {/* Two-Column Deep Reasoning: Morphology Concordance + Grounded Pathways */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="border border-slate-800 bg-[#070B12] rounded p-4 space-y-2.5">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-mono text-[11px] font-semibold text-cyan-300 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" /> Morphology-Transcriptome Concordance
                </span>
                <span className="font-mono text-[10px] uppercase px-2 py-0.5 border border-slate-700 rounded text-slate-200">
                  {report.morphologyAssessment.concordanceStatus.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="text-[11px] text-slate-300">
                <span className="text-slate-400 font-mono">Nuclear Metrics: </span>
                {report.morphologyAssessment.nuclearMetricsSummary}
              </div>
              <div className="text-[11px] text-slate-300">
                <span className="text-slate-400 font-mono">Stain Optics: </span>
                {report.morphologyAssessment.stainOpticalSummary}
              </div>
              <ul className="space-y-1 text-[11px] text-slate-300 list-disc pl-4">
                {report.morphologyAssessment.morphologicalIndicators.map((ind: string, i: number) => (
                  <li key={i}>{ind}</li>
                ))}
              </ul>
              <div className="pt-2 border-t border-slate-800/80 space-y-1">
                <div className="font-mono text-[10.5px] text-emerald-300">CellGemma Raw Ranked Shifts</div>
                <div className="flex flex-wrap gap-1.5">
                  {(report.cellGemmaEvidence.decoded_expression || []).slice(0, 14).map((g: any) => (
                    <span
                      key={g.gene}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                        g.log_fold_change >= 0
                          ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-300'
                          : 'border-rose-800/70 bg-rose-950/30 text-rose-300'
                      }`}
                    >
                      {g.log_fold_change >= 0 ? '+' : ''}
                      {g.gene} ({g.log_fold_change.toFixed(2)})
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="border border-slate-800 bg-[#070B12] rounded p-4 space-y-2.5">
              <div className="font-mono text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                <Dna className="w-3.5 h-3.5" /> Grounded Pathway &amp; Pattern Reasoning
              </div>
              {report.pathwayFindings.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  No canonical core pathway modules matched returned HGNC symbols; inspect raw_ranked_shifts directly.
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {report.pathwayFindings.map((pw: any) => (
                    <div key={pw.pathwayId} className="p-2.5 border border-slate-800/90 bg-[#0A0F18] rounded space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100 text-[11.5px]">{pw.pathwayName}</span>
                        <span className="font-mono text-[10px] uppercase text-cyan-300">{pw.direction}</span>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-relaxed">{pw.mechanisticInterpretation}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Research Intelligence & Wet-Lab Validation Panel */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="border border-slate-800 bg-[#070B12] rounded p-4 space-y-2">
              <div className="font-mono text-[11px] font-semibold text-cyan-300 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                <Layers className="w-3.5 h-3.5" /> Research Intelligence · Hypotheses &amp; Local Literature
              </div>
              {(researchIntel?.candidateHypotheses || []).map((hyp: any, idx: number) => (
                <div key={idx} className="p-2.5 border border-slate-800 bg-[#0A0F18] rounded space-y-1">
                  <div className="font-semibold text-slate-100 text-[11.5px]">{hyp.title}</div>
                  <p className="text-[11px] text-slate-300">{hyp.proposedMechanism}</p>
                  <div className="font-mono text-[10px] text-emerald-300">
                    Grounded Genes: {(hyp.supportingCellGemmaGenes || []).join(', ')}
                  </div>
                </div>
              ))}
              {researchIntel?.linkedProjectLiterature?.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="font-mono text-[10px] text-slate-400">Matched Local Project Literature</div>
                  {researchIntel.linkedProjectLiterature.map((lit: any) => (
                    <div key={lit.id} className="text-[11px] text-slate-300">
                      <span className="font-mono text-cyan-300">{lit.identifier}</span> — {lit.title} (
                      <span className="font-mono text-emerald-300">{lit.matchedGenes.join(', ')}</span>)
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border border-slate-800 bg-[#070B12] rounded p-4 space-y-2">
              <div className="font-mono text-[11px] font-semibold text-amber-300 flex items-center gap-1.5 border-b border-slate-800 pb-2">
                <ShieldCheck className="w-3.5 h-3.5" /> Wet-Lab Validation &amp; Provenance Boundaries
              </div>
              <ul className="space-y-1 text-[11px] text-slate-300 list-disc pl-4">
                {(report.wetLabValidationPanel.recommendedAssays || []).map((assay: string, idx: number) => (
                  <li key={idx}>{assay}</li>
                ))}
              </ul>
              <div className="pt-2 border-t border-slate-800/80 space-y-1 text-[10.5px] text-slate-400 font-mono">
                <div>SHA-256 Provenance: {report.groundingAudit.sha256Provenance}</div>
                <div className="text-amber-300/90">{report.researchBoundaryDisclaimer}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Persisted Pathology Reasoning Reports History */}
      {savedReports.length > 0 && (
        <div className="pt-3 border-t border-slate-800/80 space-y-2">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Persisted CellGemma Pathology Reasoning Reports ({savedReports.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {savedReports.slice(0, 6).map((row) => (
              <div
                key={row.id}
                className="p-2.5 border border-slate-800 bg-[#070B12] rounded flex items-start justify-between gap-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setActivePipelineResult(row)}
                  className="text-left flex-1 min-w-0 space-y-0.5"
                >
                  <div className="font-medium text-slate-100 truncate">
                    {row.report?.executiveFindings?.headline || `${row.operation} · ${row.cell_line}`}
                  </div>
                  <div className="font-mono text-[10px] text-emerald-300">
                    {row.model_version} ({row.device}) · {row.concordance_status}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {row.created_at} · {row.execution_ms}ms
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteReport(row.id)}
                  title="Delete report"
                  className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
