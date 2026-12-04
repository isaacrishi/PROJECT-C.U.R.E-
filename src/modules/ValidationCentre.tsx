import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileCheck2,
  Fingerprint,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { parseSimulationCellGemma } from '../lib/reportExport';
import { BenchmarkHarnessPanel } from '../components/BenchmarkHarnessPanel';
import { ElectronicSignoffPanel } from '../components/ElectronicSignoffPanel';
import { LimsConnectorPanel } from '../components/LimsConnectorPanel';
import type { EvidenceLevel, SimulationRunRecord, User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  onOpenAuth: () => void;
}

const LEVEL_STYLES: Record<EvidenceLevel, string> = {
  LEVEL_1: 'border-teal-700/70 bg-teal-950/30 text-teal-300',
  LEVEL_2: 'border-cyan-700/70 bg-cyan-950/30 text-cyan-300',
  LEVEL_3: 'border-sky-700/70 bg-sky-950/30 text-sky-300',
  LEVEL_4: 'border-amber-700/70 bg-amber-950/30 text-amber-300',
  LEVEL_5: 'border-rose-700/70 bg-rose-950/30 text-rose-300',
};

export const ValidationCentre: React.FC<Props> = ({ user, activeProjectId, onOpenAuth }) => {
  const [taxonomy, setTaxonomy] = useState<any[]>([]);
  const [identifierInput, setIdentifierInput] = useState('PMID:21376230, 10.1016/j.cell.2011.02.013');
  const [idResults, setIdResults] = useState<any[] | null>(null);
  const [claimText, setClaimText] = useState(
    'Hallmarks of cancer include resisting cell death and sustaining proliferative signaling (PMID:21376230; DOI:10.1016/j.cell.2011.02.013).'
  );
  const [claimedLevel, setClaimedLevel] = useState<EvidenceLevel>('LEVEL_2');
  const [auditResult, setAuditResult] = useState<any | null>(null);
  const [audits, setAudits] = useState<any[]>([]);
  const [provenance, setProvenance] = useState<any[]>([]);
  const [simulations, setSimulations] = useState<SimulationRunRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadLedger = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const [taxRes, audRes, provRes, simRes] = await Promise.all([
        apiFetch<{ levels: any[] }>('/api/verification/taxonomy'),
        apiFetch<{ audits: any[] }>(`/api/verification/audits${qs}`),
        apiFetch<{ provenance: any[] }>(`/api/verification/provenance${qs}`),
        user ? apiFetch<{ simulations: SimulationRunRecord[] }>(`/api/simulations${qs}`) : Promise.resolve({ simulations: [] }),
      ]);
      setTaxonomy(taxRes.levels || []);
      setAudits(audRes.audits || []);
      setProvenance(provRes.provenance || []);
      setSimulations(simRes.simulations || []);
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    loadLedger();
  }, [activeProjectId, user?.id]);

  const cellGemmaRuns = simulations
    .map((sim) => ({ sim, cg: parseSimulationCellGemma(sim) }))
    .filter((entry): entry is { sim: SimulationRunRecord; cg: NonNullable<ReturnType<typeof parseSimulationCellGemma>> } => Boolean(entry.cg));

  const verifyIds = async () => {
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ results: any[] }>('/api/verification/verify-identifiers', {
        method: 'POST',
        body: JSON.stringify({ identifiers: identifierInput }),
      });
      setIdResults(res.results || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Identifier verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const runClaimAudit = async () => {
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ audit: any }>('/api/verification/audit-claim', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          claimText,
          claimedEvidenceLevel: claimedLevel,
        }),
      });
      setAuditResult(res.audit);
      await loadLedger();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Claim verification audit failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2 text-xs font-mono text-teal-400">
          <ShieldCheck className="w-4 h-4" />
          <span>INDEPENDENT SCIENTIFIC VERIFICATION ENGINE & PROVENANCE LEDGER</span>
        </div>
        <h1 className="font-display text-2xl font-bold text-slate-100 mt-1">
          Evidence Classification, Citation Integrity & Reproducibility Provenance
        </h1>
        <p className="text-xs text-slate-400 mt-1 max-w-3xl">
          Deterministic verification layer checking PMIDs against NCBI PubMed E-summary, DOIs against Crossref, and NCT IDs
          against ClinicalTrials.gov. Detects retractions, flags outdated literature (&gt;10 years), rejects unsupported causal/cure claims,
          and maintains an immutable SHA-256 analysis provenance ledger.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200">{error}</div>
      )}

      {/* 5-Level Evidence Classification Strip */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
        {taxonomy.map((lvl) => (
          <div
            key={lvl.level}
            className={`p-3 rounded border text-xs space-y-1 ${LEVEL_STYLES[lvl.level as EvidenceLevel] || 'border-slate-800'}`}
          >
            <div className="font-mono font-bold text-[11px]">{lvl.level.replace('_', ' ')}</div>
            <div className="font-semibold text-slate-100">{lvl.shortLabel}</div>
            <p className="text-[11px] opacity-85 leading-snug">{lvl.description}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Live Deterministic Identifier Verifier */}
        <div className="lg:col-span-5 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="text-xs font-mono text-cyan-300 flex items-center gap-2">
            <Search className="w-4 h-4" />
            <span>LIVE PMID / DOI / NCT DETERMINISTIC VERIFIER</span>
          </div>
          <textarea
            rows={3}
            value={identifierInput}
            onChange={(e) => setIdentifierInput(e.target.value)}
            placeholder="Paste PMID:21376230, 10.1038/..., NCT01234567"
            className="w-full p-2.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
          />
          <button
            onClick={verifyIds}
            disabled={busy}
            className="w-full py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
          >
            {busy ? 'Checking Authoritative Registries...' : 'Verify Identifiers Against PubMed / Crossref / CT.gov'}
          </button>

          {idResults && (
            <div className="space-y-2 pt-2">
              {idResults.map((r) => (
                <div key={r.normalized} className="p-2.5 bg-[#070B12] border border-slate-800 rounded text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-slate-100">{r.normalized}</span>
                    {r.retracted ? (
                      <span className="text-rose-400 font-mono text-[10px] flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> RETRACTED
                      </span>
                    ) : r.exists === true ? (
                      <span className="text-teal-400 font-mono text-[10px] flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> VERIFIED ({r.pubYear || 'n/a'})
                      </span>
                    ) : r.exists === false ? (
                      <span className="text-rose-400 font-mono text-[10px] flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5" /> NOT FOUND
                      </span>
                    ) : (
                      <span className="text-amber-400 font-mono text-[10px]">UNREACHABLE</span>
                    )}
                  </div>
                  {r.title && <div className="text-slate-300">{r.title}</div>}
                  <div className="text-[10px] font-mono text-slate-500">
                    {r.sourceChecked} {r.journal ? `· ${r.journal}` : ''}
                    {r.outdatedWarning ? ' · >10 YR STUDY NOTICE' : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Independent Claim vs Evidence Auditor */}
        <div className="lg:col-span-7 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-mono text-teal-300 flex items-center gap-2">
              <FileCheck2 className="w-4 h-4" />
              <span>INDEPENDENT CLAIM-VS-EVIDENCE AUDITOR</span>
            </div>
            <select
              value={claimedLevel}
              onChange={(e) => setClaimedLevel(e.target.value as EvidenceLevel)}
              className="px-2.5 py-1 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
            >
              <option value="LEVEL_1">Claimed: LEVEL 1 (Established)</option>
              <option value="LEVEL_2">Claimed: LEVEL 2 (Peer-Reviewed)</option>
              <option value="LEVEL_3">Claimed: LEVEL 3 (Observational)</option>
              <option value="LEVEL_4">Claimed: LEVEL 4 (Computational)</option>
              <option value="LEVEL_5">Claimed: LEVEL 5 (AI Hypothesis)</option>
            </select>
          </div>

          <textarea
            rows={4}
            value={claimText}
            onChange={(e) => setClaimText(e.target.value)}
            placeholder="Paste a research claim, hypothesis, or AI-generated summary to audit citations and overclaiming..."
            className="w-full p-2.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
          />

          <button
            onClick={runClaimAudit}
            disabled={busy}
            className="px-4 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-slate-950 rounded"
          >
            {busy ? 'Auditing Claim...' : 'Run Deterministic Scientific Audit'}
          </button>

          {auditResult && (
            <div className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-slate-200">
                  Assigned Classification:{' '}
                  <span className="text-cyan-300 font-bold">{auditResult.assignedEvidenceLevel}</span>
                </span>
                <span
                  className={`px-2 py-0.5 font-mono text-[10px] rounded border ${
                    auditResult.verificationStatus === 'verified_traceable'
                      ? 'border-teal-700 text-teal-300 bg-teal-950/40'
                      : auditResult.verificationStatus === 'retraction_alert'
                        ? 'border-rose-700 text-rose-300 bg-rose-950/40'
                        : 'border-amber-700 text-amber-300 bg-amber-950/40'
                  }`}
                >
                  {auditResult.verificationStatus.toUpperCase()}
                </span>
              </div>
              {auditResult.deterministicNotes?.map((n: string, i: number) => (
                <div key={i} className="text-slate-300">
                  • {n}
                </div>
              ))}
              {auditResult.unsupportedStatements?.length > 0 && (
                <div className="p-2.5 bg-rose-950/30 border border-rose-900 rounded space-y-1">
                  <div className="text-[11px] font-mono text-rose-300">Flagged Overclaims / Unsupported Statements</div>
                  {auditResult.unsupportedStatements.map((u: string, i: number) => (
                    <div key={i} className="text-[11px] text-rose-200">
                      - {u}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scientific Perturbation & Core Engine Benchmark Harness */}
      <BenchmarkHarnessPanel
        user={user}
        activeProjectId={activeProjectId}
        onOpenAuth={onOpenAuth}
        onRunCompleted={loadLedger}
      />

      {/* Wet-Lab Benchling / ELN Protocol Export */}
      <LimsConnectorPanel
        user={user}
        activeProjectId={activeProjectId}
        mode="benchling_eln"
        onOpenAuth={onOpenAuth}
      />

      {/* 21 CFR Part 11 Cryptographic Benchmark & Validation Sign-Off */}
      <ElectronicSignoffPanel
        user={user}
        activeProjectId={activeProjectId}
        entityType="validation_benchmark_report"
        entityId={activeProjectId || 'global_validation_ledger'}
        entityTitle={activeProjectId ? `Project Validation & Benchmark Report (${activeProjectId})` : 'Institutional Validation & Benchmark Ledger'}
        payloadSnapshot={{
          auditsCount: audits.length,
          provenanceCount: provenance.length,
          cellGemmaRunsCount: cellGemmaRuns.length,
          latestAudit: auditResult?.verificationStatus || null,
        }}
        onOpenAuth={onOpenAuth}
      />

      {/* Persisted CellGemma Grounding Audit Panel */}
      <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400" />
            CellGemma Grounding & Persisted Runs ({cellGemmaRuns.length})
          </h2>
          <span className="text-[10px] font-mono text-slate-500">
            LEVEL 4 IN-SILICO PERTURBATION · GENE-CITATION GROUNDING AUDIT
          </span>
        </div>
        {cellGemmaRuns.length === 0 ? (
          <div className="text-xs text-slate-500">
            No persisted CellGemma runs recorded yet. Save a CellGemma 3D Bio Simulation or run an Autonomous Cycle to audit gene shifts here.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {cellGemmaRuns.slice(0, 6).map(({ sim, cg }) => (
              <div key={sim.id} className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100 truncate">{sim.scenario_name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] shrink-0 border ${
                      cg.groundingPassed === true
                        ? 'border-emerald-800 text-emerald-300 bg-emerald-950/30'
                        : cg.groundingPassed === false
                          ? 'border-amber-800 text-amber-300 bg-amber-950/30'
                          : 'border-cyan-800 text-cyan-300 bg-cyan-950/30'
                    }`}
                  >
                    {cg.groundingPassed === true
                      ? 'STRICTLY GROUNDED'
                      : cg.groundingPassed === false
                        ? 'REVIEW CITATIONS'
                        : cg.modelVersion}
                  </span>
                </div>
                <div className="font-mono text-[10.5px] text-cyan-300">
                  {cg.rawRankedShifts.slice(0, 8).join('  ')}
                </div>
                {cg.plainEnglishSummary && (
                  <p className="text-[11px] text-slate-400 line-clamp-2">{cg.plainEnglishSummary}</p>
                )}
                <div className="flex items-center justify-between pt-1">
                  <span className="font-mono text-[10px] text-slate-500">
                    {cg.cellLine || sim.treatment_mechanism} · {String(sim.created_at || '').slice(0, 16)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const summaryText = cg.plainEnglishSummary
                        ? `${cg.headline ? `${cg.headline}. ` : ''}${cg.plainEnglishSummary} [CellGemma ${cg.modelVersion} shifts: ${cg.rawRankedShifts.slice(0, 8).join(', ')}]`
                        : `In-silico CellGemma (${cg.modelVersion}) perturbation of ${cg.cellLine || sim.scenario_name} with ${cg.perturbation || sim.treatment_agent} predicted ranked shifts: ${cg.rawRankedShifts.slice(0, 8).join(', ')}.`;
                      setClaimText(summaryText);
                      setClaimedLevel('LEVEL_4');
                    }}
                    className="px-2 py-1 text-[10.5px] font-mono border border-slate-700 hover:border-teal-500 text-teal-300 rounded"
                  >
                    Load into Claim Auditor
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Immutable Analysis Provenance Ledger */}
      <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-cyan-400" />
            Immutable Analysis Provenance Ledger ({provenance.length} records)
          </h2>
          <span className="text-[10px] font-mono text-slate-500">
            Dataset SHA-256 · Engine Version · Execution Timestamp · Evidence Level
          </span>
        </div>

        {provenance.length === 0 ? (
          <div className="text-xs text-slate-500">
            Run any Engine A, B, C, or E analysis to record immutable computational provenance here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] font-mono text-slate-400 uppercase">
                  <th className="py-2 pr-3">Executed At</th>
                  <th className="py-2 pr-3">Engine / Analysis</th>
                  <th className="py-2 pr-3">Evidence</th>
                  <th className="py-2 pr-3">Model Version</th>
                  <th className="py-2 pr-3">SHA-256</th>
                  <th className="py-2 pr-3">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono text-[11px]">
                {provenance.slice(0, 20).map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 text-slate-400">{String(p.executed_at || '').slice(0, 19)}</td>
                    <td className="py-2 pr-3 text-slate-200">
                      {p.engine_name} · <span className="text-cyan-300">{p.analysis_type}</span>
                    </td>
                    <td className="py-2 pr-3 text-amber-300">{p.evidence_level}</td>
                    <td className="py-2 pr-3 text-slate-400">{p.model_version}</td>
                    <td className="py-2 pr-3 text-teal-400">
                      {p.dataset_sha256 ? `${String(p.dataset_sha256).slice(0, 14)}...` : '—'}
                    </td>
                    <td className="py-2 pr-3 text-slate-400">{p.execution_ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Verification Audit Log */}
      {audits.length > 0 && (
        <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-slate-300">
            Recent Verification Audits ({audits.length})
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {audits.slice(0, 10).map((a) => (
              <div key={a.id} className="p-2.5 bg-[#070B12] border border-slate-800 rounded text-xs flex flex-wrap justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-slate-200 truncate">{a.claim_text}</div>
                  <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                    {a.created_at} · Verified IDs: {a.verifiedIdentifiers?.length ?? 0} · Retractions: {a.retractionFlags?.length ?? 0}
                  </div>
                </div>
                <span className="font-mono text-[10px] text-cyan-300 self-center">
                  {a.assigned_evidence_level} · {a.verification_status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
