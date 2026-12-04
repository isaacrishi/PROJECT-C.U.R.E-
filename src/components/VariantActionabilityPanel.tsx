import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileUp,
  FlaskConical,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  onOpenAuth: () => void;
}

export const VariantActionabilityPanel: React.FC<Props> = ({
  user,
  activeProjectId,
  onOpenAuth,
}) => {
  const [panelName, setPanelName] = useState('NSCLC Acquired Resistance VCF Panel');
  const [cancerType, setCancerType] = useState('Non-Small Cell Lung Cancer');
  const [vcfText, setVcfText] = useState('');
  const [queryLive, setQueryLive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState<any | null>(null);
  const [history, setHistory] = useState<any[]>([]);

  const loadSample = async () => {
    try {
      const sample = await apiFetch<{ filename: string; cancerType: string; vcfContent: string }>(
        '/api/variants/sample-vcf'
      );
      setPanelName(sample.filename);
      setCancerType(sample.cancerType);
      setVcfText(sample.vcfContent);
    } catch {
      setVcfText('EGFR p.L858R 0.38\nEGFR p.T790M 0.22\nKRAS p.G12C 0.14\nBRAF p.V600E 0.19');
    }
  };

  const loadHistory = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const res = await apiFetch<{ analyses: any[] }>(`/api/variants/analyses${qs}`);
      setHistory(res.analyses || []);
    } catch {
      setHistory([]);
    }
  };

  useEffect(() => {
    loadSample();
    loadHistory();
  }, [activeProjectId]);

  const handleVcfFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setPanelName(file.name);
      setVcfText(String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  const runAnnotation = async () => {
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ id: string; analysis: any }>('/api/variants/annotate', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          name: panelName,
          cancerType,
          content: vcfText,
          queryLiveDatabases: queryLive,
          saveRecord: true,
        }),
      });
      setAnalysis(res.analysis);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Somatic variant annotation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
              Somatic VCF / HGVS Input
            </h2>
            <button
              type="button"
              onClick={loadSample}
              className="px-2 py-1 text-[10px] font-mono border border-slate-700 hover:border-cyan-500 rounded text-slate-300"
            >
              Load NSCLC Resistance VCF
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={panelName}
              onChange={(e) => setPanelName(e.target.value)}
              placeholder="Panel / Sample label"
              className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
            <input
              value={cancerType}
              onChange={(e) => setCancerType(e.target.value)}
              placeholder="Tumor Histology (e.g. NSCLC)"
              className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
          </div>

          <label className="flex items-center justify-center gap-2 px-3 py-2 text-xs border border-dashed border-slate-700 hover:border-cyan-500 rounded cursor-pointer text-slate-300 bg-[#070B12]">
            <FileUp className="w-3.5 h-3.5 text-cyan-400" />
            <span>Upload local somatic .vcf / .txt variant file</span>
            <input type="file" accept=".vcf,.txt,.tsv" onChange={handleVcfFileUpload} className="hidden" />
          </label>

          <textarea
            rows={9}
            value={vcfText}
            onChange={(e) => setVcfText(e.target.value)}
            placeholder="Paste VCF v4.x rows or HGVS lines (e.g., EGFR p.T790M 0.22)"
            className="w-full p-2.5 text-[11px] font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
          />

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={queryLive}
              onChange={(e) => setQueryLive(e.target.checked)}
              className="accent-cyan-500"
            />
            <span>Enrich live via CIViC GraphQL, NCBI ClinVar & Recruiting ClinicalTrials.gov v2</span>
          </label>

          <button
            type="button"
            onClick={runAnnotation}
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 rounded"
          >
            <Play className="w-3.5 h-3.5" />
            {busy ? 'Annotating Variants & Matching Recruiting Trials...' : 'Run Actionability & Trial Matcher'}
          </button>

          {history.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-1.5">
              <div className="text-[11px] font-mono text-slate-400">Saved Variant Panels ({history.length})</div>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {history.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setAnalysis(h.summary)}
                    className="w-full text-left p-2 rounded bg-[#070B12] border border-slate-800/80 hover:border-cyan-600 text-[11px]"
                  >
                    <div className="text-slate-200 font-medium truncate">{h.name}</div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {h.total_variants} variants · {h.actionable_count} actionable · {h.matched_trials_count} recruiting trials
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              AMP/ASCO/CAP Actionability & Recruiting Clinical Trials
            </h2>
            {analysis?.liveSourcesQueried && (
              <div className="flex items-center gap-1.5 text-[10px] font-mono">
                <span className="px-1.5 py-0.5 rounded bg-[#070B12] border border-slate-800 text-slate-300">
                  CIViC: {analysis.liveSourcesQueried.civic}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#070B12] border border-slate-800 text-slate-300">
                  ClinVar: {analysis.liveSourcesQueried.clinvar}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#070B12] border border-slate-800 text-slate-300">
                  CT.gov: {analysis.liveSourcesQueried.clinicalTrials}
                </span>
              </div>
            )}
          </div>

          {!analysis ? (
            <div className="p-10 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded">
              Upload a somatic .vcf file (or run the NSCLC resistance panel) to annotate therapeutic sensitivity, acquired resistance flags, and actively recruiting ClinicalTrials.gov trials.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-xs">
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">PARSED VARIANTS</div>
                  <div className="text-base text-slate-100">{analysis.totalVariantsParsed}</div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">TIER I / ACTIONABLE</div>
                  <div className="text-base text-teal-300">
                    {analysis.tier1Count} / {analysis.actionableCount}
                  </div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">RESISTANCE FLAGS</div>
                  <div className="text-base text-rose-300">{analysis.resistanceFlags?.length || 0}</div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">RECRUITING TRIALS</div>
                  <div className="text-base text-cyan-300">{analysis.matchedTrialCount}</div>
                </div>
              </div>

              {analysis.resistanceFlags?.length > 0 && (
                <div className="p-3 rounded border border-rose-800/70 bg-rose-950/25 space-y-1 text-xs">
                  <div className="font-mono text-[11px] text-rose-300 flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" /> Acquired / Intrinsic Resistance Alerts
                  </div>
                  {analysis.resistanceFlags.map((f: string, idx: number) => (
                    <div key={idx} className="text-rose-200/90 text-[11px]">
                      • {f}
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {analysis.variants.map((item: any, idx: number) => (
                  <div
                    key={`${item.variant.gene}-${item.variant.hgvsP}-${idx}`}
                    className="p-3.5 bg-[#070B12] border border-slate-800 rounded space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-cyan-300">
                          {item.variant.gene} {item.variant.hgvsP}
                        </span>
                        {item.cosmicId && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
                            {item.cosmicId}
                          </span>
                        )}
                        {item.variant.vafPct !== null && (
                          <span className="text-[10px] font-mono text-slate-400">
                            VAF {item.variant.vafPct}%{item.variant.readDepth ? ` · ${item.variant.readDepth}x` : ''}
                          </span>
                        )}
                      </div>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                          item.ampTier.startsWith('Tier I')
                            ? 'border-teal-700/80 bg-teal-950/40 text-teal-300'
                            : item.actionable
                              ? 'border-amber-700/80 bg-amber-950/30 text-amber-300'
                              : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {item.ampTier}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">{item.clinicalSummary}</p>

                    {item.sensitiveTherapies?.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono uppercase text-teal-400 flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" /> Therapeutic Sensitivity Evidence
                        </div>
                        {item.sensitiveTherapies.map((t: any, ti: number) => (
                          <div key={ti} className="text-[11px] bg-teal-950/20 border border-teal-900/50 rounded p-2">
                            <span className="font-semibold text-teal-200">{t.drug}</span>
                            <span className="text-slate-400"> — {t.evidence} (PMID: {t.pmid})</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {item.resistantTherapies?.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono uppercase text-rose-400 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> Resistance Evidence
                        </div>
                        {item.resistantTherapies.map((r: any, ri: number) => (
                          <div key={ri} className="text-[11px] bg-rose-950/20 border border-rose-900/50 rounded p-2">
                            <span className="font-semibold text-rose-200">{r.drug}</span>
                            <span className="text-slate-400"> — {r.mechanism} (PMID: {r.pmid})</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {item.civicLiveEvidence?.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <div className="text-[10px] font-mono uppercase text-cyan-400">
                          Live CIViC Evidence Items ({item.civicLiveEvidence.length})
                        </div>
                        {item.civicLiveEvidence.slice(0, 2).map((ev: any) => (
                          <div key={ev.id} className="text-[11px] text-slate-400 bg-slate-900/60 border border-slate-800 rounded p-2">
                            <span className="font-mono text-cyan-300">EID{ev.id} · Level {ev.evidenceLevel} · {ev.significance}</span>
                            {ev.therapies?.length > 0 && <span className="text-slate-200"> ({ev.therapies.join(', ')})</span>}
                            <div className="mt-0.5 line-clamp-2">{ev.description}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {item.matchingTrials?.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[10px] font-mono uppercase text-indigo-300 flex items-center gap-1">
                          <FlaskConical className="w-3 h-3" /> Actively Recruiting ClinicalTrials.gov Matches
                        </div>
                        <div className="grid grid-cols-1 gap-1.5">
                          {item.matchingTrials.map((trial: any) => (
                            <a
                              key={trial.nctId}
                              href={trial.url}
                              target="_blank"
                              rel="noreferrer"
                              className="block p-2 rounded bg-[#0A0F18] border border-slate-800 hover:border-cyan-600 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                                <span className="text-cyan-300 font-semibold">{trial.nctId}</span>
                                <span className="text-slate-400 flex items-center gap-1">
                                  {trial.phase} · {trial.locationsCount} sites <ExternalLink className="w-3 h-3" />
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-200 mt-0.5 line-clamp-2">{trial.title}</div>
                              {trial.interventions?.length > 0 && (
                                <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                                  Interventions: {trial.interventions.join(', ')}
                                </div>
                              )}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-amber-300/90 bg-amber-950/20 border border-amber-900/50 rounded p-2.5">
                {analysis.disclaimer}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
