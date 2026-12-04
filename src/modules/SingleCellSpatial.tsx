import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Database,
  Layers,
  MapPin,
  Play,
  Sparkles,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  onOpenAuth: () => void;
}

const CLUSTER_COLORS = [
  '#22d3ee',
  '#f97316',
  '#a855f7',
  '#10b981',
  '#facc15',
  '#f43f5e',
  '#38bdf8',
  '#fb7185',
];

function heatColor(val: number, maxVal: number): string {
  const t = Math.max(0, Math.min(1, maxVal > 0 ? val / maxVal : 0));
  if (t < 0.25) return '#0b1322';
  if (t < 0.5) return '#155e75';
  if (t < 0.75) return '#0891b2';
  return '#22d3ee';
}

export const SingleCellSpatial: React.FC<Props> = ({ user, activeProjectId, onOpenAuth }) => {
  const [status, setStatus] = useState<{
    bridgeOnline: boolean;
    anndataAvailable: boolean;
    launchCommand: string;
  } | null>(null);
  const [analysis, setAnalysis] = useState<any | null>(null);
  const [viewMode, setViewMode] = useState<'umap' | 'spatial'>('umap');
  const [colorByGene, setColorByGene] = useState<string>('CLUSTER');
  const [selectedCluster, setSelectedCluster] = useState<string>('');
  const [perturbation, setPerturbation] = useState<string>('Osimertinib');
  const [perturbationType, setPerturbationType] = useState<'small_molecule' | 'cytokine' | 'crispr'>('small_molecule');
  const [screening, setScreening] = useState(false);
  const [screenResult, setScreenResult] = useState<any | null>(null);
  const [screenError, setScreenError] = useState<{ message: string; remediation?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Upload inputs
  const [mtxText, setMtxText] = useState('');
  const [barcodesText, setBarcodesText] = useState('');
  const [featuresText, setFeaturesText] = useState('');
  const [showMtxModal, setShowMtxModal] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const h5adInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    apiFetch<any>('/api/single-cell/status')
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const runAnalysis = async (payload: Record<string, unknown>) => {
    if (!user) return onOpenAuth();
    setLoading(true);
    setError('');
    setScreenResult(null);
    setScreenError(null);
    try {
      const res = await apiFetch<{ analysis: any }>('/api/single-cell/analyze', {
        method: 'POST',
        body: JSON.stringify({ projectId: activeProjectId, ...payload }),
      });
      setAnalysis(res.analysis);
      setColorByGene('CLUSTER');
      const firstMalignant = res.analysis.clusters.find((c: any) => c.isMalignantCandidate) || res.analysis.clusters[0];
      setSelectedCluster(firstMalignant?.label || '');
      if (res.analysis.hasSpatial) setViewMode('spatial');
      else setViewMode('umap');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Single-cell analysis failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (csvInputRef.current) csvInputRef.current.value = '';
    await runAnalysis({ mode: 'csv', name: file.name, csvText: text });
  };

  const handleH5adUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!user) return onOpenAuth();
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const resp = await fetch('/api/single-cell/upload-h5ad', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      setAnalysis(json.analysis);
      setSelectedCluster(json.analysis.clusters?.[0]?.label || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : '.h5ad ingestion failed.');
    } finally {
      setLoading(false);
      if (h5adInputRef.current) h5adInputRef.current.value = '';
    }
  };

  const screenSelectedCluster = async () => {
    if (!user) return onOpenAuth();
    if (!analysis || !selectedCluster) return;
    const cl = analysis.clusters.find((c: any) => c.label === selectedCluster);
    if (!cl) return;

    setScreening(true);
    setScreenError(null);
    setScreenResult(null);
    try {
      const resp = await fetch('/api/single-cell/screen-cluster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clusterLabel: cl.label,
          cellLine: cl.suggestedLineage,
          perturbation,
          perturbationType,
          topMarkers: cl.topMarkers.map((m: any) => m.gene),
        }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        setScreenError({ message: json.error || 'CellGemma screening failed.', remediation: json.remediation });
        return;
      }
      setScreenResult(json.cellGemma);
    } catch (err) {
      setScreenError({ message: err instanceof Error ? err.message : 'Request failed.' });
    } finally {
      setScreening(false);
    }
  };

  const plotCoords = useMemo(() => {
    if (!analysis?.points?.length) return [];
    const pts = analysis.points as any[];
    const useSpatial = viewMode === 'spatial' && analysis.hasSpatial;
    const xs = pts.map((p) => (useSpatial ? p.spatialX : p.umapX));
    const ys = pts.map((p) => (useSpatial ? p.spatialY : p.umapY));
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);

    const geneVec: number[] | null =
      colorByGene !== 'CLUSTER' ? analysis.geneExpressionOverlay?.[colorByGene] || null : null;
    const maxGene = geneVec ? Math.max(...geneVec, 0.1) : 1;

    return pts.map((p, idx) => {
      const rx = ((useSpatial ? p.spatialX : p.umapX) - minX) / spanX;
      const ry = ((useSpatial ? p.spatialY : p.umapY) - minY) / spanY;
      const fill = geneVec
        ? heatColor(geneVec[idx] ?? 0, maxGene)
        : CLUSTER_COLORS[p.clusterId % CLUSTER_COLORS.length];
      return {
        ...p,
        px: 28 + rx * 544,
        py: 332 - ry * 304,
        fill,
        geneVal: geneVec ? geneVec[idx] ?? 0 : null,
      };
    });
  }, [analysis, viewMode, colorByGene]);

  const activeClusterObj = analysis?.clusters?.find((c: any) => c.label === selectedCluster) || null;
  const maxHeatVal = useMemo(() => {
    if (!analysis?.heatmapMatrix?.length) return 1;
    let m = 0.1;
    for (const row of analysis.heatmapMatrix) {
      for (const v of row.values) if (v > m) m = v;
    }
    return m;
  }, [analysis]);

  return (
    <div className="space-y-5">
      <div className="border-b border-slate-800 pb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <Layers className="w-4 h-4" />
            <span>SINGLE-CELL RNA-SEQ (.H5AD / 10X MTX) & SPATIAL TRANSCRIPTOMICS EXPLORER</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-100 mt-1">
            Subpopulation Manifold, Marker Heatmaps &amp; CellGemma Cluster Screening
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Ingests real 10x Genomics Matrix Market (<span className="font-mono">.mtx</span>), dense cell×gene{' '}
            <span className="font-mono">.csv/.tsv</span>, or native <span className="font-mono">.h5ad</span> AnnData files,
            computes deterministic log1p-CPM normalization &amp; marker enrichment, and feeds real tumor subpopulations
            directly into local CellGemma for virtual drug screening.
          </p>
        </div>
        <div className="text-[11px] font-mono">
          <span
            className={`px-2 py-1 rounded border whitespace-nowrap ${
              status?.anndataAvailable
                ? 'border-emerald-700 bg-emerald-950/30 text-emerald-300'
                : 'border-slate-700 bg-[#0A0F18] text-slate-400'
            }`}
          >
            AnnData .h5ad Bridge: {status?.anndataAvailable ? 'ONLINE (port 8004)' : 'OFFLINE (CSV/10x MTX Ready)'}
          </span>
        </div>
      </div>

      {/* Ingestion Bar */}
      <div className="flex flex-wrap items-center gap-2.5 bg-[#0A0F18] border border-slate-800 rounded-lg p-3.5">
        <button
          type="button"
          onClick={() => runAnalysis({ mode: 'reference_atlas' })}
          disabled={loading}
          className="px-3.5 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {loading ? 'Processing Matrix...' : 'Load NSCLC Spatial TME Reference Atlas (n=180)'}
        </button>

        <input ref={csvInputRef} type="file" accept=".csv,.tsv,.txt" onChange={handleCsvUpload} className="hidden" />
        <button
          type="button"
          onClick={() => csvInputRef.current?.click()}
          disabled={loading}
          className="px-3 py-2 text-xs font-mono border border-slate-700 hover:border-cyan-500 text-slate-200 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" /> Upload Cell×Gene CSV/TSV
        </button>

        <button
          type="button"
          onClick={() => setShowMtxModal((v) => !v)}
          className="px-3 py-2 text-xs font-mono border border-slate-700 hover:border-teal-500 text-slate-200 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Database className="w-3.5 h-3.5" /> Ingest 10x Matrix Market (.mtx)
        </button>

        <input ref={h5adInputRef} type="file" accept=".h5ad" onChange={handleH5adUpload} className="hidden" />
        <button
          type="button"
          onClick={() => h5adInputRef.current?.click()}
          disabled={loading}
          className="px-3 py-2 text-xs font-mono border border-slate-700 hover:border-purple-500 text-slate-200 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" /> Upload .h5ad (AnnData)
        </button>
      </div>

      {showMtxModal && (
        <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="text-xs font-mono text-teal-300">10x GENOMICS MATRIX MARKET (.MTX) INGESTION</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <textarea
              rows={5}
              value={mtxText}
              onChange={(e) => setMtxText(e.target.value)}
              placeholder={'%%MatrixMarket matrix coordinate real general\n4 6 8\n1 1 12\n2 1 8 ...'}
              className="p-2 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
            <textarea
              rows={5}
              value={featuresText}
              onChange={(e) => setFeaturesText(e.target.value)}
              placeholder={'features.tsv (optional, 1 gene per line)\nEGFR\nEPCAM\nCD8A\nCOL1A1'}
              className="p-2 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
            <textarea
              rows={5}
              value={barcodesText}
              onChange={(e) => setBarcodesText(e.target.value)}
              placeholder={'barcodes.tsv (optional, 1 barcode per line)\nAAACCTGAGAAACCAT-1\n...'}
              className="p-2 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setShowMtxModal(false);
              runAnalysis({ mode: 'mtx_10x', name: '10x MTX Upload', mtxText, featuresText, barcodesText });
            }}
            className="px-3.5 py-1.5 text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-slate-950 rounded"
          >
            Parse &amp; Cluster 10x MTX Matrix
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200">{error}</div>
      )}

      {analysis && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Interactive UMAP / Spatial Scatter Plot */}
          <div className="xl:col-span-7 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-100">{analysis.name}</div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {analysis.cellCount} cells · {analysis.geneCount} genes · {analysis.clusterCount} clusters ·{' '}
                  {analysis.executionMs} ms
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewMode('umap')}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded border ${
                    viewMode === 'umap'
                      ? 'border-cyan-500 bg-cyan-950/40 text-cyan-200'
                      : 'border-slate-700 text-slate-400'
                  }`}
                >
                  2D Manifold (PCA/UMAP)
                </button>
                {analysis.hasSpatial && (
                  <button
                    type="button"
                    onClick={() => setViewMode('spatial')}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded border flex items-center gap-1 ${
                      viewMode === 'spatial'
                        ? 'border-teal-500 bg-teal-950/40 text-teal-200'
                        : 'border-slate-700 text-slate-400'
                    }`}
                  >
                    <MapPin className="w-3 h-3" /> Spatial Tissue Map
                  </button>
                )}
                <select
                  value={colorByGene}
                  onChange={(e) => setColorByGene(e.target.value)}
                  className="px-2 py-1 text-[11px] font-mono bg-[#070B12] border border-slate-700 rounded text-slate-200"
                >
                  <option value="CLUSTER">Color by: Cluster Identity</option>
                  {Object.keys(analysis.geneExpressionOverlay || {}).map((g) => (
                    <option key={g} value={g}>
                      Gene: {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="bg-[#050911] border border-slate-800 rounded p-2">
              <svg viewBox="0 0 600 360" className="w-full h-[340px]">
                <line x1="24" y1="336" x2="580" y2="336" stroke="#1e293b" strokeWidth="1" />
                <line x1="24" y1="20" x2="24" y2="336" stroke="#1e293b" strokeWidth="1" />
                {plotCoords.map((pt: any) => {
                  const isSel = pt.cluster === selectedCluster;
                  return (
                    <circle
                      key={pt.barcode}
                      cx={pt.px}
                      cy={pt.py}
                      r={isSel ? 5.2 : 3.8}
                      fill={pt.fill}
                      fillOpacity={selectedCluster && !isSel && colorByGene === 'CLUSTER' ? 0.3 : 0.9}
                      stroke={isSel ? '#ffffff' : 'none'}
                      strokeWidth={isSel ? 1.1 : 0}
                      className="cursor-pointer"
                      onClick={() => setSelectedCluster(pt.cluster)}
                    >
                      <title>
                        {pt.barcode} | {pt.cluster}
                        {pt.geneVal !== null ? ` | ${colorByGene}=${pt.geneVal}` : ''}
                      </title>
                    </circle>
                  );
                })}
                <text x="300" y="354" textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">
                  {viewMode === 'spatial' ? 'Spatial Tissue Coordinate X (µm)' : 'Manifold Dim 1 (PCA / UMAP)'}
                </text>
              </svg>
            </div>

            {/* Cluster Legend Selector */}
            <div className="flex flex-wrap gap-1.5">
              {analysis.clusters.map((cl: any) => (
                <button
                  key={cl.label}
                  type="button"
                  onClick={() => setSelectedCluster(cl.label)}
                  className={`px-2 py-1 text-[11px] font-mono rounded border flex items-center gap-1.5 ${
                    selectedCluster === cl.label
                      ? 'border-cyan-400 bg-cyan-950/40 text-slate-100'
                      : 'border-slate-800 bg-[#070B12] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: CLUSTER_COLORS[cl.clusterId % CLUSTER_COLORS.length] }}
                  />
                  <span>{cl.label}</span>
                  <span className="text-slate-500">({cl.cellCount})</span>
                </button>
              ))}
            </div>
          </div>

          {/* Cluster Inspector & Direct Local CellGemma Perturbation Screening */}
          <div className="xl:col-span-5 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
            <div className="text-xs font-mono text-emerald-300 flex items-center gap-2">
              <Cpu className="w-4 h-4" />
              <span>CELLGEMMA SUBPOPULATION PERTURBATION SCREENING</span>
            </div>

            {activeClusterObj ? (
              <div className="space-y-3">
                <div className="p-3 bg-[#070B12] border border-slate-800 rounded text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{activeClusterObj.label}</span>
                    <span className="font-mono text-[10px] text-cyan-300">
                      {activeClusterObj.cellCount} cells ({activeClusterObj.fractionPct}%)
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Mapped CellGemma Context: <span className="text-slate-200">{activeClusterObj.suggestedLineage}</span>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {activeClusterObj.topMarkers.map((m: any) => (
                      <button
                        key={m.gene}
                        type="button"
                        onClick={() => setColorByGene(m.gene)}
                        className="px-1.5 py-0.5 text-[10px] font-mono bg-[#0A0F18] border border-slate-700 hover:border-cyan-500 text-cyan-300 rounded"
                      >
                        +{m.gene} (log2FC {m.log2FoldChange})
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">Perturbation</label>
                    <input
                      value={perturbation}
                      onChange={(e) => setPerturbation(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
                      placeholder="e.g., Osimertinib, IFN-gamma, EGFR KO"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">Modality</label>
                    <select
                      value={perturbationType}
                      onChange={(e) => setPerturbationType(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
                    >
                      <option value="small_molecule">Small Molecule</option>
                      <option value="cytokine">Cytokine</option>
                      <option value="crispr">CRISPR KO</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={screenSelectedCluster}
                  disabled={screening}
                  className="w-full py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-slate-950 rounded flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  {screening ? 'Running Local CellGemma Inference...' : 'Screen Subpopulation in Local CellGemma'}
                </button>

                {screenError && (
                  <div className="p-2.5 rounded border border-amber-800/70 bg-amber-950/30 text-xs space-y-1">
                    <div className="flex items-center gap-1.5 text-amber-200 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{screenError.message}</span>
                    </div>
                    {screenError.remediation && (
                      <div className="font-mono text-[10.5px] text-amber-300/80">{screenError.remediation}</div>
                    )}
                  </div>
                )}

                {screenResult && (
                  <div className="p-3 bg-[#070B12] border border-emerald-800/70 rounded text-xs space-y-2">
                    <div className="font-mono text-[11px] text-emerald-300">
                      VERIFIED LOCAL CELLGEMMA ({screenResult.modelVersion} · {screenResult.device})
                    </div>
                    <div className="text-slate-200">{screenResult.cellular_classification}</div>
                    <div className="font-mono text-[11px] text-cyan-300">
                      {screenResult.raw_ranked_shifts?.slice(0, 10).join('  ')}
                    </div>
                  </div>
                )}

                {analysis.spatialAdjacency?.length > 0 && (
                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    <div className="text-[10px] font-mono uppercase text-slate-400">
                      Spatial Cell-Cell Co-Localization Contacts
                    </div>
                    <div className="space-y-1 text-[11px] font-mono">
                      {analysis.spatialAdjacency.slice(0, 5).map((edge: any, idx: number) => (
                        <div key={idx} className="flex items-center justify-between text-slate-300">
                          <span className="truncate">
                            {edge.clusterA} ↔ {edge.clusterB}
                          </span>
                          <span className="text-teal-300 shrink-0 tabular-nums">
                            {edge.contactPairs} pairs ({edge.enrichmentScore}x)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500">Select a cluster on the plot to inspect markers.</div>
            )}
          </div>

          {/* Cluster × Marker Gene Expression Heatmap */}
          <div className="xl:col-span-12 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-2">
            <div className="text-xs font-mono uppercase text-slate-300">
              Cluster × Marker Gene Mean Normalized Expression Heatmap (log1p-CPM)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="py-1.5 pr-3 text-left">Cluster</th>
                    {analysis.heatmapGenes.map((g: string) => (
                      <th key={g} className="py-1.5 px-1.5 text-center">
                        {g}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {analysis.heatmapMatrix.map((row: any) => (
                    <tr key={row.cluster}>
                      <td className="py-1.5 pr-3 text-slate-200 whitespace-nowrap">{row.cluster}</td>
                      {row.values.map((val: number, idx: number) => (
                        <td
                          key={idx}
                          className="py-1.5 px-1.5 text-center tabular-nums"
                          style={{
                            backgroundColor: heatColor(val, maxHeatVal),
                            color: val / maxHeatVal > 0.65 ? '#04121b' : '#cbd5e1',
                          }}
                        >
                          {val.toFixed(1)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
