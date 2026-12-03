import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeFasta,
  analyzeFastq,
  alignPairwiseSequences,
  reverseComplement,
  computeN50,
} from '../server/engines/genomicEngine.js';

test('Engine B: reverseComplement and N50 exactness', () => {
  assert.equal(reverseComplement('ATGCGTA'), 'TACGCAT');
  assert.equal(computeN50([100, 200, 300, 400]), 300);
});

test('Engine B: FASTA parsing, GC%, and 6-frame ORF translation', () => {
  // ATG (M) GCT (A) GAA (E) TTC (F) GGC (G) TAA (*) => 5 aa ORF
  const fasta = `>seq1 Synthetic Coding Fragment
ATGGCTGAATTCGGCTAA
>seq2 Pure GC Contig
GCGCGCGCGC`;

  const res = analyzeFasta(fasta);
  assert.equal(res.recordCount, 2);
  assert.equal(res.totalLength, 28);
  assert.equal(res.records[0].alphabet, 'dna');
  assert.equal(res.records[0].longestOrf?.proteinPreview, 'MAEFG');
  assert.equal(res.records[1].gcContentPct, 100);
});

test('Engine B: FASTQ Sanger Phred+33 QC computes exact Q20/Q30 metrics', () => {
  // 'I' = ASCII 73 => Phred 40 (>= Q30); '#' = ASCII 35 => Phred 2 (< Q20)
  const fastq = `@read1
ACGTACGTAC
+
IIIIIIIIII
@read2
GGGGCCCCAA
+
##########`;

  const res = analyzeFastq(fastq);
  assert.equal(res.readCount, 2);
  assert.equal(res.totalBases, 20);
  assert.equal(res.q30BasesPct, 50);
  assert.equal(res.q20BasesPct, 50);
  assert.equal(res.meanPhredScore, 21);
  assert.equal(res.perCycleQuality.length, 10);
});

test('Engine B: Needleman-Wunsch global and Smith-Waterman local aligners', () => {
  const globalAln = alignPairwiseSequences({
    query: 'GATTACA',
    target: 'GCATGCU',
    mode: 'global',
    matchScore: 1,
    mismatchPenalty: -1,
    gapPenalty: -1,
  });
  assert.equal(globalAln.algorithm, 'needleman_wunsch_global');
  assert.equal(globalAln.alignedQuery.length, globalAln.alignedTarget.length);
  assert.ok(globalAln.cigar.length > 0);

  const localAln = alignPairwiseSequences({
    query: 'TTTTACGTACGTTTT',
    target: 'GGGGACGTACGTGGGG',
    mode: 'local',
    matchScore: 2,
    mismatchPenalty: -1,
    gapPenalty: -2,
  });
  assert.equal(localAln.algorithm, 'smith_waterman_local');
  assert.equal(localAln.alignedQuery, 'ACGTACGT');
  assert.equal(localAln.identityPct, 100);
  assert.equal(localAln.score, 16);
});
