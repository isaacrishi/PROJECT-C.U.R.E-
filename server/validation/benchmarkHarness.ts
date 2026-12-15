// PROJECT C.U.R.E. — SCIENTIFIC PERTURBATION & ENGINE BENCHMARK HARNESS
// Evaluates:
//   1. Deterministic Biomedical Core Engines (Engine A CV phantom Precision/Recall/F1/IoU,
//      Engine B FASTA/FASTQ/Needleman-Wunsch exactness, Engine C ROC/AUC exactness,
//      Engine E Lipinski/Veber chemoinformatics accuracy) — reproducible offline.
//   2. Live Local CellGemma Perturbation Benchmark against curated LINCS L1000 / DepMap PRISM
//      landmark oncology cohorts (or investigator-uploaded CSV ground-truth cohorts).
//
// STRICT SCIENTIFIC INTEGRITY POLICY:
//   - Never fabricates CellGemma inference results when local google/cellgemma-e4b is offline.
//   - Every benchmark run computes SHA-256 dataset provenance and persists to SQLite.

import crypto from 'node:crypto';
import { db, newId } from '../db.js';
import {
  analyzeCellularImage,
  generateSyntheticCellularBenchmarkPhantom,
} from '../engines/cellularEngine.js';
import {
  alignPairwiseSequences,
  analyzeFasta,
  analyzeFastq,
} from '../engines/genomicEngine.js';
import { computeBiomarkerRoc } from '../engines/biomarkerEngine.js';
import { analyzeDrugCompound } from '../engines/drugDiscoveryEngine.js';
import {
  CellGemmaServiceError,
  invokeAuthoritativeCellGemma,
  LOCAL_CELLGEMMA_START_CMD,
} from '../intelligence/cellGemmaCore.js';
import type { PerturbationType } from '../../src/services/cellGemmaService.js';

export interface PerturbationBenchmarkCase {
  id: string;
  cellLine: string;
  cancerType: string;
  perturbationType: PerturbationType;
  perturbationName: string;
  doseOrContext: string;
  expectedUpregulated: string[];
  expectedDownregulated: string[];
  expectedSensitivity: 'sensitive' | 'resistant';
  referenceViabilityPct: number;
  citationPmid: string;
  sourceCohort: string;
  notes: string;
}

export interface DeterministicEngineCaseResult {
  caseId: string;
  engine: 'ENGINE_A' | 'ENGINE_B' | 'ENGINE_C' | 'ENGINE_E';
  benchmarkName: string;
  passed: boolean;
  metrics: Record<string, number | string | boolean>;
  expectedSummary: string;
  observedSummary: string;
  executionMs: number;
}

export interface DeterministicSuiteResult {
  suiteName: string;
  passedCount: number;
  totalCount: number;
  passRatePct: number;
  engineAF1: number;
  engineAIoU: number;
  engineBIdentityPct: number;
  engineCAucError: number;
  engineELipinskiAccuracyPct: number;
  cases: DeterministicEngineCaseResult[];
  executionMs: number;
}

export interface CellGemmaCaseEvaluation {
  caseId: string;
  cellLine: string;
  perturbationName: string;
  perturbationType: PerturbationType;
  citationPmid: string;
  expectedSensitivity: 'sensitive' | 'resistant';
  predictedDominantOutcome: string;
  predictedSensitivityScore: number;
  directionalConcordancePct: number;
  topKRecallPct: number;
  jaccardOverlap: number;
  spearmanRho: number | null;
  matchedUpGenes: string[];
  matchedDownGenes: string[];
  discordantGenes: string[];
  predictedTopShifts: string[];
  inferenceMs: number;
  modelVersion: string;
  device: string;
}

export interface CellGemmaSuiteResult {
  suiteName: string;
  datasetName: string;
  datasetSha256: string;
  modelVersion: string;
  device: string;
  endpointUrl: string;
  totalCases: number;
  meanDirectionalConcordancePct: number;
  meanTopKRecallPct: number;
  meanJaccardOverlap: number;
  meanSpearmanRho: number | null;
  sensitivityAuroc: number | null;
  meanInferenceMs: number;
  cases: CellGemmaCaseEvaluation[];
  executionMs: number;
}

export interface BenchmarkRunRecord {
  id: string;
  project_id: string | null;
  user_id: string | null;
  suite_name: string;
  mode: 'deterministic_engines' | 'cellgemma_perturbation' | 'combined';
  dataset_name: string;
  dataset_sha256: string;
  cellgemma_model: string;
  cellgemma_endpoint: string;
  summary: Record<string, unknown>;
  cases: unknown[];
  markdown_report: string;
  execution_ms: number;
  created_at: string;
}

/**
 * Curated, peer-reviewed oncology perturbation benchmark cohort derived from
 * landmark LINCS L1000 (Subramanian et al., Cell 2017, PMID:29195078) and
 * DepMap PRISM / GDSC drug sensitivity profiles across C.U.R.E.'s 7 core cell lines.
 */
export const LINCS_DEPMAP_REFERENCE_COHORT: PerturbationBenchmarkCase[] = [
  {
    id: 'BENCH-PC9-OSIMERTINIB',
    cellLine: 'PC-9',
    cancerType: 'NSCLC (EGFR exon 19 del)',
    perturbationType: 'small_molecule',
    perturbationName: 'Osimertinib',
    doseOrContext: '0.1 uM 24h',
    expectedUpregulated: ['BCL2L11', 'CDKN1B', 'BBC3', 'FOXO3', 'PDCD4'],
    expectedDownregulated: ['MYC', 'CCND1', 'DUSP6', 'SPRY2', 'ETV4', 'MKI67'],
    expectedSensitivity: 'sensitive',
    referenceViabilityPct: 18,
    citationPmid: 'PMID:25134679',
    sourceCohort: 'DepMap-PRISM / GDSC2',
    notes: 'Third-generation EGFR TKI suppresses MAPK/ERK transcriptional output (DUSP6, SPRY2, MYC) and induces BIM (BCL2L11) apoptosis in EGFR-mutant PC-9.',
  },
  {
    id: 'BENCH-A549-TRAMETINIB',
    cellLine: 'A549',
    cancerType: 'NSCLC (KRAS G12S, STK11 mut)',
    perturbationType: 'small_molecule',
    perturbationName: 'Trametinib',
    doseOrContext: '0.1 uM 24h',
    expectedUpregulated: ['CDKN1A', 'CDKN1B', 'BCL2L11', 'FOXO3'],
    expectedDownregulated: ['DUSP6', 'SPRY2', 'ETV4', 'ETV5', 'CCND1', 'MYC'],
    expectedSensitivity: 'sensitive',
    referenceViabilityPct: 41,
    citationPmid: 'PMID:29195078',
    sourceCohort: 'LINCS-L1000',
    notes: 'MEK1/2 inhibition downregulates canonical ERK feedback targets (DUSP6, SPRY2, ETV4/5) and G1/S progression in KRAS-mutant A549.',
  },
  {
    id: 'BENCH-A549-GEFITINIB',
    cellLine: 'A549',
    cancerType: 'NSCLC (KRAS G12S, EGFR WT)',
    perturbationType: 'small_molecule',
    perturbationName: 'Gefitinib',
    doseOrContext: '1.0 uM 24h',
    expectedUpregulated: ['AREG', 'EREG'],
    expectedDownregulated: ['DUSP4'],
    expectedSensitivity: 'resistant',
    referenceViabilityPct: 91,
    citationPmid: 'PMID:16254180',
    sourceCohort: 'DepMap-PRISM / GDSC2',
    notes: 'KRAS G12S constitutively activates RAF-MEK-ERK downstream of EGFR, conferring intrinsic resistance to 1st-gen EGFR TKI.',
  },
  {
    id: 'BENCH-SKMEL28-VEMURAFENIB',
    cellLine: 'SK-MEL-28',
    cancerType: 'Melanoma (BRAF V600E)',
    perturbationType: 'small_molecule',
    perturbationName: 'Vemurafenib',
    doseOrContext: '1.0 uM 24h',
    expectedUpregulated: ['BCL2L11', 'CDKN1B', 'BBC3', 'DDIT3'],
    expectedDownregulated: ['DUSP6', 'SPRY2', 'CCND1', 'MYC', 'MKI67', 'CDK4'],
    expectedSensitivity: 'sensitive',
    referenceViabilityPct: 24,
    citationPmid: 'PMID:20818844',
    sourceCohort: 'LINCS-L1000 / GDSC2',
    notes: 'BRAF V600E blockade collapses ERK-driven cyclin D1/MYC proliferation and triggers BIM-mediated apoptosis.',
  },
  {
    id: 'BENCH-HCT116-NUTLIN3A',
    cellLine: 'HCT116',
    cancerType: 'Colorectal Carcinoma (TP53 WT, KRAS G13D)',
    perturbationType: 'small_molecule',
    perturbationName: 'Nutlin-3a',
    doseOrContext: '5.0 uM 24h',
    expectedUpregulated: ['CDKN1A', 'MDM2', 'BAX', 'BBC3', 'GADD45A', 'BTG2'],
    expectedDownregulated: ['CDK2', 'CCNB1', 'MKI67', 'TOP2A', 'BIRC5'],
    expectedSensitivity: 'sensitive',
    referenceViabilityPct: 33,
    citationPmid: 'PMID:14704432',
    sourceCohort: 'LINCS-L1000',
    notes: 'MDM2 antagonist stabilizes wild-type p53 in HCT116, robustly inducing p21 (CDKN1A), MDM2, BAX, and GADD45A.',
  },
  {
    id: 'BENCH-K562-IMATINIB',
    cellLine: 'K562',
    cancerType: 'Chronic Myeloid Leukemia (BCR-ABL1+)',
    perturbationType: 'small_molecule',
    perturbationName: 'Imatinib',
    doseOrContext: '0.5 uM 24h',
    expectedUpregulated: ['BCL2L11', 'CDKN1B', 'GATA1', 'HBG1', 'CASP3'],
    expectedDownregulated: ['MYC', 'BCL2L1', 'CCND2', 'PIM1', 'STAT5A', 'MKI67'],
    expectedSensitivity: 'sensitive',
    referenceViabilityPct: 16,
    citationPmid: 'PMID:11287972',
    sourceCohort: 'DepMap-PRISM / LINCS-L1000',
    notes: 'BCR-ABL1 tyrosine kinase inhibition suppresses STAT5/MYC/BCL-XL survival signaling and induces erythroid differentiation + apoptosis in K562.',
  },
  {
    id: 'BENCH-MDAMB231-PACLITAXEL',
    cellLine: 'MDA-MB-231',
    cancerType: 'Triple-Negative Breast Cancer (TP53 R280K)',
    perturbationType: 'small_molecule',
    perturbationName: 'Paclitaxel',
    doseOrContext: '0.05 uM 24h',
    expectedUpregulated: ['CDKN1A', 'GADD45A', 'DDIT3', 'ATF3', 'BAX'],
    expectedDownregulated: ['BIRC5', 'CCNB1', 'TOP2A', 'AURKA', 'MKI67'],
    expectedSensitivity: 'sensitive',
    referenceViabilityPct: 29,
    citationPmid: 'PMID:29195078',
    sourceCohort: 'LINCS-L1000 / GDSC2',
    notes: 'Microtubule stabilization triggers mitotic spindle arrest, ATF3/DDIT3 stress response, and downregulation of G2/M regulators.',
  },
  {
    id: 'BENCH-U87MG-ERLOTINIB',
    cellLine: 'U87-MG',
    cancerType: 'Glioblastoma (PTEN-null, EGFR WT)',
    perturbationType: 'small_molecule',
    perturbationName: 'Erlotinib',
    doseOrContext: '1.0 uM 24h',
    expectedUpregulated: ['CDKN1A'],
    expectedDownregulated: ['EGR1'],
    expectedSensitivity: 'resistant',
    referenceViabilityPct: 88,
    citationPmid: 'PMID:16282176',
    sourceCohort: 'DepMap-PRISM / GDSC2',
    notes: 'PTEN loss sustains PI3K/AKT/mTOR survival despite EGFR blockade, making U87-MG intrinsically resistant to single-agent Erlotinib.',
  },
];

export function sha256String(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

/**
 * Parses an investigator-uploaded CSV cohort with columns:
 * cell_line, perturbation_name, perturbation_type (optional), dose_or_context (optional),
 * expected_up (semicolon or pipe separated HGNC symbols), expected_down,
 * expected_sensitivity (sensitive|resistant), reference_viability_pct (optional), citation_pmid (optional)
 */
export function parseCustomBenchmarkCsv(csvText: string): PerturbationBenchmarkCase[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error('Custom benchmark CSV must contain a header row and at least 1 cohort case.');
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const colIdx = (aliases: string[]): number => headers.findIndex((h) => aliases.includes(h));

  const iCell = colIdx(['cell_line', 'cellline', 'cell']);
  const iPert = colIdx(['perturbation_name', 'perturbation', 'drug', 'compound']);
  const iType = colIdx(['perturbation_type', 'type']);
  const iDose = colIdx(['dose_or_context', 'dose', 'context']);
  const iUp = colIdx(['expected_up', 'expected_upregulated', 'up_genes']);
  const iDown = colIdx(['expected_down', 'expected_downregulated', 'down_genes']);
  const iSens = colIdx(['expected_sensitivity', 'sensitivity', 'response']);
  const iViab = colIdx(['reference_viability_pct', 'viability_pct', 'viability']);
  const iPmid = colIdx(['citation_pmid', 'pmid', 'reference']);

  if (iCell < 0 || iPert < 0 || (iUp < 0 && iDown < 0)) {
    throw new Error(
      'CSV requires columns: cell_line, perturbation_name, and expected_up and/or expected_down.'
    );
  }

  const parseGeneList = (raw: string): string[] =>
    raw
      .split(/[;| ]+/)
      .map((g) => g.trim().toUpperCase())
      .filter((g) => /^[A-Z0-9-]{2,15}$/.test(g));

  const cases: PerturbationBenchmarkCase[] = [];
  for (let r = 1; r < lines.length && cases.length < 60; r++) {
    const vals = splitCsvLine(lines[r]);
    const cellLine = vals[iCell] || '';
    const pertName = vals[iPert] || '';
    if (!cellLine || !pertName) continue;

    const rawType = (iType >= 0 ? vals[iType] : '').toLowerCase();
    const perturbationType: PerturbationType =
      rawType.includes('crispr')
        ? 'crispr'
        : rawType === 'cytokine'
        ? 'cytokine'
        : 'small_molecule';

    const expectedUpregulated = iUp >= 0 ? parseGeneList(vals[iUp] || '') : [];
    const expectedDownregulated = iDown >= 0 ? parseGeneList(vals[iDown] || '') : [];
    if (expectedUpregulated.length === 0 && expectedDownregulated.length === 0) continue;

    const rawSens = (iSens >= 0 ? vals[iSens] : 'sensitive').toLowerCase();
    const expectedSensitivity: 'sensitive' | 'resistant' =
      rawSens.includes('resist') || rawSens === '0' || rawSens === 'negative'
        ? 'resistant'
        : 'sensitive';

    const viabNum = iViab >= 0 ? Number(vals[iViab]) : NaN;
    cases.push({
      id: `CUSTOM-${String(cases.length + 1).padStart(2, '0')}-${cellLine.replace(/[^A-Za-z0-9]/g, '')}`,
      cellLine,
      cancerType: 'Investigator CSV Cohort',
      perturbationType,
      perturbationName: pertName,
      doseOrContext: (iDose >= 0 && vals[iDose]) || '1.0 uM 24h',
      expectedUpregulated,
      expectedDownregulated,
      expectedSensitivity,
      referenceViabilityPct: Number.isFinite(viabNum)
        ? Math.max(0, Math.min(100, viabNum))
        : expectedSensitivity === 'sensitive'
        ? 30
        : 85,
      citationPmid: (iPmid >= 0 && vals[iPmid]) || 'User-Uploaded Ground Truth',
      sourceCohort: 'Custom CSV Upload',
      notes: 'Investigator-supplied perturbation ground truth',
    });
  }

  if (cases.length === 0) {
    throw new Error('No valid benchmark rows could be parsed from the uploaded CSV.');
  }

  return cases;
}

function rankArray(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[indexed[k].i] = avgRank;
    i = j + 1;
  }
  return ranks;
}

export function computeSpearmanRho(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 3) return null;
  const rx = rankArray(x);
  const ry = rankArray(y);
  const n = rx.length;
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - mx;
    const dy = ry[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  if (denom < 1e-12) return null;
  return Number((num / denom).toFixed(4));
}

function computeBboxIoU(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Runs the 100% deterministic, reproducible computational engine benchmark suite
 * across Engine A (Computer Vision), Engine B (Genomics), Engine C (Biomarker ROC/AUC),
 * and Engine E (Chemoinformatics). Works completely offline with zero synthetic score inflation.
 */
export function runDeterministicEnginesBenchmark(): DeterministicSuiteResult {
  const suiteStart = Date.now();
  const cases: DeterministicEngineCaseResult[] = [];

  // 1. Engine A: Ground-truth 12-nucleus H&E calibration phantom (Precision, Recall, F1, Mean IoU)
  const tA = Date.now();
  const phantomSpecs = [
    { cx: 26, cy: 26, rx: 7, ry: 6 },
    { cx: 68, cy: 28, rx: 8, ry: 7 },
    { cx: 114, cy: 26, rx: 7, ry: 6 },
    { cx: 158, cy: 30, rx: 8, ry: 7 },
    { cx: 30, cy: 78, rx: 8, ry: 7 },
    { cx: 74, cy: 82, rx: 7, ry: 8 },
    { cx: 118, cy: 78, rx: 8, ry: 6 },
    { cx: 162, cy: 82, rx: 7, ry: 7 },
    { cx: 28, cy: 132, rx: 7, ry: 7 },
    { cx: 72, cy: 134, rx: 8, ry: 6 },
    { cx: 120, cy: 130, rx: 7, ry: 8 },
    { cx: 160, cy: 134, rx: 8, ry: 7 },
  ];
  const phantom = generateSyntheticCellularBenchmarkPhantom({
    width: 192,
    height: 164,
    cellSpecs: phantomSpecs,
  });
  const seg = analyzeCellularImage({
    width: phantom.width,
    height: phantom.height,
    pixels: phantom.rgba,
    channelMode: 'rgba',
    stainMode: 'he_hematoxylin',
    micronsPerPixel: 0.25,
    minCellAreaPx: 18,
  });

  const matchedDetected = new Set<number>();
  let tp = 0;
  let iouSum = 0;
  for (const gt of phantom.groundTruth) {
    const gtBox = { x: gt.cx - gt.rx, y: gt.cy - gt.ry, w: gt.rx * 2, h: gt.ry * 2 };
    let bestIdx = -1;
    let bestIoU = 0;
    for (let i = 0; i < seg.cells.length; i++) {
      if (matchedDetected.has(i)) continue;
      const dist = Math.hypot(seg.cells[i].centroidX - gt.cx, seg.cells[i].centroidY - gt.cy);
      if (dist <= Math.max(gt.rx, gt.ry) * 1.15) {
        const iou = computeBboxIoU(gtBox, seg.cells[i].bbox);
        if (iou > bestIoU) {
          bestIoU = iou;
          bestIdx = i;
        }
      }
    }
    if (bestIdx >= 0) {
      matchedDetected.add(bestIdx);
      tp++;
      iouSum += bestIoU;
    }
  }
  const fp = Math.max(0, seg.cells.length - tp);
  const fn = Math.max(0, phantom.groundTruth.length - tp);
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const meanIoU = tp > 0 ? iouSum / tp : 0;

  cases.push({
    caseId: 'DET-ENGINE-A-HE-PHANTOM',
    engine: 'ENGINE_A',
    benchmarkName: 'H&E Ruifrok-Otsu Nuclear Segmentation (12-Nucleus Phantom)',
    passed: f1 >= 0.95 && meanIoU >= 0.65,
    metrics: {
      groundTruthCount: phantom.groundTruth.length,
      detectedCount: seg.cellCount,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1Score: Number(f1.toFixed(4)),
      meanBboxIoU: Number(meanIoU.toFixed(4)),
    },
    expectedSummary: '12 nuclei, F1 >= 0.95, Mean BBox IoU >= 0.65',
    observedSummary: `${seg.cellCount} detected (TP=${tp}, FP=${fp}, FN=${fn}), F1=${f1.toFixed(3)}, IoU=${meanIoU.toFixed(3)}`,
    executionMs: Math.max(1, Date.now() - tA),
  });

  // 2. Engine B: FASTA ORF + FASTQ Phred+33 + Needleman-Wunsch EGFR exon-19 deletion detection
  const tB = Date.now();
  const egfrWt = 'CCCGTCGCTATCAAGGAATTAAGAGAAGCAACATCTCCGAAAGCCAACAAGGAAATCCTCGAT';
  const egfrDel19 = 'CCCGTCGCTATCAAGACATCTCCGAAAGCCAACAAGGAAATCCTCGAT'; // classic 15bp E746_A750del
  const aln = alignPairwiseSequences({
    query: egfrDel19,
    target: egfrWt,
    mode: 'global',
    matchScore: 2,
    mismatchPenalty: -1,
    gapPenalty: -2,
  });
  const fastaRes = analyzeFasta(`>EGFR_EXON19_WT\nATGGCG${egfrWt}TAA\n`);
  const fastqRes = analyzeFastq(
    `@READ1\n${egfrWt.slice(0, 40)}\n+\n${'I'.repeat(40)}\n@READ2\n${egfrDel19.slice(0, 40)}\n+\n${'I'.repeat(40)}\n`
  );
  const expectedGaps = egfrWt.length - egfrDel19.length;
  const engineBPassed =
    aln.gaps === expectedGaps &&
    aln.matches === egfrDel19.length &&
    fastaRes.recordCount === 1 &&
    fastqRes.q30BasesPct === 100;

  cases.push({
    caseId: 'DET-ENGINE-B-EGFR-DEL19',
    engine: 'ENGINE_B',
    benchmarkName: 'Needleman-Wunsch EGFR Exon 19 15-bp Deletion & FASTQ Phred+33 QC',
    passed: engineBPassed,
    metrics: {
      alignedLength: aln.alignedLength,
      matches: aln.matches,
      gapsDetected: aln.gaps,
      expectedGaps,
      identityPct: Number(aln.identityPct.toFixed(2)),
      fastqQ30Pct: Number(fastqRes.q30BasesPct.toFixed(2)),
    },
    expectedSummary: `Exact 15-bp deletion gap, 48 matches, 100% Q30 Phred+33`,
    observedSummary: `${aln.gaps} gaps, ${aln.matches} matches, ${aln.identityPct.toFixed(1)}% id, Q30=${fastqRes.q30BasesPct.toFixed(1)}%`,
    executionMs: Math.max(1, Date.now() - tB),
  });

  // 3. Engine C: Analytical ROC / AUC Ground-Truth Calibration (Known Exact AUC = 0.875)
  const tC = Date.now();
  // 4 positives: [0.95, 0.82, 0.70, 0.45]; 4 negatives: [0.60, 0.40, 0.25, 0.10]
  // Pairwise concordant pairs out of 16: (0.95 beats 4) + (0.82 beats 4) + (0.70 beats 4) + (0.45 beats 3) = 15/16 = 0.9375
  const rocRows = [
    { score: 0.95, label: 'Responder' },
    { score: 0.82, label: 'Responder' },
    { score: 0.70, label: 'Responder' },
    { score: 0.45, label: 'Responder' },
    { score: 0.60, label: 'NonResponder' },
    { score: 0.40, label: 'NonResponder' },
    { score: 0.25, label: 'NonResponder' },
    { score: 0.10, label: 'NonResponder' },
  ];
  const roc = computeBiomarkerRoc({
    rows: rocRows,
    featureCol: 'score',
    labelCol: 'label',
    positiveLabel: 'Responder',
  });
  const exactExpectedAuc = 15 / 16; // 0.9375
  const aucAbsError = Math.abs(roc.auc - exactExpectedAuc);

  cases.push({
    caseId: 'DET-ENGINE-C-ROC-EXACT',
    engine: 'ENGINE_C',
    benchmarkName: 'Exact Mann-Whitney / Trapezoidal ROC-AUC & Youden J Calibration',
    passed: aucAbsError < 0.002 && roc.optimalCutoff.youdenJ >= 0.74,
    metrics: {
      expectedAuc: exactExpectedAuc,
      computedAuc: Number(roc.auc.toFixed(4)),
      absoluteError: Number(aucAbsError.toFixed(5)),
      youdenJ: Number(roc.optimalCutoff.youdenJ.toFixed(4)),
      sensitivity: Number(roc.optimalCutoff.sensitivity.toFixed(4)),
      specificity: Number(roc.optimalCutoff.specificity.toFixed(4)),
    },
    expectedSummary: `Exact AUC = 0.9375 (|err| < 0.002), Youden J = 0.750`,
    observedSummary: `AUC = ${roc.auc.toFixed(4)} (|err|=${aucAbsError.toFixed(5)}), Youden J = ${roc.optimalCutoff.youdenJ.toFixed(3)}`,
    executionMs: Math.max(1, Date.now() - tC),
  });

  // 4. Engine E: Chemoinformatics Reference Compounds (Aspirin, Erlotinib, Osimertinib)
  const tE = Date.now();
  const chemRefs = [
    { name: 'Aspirin', smiles: 'CC(=O)OC1=CC=CC=C1C(=O)O', expectedMw: 180.16, expectedPass: true },
    { name: 'Erlotinib', smiles: 'COCCOC1=C(C=C2C(=C1)C(=NC=N2)NC3=CC=CC(=C3)C#C)OCCOC', expectedMw: 393.44, expectedPass: true },
    { name: 'Gefitinib', smiles: 'COC1=C(C=C2C(=C1)N=CN=C2NC3=CC(=C(C=C3)F)Cl)OCCCN4CCOCC4', expectedMw: 446.9, expectedPass: true },
  ];
  let chemCorrect = 0;
  let maxMwErrPct = 0;
  for (const ref of chemRefs) {
    const desc = analyzeDrugCompound({ name: ref.name, smiles: ref.smiles });
    const mwErrPct = (Math.abs(desc.molecularWeight - ref.expectedMw) / ref.expectedMw) * 100;
    if (mwErrPct > maxMwErrPct) maxMwErrPct = mwErrPct;
    if (mwErrPct < 1.5 && desc.lipinski.passed === ref.expectedPass) {
      chemCorrect++;
    }
  }
  const lipinskiAccuracyPct = (chemCorrect / chemRefs.length) * 100;

  cases.push({
    caseId: 'DET-ENGINE-E-CHEMOINFORMATICS',
    engine: 'ENGINE_E',
    benchmarkName: 'SMILES Graph MW & Lipinski Ro5 Reference Calibration (3 FDA Drugs)',
    passed: chemCorrect === chemRefs.length,
    metrics: {
      compoundsTested: chemRefs.length,
      compoundsPassed: chemCorrect,
      accuracyPct: Number(lipinskiAccuracyPct.toFixed(1)),
      maxMwErrorPct: Number(maxMwErrPct.toFixed(3)),
    },
    expectedSummary: '3/3 exact MW (<1.5% err) & Lipinski Ro5 agreement',
    observedSummary: `${chemCorrect}/${chemRefs.length} matched, max MW error ${maxMwErrPct.toFixed(3)}%`,
    executionMs: Math.max(1, Date.now() - tE),
  });

  const passedCount = cases.filter((c) => c.passed).length;
  return {
    suiteName: 'C.U.R.E. Deterministic Core Engines Verification Suite',
    passedCount,
    totalCount: cases.length,
    passRatePct: Number(((passedCount / cases.length) * 100).toFixed(1)),
    engineAF1: Number(f1.toFixed(4)),
    engineAIoU: Number(meanIoU.toFixed(4)),
    engineBIdentityPct: Number(aln.identityPct.toFixed(2)),
    engineCAucError: Number(aucAbsError.toFixed(5)),
    engineELipinskiAccuracyPct: Number(lipinskiAccuracyPct.toFixed(1)),
    cases,
    executionMs: Math.max(1, Date.now() - suiteStart),
  };
}

/**
 * Evaluates the LIVE LOCAL CellGemma model (`google/cellgemma-e4b`) against a perturbation
 * ground-truth cohort (default: curated 8-pair LINCS L1000 / DepMap PRISM oncology reference).
 *
 * STRICT POLICY: Calls `invokeAuthoritativeCellGemma()` for every case. If local CellGemma
 * is offline, throws `CellGemmaServiceError` immediately — NEVER fabricates mock predictions.
 */
export async function runCellGemmaPerturbationBenchmark(params?: {
  cohort?: PerturbationBenchmarkCase[];
  datasetName?: string;
  endpointUrl?: string;
  timeoutMs?: number;
  maxCases?: number;
}): Promise<CellGemmaSuiteResult> {
  const started = Date.now();
  const fullCohort = params?.cohort?.length ? params.cohort : LINCS_DEPMAP_REFERENCE_COHORT;
  const maxCases = Math.max(1, Math.min(fullCohort.length, params?.maxCases ?? fullCohort.length));
  const cohort = fullCohort.slice(0, maxCases);
  const datasetName = params?.datasetName || 'LINCS-L1000 / DepMap-PRISM Oncology Reference Cohort (n=8)';
  const datasetSha256 = sha256String(JSON.stringify(cohort));

  const evaluations: CellGemmaCaseEvaluation[] = [];
  let modelVersion = 'google/cellgemma-e4b';
  let device = 'local';
  let endpointUrl = params?.endpointUrl || 'http://127.0.0.1:8000';

  for (const item of cohort) {
    const res = await invokeAuthoritativeCellGemma({
      operation: 'biological_reasoning',
      cellLine: item.cellLine,
      perturbationType: item.perturbationType,
      perturbationContext: `${item.perturbationName} (${item.doseOrContext})`,
      researchQuestion: `Predict directional HGNC gene expression shifts and cellular sensitivity phenotype for ${item.cellLine} treated with ${item.perturbationName} at ${item.doseOrContext}.`,
      endpointUrl: params?.endpointUrl,
      timeoutMs: params?.timeoutMs ?? 25000,
    });

    modelVersion = res.modelVersion;
    device = res.device;
    endpointUrl = res.endpointUrl;

    const predMap = new Map<string, number>();
    for (const d of res.decoded_expression) {
      predMap.set(d.gene.toUpperCase(), d.log_fold_change);
    }

    const expUp = new Set(item.expectedUpregulated.map((g) => g.toUpperCase()));
    const expDown = new Set(item.expectedDownregulated.map((g) => g.toUpperCase()));
    const allExpected = new Set<string>([...expUp, ...expDown]);

    const matchedUpGenes: string[] = [];
    const matchedDownGenes: string[] = [];
    const discordantGenes: string[] = [];
    const expSignVec: number[] = [];
    const predValVec: number[] = [];

    for (const g of expUp) {
      if (predMap.has(g)) {
        const lfc = predMap.get(g)!;
        expSignVec.push(1);
        predValVec.push(lfc);
        if (lfc > 0) matchedUpGenes.push(g);
        else discordantGenes.push(`${g} (exp +, got ${lfc.toFixed(2)})`);
      }
    }
    for (const g of expDown) {
      if (predMap.has(g)) {
        const lfc = predMap.get(g)!;
        expSignVec.push(-1);
        predValVec.push(lfc);
        if (lfc < 0) matchedDownGenes.push(g);
        else discordantGenes.push(`${g} (exp -, got ${lfc.toFixed(2)})`);
      }
    }

    const overlappedCount = matchedUpGenes.length + matchedDownGenes.length + discordantGenes.length;
    const directionalConcordancePct =
      overlappedCount > 0
        ? Number((((matchedUpGenes.length + matchedDownGenes.length) / overlappedCount) * 100).toFixed(1))
        : 0;
    const topKRecallPct =
      allExpected.size > 0
        ? Number((((matchedUpGenes.length + matchedDownGenes.length) / allExpected.size) * 100).toFixed(1))
        : 0;

    const predGeneSet = new Set<string>(res.decoded_expression.map((d) => d.gene.toUpperCase()));
    const unionSet = new Set<string>([...allExpected, ...predGeneSet]);
    const intersectionCount = matchedUpGenes.length + matchedDownGenes.length;
    const jaccardOverlap =
      unionSet.size > 0 ? Number((intersectionCount / unionSet.size).toFixed(4)) : 0;

    const spearmanRho = computeSpearmanRho(expSignVec, predValVec);

    // Continuous cytostatic/apoptotic sensitivity score derived strictly from CellGemma visualSignals
    const sensitivityScore = Number(
      (
        res.visualSignals.apoptosisDrive * 0.45 +
        res.visualSignals.cellStressDrive * 0.25 +
        res.visualSignals.immuneVulnerabilityDrive * 0.15 +
        (1 - res.visualSignals.adaptationResistanceDrive) * 0.15
      ).toFixed(4)
    );

    evaluations.push({
      caseId: item.id,
      cellLine: item.cellLine,
      perturbationName: item.perturbationName,
      perturbationType: item.perturbationType,
      citationPmid: item.citationPmid,
      expectedSensitivity: item.expectedSensitivity,
      predictedDominantOutcome: res.visualSignals.dominantOutcome,
      predictedSensitivityScore: sensitivityScore,
      directionalConcordancePct,
      topKRecallPct,
      jaccardOverlap,
      spearmanRho,
      matchedUpGenes,
      matchedDownGenes,
      discordantGenes,
      predictedTopShifts: res.raw_ranked_shifts.slice(0, 8),
      inferenceMs: res.inferenceMs,
      modelVersion: res.modelVersion,
      device: res.device,
    });
  }

  // Compute AUROC on sensitivity classification using Engine C when both classes have >= 2 samples
  let sensitivityAuroc: number | null = null;
  const posCount = evaluations.filter((e) => e.expectedSensitivity === 'sensitive').length;
  const negCount = evaluations.filter((e) => e.expectedSensitivity === 'resistant').length;
  if (posCount >= 2 && negCount >= 2) {
    try {
      const roc = computeBiomarkerRoc({
        rows: evaluations.map((e) => ({
          score: e.predictedSensitivityScore,
          label: e.expectedSensitivity,
        })),
        featureCol: 'score',
        labelCol: 'label',
        positiveLabel: 'sensitive',
      });
      sensitivityAuroc = Number(roc.auc.toFixed(4));
    } catch {
      sensitivityAuroc = null;
    }
  }

  const avg = (nums: number[]) =>
    nums.length ? Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2)) : 0;
  const validSpearmans = evaluations
    .map((e) => e.spearmanRho)
    .filter((v): v is number => typeof v === 'number');

  return {
    suiteName: 'CellGemma Live Perturbation Benchmark Suite',
    datasetName,
    datasetSha256,
    modelVersion,
    device,
    endpointUrl,
    totalCases: evaluations.length,
    meanDirectionalConcordancePct: avg(evaluations.map((e) => e.directionalConcordancePct)),
    meanTopKRecallPct: avg(evaluations.map((e) => e.topKRecallPct)),
    meanJaccardOverlap: Number(
      (
        evaluations.reduce((a, b) => a + b.jaccardOverlap, 0) / Math.max(1, evaluations.length)
      ).toFixed(4)
    ),
    meanSpearmanRho: validSpearmans.length
      ? Number((validSpearmans.reduce((a, b) => a + b, 0) / validSpearmans.length).toFixed(4))
      : null,
    sensitivityAuroc,
    meanInferenceMs: Math.round(avg(evaluations.map((e) => e.inferenceMs))),
    cases: evaluations,
    executionMs: Math.max(1, Date.now() - started),
  };
}

export function formatBenchmarkMarkdownReport(params: {
  runId: string;
  mode: 'deterministic_engines' | 'cellgemma_perturbation' | 'combined';
  deterministic?: DeterministicSuiteResult | null;
  cellGemma?: CellGemmaSuiteResult | null;
  createdAt?: string;
}): string {
  const ts = params.createdAt || new Date().toISOString();
  const lines: string[] = [
    `# PROJECT C.U.R.E. — Scientific Benchmark Report`,
    '',
    `- **Run ID**: \`${params.runId}\``,
    `- **Mode**: \`${params.mode}\``,
    `- **Timestamp (UTC)**: ${ts}`,
    `- **Scientific Integrity Policy**: Zero mock inference fabrication. Deterministic engines and live local CellGemma evaluations are scored strictly against explicit ground truth.`,
    '',
  ];

  if (params.deterministic) {
    const d = params.deterministic;
    lines.push(
      `## 1. Deterministic Core Engines Benchmark (${d.passedCount}/${d.totalCount} Passed — ${d.passRatePct}%)`,
      '',
      `| Case ID | Engine | Benchmark | Status | Observed | Execution (ms) |`,
      `| :--- | :--- | :--- | :--- | :--- | ---: |`,
      ...d.cases.map(
        (c) =>
          `| \`${c.caseId}\` | ${c.engine} | ${c.benchmarkName} | ${c.passed ? 'PASS' : 'FAIL'} | ${c.observedSummary} | ${c.executionMs} |`
      ),
      ''
    );
  }

  if (params.cellGemma) {
    const g = params.cellGemma;
    lines.push(
      `## 2. Live Local CellGemma Perturbation Benchmark`,
      '',
      `- **Dataset**: ${g.datasetName}`,
      `- **Dataset SHA-256**: \`${g.datasetSha256}\``,
      `- **Authoritative Model**: \`${g.modelVersion}\` on \`${g.device}\` (\`${g.endpointUrl}\`)`,
      `- **Mean Directional Concordance**: **${g.meanDirectionalConcordancePct}%**`,
      `- **Mean Top-K Gene Recall**: **${g.meanTopKRecallPct}%**`,
      `- **Mean Jaccard Overlap**: **${g.meanJaccardOverlap}**`,
      `- **Mean Spearman Rank Correlation (ρ)**: **${g.meanSpearmanRho ?? 'N/A'}**`,
      `- **Sensitivity Discrimination AUROC (Engine C)**: **${g.sensitivityAuroc ?? 'N/A'}**`,
      `- **Mean Inference Latency**: ${g.meanInferenceMs} ms`,
      '',
      `| Case | Cell Line | Perturbation | Citation | Expected | Dir. Concordance | Top-K Recall | Jaccard | Spearman ρ | Latency (ms) |`,
      `| :--- | :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |`,
      ...g.cases.map(
        (c) =>
          `| \`${c.caseId}\` | ${c.cellLine} | ${c.perturbationName} | ${c.citationPmid} | ${c.expectedSensitivity} | ${c.directionalConcordancePct}% | ${c.topKRecallPct}% | ${c.jaccardOverlap} | ${c.spearmanRho ?? '—'} | ${c.inferenceMs} |`
      ),
      ''
    );
  }

  return lines.join('\n');
}

export function formatBenchmarkCsvReport(record: BenchmarkRunRecord): string {
  const rows: string[] = [];
  if (record.mode === 'deterministic_engines') {
    rows.push('case_id,engine,benchmark_name,passed,expected_summary,observed_summary,execution_ms');
    for (const c of record.cases as DeterministicEngineCaseResult[]) {
      const esc = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
      rows.push(
        [c.caseId, c.engine, c.benchmarkName, c.passed, c.expectedSummary, c.observedSummary, c.executionMs]
          .map(esc)
          .join(',')
      );
    }
  } else {
    rows.push(
      'case_id,cell_line,perturbation_name,citation_pmid,expected_sensitivity,predicted_outcome,sensitivity_score,directional_concordance_pct,top_k_recall_pct,jaccard_overlap,spearman_rho,inference_ms'
    );
    const cgCases = (
      record.mode === 'combined'
        ? ((record.cases as Array<Record<string, unknown>>).filter((x) => 'cellLine' in x) as unknown as CellGemmaCaseEvaluation[])
        : (record.cases as CellGemmaCaseEvaluation[])
    );
    for (const c of cgCases) {
      const esc = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
      rows.push(
        [
          c.caseId,
          c.cellLine,
          c.perturbationName,
          c.citationPmid,
          c.expectedSensitivity,
          c.predictedDominantOutcome,
          c.predictedSensitivityScore,
          c.directionalConcordancePct,
          c.topKRecallPct,
          c.jaccardOverlap,
          c.spearmanRho ?? '',
          c.inferenceMs,
        ]
          .map(esc)
          .join(',')
      );
    }
  }
  return rows.join('\n');
}

export function persistBenchmarkRun(params: {
  projectId?: string | null;
  userId?: string | null;
  suiteName: string;
  mode: 'deterministic_engines' | 'cellgemma_perturbation' | 'combined';
  datasetName: string;
  datasetSha256: string;
  cellgemmaModel?: string;
  cellgemmaEndpoint?: string;
  summary: Record<string, unknown>;
  cases: unknown[];
  markdownReport: string;
  executionMs: number;
}): BenchmarkRunRecord {
  const id = newId('bench');
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO benchmark_runs (
      id, project_id, user_id, suite_name, mode, dataset_name, dataset_sha256,
      cellgemma_model, cellgemma_endpoint, summary_json, cases_json,
      markdown_report, execution_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.projectId ?? null,
    params.userId ?? null,
    params.suiteName,
    params.mode,
    params.datasetName,
    params.datasetSha256,
    params.cellgemmaModel ?? '',
    params.cellgemmaEndpoint ?? '',
    JSON.stringify(params.summary),
    JSON.stringify(params.cases),
    params.markdownReport,
    Math.max(1, Math.round(params.executionMs)),
    createdAt
  );

  // Also log into immutable analysis_provenance for full audit traceability
  try {
    db.prepare(
      `INSERT INTO analysis_provenance (
        id, project_id, user_id, engine_name, analysis_type, dataset_sha256,
        model_version, evidence_level, parameters_json, output_summary_json, execution_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId('prov'),
      params.projectId ?? null,
      params.userId ?? null,
      params.mode === 'deterministic_engines' ? 'BENCHMARK_HARNESS_ENGINES' : 'BENCHMARK_HARNESS_CELLGEMMA',
      params.mode,
      params.datasetSha256,
      params.cellgemmaModel || 'deterministic-v2.0',
      'LEVEL_3',
      JSON.stringify({ datasetName: params.datasetName, mode: params.mode }),
      JSON.stringify(params.summary),
      Math.max(1, Math.round(params.executionMs))
    );
  } catch {
    // Non-fatal if provenance table is not initialized in isolated unit tests
  }

  return {
    id,
    project_id: params.projectId ?? null,
    user_id: params.userId ?? null,
    suite_name: params.suiteName,
    mode: params.mode,
    dataset_name: params.datasetName,
    dataset_sha256: params.datasetSha256,
    cellgemma_model: params.cellgemmaModel ?? '',
    cellgemma_endpoint: params.cellgemmaEndpoint ?? '',
    summary: params.summary,
    cases: params.cases,
    markdown_report: params.markdownReport,
    execution_ms: Math.max(1, Math.round(params.executionMs)),
    created_at: createdAt,
  };
}

function hydrateBenchmarkRow(row: Record<string, unknown>): BenchmarkRunRecord {
  return {
    id: String(row.id),
    project_id: row.project_id ? String(row.project_id) : null,
    user_id: row.user_id ? String(row.user_id) : null,
    suite_name: String(row.suite_name),
    mode: row.mode as BenchmarkRunRecord['mode'],
    dataset_name: String(row.dataset_name),
    dataset_sha256: String(row.dataset_sha256 || ''),
    cellgemma_model: String(row.cellgemma_model || ''),
    cellgemma_endpoint: String(row.cellgemma_endpoint || ''),
    summary: JSON.parse(String(row.summary_json || '{}')),
    cases: JSON.parse(String(row.cases_json || '[]')),
    markdown_report: String(row.markdown_report || ''),
    execution_ms: Number(row.execution_ms || 0),
    created_at: String(row.created_at || ''),
  };
}

export function listBenchmarkRuns(
  projectId?: string,
  limit = 25,
  scope?: { userId?: string; accessibleProjectIds?: string[]; isAdmin?: boolean }
): BenchmarkRunRecord[] {
  const safeLimit = Math.max(1, Math.min(100, limit));
  let rows: Array<Record<string, unknown>>;
  if (projectId) {
    rows = db
      .prepare('SELECT * FROM benchmark_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, safeLimit) as Array<Record<string, unknown>>;
  } else if (scope && !scope.isAdmin && scope.userId) {
    const projIds = scope.accessibleProjectIds ?? [];
    if (projIds.length > 0) {
      const ph = projIds.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM benchmark_runs
           WHERE project_id IN (${ph}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT ?`
        )
        .all(...projIds, scope.userId, safeLimit) as Array<Record<string, unknown>>;
    } else {
      rows = db
        .prepare(
          'SELECT * FROM benchmark_runs WHERE project_id IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(scope.userId, safeLimit) as Array<Record<string, unknown>>;
    }
  } else {
    rows = db
      .prepare('SELECT * FROM benchmark_runs ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as Array<Record<string, unknown>>;
  }
  return rows.map(hydrateBenchmarkRow);
}

export function getBenchmarkRunById(id: string): BenchmarkRunRecord | null {
  const row = db
    .prepare('SELECT * FROM benchmark_runs WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? hydrateBenchmarkRow(row) : null;
}

export { CellGemmaServiceError, LOCAL_CELLGEMMA_START_CMD };
