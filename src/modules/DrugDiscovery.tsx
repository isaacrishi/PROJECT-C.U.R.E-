import React, { useEffect, useState } from 'react';
import { Atom, CheckCircle2, Cpu, Play, ShieldAlert, Sparkles, Trash2, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  CELLGEMMA_CELL_LINES,
  DEFAULT_CELLGEMMA_CONFIG,
  predictWithCellGemma,
  type CellGemmaConfig,
  type CellGemmaRunResult,
} from '../services/cellGemmaService';
import type { User } from '../types';
import { ProteinDockingLab } from '../components/ProteinDockingLab';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  cellGemmaConfig?: CellGemmaConfig;
  onOpenAuth: () => void;
}

interface CompoundCellGemmaScore {
  result: CellGemmaRunResult;
  apoptosisDrive: number;
  immuneDrive: number;
  resistanceRisk: number;
  therapeuticIndex: number;
}

function computeTherapeuticIndex(cg: CellGemmaRunResult): CompoundCellGemmaScore {
  const apoptosisDrive = cg.visualSignals.apoptosisDrive;
  const immuneDrive = cg.visualSignals.immuneVulnerabilityDrive;
  const resistanceRisk = cg.visualSignals.adaptationResistanceDrive;
  const raw = apoptosisDrive * 52 + immuneDrive * 38 + cg.visualSignals.cellStressDrive * 14 - resistanceRisk * 34;
  const therapeuticIndex = Math.round(Math.max(0, Math.min(100, raw)));
  return { result: cg, apoptosisDrive, immuneDrive, resistanceRisk, therapeuticIndex };
}

const REFERENCE_COMPOUNDS = [
  { name: 'Erlotinib', smiles: 'COCCOc1cc2ncnc(Nc3cccc(C#C)c3)c2cc1OCCOC' },
  { name: 'Osimertinib', smiles: 'COc1cc(N(C)CCN(C)C)c(NC(=O)C=C)cc1Nc2nccc(n2)c3cn(C)c4ccccc34' },
  { name: 'Aspirin', smiles: 'CC(=O)Oc1ccccc1C(=O)O' },
  { name: 'Caffeine', smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C' },
  { name: 'Imatinib', smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc4nccc(n4)c5cccnc5' },
];

const ELEMENT_COLORS: Record<string, string> = {
  C: '#94a3b8',
  N: '#38bdf8',
  O: '#f87171',
  S: '#facc15',
  F: '#34d399',
  Cl: '#4ade80',
  Br: '#fb923c',
  P: '#c084fc',
};

export const DrugDiscovery: React.FC<Props> = ({ user, activeProjectId, cellGemmaConfig, onOpenAuth }) => {
  const [name, setName] = useState('Erlotinib');
  const [smiles, setSmiles] = useState(REFERENCE_COMPOUNDS[0].smiles);
  const [enrichExternal, setEnrichExternal] = useState(true);
  const [activeResult, setActiveResult] = useState<any | null>(null);
  const [externalBio, setExternalBio] = useState<any | null>(null);
  const [compounds, setCompounds] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // CellGemma SMILES biological shift screening & ranking state
  const [cgCellLine, setCgCellLine] = useState<string>(CELLGEMMA_CELL_LINES[0].value);
  const [cgScreening, setCgScreening] = useState(false);
  const [cgRankingAll, setCgRankingAll] = useState(false);
  const [activeCgScore, setActiveCgScore] = useState<CompoundCellGemmaScore | null>(null);
  const [compoundScores, setCompoundScores] = useState<Record<string, CompoundCellGemmaScore>>({});

  const loadCompounds = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const res = await apiFetch<{ compounds: any[] }>(`/api/engines/drug/compounds${qs}`);
      setCompounds(res.compounds || []);
    } catch {
      setCompounds([]);
    }
  };

  useEffect(() => {
    loadCompounds();
  }, [activeProjectId]);

  const runAnalysis = async () => {
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ id: string; descriptors: any; externalBioactivity: any }>(
        '/api/engines/drug/analyze',
        {
          method: 'POST',
          body: JSON.stringify({
            projectId: activeProjectId,
            name,
            smiles,
            enrichExternal,
            saveCompound: true,
          }),
        }
      );
      setActiveResult(res.descriptors);
      setExternalBio(res.externalBioactivity);
      await loadCompounds();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SMILES profiling failed.');
    } finally {
      setBusy(false);
    }
  };

  const deleteCompound = async (id: string) => {
    if (!user) return onOpenAuth();
    try {
      await apiFetch(`/api/engines/drug/compounds/${id}`, { method: 'DELETE' });
      await loadCompounds();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete compound.');
    }
  };

  const screenActiveWithCellGemma = async () => {
    setCgScreening(true);
    setError('');
    try {
      const cfg = cellGemmaConfig ?? DEFAULT_CELLGEMMA_CONFIG;
      const cg = await predictWithCellGemma(
        {
          cell_line: cgCellLine,
          perturbation_type: 'small_molecule',
          perturbation_value: name.trim() || smiles.slice(0, 32),
          dose_or_context: `2.5 uM · SMILES:${smiles.trim().slice(0, 64)}`,
        },
        cfg
      );
      setActiveCgScore(computeTherapeuticIndex(cg));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CellGemma compound screening failed.');
    } finally {
      setCgScreening(false);
    }
  };

  const rankAllCompoundsWithCellGemma = async () => {
    if (compounds.length === 0) return;
    setCgRankingAll(true);
    setError('');
    try {
      const cfg = cellGemmaConfig ?? DEFAULT_CELLGEMMA_CONFIG;
      const entries: Record<string, CompoundCellGemmaScore> = {};
      for (const c of compounds) {
        const cg = await predictWithCellGemma(
          {
            cell_line: cgCellLine,
            perturbation_type: 'small_molecule',
            perturbation_value: String(c.name || 'Candidate'),
            dose_or_context: `2.5 uM · MW:${c.molecular_weight} · cLogP:${c.calculated_logp}`,
          },
          cfg
        );
        entries[c.id] = computeTherapeuticIndex(cg);
      }
      setCompoundScores(entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CellGemma candidate ranking failed.');
    } finally {
      setCgRankingAll(false);
    }
  };

  const rankedCompounds = [...compounds].sort((a, b) => {
    const sa = compoundScores[a.id]?.therapeuticIndex ?? -1;
    const sb = compoundScores[b.id]?.therapeuticIndex ?? -1;
    return sb - sa;
  });

  const renderMoleculeSvg = (graph: { atoms: any[]; bonds: any[] }) => {
    if (!graph?.atoms?.length) return null;
    const xs = graph.atoms.map((a) => a.x);
    const ys = graph.atoms.map((a) => a.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const pad = 42;
    const w = 440;
    const h = 280;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);

    const pt = (a: { x: number; y: number }) => ({
      sx: pad + ((a.x - minX) * scale) + ((w - pad * 2) - spanX * scale) / 2,
      sy: pad + ((a.y - minY) * scale) + ((h - pad * 2) - spanY * scale) / 2,
    });

    const atomMap = new Map<number, { sx: number; sy: number; atom: any }>();
    graph.atoms.forEach((a) => {
      const p = pt(a);
      atomMap.set(a.id, { ...p, atom: a });
    });

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-64 bg-[#070B12] border border-slate-800 rounded">
        {graph.bonds.map((b, i) => {
          const p1 = atomMap.get(b.from);
          const p2 = atomMap.get(b.to);
          if (!p1 || !p2) return null;
          const dx = p2.sx - p1.sx;
          const dy = p2.sy - p1.sy;
          const len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * 3.2;
          const ny = (dx / len) * 3.2;

          if (b.order === 2) {
            return (
              <g key={i}>
                <line x1={p1.sx + nx} y1={p1.sy + ny} x2={p2.sx + nx} y2={p2.sy + ny} stroke="#64748b" strokeWidth="1.7" />
                <line x1={p1.sx - nx} y1={p1.sy - ny} x2={p2.sx - nx} y2={p2.sy - ny} stroke="#64748b" strokeWidth="1.7" />
              </g>
            );
          }
          if (b.order === 3) {
            return (
              <g key={i}>
                <line x1={p1.sx} y1={p1.sy} x2={p2.sx} y2={p2.sy} stroke="#94a3b8" strokeWidth="1.6" />
                <line x1={p1.sx + nx * 1.4} y1={p1.sy + ny * 1.4} x2={p2.sx + nx * 1.4} y2={p2.sy + ny * 1.4} stroke="#64748b" strokeWidth="1.2" />
                <line x1={p1.sx - nx * 1.4} y1={p1.sy - ny * 1.4} x2={p2.sx - nx * 1.4} y2={p2.sy - ny * 1.4} stroke="#64748b" strokeWidth="1.2" />
              </g>
            );
          }
          return (
            <line
              key={i}
              x1={p1.sx}
              y1={p1.sy}
              x2={p2.sx}
              y2={p2.sy}
              stroke={b.order === 1.5 ? '#22d3ee' : '#64748b'}
              strokeDasharray={b.order === 1.5 ? '3 2' : undefined}
              strokeWidth="1.8"
            />
          );
        })}

        {graph.atoms.map((a) => {
          const p = atomMap.get(a.id)!;
          const color = ELEMENT_COLORS[a.element] || '#e2e8f0';
          const showLabel = a.element !== 'C';
          return (
            <g key={a.id}>
              <circle cx={p.sx} cy={p.sy} r={showLabel ? 9 : 3.2} fill={showLabel ? '#0A0F18' : color} stroke={color} strokeWidth="1.2" />
              {showLabel && (
                <text x={p.sx} y={p.sy + 3.5} textAnchor="middle" fill={color} fontSize="9.5" fontFamily="monospace" fontWeight="bold">
                  {a.element}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    );
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
          <Atom className="w-4 h-4" />
          <span>ENGINE E · DRUG DISCOVERY & CHEMOINFORMATICS STUDIO</span>
          <span className="px-2 py-0.5 text-[10px] border border-amber-700/60 bg-amber-950/30 text-amber-300 rounded">
            LEVEL 4 IN-SILICO ONLY
          </span>
        </div>
        <h1 className="font-display text-2xl font-bold text-slate-100 mt-1">
          SMILES Molecular Profiler, 2D Graph Layout & Lipinski / Veber Screening
        </h1>
        <p className="text-xs text-slate-400 mt-1 max-w-3xl">
          Deterministic chemoinformatics engine computing Hill molecular formula, exact MW, HBD/HBA, Ertl TPSA, fragment LogP,
          rotatable bonds, Fsp3, Lipinski Rule-of-5, and Veber compliance, optionally grounded with live ChEMBL and PubChem assay bioactivities.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="text-xs font-mono text-slate-300 uppercase tracking-wider">Compound SMILES Ingestion</div>

          <div className="flex flex-wrap gap-1.5">
            {REFERENCE_COMPOUNDS.map((ref) => (
              <button
                key={ref.name}
                onClick={() => {
                  setName(ref.name);
                  setSmiles(ref.smiles);
                }}
                className="px-2 py-1 text-[10px] font-mono bg-[#070B12] border border-slate-800 hover:border-cyan-500 rounded text-slate-300"
              >
                {ref.name}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-mono text-slate-400">Compound Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-mono text-slate-400">Canonical / Isomeric SMILES</label>
            <textarea
              rows={3}
              value={smiles}
              onChange={(e) => setSmiles(e.target.value)}
              className="w-full p-2.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-cyan-200"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={enrichExternal}
              onChange={(e) => setEnrichExternal(e.target.checked)}
              className="accent-cyan-500"
            />
            <span>Enrich with live ChEMBL & PubChem experimental bioactivities (IC50 / Ki)</span>
          </label>

          <button
            onClick={runAnalysis}
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 rounded"
          >
            <Play className="w-3.5 h-3.5" />
            {busy ? 'Computing Molecular Graph & Descriptors...' : 'Compute Descriptors & Save to Library'}
          </button>

          {/* CellGemma Perturbation Bioactivity Screener */}
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-300 uppercase">
              <Cpu className="w-3.5 h-3.5" /> CellGemma Perturbation Screening
            </div>
            <select
              value={cgCellLine}
              onChange={(e) => setCgCellLine(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
            >
              {CELLGEMMA_CELL_LINES.map((cl) => (
                <option key={cl.value} value={cl.value}>
                  {cl.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={screenActiveWithCellGemma}
              disabled={cgScreening}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold border border-emerald-700/80 bg-emerald-950/35 hover:bg-emerald-900/45 text-emerald-200 rounded disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {cgScreening ? 'Predicting Gene Shifts with CellGemma...' : 'Screen Active SMILES with CellGemma'}
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
              2D Molecular Graph & Physicochemical Profile
            </h2>
            {activeResult && (
              <span className="text-xs font-mono text-cyan-300">
                {activeResult.molecularFormula} · {activeResult.molecularWeight} Da
              </span>
            )}
          </div>

          {!activeResult ? (
            <div className="p-10 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded">
              Enter a SMILES string or select a reference compound to render its 2D molecular structure and compute Lipinski / Veber descriptors.
            </div>
          ) : (
            <>
              {renderMoleculeSvg(activeResult.graph)}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono">
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">cLogP / TPSA</div>
                  <div className="text-cyan-300">
                    {activeResult.calculatedLogP} / {activeResult.tpsa} Å²
                  </div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">HBD / HBA / ROTB</div>
                  <div className="text-slate-100">
                    {activeResult.hbd} / {activeResult.hba} / {activeResult.rotatableBonds}
                  </div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">RINGS / Fsp3</div>
                  <div className="text-slate-100">
                    {activeResult.ringCount} / {activeResult.fractionCsp3}
                  </div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">DESIRABILITY</div>
                  <div className="text-teal-300">{activeResult.drugLikenessScore}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-[#070B12] border border-slate-800 rounded flex items-center justify-between">
                  <div>
                    <div className="font-mono text-slate-200">Lipinski Rule of 5</div>
                    <div className="text-[11px] text-slate-400">
                      {activeResult.lipinski.violations} violation(s) (threshold ≤ 1)
                    </div>
                  </div>
                  {activeResult.lipinski.passed ? (
                    <CheckCircle2 className="w-5 h-5 text-teal-400" />
                  ) : (
                    <XCircle className="w-5 h-5 text-rose-400" />
                  )}
                </div>
                <div className="p-3 bg-[#070B12] border border-slate-800 rounded flex items-center justify-between">
                  <div>
                    <div className="font-mono text-slate-200">Veber Oral Bioavailability</div>
                    <div className="text-[11px] text-slate-400">TPSA ≤ 140 Å² & RotBonds ≤ 10</div>
                  </div>
                  {activeResult.veber.passed ? (
                    <CheckCircle2 className="w-5 h-5 text-teal-400" />
                  ) : (
                    <XCircle className="w-5 h-5 text-rose-400" />
                  )}
                </div>
              </div>

              {externalBio && (externalBio.chemblId || externalBio.pubchemCid) && (
                <div className="p-3 bg-[#070B12] border border-cyan-900/60 rounded text-xs space-y-1.5">
                  <div className="font-mono text-cyan-300">
                    Live Experimental Pharmacology Grounding: {externalBio.chemblId || 'N/A'} · PubChem CID:{' '}
                    {externalBio.pubchemCid ?? 'N/A'}
                  </div>
                  {externalBio.medianPotencyUM !== null && (
                    <div className="text-slate-300">
                      Median Measured Potency (IC50/Ki): <span className="font-mono text-teal-300">{externalBio.medianPotencyUM} µM</span>
                    </div>
                  )}
                  {externalBio.mechanisms?.slice(0, 2).map((m: any, idx: number) => (
                    <div key={idx} className="text-[11px] text-slate-400">
                      MOA: {m.mechanismOfAction} ({m.actionType})
                    </div>
                  ))}
                </div>
              )}

              {activeCgScore && (
                <div className="p-3.5 bg-[#070B12] border border-emerald-800/70 rounded space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <span className="text-emerald-300 font-semibold flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5" /> CellGemma Shift Prediction ({activeCgScore.result.model_version})
                    </span>
                    <span className="px-2 py-0.5 rounded border border-emerald-700/80 bg-emerald-950/40 text-emerald-200">
                      Therapeutic Index: {activeCgScore.therapeuticIndex}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                    <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                      <div className="text-[10px] text-slate-500">APOPTOSIS DRIVE</div>
                      <div className="text-cyan-300">{(activeCgScore.apoptosisDrive * 100).toFixed(0)}%</div>
                    </div>
                    <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                      <div className="text-[10px] text-slate-500">IMMUNE / CAR-T SHIFT</div>
                      <div className="text-emerald-300">{(activeCgScore.immuneDrive * 100).toFixed(0)}%</div>
                    </div>
                    <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                      <div className="text-[10px] text-slate-500">RESISTANCE RISK</div>
                      <div className="text-amber-300">{(activeCgScore.resistanceRisk * 100).toFixed(0)}%</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 font-mono text-[10.5px]">
                    {activeCgScore.result.raw_ranked_shifts.slice(0, 8).map((s) => (
                      <span
                        key={s}
                        className={`px-1.5 py-0.5 rounded border ${
                          s.startsWith('+')
                            ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-300'
                            : 'border-rose-800/70 bg-rose-950/30 text-rose-300'
                        }`}
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="text-[11px] text-amber-300/90 bg-amber-950/20 border border-amber-900/50 rounded p-2.5">
                {activeResult.disclaimer}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Saved Compound Comparison Table */}
      <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
            Saved Compound Comparison Matrix ({compounds.length})
          </h2>
          {compounds.length > 0 && (
            <button
              type="button"
              onClick={rankAllCompoundsWithCellGemma}
              disabled={cgRankingAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-mono bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-700/80 text-emerald-200 rounded disabled:opacity-50"
            >
              <Cpu className="w-3.5 h-3.5" />
              {cgRankingAll
                ? `Scoring ${compounds.length} Candidates...`
                : `Rank All Candidates by CellGemma Shift (${cgCellLine.split(' ')[0]})`}
            </button>
          )}
        </div>
        {compounds.length === 0 ? (
          <div className="text-xs text-slate-500">No compounds analyzed in this scope yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] font-mono text-slate-400 uppercase">
                  <th className="py-2 pr-3">Compound</th>
                  <th className="py-2 pr-3">Formula</th>
                  <th className="py-2 pr-3">MW (Da)</th>
                  <th className="py-2 pr-3">cLogP</th>
                  <th className="py-2 pr-3">TPSA</th>
                  <th className="py-2 pr-3">Lipinski</th>
                  <th className="py-2 pr-3">CellGemma Index</th>
                  <th className="py-2 pr-3">Top Predicted Shifts</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {rankedCompounds.map((c) => {
                  const score = compoundScores[c.id];
                  return (
                    <tr key={c.id} className="hover:bg-slate-900/40">
                      <td className="py-2 pr-3 text-slate-200 font-sans font-medium">
                        <button
                          onClick={() => {
                            setActiveResult(c.descriptors);
                            setExternalBio(c.externalBioactivity);
                            if (score) setActiveCgScore(score);
                          }}
                          className="hover:text-cyan-300 text-left"
                        >
                          {c.name}
                        </button>
                      </td>
                      <td className="py-2 pr-3 text-slate-300">{c.molecular_formula}</td>
                      <td className="py-2 pr-3 text-slate-300">{c.molecular_weight}</td>
                      <td className="py-2 pr-3 text-cyan-300">{c.calculated_logp}</td>
                      <td className="py-2 pr-3 text-slate-300">{c.tpsa}</td>
                      <td className="py-2 pr-3">
                        <span className={c.lipinski_violations <= 1 ? 'text-teal-400' : 'text-rose-400'}>
                          {c.lipinski_violations} viol
                        </span>
                      </td>
                      <td className="py-2 pr-3">
                        {score ? (
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10.5px] ${
                              score.therapeuticIndex >= 55
                                ? 'border-emerald-700 bg-emerald-950/40 text-emerald-300'
                                : score.therapeuticIndex >= 35
                                  ? 'border-cyan-700 bg-cyan-950/40 text-cyan-300'
                                  : 'border-amber-700 bg-amber-950/40 text-amber-300'
                            }`}
                          >
                            {score.therapeuticIndex}/100 (Apop {(score.apoptosisDrive * 100).toFixed(0)}% · Imm{' '}
                            {(score.immuneDrive * 100).toFixed(0)}%)
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-[10.5px] text-cyan-300">
                        {score ? score.result.raw_ranked_shifts.slice(0, 4).join(' ') : c.chembl_id || '—'}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => deleteCompound(c.id)}
                          className="text-slate-500 hover:text-rose-400 p-1"
                          title="Delete compound"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3D Protein Structure (RCSB PDB / AlphaFold DB) & Local AutoDock Vina Docking Lab */}
      <ProteinDockingLab
        user={user}
        activeProjectId={activeProjectId}
        activeLigandName={name}
        activeLigandSmiles={smiles}
        onSelectReferenceCompound={(refName, refSmiles) => {
          setName(refName);
          setSmiles(refSmiles);
        }}
        onOpenAuth={onOpenAuth}
      />
    </div>
  );
};
