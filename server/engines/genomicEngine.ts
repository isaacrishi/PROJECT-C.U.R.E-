// ENGINE B: GENOMIC ANALYSIS ENGINE — PROJECT C.U.R.E.
// Deterministic bioinformatics parser & analytical engine for FASTA, FASTQ (Phred+33 QC),
// 6-frame ORF detection & translation, and Needleman-Wunsch / Smith-Waterman alignment.

export interface FastaRecordSummary {
  id: string;
  description: string;
  alphabet: 'dna' | 'rna' | 'protein';
  length: number;
  gcContentPct: number;
  atContentPct: number;
  ambiguityPct: number;
  baseCounts: Record<string, number>;
  sequencePreview: string;
  reverseComplementPreview: string;
  longestOrf: {
    frame: number;
    strand: '+' | '-';
    startNt: number;
    endNt: number;
    lengthNt: number;
    proteinLengthAa: number;
    proteinPreview: string;
  } | null;
}

export interface FastaAnalysisResult {
  engine: 'ENGINE_B_GENOMIC_ANALYSIS';
  format: 'fasta';
  evidenceLevel: 'LEVEL_4';
  recordCount: number;
  totalLength: number;
  meanLength: number;
  n50Length: number;
  overallGcPct: number;
  records: FastaRecordSummary[];
  warnings: string[];
  executionMs: number;
}

export interface FastqCycleQuality {
  position: number;
  meanPhred: number;
  p25Phred: number;
  p75Phred: number;
  readDepth: number;
}

export interface FastqAnalysisResult {
  engine: 'ENGINE_B_GENOMIC_ANALYSIS';
  format: 'fastq';
  evidenceLevel: 'LEVEL_4';
  readCount: number;
  totalBases: number;
  minLength: number;
  maxLength: number;
  meanLength: number;
  n50Length: number;
  overallGcPct: number;
  meanPhredScore: number;
  q20BasesPct: number;
  q30BasesPct: number;
  perCycleQuality: FastqCycleQuality[];
  overrepresentedKmers: Array<{ kmer: string; count: number; pctOfReads: number }>;
  sampleReads: Array<{ id: string; length: number; meanPhred: number; gcPct: number; sequencePreview: string }>;
  warnings: string[];
  executionMs: number;
}

export interface PairwiseAlignmentResult {
  engine: 'ENGINE_B_GENOMIC_ANALYSIS';
  algorithm: 'needleman_wunsch_global' | 'smith_waterman_local';
  evidenceLevel: 'LEVEL_4';
  scoring: { match: number; mismatch: number; gap: number };
  score: number;
  alignedLength: number;
  matches: number;
  mismatches: number;
  gaps: number;
  identityPct: number;
  alignedQuery: string;
  matchLine: string;
  alignedTarget: string;
  cigar: string;
  querySpan: { start: number; end: number };
  targetSpan: { start: number; end: number };
  executionMs: number;
}

const CODON_TABLE: Record<string, string> = {
  TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L', CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
  ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M', GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
  TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S', CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
  ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T', GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
  TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*', CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
  AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K', GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
  TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W', CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
  AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R', GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G',
};

const COMPLEMENT_MAP: Record<string, string> = {
  A: 'T', T: 'A', U: 'A', C: 'G', G: 'C', N: 'N',
  R: 'Y', Y: 'R', S: 'S', W: 'W', K: 'M', M: 'K',
};

export function reverseComplement(seq: string): string {
  let out = '';
  for (let i = seq.length - 1; i >= 0; i--) {
    const ch = seq[i].toUpperCase();
    out += COMPLEMENT_MAP[ch] ?? 'N';
  }
  return out;
}

export function computeN50(lengths: number[]): number {
  if (lengths.length === 0) return 0;
  const sorted = [...lengths].sort((a, b) => b - a);
  const half = sorted.reduce((a, b) => a + b, 0) / 2;
  let running = 0;
  for (const len of sorted) {
    running += len;
    if (running >= half) return len;
  }
  return sorted[sorted.length - 1];
}

function findLongestOrf(dna: string): FastaRecordSummary['longestOrf'] {
  const clean = dna.toUpperCase().replace(/U/g, 'T');
  const rev = reverseComplement(clean);
  let best: FastaRecordSummary['longestOrf'] = null;

  const scanStrand = (seq: string, strand: '+' | '-') => {
    for (let frame = 0; frame < 3; frame++) {
      let startIdx = -1;
      for (let i = frame; i + 2 < seq.length; i += 3) {
        const codon = seq.slice(i, i + 3);
        const aa = CODON_TABLE[codon] ?? 'X';
        if (startIdx === -1) {
          if (codon === 'ATG') startIdx = i;
        } else if (aa === '*') {
          const ntLen = i + 3 - startIdx;
          if (!best || ntLen > best.lengthNt) {
            let protein = '';
            for (let j = startIdx; j < i; j += 3) {
              protein += CODON_TABLE[seq.slice(j, j + 3)] ?? 'X';
            }
            best = {
              frame: frame + 1,
              strand,
              startNt: startIdx + 1,
              endNt: i + 3,
              lengthNt: ntLen,
              proteinLengthAa: protein.length,
              proteinPreview: protein.slice(0, 120),
            };
          }
          startIdx = -1;
        }
      }
    }
  };

  scanStrand(clean, '+');
  scanStrand(rev, '-');
  return best;
}

export function analyzeFasta(rawText: string): FastaAnalysisResult {
  const started = Date.now();
  const text = String(rawText ?? '').trim();
  if (!text) throw new Error('FASTA content is empty.');

  const lines = text.split(/\r?\n/);
  const entries: Array<{ id: string; description: string; seq: string }> = [];
  let current: { id: string; description: string; parts: string[] } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('>')) {
      if (current) {
        entries.push({ id: current.id, description: current.description, seq: current.parts.join('') });
      }
      const header = line.slice(1).trim();
      const firstSpace = header.search(/\s/);
      const id = firstSpace === -1 ? header : header.slice(0, firstSpace);
      const description = firstSpace === -1 ? '' : header.slice(firstSpace + 1).trim();
      current = { id: id || `seq_${entries.length + 1}`, description, parts: [] };
    } else {
      if (!current) {
        current = { id: 'seq_1', description: 'Unlabelled sequence', parts: [] };
      }
      current.parts.push(line.replace(/\s+/g, '').toUpperCase());
    }
  }
  if (current) {
    entries.push({ id: current.id, description: current.description, seq: current.parts.join('') });
  }
  if (entries.length === 0) throw new Error('No valid FASTA records found.');

  const warnings: string[] = [];
  let totalGc = 0;
  let totalBases = 0;
  const lengths: number[] = [];

  const records: FastaRecordSummary[] = entries.slice(0, 200).map((e) => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < e.seq.length; i++) {
      const ch = e.seq[i];
      counts[ch] = (counts[ch] ?? 0) + 1;
    }
    const len = e.seq.length;
    lengths.push(len);
    totalBases += len;

    const nonDnaCount = Object.entries(counts)
      .filter(([ch]) => !'ACGTUNRYSWKMBDHV'.includes(ch))
      .reduce((acc, [, c]) => acc + c, 0);
    const alphabet: FastaRecordSummary['alphabet'] =
      nonDnaCount > len * 0.05 ? 'protein' : (counts['U'] ?? 0) > (counts['T'] ?? 0) ? 'rna' : 'dna';

    const gc = (counts['G'] ?? 0) + (counts['C'] ?? 0);
    const at = (counts['A'] ?? 0) + (counts['T'] ?? 0) + (counts['U'] ?? 0);
    const amb = counts['N'] ?? 0;
    if (alphabet !== 'protein') totalGc += gc;

    return {
      id: e.id,
      description: e.description,
      alphabet,
      length: len,
      gcContentPct: len > 0 && alphabet !== 'protein' ? Number(((gc / len) * 100).toFixed(2)) : 0,
      atContentPct: len > 0 && alphabet !== 'protein' ? Number(((at / len) * 100).toFixed(2)) : 0,
      ambiguityPct: len > 0 ? Number(((amb / len) * 100).toFixed(2)) : 0,
      baseCounts: counts,
      sequencePreview: e.seq.slice(0, 240),
      reverseComplementPreview: alphabet !== 'protein' ? reverseComplement(e.seq.slice(0, 240)) : '',
      longestOrf: alphabet !== 'protein' ? findLongestOrf(e.seq.slice(0, 30000)) : null,
    };
  });

  if (entries.length > 200) {
    warnings.push(`Showing detailed summaries for first 200 of ${entries.length} FASTA records.`);
  }

  return {
    engine: 'ENGINE_B_GENOMIC_ANALYSIS',
    format: 'fasta',
    evidenceLevel: 'LEVEL_4',
    recordCount: entries.length,
    totalLength: totalBases,
    meanLength: lengths.length > 0 ? Number((totalBases / lengths.length).toFixed(1)) : 0,
    n50Length: computeN50(lengths),
    overallGcPct: totalBases > 0 ? Number(((totalGc / totalBases) * 100).toFixed(2)) : 0,
    records,
    warnings,
    executionMs: Date.now() - started,
  };
}

export function analyzeFastq(rawText: string): FastqAnalysisResult {
  const started = Date.now();
  const lines = String(rawText ?? '')
    .split(/\r?\n/)
    .filter((l) => l.length > 0);
  if (lines.length < 4) {
    throw new Error('FASTQ input must contain at least one complete 4-line record (@header, sequence, +, quality).');
  }

  const warnings: string[] = [];
  const lengths: number[] = [];
  let totalBases = 0;
  let totalGc = 0;
  let totalPhredSum = 0;
  let q20Count = 0;
  let q30Count = 0;
  const maxTrackedCycle = 300;
  const cycleScores: number[][] = Array.from({ length: maxTrackedCycle }, () => []);
  const kmerCounts = new Map<string, number>();
  const sampleReads: FastqAnalysisResult['sampleReads'] = [];

  let i = 0;
  let readCount = 0;
  while (i + 3 < lines.length) {
    const header = lines[i].trim();
    const seq = lines[i + 1].trim().toUpperCase();
    const plus = lines[i + 2].trim();
    const qual = lines[i + 3].trim();
    i += 4;

    if (!header.startsWith('@') || !plus.startsWith('+')) {
      warnings.push(`Skipped malformed FASTQ block near line ${i - 3}.`);
      continue;
    }
    if (seq.length !== qual.length) {
      warnings.push(`Sequence/quality length mismatch on read ${header.slice(1, 32)} (${seq.length} vs ${qual.length}).`);
      continue;
    }

    readCount++;
    lengths.push(seq.length);
    totalBases += seq.length;

    let readGc = 0;
    let readPhredSum = 0;
    for (let pos = 0; pos < seq.length; pos++) {
      const ch = seq[pos];
      if (ch === 'G' || ch === 'C') {
        readGc++;
        totalGc++;
      }
      const q = Math.max(0, qual.charCodeAt(pos) - 33);
      readPhredSum += q;
      totalPhredSum += q;
      if (q >= 20) q20Count++;
      if (q >= 30) q30Count++;
      if (pos < maxTrackedCycle) {
        cycleScores[pos].push(q);
      }
    }

    // Track 10-mer prefix for adapter/overrepresentation check
    if (seq.length >= 10) {
      const kmer = seq.slice(0, 10);
      if (!kmer.includes('N')) {
        kmerCounts.set(kmer, (kmerCounts.get(kmer) ?? 0) + 1);
      }
    }

    if (sampleReads.length < 25) {
      sampleReads.push({
        id: header.slice(1).split(/\s+/)[0],
        length: seq.length,
        meanPhred: seq.length > 0 ? Number((readPhredSum / seq.length).toFixed(2)) : 0,
        gcPct: seq.length > 0 ? Number(((readGc / seq.length) * 100).toFixed(1)) : 0,
        sequencePreview: seq.slice(0, 120),
      });
    }
  }

  if (readCount === 0) {
    throw new Error('No valid FASTQ reads could be parsed. Verify Sanger Phred+33 4-line FASTQ format.');
  }

  const perCycleQuality: FastqCycleQuality[] = [];
  for (let pos = 0; pos < maxTrackedCycle; pos++) {
    const arr = cycleScores[pos];
    if (arr.length === 0) continue;
    arr.sort((a, b) => a - b);
    const meanQ = arr.reduce((a, b) => a + b, 0) / arr.length;
    perCycleQuality.push({
      position: pos + 1,
      meanPhred: Number(meanQ.toFixed(2)),
      p25Phred: arr[Math.floor(arr.length * 0.25)],
      p75Phred: arr[Math.floor(arr.length * 0.75)],
      readDepth: arr.length,
    });
  }

  const overrepresentedKmers = Array.from(kmerCounts.entries())
    .map(([kmer, count]) => ({ kmer, count, pctOfReads: Number(((count / readCount) * 100).toFixed(2)) }))
    .filter((k) => k.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const minLength = Math.min(...lengths);
  const maxLength = Math.max(...lengths);

  return {
    engine: 'ENGINE_B_GENOMIC_ANALYSIS',
    format: 'fastq',
    evidenceLevel: 'LEVEL_4',
    readCount,
    totalBases,
    minLength,
    maxLength,
    meanLength: Number((totalBases / readCount).toFixed(1)),
    n50Length: computeN50(lengths),
    overallGcPct: totalBases > 0 ? Number(((totalGc / totalBases) * 100).toFixed(2)) : 0,
    meanPhredScore: totalBases > 0 ? Number((totalPhredSum / totalBases).toFixed(2)) : 0,
    q20BasesPct: totalBases > 0 ? Number(((q20Count / totalBases) * 100).toFixed(2)) : 0,
    q30BasesPct: totalBases > 0 ? Number(((q30Count / totalBases) * 100).toFixed(2)) : 0,
    perCycleQuality,
    overrepresentedKmers,
    sampleReads,
    warnings,
    executionMs: Date.now() - started,
  };
}

function buildCigar(alignedA: string, alignedB: string): string {
  let ops: string[] = [];
  for (let i = 0; i < alignedA.length; i++) {
    const a = alignedA[i];
    const b = alignedB[i];
    if (a === '-') ops.push('D');
    else if (b === '-') ops.push('I');
    else if (a === b) ops.push('=');
    else ops.push('X');
  }
  if (ops.length === 0) return '';
  let cigar = '';
  let cur = ops[0];
  let run = 1;
  for (let i = 1; i < ops.length; i++) {
    if (ops[i] === cur) run++;
    else {
      cigar += `${run}${cur}`;
      cur = ops[i];
      run = 1;
    }
  }
  cigar += `${run}${cur}`;
  return cigar;
}

export function alignPairwiseSequences(params: {
  query: string;
  target: string;
  mode?: 'global' | 'local';
  matchScore?: number;
  mismatchPenalty?: number;
  gapPenalty?: number;
}): PairwiseAlignmentResult {
  const started = Date.now();
  const q = String(params.query ?? '').replace(/^>.*$/gm, '').replace(/[^A-Za-z]/g, '').toUpperCase();
  const t = String(params.target ?? '').replace(/^>.*$/gm, '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!q || !t) throw new Error('Both query and target sequences are required for pairwise alignment.');
  if (q.length > 2500 || t.length > 2500) {
    throw new Error('Pairwise dynamic-programming alignment is bounded to 2,500 residues per sequence.');
  }

  const mode = params.mode === 'local' ? 'local' : 'global';
  const match = Number.isFinite(params.matchScore) ? Number(params.matchScore) : 2;
  const mismatch = Number.isFinite(params.mismatchPenalty) ? Number(params.mismatchPenalty) : -1;
  const gap = Number.isFinite(params.gapPenalty) ? Number(params.gapPenalty) : -2;

  const m = q.length;
  const n = t.length;
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  // 0 = stop, 1 = diag, 2 = up (gap in target), 3 = left (gap in query)
  const trace = new Uint8Array((m + 1) * cols);

  if (mode === 'global') {
    for (let i = 1; i <= m; i++) {
      dp[i * cols] = i * gap;
      trace[i * cols] = 2;
    }
    for (let j = 1; j <= n; j++) {
      dp[j] = j * gap;
      trace[j] = 3;
    }
  }

  let bestScore = mode === 'local' ? 0 : -Infinity;
  let bestI = m;
  let bestJ = n;

  for (let i = 1; i <= m; i++) {
    const rowOffset = i * cols;
    const prevOffset = (i - 1) * cols;
    const qc = q[i - 1];
    for (let j = 1; j <= n; j++) {
      const diag = dp[prevOffset + j - 1] + (qc === t[j - 1] ? match : mismatch);
      const up = dp[prevOffset + j] + gap;
      const left = dp[rowOffset + j - 1] + gap;

      let cellScore = diag;
      let dir = 1;
      if (up > cellScore) {
        cellScore = up;
        dir = 2;
      }
      if (left > cellScore) {
        cellScore = left;
        dir = 3;
      }
      if (mode === 'local' && cellScore < 0) {
        cellScore = 0;
        dir = 0;
      }

      dp[rowOffset + j] = cellScore;
      trace[rowOffset + j] = dir;

      if (mode === 'local' && cellScore > bestScore) {
        bestScore = cellScore;
        bestI = i;
        bestJ = j;
      }
    }
  }

  if (mode === 'global') {
    bestScore = dp[m * cols + n];
    bestI = m;
    bestJ = n;
  }

  const alignedQ: string[] = [];
  const alignedT: string[] = [];
  let ci = bestI;
  let cj = bestJ;

  while (ci > 0 || cj > 0) {
    const dir = trace[ci * cols + cj];
    if (mode === 'local' && (dir === 0 || dp[ci * cols + cj] === 0)) break;
    if (dir === 1 && ci > 0 && cj > 0) {
      alignedQ.push(q[ci - 1]);
      alignedT.push(t[cj - 1]);
      ci--;
      cj--;
    } else if (dir === 2 && ci > 0) {
      alignedQ.push(q[ci - 1]);
      alignedT.push('-');
      ci--;
    } else if (dir === 3 && cj > 0) {
      alignedQ.push('-');
      alignedT.push(t[cj - 1]);
      cj--;
    } else {
      break;
    }
  }

  alignedQ.reverse();
  alignedT.reverse();
  const aQ = alignedQ.join('');
  const aT = alignedT.join('');

  let matches = 0;
  let mismatches = 0;
  let gaps = 0;
  let midline = '';
  for (let k = 0; k < aQ.length; k++) {
    if (aQ[k] === '-' || aT[k] === '-') {
      gaps++;
      midline += ' ';
    } else if (aQ[k] === aT[k]) {
      matches++;
      midline += '|';
    } else {
      mismatches++;
      midline += '.';
    }
  }

  return {
    engine: 'ENGINE_B_GENOMIC_ANALYSIS',
    algorithm: mode === 'local' ? 'smith_waterman_local' : 'needleman_wunsch_global',
    evidenceLevel: 'LEVEL_4',
    scoring: { match, mismatch, gap },
    score: bestScore,
    alignedLength: aQ.length,
    matches,
    mismatches,
    gaps,
    identityPct: aQ.length > 0 ? Number(((matches / aQ.length) * 100).toFixed(2)) : 0,
    alignedQuery: aQ,
    matchLine: midline,
    alignedTarget: aT,
    cigar: buildCigar(aQ, aT),
    querySpan: { start: ci + 1, end: bestI },
    targetSpan: { start: cj + 1, end: bestJ },
    executionMs: Date.now() - started,
  };
}
