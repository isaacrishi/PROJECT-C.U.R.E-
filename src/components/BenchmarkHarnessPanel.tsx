import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FlaskConical,
  Play,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  onOpenAuth: () => void;
  onRunCompleted?: () => void;
}

interface BenchmarkCaseRef {
  id: string;
  cellLine: string;
  cancerType: string;
  perturbationName: string;
  doseOrContext: string;
  expectedSensitivity: 'sensitive' | 'resistant';
  citationPmid: string;
  sourceCohort: string;
}

interface DatasetOverview {
  referenceCohort: {
    id: string;
    name: string;
    caseCount: number;
    sha256: string;
    cellLines: string[];
    cases: BenchmarkCaseRef[];
  };
  deterministicSuite: {
    id: string;
    name: string;
    caseCount: number;
  };
  cellGemmaReadiness: {
    status: string;
    ready: boolean;
    modelVersion: string | null;
    device: string | null;
    endpointOrigin: string;
    startCommand: string;
  };
}

interface BenchmarkRunItem {
  id: string;
  suite_name: string;
  mode: 'deterministic_engines' | 'cellgemma_perturbation' | 'combined';
  dataset_name: string;
  dataset_sha256: string;
  cellgemma_model: string;
  cellgemma_endpoint: string;
  summary: Record<string, any>;
  cases: any[];
  markdown_report: string;
  execution_ms: number;
  created_at: string;
}

export const BenchmarkHarnessPanel: React.FC<Props> = ({
  user,
  activeProjectId,
  onOpenAuth,
  onRunCompleted,
}) => {
  const [datasets, setDatasets] = useState<DatasetOverview | null>(null);
  const [runs, setRuns] = useState<BenchmarkRunItem[]>([]);
  const [selectedRun, setSelectedRun] = useState<BenchmarkRunItem | null>(null);
  const [customCsv, setCustomCsv] = useState<string>('');
  const [customCsvName, setCustomCsvName] = useState<string>('');
  const [runningMode, setRunningMode] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; remediation?: string } | null>(null);
  const [showCohortTable, setShowCohortTable] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const loadBenchmarkState = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const [dsRes, runsRes] = await Promise.all([
        apiFetch<DatasetOverview>('/api/benchmarks/datasets'),
        user ? apiFetch<{ runs: BenchmarkRunItem[] }>(`/api/benchmarks/runs${qs}`) : Promise.resolve({ runs: [] }),
      ]);
      setDatasets(dsRes);
      setRuns(runsRes.runs || []);
      if (!selectedRun && runsRes.runs?.length) {
        setSelectedRun(runsRes.runs[0]);
      }
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    loadBenchmarkState();
  }, [activeProjectId, user?.id]);

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCustomCsv(text);
    setCustomCsvName(file.name);
    if (fileRef.current) fileRef.current.value = '';
  };

  const executeBenchmark = async (mode: 'deterministic_engines' | 'cellgemma_perturbation' | 'combined') => {
    if (!user) return onOpenAuth();
    setRunningMode(mode);
    setError(null);
    try {
      const res = await fetch('/api/benchmarks/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          mode,
          projectId: activeProjectId,
          customCsv: customCsv.trim() ? customCsv : undefined,
          datasetName: customCsvName || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError({
          message: json.error || `Benchmark failed (HTTP ${res.status}).`,
          remediation: json.remediation,
        });
        return;
      }
      if (json.run) {
        setSelectedRun(json.run);
        setRuns((prev) => [json.run, ...prev.filter((r) => r.id !== json.run.id)]);
      }
      onRunCompleted?.();
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Benchmark request failed.',
      });
    } finally {
      setRunningMode(null);
    }
  };

  const triggerDownload = (runId: string, format: 'markdown' | 'json' | 'csv') => {
    const url = `/api/benchmarks/runs/${encodeURIComponent(runId)}/export?format=${format}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = `cure-benchmark-${runId}.${format === 'markdown' ? 'md' : format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const cgReady = Boolean(datasets?.cellGemmaReadiness?.ready);

  return (
    <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-300">
            <FlaskConical className="w-4 h-4" />
            <span>SCIENTIFIC PERTURBATION & CORE ENGINE BENCHMARK HARNESS</span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Evaluates C.U.R.E.&apos;s deterministic biomedical engines (A/B/C/E) and live local{' '}
            <span className="font-mono text-slate-200">google/cellgemma-e4b</span> weights against curated LINCS L1000 /
            DepMap PRISM ground truth or investigator-uploaded CSV cohorts. Zero mock fabrication when offline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
          <span
            className={`px-2 py-1 rounded border whitespace-nowrap ${
              cgReady
                ? 'border-emerald-700/70 bg-emerald-950/30 text-emerald-300'
                : 'border-amber-700/70 bg-amber-950/30 text-amber-300'
            }`}
          >
            CellGemma: {cgReady ? `${datasets?.cellGemmaReadiness.modelVersion} (${datasets?.cellGemmaReadiness.device})` : 'LOCAL WEIGHTS OFFLINE'}
          </span>
          <button
            type="button"
            onClick={() => setShowCohortTable((v) => !v)}
            className="px-2.5 py-1 rounded border border-slate-700 hover:border-cyan-500 text-slate-300 whitespace-nowrap"
          >
            {showCohortTable ? 'Hide Cohort' : `Reference Cohort (n=${datasets?.referenceCohort.caseCount ?? 8})`}
          </button>
        </div>
      </div>

      {/* Execution Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => executeBenchmark('deterministic_engines')}
          disabled={Boolean(runningMode)}
          className="px-3.5 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-slate-950 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Play className="w-3.5 h-3.5" />
          {runningMode === 'deterministic_engines'
            ? 'Running Engines A/B/C/E...'
            : 'Run Deterministic Engines Benchmark (A/B/C/E)'}
        </button>

        <button
          type="button"
          onClick={() => executeBenchmark('cellgemma_perturbation')}
          disabled={Boolean(runningMode)}
          className="px-3.5 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Cpu className="w-3.5 h-3.5" />
          {runningMode === 'cellgemma_perturbation'
            ? 'Benchmarking Live Local CellGemma...'
            : customCsv
            ? `Run Live CellGemma on ${customCsvName}`
            : 'Run Live CellGemma Perturbation Suite (LINCS/DepMap)'}
        </button>

        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          onChange={handleUploadCsv}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={Boolean(runningMode)}
          className="px-3 py-2 text-xs font-mono border border-slate-700 hover:border-slate-500 text-slate-200 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" />
          {customCsvName ? `CSV Loaded: ${customCsvName}` : 'Upload Custom Ground-Truth CSV'}
        </button>

        {customCsvName && (
          <button
            type="button"
            onClick={() => {
              setCustomCsv('');
              setCustomCsvName('');
            }}
            className="text-[11px] font-mono text-slate-400 hover:text-rose-300 underline"
          >
            Reset to LINCS/DepMap Cohort
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded border border-rose-800/80 bg-rose-950/35 text-xs space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{error.message}</span>
          </div>
          {error.remediation && (
            <div className="font-mono text-[11px] text-amber-200/90 pl-6">
              Remediation: {error.remediation}
            </div>
          )}
        </div>
      )}

      {/* Optional Reference Cohort Preview */}
      {showCohortTable && datasets?.referenceCohort.cases && (
        <div className="overflow-x-auto bg-[#070B12] border border-slate-800 rounded p-3">
          <div className="flex items-center justify-between mb-2 text-[11px] font-mono text-slate-400">
            <span>{datasets.referenceCohort.name}</span>
            <span>SHA-256: {datasets.referenceCohort.sha256.slice(0, 16)}...</span>
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] font-mono text-slate-400 uppercase">
                <th className="py-1.5 pr-3">Case</th>
                <th className="py-1.5 pr-3">Cell Line</th>
                <th className="py-1.5 pr-3">Perturbation</th>
                <th className="py-1.5 pr-3">Expected</th>
                <th className="py-1.5 pr-3">Cohort</th>
                <th className="py-1.5 pr-3">Citation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
              {datasets.referenceCohort.cases.map((c) => (
                <tr key={c.id}>
                  <td className="py-1.5 pr-3 text-slate-300">{c.id}</td>
                  <td className="py-1.5 pr-3 text-cyan-300">{c.cellLine}</td>
                  <td className="py-1.5 pr-3 text-slate-200">
                    {c.perturbationName} <span className="text-slate-500">({c.doseOrContext})</span>
                  </td>
                  <td className="py-1.5 pr-3">
                    <span className={c.expectedSensitivity === 'sensitive' ? 'text-emerald-400' : 'text-amber-400'}>
                      {c.expectedSensitivity}
                    </span>
                  </td>
                  <td className="py-1.5 pr-3 text-slate-400">{c.sourceCohort}</td>
                  <td className="py-1.5 pr-3 text-teal-400">{c.citationPmid}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Active Selected Benchmark Result */}
      {selectedRun && (
        <div className="bg-[#070B12] border border-slate-800 rounded-lg p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <Activity className="w-4 h-4 text-teal-400" />
                <span>{selectedRun.suite_name}</span>
                <span className="font-mono text-[10px] text-slate-500">
                  {selectedRun.id} · {selectedRun.execution_ms} ms
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                {selectedRun.dataset_name} · SHA-256 {selectedRun.dataset_sha256.slice(0, 16)}...
                {selectedRun.cellgemma_model ? ` · Model ${selectedRun.cellgemma_model}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => triggerDownload(selectedRun.id, 'markdown')}
                className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 hover:border-teal-500 text-teal-300 rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3" /> Markdown
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(selectedRun.id, 'csv')}
                className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 hover:border-cyan-500 text-cyan-300 rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3" /> CSV
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(selectedRun.id, 'json')}
                className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 hover:border-slate-500 text-slate-300 rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3" /> JSON
              </button>
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
            {selectedRun.mode === 'deterministic_engines' ? (
              <>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Pass Rate</div>
                  <div className="text-lg font-bold text-emerald-400">
                    {selectedRun.summary.deterministicPassRatePct ?? 0}%
                  </div>
                </div>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Engine A F1 / IoU</div>
                  <div className="text-lg font-bold text-cyan-300">
                    {selectedRun.summary.engineAF1 ?? '—'} / {selectedRun.summary.engineAIoU ?? '—'}
                  </div>
                </div>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Engine C ROC Err</div>
                  <div className="text-lg font-bold text-teal-300">
                    {selectedRun.summary.engineCAucError ?? '—'}
                  </div>
                </div>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Engine E Ro5 Acc</div>
                  <div className="text-lg font-bold text-emerald-300">
                    {selectedRun.summary.engineELipinskiAccuracyPct ?? 0}%
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Dir. Concordance</div>
                  <div className="text-lg font-bold text-emerald-400">
                    {selectedRun.summary.meanDirectionalConcordancePct ?? 0}%
                  </div>
                </div>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Top-K Gene Recall</div>
                  <div className="text-lg font-bold text-cyan-300">
                    {selectedRun.summary.meanTopKRecallPct ?? 0}%
                  </div>
                </div>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Sensitivity AUROC</div>
                  <div className="text-lg font-bold text-teal-300">
                    {selectedRun.summary.sensitivityAuroc ?? 'N/A'}
                  </div>
                </div>
                <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-400 uppercase">Spearman ρ</div>
                  <div className="text-lg font-bold text-amber-300">
                    {selectedRun.summary.meanSpearmanRho ?? 'N/A'}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Per-Case Breakdown Table */}
          <div className="overflow-x-auto">
            {selectedRun.mode === 'deterministic_engines' ? (
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] font-mono text-slate-400 uppercase">
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 pr-3">Engine</th>
                    <th className="py-1.5 pr-3">Benchmark</th>
                    <th className="py-1.5 pr-3">Observed Output</th>
                    <th className="py-1.5 pr-3 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono text-[11px] tabular-nums">
                  {selectedRun.cases.map((c: any) => (
                    <tr key={c.caseId}>
                      <td className="py-1.5 pr-3">
                        {c.passed ? (
                          <span className="text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                          </span>
                        ) : (
                          <span className="text-rose-400 flex items-center gap-1">
                            <XCircle className="w-3.5 h-3.5" /> FAIL
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-cyan-300">{c.engine}</td>
                      <td className="py-1.5 pr-3 text-slate-200 font-sans">{c.benchmarkName}</td>
                      <td className="py-1.5 pr-3 text-slate-300">{c.observedSummary}</td>
                      <td className="py-1.5 pr-3 text-right text-slate-400">{c.executionMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] font-mono text-slate-400 uppercase">
                    <th className="py-1.5 pr-3">Cell Line</th>
                    <th className="py-1.5 pr-3">Perturbation</th>
                    <th className="py-1.5 pr-3">Expected</th>
                    <th className="py-1.5 pr-3 text-right">Concordance</th>
                    <th className="py-1.5 pr-3 text-right">Recall</th>
                    <th className="py-1.5 pr-3 text-right">Jaccard</th>
                    <th className="py-1.5 pr-3 text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono text-[11px] tabular-nums">
                  {selectedRun.cases
                    .filter((c: any) => c.cellLine)
                    .map((c: any) => (
                      <tr key={c.caseId}>
                        <td className="py-1.5 pr-3 text-cyan-300">{c.cellLine}</td>
                        <td className="py-1.5 pr-3 text-slate-200">{c.perturbationName}</td>
                        <td className="py-1.5 pr-3 text-slate-400">{c.expectedSensitivity}</td>
                        <td className="py-1.5 pr-3 text-right text-emerald-300">
                          {c.directionalConcordancePct}%
                        </td>
                        <td className="py-1.5 pr-3 text-right text-cyan-300">{c.topKRecallPct}%</td>
                        <td className="py-1.5 pr-3 text-right text-slate-300">{c.jaccardOverlap}</td>
                        <td className="py-1.5 pr-3 text-right text-slate-400">{c.inferenceMs} ms</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Historical Runs Selector */}
      {runs.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-[10px] font-mono uppercase text-slate-500">Saved Runs:</span>
          {runs.slice(0, 6).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedRun(r)}
              className={`px-2 py-1 text-[10.5px] font-mono rounded border transition ${
                selectedRun?.id === r.id
                  ? 'border-cyan-500 bg-cyan-950/30 text-cyan-200'
                  : 'border-slate-800 bg-[#070B12] text-slate-400 hover:text-slate-200'
              }`}
            >
              {r.mode === 'deterministic_engines' ? 'Core Engines' : 'CellGemma'} ·{' '}
              {String(r.created_at || '').slice(5, 16)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
