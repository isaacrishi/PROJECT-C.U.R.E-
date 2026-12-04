import React, { useEffect, useState } from 'react';
import {
  Dna,
  FileUp,
  GitCompare,
  Globe,
  Play,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';
import { VariantActionabilityPanel } from '../components/VariantActionabilityPanel';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  onOpenAuth: () => void;
}

const SAMPLE_FASTA = `>TP53_exon5_reference_CDS | Synthetic educational reference fragment
ATGGAGGAGCCGCAGTCAGATCCTAGCGTCGAGCCCCCTCTGAGTCAGGAAACATTTTCAGACCTATGGAAACTACTTCCTGAAAACAACGTTCTGTCCCCCTTGCCGTCCCAAGCAATGGATGATTTGATGCTGTCCCCGGACGATATTGAACAATGGTTCACTGAAGACCCAGGTCCAGATGAAGCTCCCAGAATGCCAGAGGCTGCTCCCCCCGTGGCCCCTGCACCAGCAGCTCCTACACCGGCGGCCCCTGCACCAGCCCCCTCCTGGCCCCTGTCATCTTCTGTCCCTTCCCAGAAAACCTACCAGGGCAGCTACGGTTTCCGTCTGGGCTTCTTGCATTCTGGGACAGCCAAGTCTGTGACTTGCACGTACTCCCCTGCCCTCAACAAGATGTTTTGCCAACTGGCCAAGACCTGCCCTGTGCAGCTGTGGGTTGATTCCACACCCCCGCCCGGCACCCGCGTCCGCGCCATGGCCATCTACAAGCAGTCACAGCACATGACGGAGGTTGTGAGGCGCTGCCCCCACCATGAGCGCTGCTCAGATAGCGATGGTCTGGCCCCTCCTCAGCATCTTATCCGAGTGGAAGGAAATTTGCGTGTGGAGTATTTGGATGACAGAAACACTTTTCGACATAGTGTGGTGGTGCCCTATGAGCCGCCTGAGGTTGGCTCTGACTGTACCACCATCCACTACAACTACATGTGTAACAGTTCCTGCATGGGCGGCATGAACCGGAGGCCCATCCTCACCATCATCACACTGGAAGACTCCAGTGGTAATCTACTGGGACGGAACAGCTTTGAGGTGCGTGTTTGTGCCTGTCCTGGGAGAGACCGGCGCACAGAGGAAGAGAATCTCCGCAAGAAAGGGGAGCCTCACCACGAGCTGCCCCCA`;

const SAMPLE_FASTQ = `@READ_001_EGFR_EXON19_SYNTH
GGAATTCCGGAGATGTTTTGATAGCGACGGGAATTTTAACTTTCTCACCTTCTGGGATCCAGAGTCCCTTAAT
+
IIIIIIIIIIHHHHHHHHGGGGGFFFFFEEEEEEEDDDDDCCCCCBBBBBAAAA@@@@????>>>>====<<<
@READ_002_EGFR_EXON19_SYNTH
GGAATTCCGGAGATGTTTTGATAGCGACGGGAATTTTAACTTTCTCACCTTCTGGGATCCAGAGTCCCTTAAT
+
IIIIIIIIIIIHHHHHHHHHHGGGGGGGFFFFFFEEEEEEDDDDDCCCCCBBBBAAAA@@@@????>>>>===
@READ_003_EGFR_EXON19_SYNTH
GGAATTCCGGAGATGTTTTGATAGCGACGGGAATTTTAACTTTCTCACCTTCTGGGATCCAGAGTCCCTTAAA
+
HHHHHHHHHGGGGGGFFFFFFEEEEEDDDDDCCCCBBBBAAAA@@@@????>>>>====<<<<;;;;::::99`;

export const GenomicResearch: React.FC<Props> = ({ user, activeProjectId, onOpenAuth }) => {
  const [tab, setTab] = useState<'qc' | 'align' | 'variants' | 'databases'>('qc');
  const [seqName, setSeqName] = useState('TP53 Exon 5 Reference Fragment');
  const [seqFormat, setSeqFormat] = useState<'fasta' | 'fastq'>('fasta');
  const [seqText, setSeqText] = useState(SAMPLE_FASTA);
  const [qcResult, setQcResult] = useState<any | null>(null);
  const [qcSha, setQcSha] = useState('');
  const [savedSequences, setSavedSequences] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Alignment state
  const [querySeq, setQuerySeq] = useState('ATGCGATCCGTAAGCTTGACCTGAA');
  const [targetSeq, setTargetSeq] = useState('ATGCGATGCGTAAGCTTGCCTGAA');
  const [alignAlgo, setAlignAlgo] = useState<'global' | 'local'>('global');
  const [alignResult, setAlignResult] = useState<any | null>(null);

  // External annotation state
  const [geneQuery, setGeneQuery] = useState('TP53');
  const [ensemblData, setEnsemblData] = useState<any | null>(null);
  const [uniprotData, setUniprotData] = useState<any | null>(null);
  const [ncbiData, setNcbiData] = useState<any | null>(null);
  const [dbBusy, setDbBusy] = useState(false);

  const loadSaved = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const res = await apiFetch<{ sequences: any[] }>(`/api/engines/genomic/sequences${qs}`);
      setSavedSequences(res.sequences || []);
    } catch {
      setSavedSequences([]);
    }
  };

  useEffect(() => {
    loadSaved();
  }, [activeProjectId]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setSeqText(content);
      setSeqName(file.name);
      if (/\.(fastq|fq)$/i.test(file.name) || content.trim().startsWith('@')) {
        setSeqFormat('fastq');
      } else {
        setSeqFormat('fasta');
      }
    };
    reader.readAsText(file);
  };

  const runSequenceParse = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ id: string; sha256: string; format: string; analysis: any }>(
        '/api/engines/genomic/parse',
        {
          method: 'POST',
          body: JSON.stringify({
            projectId: activeProjectId,
            name: seqName,
            format: seqFormat,
            content: seqText,
            saveRecord: true,
          }),
        }
      );
      setQcResult(res.analysis);
      setQcSha(res.sha256);
      await loadSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Genomic parsing failed.');
    } finally {
      setBusy(false);
    }
  };

  const runAlignment = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ alignment: any }>('/api/engines/genomic/align', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          querySeq,
          targetSeq,
          algorithm: alignAlgo,
        }),
      });
      setAlignResult(res.alignment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairwise alignment failed.');
    } finally {
      setBusy(false);
    }
  };

  const runLiveAnnotations = async () => {
    if (!geneQuery.trim()) return;
    setDbBusy(true);
    setError('');
    try {
      const q = encodeURIComponent(geneQuery.trim());
      const [ens, uni, ncbi] = await Promise.all([
        apiFetch<any>(`/api/connectors/ensembl?symbol=${q}`),
        apiFetch<any>(`/api/connectors/uniprot?q=${q}`),
        apiFetch<any>(`/api/connectors/ncbi-gene?symbol=${q}`),
      ]);
      setEnsemblData(ens);
      setUniprotData(uni);
      setNcbiData(ncbi);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live gene annotation lookup failed.');
    } finally {
      setDbBusy(false);
    }
  };

  const deleteSeq = async (id: string) => {
    if (!user) return onOpenAuth();
    try {
      await apiFetch(`/api/engines/genomic/sequences/${id}`, { method: 'DELETE' });
      await loadSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <Dna className="w-4 h-4" />
            <span>ENGINE B · GENOMIC RESEARCH WORKBENCH</span>
            <span className="px-2 py-0.5 text-[10px] border border-amber-700/60 bg-amber-950/30 text-amber-300 rounded">
              LEVEL 4 COMPUTATIONAL
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-100 mt-1">
            Genomic Sequence QC, Pairwise Alignment & Reference Annotations
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Deterministic FASTA/FASTQ parser (Phred+33 Q20/Q30, N50, GC%, 6-frame ORF translation), exact Needleman-Wunsch
            global and Smith-Waterman local sequence aligners, and live Ensembl, UniProtKB, and NCBI Gene reference connectors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['qc', 'align', 'variants', 'databases'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 text-xs font-mono rounded border transition-colors ${
                tab === t
                  ? 'bg-cyan-950/70 border-cyan-600 text-cyan-300'
                  : 'bg-[#0A0F18] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {t === 'qc'
                ? 'FASTA / FASTQ QC'
                : t === 'align'
                  ? 'PAIRWISE ALIGNER'
                  : t === 'variants'
                    ? 'VCF ACTIONABILITY & TRIALS'
                    : 'ENSEMBL / UNIPROT / NCBI'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'qc' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">Sequence Input</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setSeqFormat('fasta');
                    setSeqName('TP53 Exon 5 Reference Fragment');
                    setSeqText(SAMPLE_FASTA);
                  }}
                  className="px-2 py-1 text-[10px] font-mono border border-slate-700 rounded text-slate-300 hover:border-cyan-500"
                >
                  Load FASTA Example
                </button>
                <button
                  onClick={() => {
                    setSeqFormat('fastq');
                    setSeqName('EGFR Exon 19 Synthetic Reads');
                    setSeqText(SAMPLE_FASTQ);
                  }}
                  className="px-2 py-1 text-[10px] font-mono border border-slate-700 rounded text-slate-300 hover:border-cyan-500"
                >
                  Load FASTQ Example
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                value={seqName}
                onChange={(e) => setSeqName(e.target.value)}
                placeholder="Sequence label"
                className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
              />
              <select
                value={seqFormat}
                onChange={(e) => setSeqFormat(e.target.value as 'fasta' | 'fastq')}
                className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
              >
                <option value="fasta">FASTA (.fa / .fasta)</option>
                <option value="fastq">FASTQ Phred+33 (.fq / .fastq)</option>
              </select>
            </div>

            <label className="flex items-center justify-center gap-2 px-3 py-2 text-xs border border-dashed border-slate-700 hover:border-cyan-500 rounded cursor-pointer text-slate-300 bg-[#070B12]">
              <FileUp className="w-3.5 h-3.5 text-cyan-400" />
              <span>Upload local .fasta / .fastq file</span>
              <input type="file" accept=".fa,.fasta,.fna,.fq,.fastq,.txt" onChange={handleFileUpload} className="hidden" />
            </label>

            <textarea
              rows={10}
              value={seqText}
              onChange={(e) => setSeqText(e.target.value)}
              className="w-full p-2.5 text-[11px] font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
              placeholder="Paste FASTA (>header) or FASTQ (@read) records..."
            />

            <button
              onClick={runSequenceParse}
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 rounded"
            >
              <Play className="w-3.5 h-3.5" />
              {busy ? 'Running Deterministic QC...' : 'Analyze Sequence & Record SHA-256 Provenance'}
            </button>

            {savedSequences.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="text-[11px] font-mono text-slate-400">Saved Sequence Records ({savedSequences.length})</div>
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {savedSequences.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 p-2 rounded bg-[#070B12] border border-slate-800/80 text-[11px]"
                    >
                      <button
                        onClick={() => {
                          setQcResult(s.summary);
                          setQcSha(s.sha256_checksum);
                        }}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-slate-200 font-medium truncate">{s.name}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {String(s.format).toUpperCase()} · {s.record_count} rec · {s.total_bases} bp · GC {s.gc_content_pct}%
                        </div>
                      </button>
                      <button
                        onClick={() => deleteSeq(s.id)}
                        className="p-1 text-slate-500 hover:text-rose-400"
                        title="Delete sequence record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                Deterministic Sequence QC Telemetry
              </h2>
              {qcSha && (
                <span className="text-[10px] font-mono text-teal-400">SHA-256: {qcSha.slice(0, 16)}...</span>
              )}
            </div>

            {!qcResult ? (
              <div className="p-10 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded">
                Load or upload a FASTA / FASTQ file and run deterministic analysis to inspect GC%, N50, Phred quality profiles, and 6-frame ORFs.
              </div>
            ) : qcResult.format === 'fastq' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">READS / TOTAL BP</div>
                    <div className="text-base font-mono text-slate-100 mt-0.5">
                      {qcResult.readCount} / {qcResult.totalBases}
                    </div>
                  </div>
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">MEAN PHRED</div>
                    <div className="text-base font-mono text-cyan-300 mt-0.5">Q{qcResult.meanPhredScore}</div>
                  </div>
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">Q20 / Q30 BASES</div>
                    <div className="text-base font-mono text-teal-300 mt-0.5">
                      {qcResult.q20BasesPct}% / {qcResult.q30BasesPct}%
                    </div>
                  </div>
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">GC% / N50</div>
                    <div className="text-base font-mono text-slate-100 mt-0.5">
                      {qcResult.overallGcPct}% / {qcResult.n50Length} bp
                    </div>
                  </div>
                </div>

                {/* SVG Per-Cycle Phred Quality Chart */}
                {Array.isArray(qcResult.perCycleQuality) && qcResult.perCycleQuality.length > 0 && (
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[11px] font-mono text-slate-400 mb-2">
                      Per-Cycle Sanger Phred+33 Quality Distribution (Q30 green / Q20 amber thresholds)
                    </div>
                    <svg viewBox="0 0 600 180" className="w-full h-44">
                      <line x1="40" y1="20" x2="40" y2="150" stroke="#334155" strokeWidth="1" />
                      <line x1="40" y1="150" x2="585" y2="150" stroke="#334155" strokeWidth="1" />
                      {/* Q30 & Q20 guides (max Q42) */}
                      <line x1="40" y1={150 - (30 / 42) * 125} x2="585" y2={150 - (30 / 42) * 125} stroke="#14b8a6" strokeDasharray="4 4" strokeWidth="1" />
                      <line x1="40" y1={150 - (20 / 42) * 125} x2="585" y2={150 - (20 / 42) * 125} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth="1" />
                      <text x="6" y={154 - (30 / 42) * 125} fill="#14b8a6" fontSize="9">Q30</text>
                      <text x="6" y={154 - (20 / 42) * 125} fill="#f59e0b" fontSize="9">Q20</text>
                      <polyline
                        fill="none"
                        stroke="#22d3ee"
                        strokeWidth="2"
                        points={qcResult.perCycleQuality
                          .map((pt: any, idx: number) => {
                            const x = 44 + (idx / Math.max(1, qcResult.perCycleQuality.length - 1)) * 536;
                            const y = 150 - Math.min(42, pt.meanPhred) / 42 * 125;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                    </svg>
                  </div>
                )}

                {qcResult.overrepresentedKmers?.length > 0 && (
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[11px] font-mono text-slate-400 mb-2">Top Overrepresented 10-mers</div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] font-mono">
                      {qcResult.overrepresentedKmers.slice(0, 6).map((k: any) => (
                        <div key={k.kmer} className="px-2 py-1 bg-slate-900/70 border border-slate-800 rounded flex justify-between">
                          <span className="text-cyan-300">{k.kmer}</span>
                          <span className="text-slate-400">{k.count}x</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">RECORDS</div>
                    <div className="text-base font-mono text-slate-100 mt-0.5">{qcResult.recordCount}</div>
                  </div>
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">TOTAL LENGTH</div>
                    <div className="text-base font-mono text-cyan-300 mt-0.5">{qcResult.totalLength} bp</div>
                  </div>
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">OVERALL GC%</div>
                    <div className="text-base font-mono text-teal-300 mt-0.5">{qcResult.overallGcPct}%</div>
                  </div>
                  <div className="p-3 bg-[#070B12] border border-slate-800 rounded">
                    <div className="text-[10px] font-mono text-slate-500">N50 CONTIG</div>
                    <div className="text-base font-mono text-slate-100 mt-0.5">{qcResult.n50Length} bp</div>
                  </div>
                </div>

                <div className="space-y-2.5 max-h-96 overflow-y-auto">
                  {(qcResult.records || []).map((rec: any) => (
                    <div key={rec.id} className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-mono text-cyan-300 font-semibold">{rec.id}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {rec.alphabet.toUpperCase()} · {rec.length} residues · GC {rec.gcContentPct}% · AT {rec.atContentPct}%
                        </div>
                      </div>
                      {rec.longestOrf && (
                        <div className="p-2 bg-slate-900/60 border border-slate-800 rounded text-[11px] font-mono space-y-1">
                          <div className="text-teal-300">
                            Longest ORF: Strand {rec.longestOrf.strand} Frame {rec.longestOrf.frame} ({rec.longestOrf.startNt}..{rec.longestOrf.endNt} nt · {rec.longestOrf.proteinLengthAa} aa)
                          </div>
                          <div className="text-slate-300 break-all">{rec.longestOrf.proteinPreview}</div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'align' && (
        <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-cyan-400" />
              Exact Dynamic-Programming Pairwise Aligner
            </h2>
            <div className="flex items-center gap-2">
              <select
                value={alignAlgo}
                onChange={(e) => setAlignAlgo(e.target.value as 'global' | 'local')}
                className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
              >
                <option value="global">Needleman-Wunsch (Global)</option>
                <option value="local">Smith-Waterman (Local)</option>
              </select>
              <button
                onClick={runAlignment}
                disabled={busy}
                className="px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
              >
                {busy ? 'Aligning...' : 'Run Alignment'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-mono text-slate-400">Query Sequence</label>
              <textarea
                rows={4}
                value={querySeq}
                onChange={(e) => setQuerySeq(e.target.value)}
                className="w-full mt-1 p-2.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
              />
            </div>
            <div>
              <label className="text-[11px] font-mono text-slate-400">Target / Reference Sequence</label>
              <textarea
                rows={4}
                value={targetSeq}
                onChange={(e) => setTargetSeq(e.target.value)}
                className="w-full mt-1 p-2.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
              />
            </div>
          </div>

          {alignResult && (
            <div className="space-y-3 pt-2 border-t border-slate-800">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono">
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">SCORE</div>
                  <div className="text-cyan-300">{alignResult.score}</div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">IDENTITY</div>
                  <div className="text-teal-300">{alignResult.identityPct}%</div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">MATCHES</div>
                  <div className="text-slate-100">{alignResult.matches}</div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">MISMATCHES / GAPS</div>
                  <div className="text-amber-300">
                    {alignResult.mismatches} / {alignResult.gaps}
                  </div>
                </div>
                <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">CIGAR</div>
                  <div className="text-slate-200 truncate">{alignResult.cigar}</div>
                </div>
              </div>

              <div className="p-3 bg-[#070B12] border border-slate-800 rounded overflow-x-auto font-mono text-xs leading-6">
                <div className="text-cyan-300 whitespace-pre">Q: {alignResult.alignedQuery}</div>
                <div className="text-slate-500 whitespace-pre">   {alignResult.matchLine}</div>
                <div className="text-teal-300 whitespace-pre">T: {alignResult.alignedTarget}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'variants' && (
        <VariantActionabilityPanel
          user={user}
          activeProjectId={activeProjectId}
          onOpenAuth={onOpenAuth}
        />
      )}

      {tab === 'databases' && (
        <div className="space-y-4">
          <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 flex flex-wrap items-center gap-3">
            <Globe className="w-4 h-4 text-cyan-400" />
            <input
              value={geneQuery}
              onChange={(e) => setGeneQuery(e.target.value)}
              placeholder="Enter HGNC gene symbol (e.g. TP53, EGFR, KRAS, BRCA1)"
              className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
            <button
              onClick={runLiveAnnotations}
              disabled={dbBusy}
              className="px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
            >
              {dbBusy ? 'Querying Live APIs...' : 'Query Ensembl + UniProtKB + NCBI Gene'}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="text-xs font-mono text-cyan-400">ENSEMBL REST API (GRCh38)</div>
              {ensemblData?.record ? (
                <div className="text-xs space-y-1.5 text-slate-300">
                  <div className="font-mono text-slate-100">{ensemblData.record.id} · {ensemblData.record.symbol}</div>
                  <div>Chr {ensemblData.record.chromosome}: {ensemblData.record.start?.toLocaleString()}–{ensemblData.record.end?.toLocaleString()} ({ensemblData.record.assemblyName})</div>
                  <div className="text-slate-400">{ensemblData.record.description}</div>
                  <div className="text-[11px] font-mono text-teal-400">Biotype: {ensemblData.record.biotype}</div>
                  <a href={ensemblData.record.url} target="_blank" rel="noreferrer" className="text-cyan-400 underline text-[11px]">
                    Open Ensembl Gene Summary
                  </a>
                </div>
              ) : (
                <div className="text-xs text-slate-500">{ensemblData?.error || 'Run a gene query to fetch live Ensembl locus coordinates.'}</div>
              )}
            </div>

            <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="text-xs font-mono text-teal-400">UNIPROTKB REST API (Human)</div>
              {uniprotData?.records?.length > 0 ? (
                <div className="space-y-2 text-xs text-slate-300">
                  {uniprotData.records.slice(0, 2).map((u: any) => (
                    <div key={u.accession} className="p-2.5 bg-[#070B12] border border-slate-800 rounded space-y-1">
                      <div className="font-mono text-slate-100">{u.accession} ({u.entryName})</div>
                      <div className="text-cyan-300">{u.proteinName}</div>
                      <div className="text-[11px] text-slate-400">
                        {u.sequenceLength} aa · {u.molecularMassDa ? `${(u.molecularMassDa / 1000).toFixed(1)} kDa` : ''} · {u.reviewed ? 'Swiss-Prot Reviewed' : 'TrEMBL'}
                      </div>
                      {u.functionSummary && <p className="text-[11px] text-slate-400 line-clamp-4">{u.functionSummary}</p>}
                      <a href={u.url} target="_blank" rel="noreferrer" className="text-cyan-400 underline text-[11px]">
                        Open UniProt Entry
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">{uniprotData?.error || 'Run a query to fetch live reviewed human protein annotations.'}</div>
              )}
            </div>

            <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="text-xs font-mono text-amber-400">NCBI GENE E-UTILITIES</div>
              {ncbiData?.records?.length > 0 ? (
                <div className="space-y-2 text-xs text-slate-300">
                  {ncbiData.records.slice(0, 2).map((g: any) => (
                    <div key={g.geneId} className="p-2.5 bg-[#070B12] border border-slate-800 rounded space-y-1">
                      <div className="font-mono text-slate-100">GeneID:{g.geneId} · {g.symbol}</div>
                      <div className="text-cyan-300">{g.description}</div>
                      <div className="text-[11px] font-mono text-slate-400">Locus: Chr {g.chromosome} ({g.mapLocation})</div>
                      {g.summary && <p className="text-[11px] text-slate-400 line-clamp-4">{g.summary}</p>}
                      <a href={g.url} target="_blank" rel="noreferrer" className="text-cyan-400 underline text-[11px]">
                        Open NCBI Gene Record
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">{ncbiData?.error || 'Run a query to fetch live NCBI Gene summaries.'}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
