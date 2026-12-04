export type PerturbationType = 'small_molecule' | 'cytokine' | 'crispr';

export interface CellGemmaRequestPayload {
  cell_line: string;
  perturbation_type: PerturbationType;
  perturbation_value: string;
  dose_or_context?: string;
}

export interface DecodedGeneExpression {
  gene: string;
  log_fold_change: number;
}

export interface CellGemmaPredictionResponse {
  raw_ranked_shifts: string[];
  decoded_expression: DecodedGeneExpression[];
  model_version: string;
}

export interface CellGemmaVisualSignals {
  apoptosisDrive: number; // 0..1
  cellStressDrive: number; // 0..1
  immuneVulnerabilityDrive: number; // 0..1
  adaptationResistanceDrive: number; // 0..1
  immuneSurfaceMarkers: Array<{ gene: string; log_fold_change: number; direction: 'up' | 'down' }>;
  dominantOutcome: 'weakened' | 'immunotherapy_sensitized' | 'adapted' | 'mixed';
  calibrationModifiers: {
    dnaDamageMultiplier: number;
    apoptosisThresholdShift: number;
    immuneClearanceMultiplier: number;
    repairMultiplier: number;
  };
}

export interface CellGemmaRunResult extends CellGemmaPredictionResponse {
  mode: 'local' | 'preview';
  latencyMs: number;
  endpointUrl: string;
  cached?: boolean;
  device?: string;
  fallbackReason?: string;
  request: CellGemmaRequestPayload;
  visualSignals: CellGemmaVisualSignals;
  timestamp: string;
}

export interface CellGemmaConfig {
  endpointUrl: string;
  previewMode: boolean;
  timeoutMs?: number;
}

export interface CellGemmaHealthMeta {
  status?: string;
  ready?: boolean;
  modelVersion?: string;
  device?: string;
  dtype?: string;
  cacheSize?: number;
  cacheMaxSize?: number;
  cacheHits?: number;
  cacheMisses?: number;
  uptimeSeconds?: number;
}

export interface CellGemmaGroundingAudit {
  strictlyGrounded: boolean;
  citedGenes: string[];
  allowedGenesCount: number;
  ungroundedGenesRemoved: string[];
}

export type CellGemmaConnectionStatus = 'local_connected' | 'preview_mode';

export interface CellGemmaGeminiInterpretation {
  headline: string;
  plain_english_summary: string;
  triggered_pathways: Array<{
    pathway: string;
    supporting_genes: string[];
    explanation: string;
  }>;
  tumor_fate_assessment: {
    status: 'weakened' | 'adapted' | 'immunotherapy_sensitized' | 'mixed';
    summary: string;
    immunotherapy_vulnerability: string;
  };
  next_steps: {
    combination_suggestions: string[];
    wet_lab_validations: string[];
  };
}

export const DEFAULT_CELLGEMMA_URL = 'http://localhost:8000/predict';
export const HOSTED_CELLGEMMA_CLOUD_URL: string =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_CELLGEMMA_CLOUD_URL?.trim()) ||
  '';
// Local-first architecture: always default to the local CellGemma service (no automatic cloud redirects)
export const DEFAULT_RESOLVED_CELLGEMMA_URL = DEFAULT_CELLGEMMA_URL;
export const DEFAULT_CELLGEMMA_CONFIG: CellGemmaConfig = {
  endpointUrl: DEFAULT_RESOLVED_CELLGEMMA_URL,
  previewMode: false,
  timeoutMs: 15000,
};
export const DEFAULT_CELLGEMMA_TIMEOUT_MS = 15000;
export const MIN_CELLGEMMA_TIMEOUT_MS = 3000;
export const MAX_CELLGEMMA_TIMEOUT_MS = 60000;
export const MAX_CELLGEMMA_GENES = 30;
const CONFIG_STORAGE_KEY = 'cure_cellgemma_config';

export function clampCellGemmaTimeoutMs(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_CELLGEMMA_TIMEOUT_MS;
  }
  return Math.round(Math.max(MIN_CELLGEMMA_TIMEOUT_MS, Math.min(MAX_CELLGEMMA_TIMEOUT_MS, raw)));
}

export function isHttpsToHttpMixedContent(endpointUrl: string): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  if (window.location.protocol !== 'https:') return false;
  try {
    const parsed = new URL(endpointUrl);
    return parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const CELLGEMMA_CELL_LINES: Array<{ value: string; label: string; context: string }> = [
  { value: 'PC-9 (NSCLC · EGFR del19)', label: 'PC-9 (NSCLC · EGFR del19)', context: 'EGFR-mutant lung adenocarcinoma' },
  { value: 'A549 (NSCLC · KRAS G12S)', label: 'A549 (NSCLC · KRAS G12S)', context: 'KRAS-driven non-small cell lung cancer' },
  { value: 'U87-MG (Glioblastoma)', label: 'U87-MG (Glioblastoma)', context: 'PTEN-null glioblastoma multiforme' },
  { value: 'MDA-MB-231 (TNBC)', label: 'MDA-MB-231 (TNBC)', context: 'Triple-negative breast carcinoma' },
  { value: 'SK-MEL-28 (Melanoma · BRAF V600E)', label: 'SK-MEL-28 (Melanoma · BRAF V600E)', context: 'BRAF-mutant cutaneous melanoma' },
  { value: 'HCT116 (Colorectal · KRAS G13D)', label: 'HCT116 (Colorectal · KRAS G13D)', context: 'Microsatellite-unstable colorectal carcinoma' },
  { value: 'K562 (CML · BCR-ABL1)', label: 'K562 (CML · BCR-ABL1)', context: 'Chronic myeloid leukemia baseline' },
];

export const CELLGEMMA_PRESETS: Record<PerturbationType, Array<{ label: string; value: string; doseHint: string }>> = {
  small_molecule: [
    { label: 'Osimertinib (EGFR TKI)', value: 'Osimertinib', doseHint: '3.2 uM · continuous' },
    { label: 'Silmitasertib (CK2i)', value: 'Silmitasertib', doseHint: '4.0 uM · continuous' },
    { label: 'Venetoclax (BCL2i)', value: 'Venetoclax', doseHint: '2.5 uM · Q24h' },
    { label: 'Doxorubicin (TopoII / DNA)', value: 'Doxorubicin', doseHint: '1.8 uM · Q48h' },
    { label: 'Vorinostat (HDACi)', value: 'Vorinostat', doseHint: '2.0 uM · continuous' },
    { label: 'Trametinib (MEK1/2i)', value: 'Trametinib', doseHint: '0.8 uM · Q24h' },
  ],
  cytokine: [
    { label: 'IFN-gamma (IFNG)', value: 'IFN-gamma', doseHint: '50 ng/mL · 24h immune priming' },
    { label: 'TNF-alpha (TNF)', value: 'TNF-alpha', doseHint: '25 ng/mL · pro-apoptotic stress' },
    { label: 'IFN-alpha (IFNA2)', value: 'IFN-alpha', doseHint: '1000 U/mL · Type-I interferon' },
    { label: 'TGF-beta1 (TGFB1)', value: 'TGF-beta1', doseHint: '10 ng/mL · EMT / immune evasion' },
    { label: 'IL-2 + IFN-gamma', value: 'IL-2 + IFN-gamma', doseHint: '100 IU/mL + 20 ng/mL' },
  ],
  crispr: [
    { label: 'CD274 / PDL1 KO', value: 'CD274 (PDL1) KO', doseHint: 'CRISPR-Cas9 RNP knockout' },
    { label: 'BCL2 KO', value: 'BCL2 KO', doseHint: 'CRISPR-Cas9 mitochondrial priming' },
    { label: 'CD47 KO', value: 'CD47 KO', doseHint: 'CRISPR-Cas9 macrophage checkpoint edit' },
    { label: 'KEAP1 KO', value: 'KEAP1 KO', doseHint: 'CRISPR-Cas9 NRF2 antioxidant activation' },
    { label: 'PTEN KO', value: 'PTEN KO', doseHint: 'CRISPR-Cas9 PI3K/AKT activation' },
    { label: 'B2M KO', value: 'B2M KO', doseHint: 'CRISPR-Cas9 MHC-I loss model' },
  ],
};

export function loadCellGemmaConfig(): CellGemmaConfig {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(CONFIG_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CellGemmaConfig>;
      return {
        endpointUrl:
          typeof parsed.endpointUrl === 'string' && parsed.endpointUrl.trim().length > 0
            ? parsed.endpointUrl.trim()
            : DEFAULT_RESOLVED_CELLGEMMA_URL,
        previewMode: Boolean(parsed.previewMode),
        timeoutMs: clampCellGemmaTimeoutMs(parsed.timeoutMs),
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    endpointUrl: DEFAULT_RESOLVED_CELLGEMMA_URL,
    previewMode: false,
    timeoutMs: DEFAULT_CELLGEMMA_TIMEOUT_MS,
  };
}

export function saveCellGemmaConfig(config: CellGemmaConfig): CellGemmaConfig {
  const sanitized: CellGemmaConfig = {
    endpointUrl: validateEndpointUrl(config.endpointUrl) || DEFAULT_RESOLVED_CELLGEMMA_URL,
    previewMode: Boolean(config.previewMode),
    timeoutMs: clampCellGemmaTimeoutMs(config.timeoutMs),
  };
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
    }
  } catch {
    // ignore storage errors
  }
  return sanitized;
}

export function validateEndpointUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const PRO_APOPTOTIC_GENES = new Set([
  'BAX',
  'BAK1',
  'BBC3',
  'PUMA',
  'PMAIP1',
  'NOXA',
  'CASP3',
  'CASP7',
  'CASP8',
  'CASP9',
  'TP53',
  'CDKN1A',
  'FAS',
  'TNFRSF10B',
  'BIM',
  'BCL2L11',
  'APAF1',
]);

const ANTI_APOPTOTIC_GENES = new Set(['BCL2', 'MCL1', 'BCL2L1', 'BIRC5', 'XIAP', 'MYC', 'CCND1', 'MKI67']);

const STRESS_GENES = new Set([
  'DDIT3',
  'ATF4',
  'ATF3',
  'HSPA5',
  'GADD45A',
  'HMOX1',
  'XBP1',
  'CDKN1A',
  'H2AX',
  'NQO1',
  'TXNIP',
  'SQSTM1',
  'SESN2',
  'ERN1',
]);

const IMMUNE_ACTIVATING_MARKERS = new Set([
  'GPNMB',
  'HLA-A',
  'HLA-B',
  'HLA-C',
  'HLA-DRA',
  'B2M',
  'TAP1',
  'TAP2',
  'PSMB8',
  'PSMB9',
  'ICAM1',
  'MICA',
  'MICB',
  'ULBP1',
  'ULBP2',
  'CXCL9',
  'CXCL10',
  'CXCL11',
  'STAT1',
  'IRF1',
  'CD19',
  'MSLN',
  'CALR',
]);

const IMMUNE_EVASION_GENES = new Set(['PDL1', 'CD274', 'CD47', 'TGFB1', 'VEGFA', 'IDO1', 'LGALS9', 'PVR']);

const ADAPTATION_RESISTANCE_GENES = new Set([
  'ABCB1',
  'ABCG2',
  'MET',
  'AXL',
  'VIM',
  'ZEB1',
  'SNAI1',
  'FN1',
  'NFE2L2',
  'NRF2',
  'HIF1A',
  'BCL2',
  'MCL1',
  'AKT1',
  'PIK3CA',
  'ERBB3',
]);

function normalizeGeneSymbol(raw: string): string {
  return raw.trim().replace(/^[+-]+/, '').toUpperCase();
}

export function deriveVisualSignalsFromCellGemma(
  prediction: CellGemmaPredictionResponse
): CellGemmaVisualSignals {
  const exprMap = new Map<string, number>();
  for (const item of prediction.decoded_expression) {
    if (!item?.gene || !Number.isFinite(item.log_fold_change)) continue;
    exprMap.set(normalizeGeneSymbol(item.gene), item.log_fold_change);
  }
  // Ensure raw_ranked_shifts without decoded values still contribute modestly
  for (const token of prediction.raw_ranked_shifts) {
    const sign = token.trim().startsWith('-') ? -1 : 1;
    const g = normalizeGeneSymbol(token);
    if (g && !exprMap.has(g)) {
      exprMap.set(g, sign * 1.1);
    }
  }

  let apopScore = 0;
  let stressScore = 0;
  let immuneScore = 0;
  let adaptScore = 0;

  const immuneSurfaceMarkers: Array<{ gene: string; log_fold_change: number; direction: 'up' | 'down' }> = [];

  for (const [gene, lfc] of exprMap.entries()) {
    if (PRO_APOPTOTIC_GENES.has(gene) && lfc > 0) apopScore += lfc * 0.34;
    if (ANTI_APOPTOTIC_GENES.has(gene) && lfc < 0) apopScore += Math.abs(lfc) * 0.32;
    if (ANTI_APOPTOTIC_GENES.has(gene) && lfc > 0) adaptScore += lfc * 0.3;

    if (STRESS_GENES.has(gene) && lfc > 0) stressScore += lfc * 0.34;

    if (IMMUNE_ACTIVATING_MARKERS.has(gene)) {
      if (lfc > 0) {
        immuneScore += lfc * 0.34;
        immuneSurfaceMarkers.push({ gene, log_fold_change: Number(lfc.toFixed(2)), direction: 'up' });
      } else if (lfc < -0.5) {
        adaptScore += Math.abs(lfc) * 0.32;
        immuneSurfaceMarkers.push({ gene, log_fold_change: Number(lfc.toFixed(2)), direction: 'down' });
      }
    }

    if (IMMUNE_EVASION_GENES.has(gene)) {
      if (lfc < 0) {
        immuneScore += Math.abs(lfc) * 0.38;
        immuneSurfaceMarkers.push({ gene, log_fold_change: Number(lfc.toFixed(2)), direction: 'down' });
      } else if (lfc > 0.5) {
        adaptScore += lfc * 0.28;
        immuneSurfaceMarkers.push({ gene, log_fold_change: Number(lfc.toFixed(2)), direction: 'up' });
      }
    }

    if (ADAPTATION_RESISTANCE_GENES.has(gene) && lfc > 0.3) {
      adaptScore += lfc * 0.3;
    }
  }

  immuneSurfaceMarkers.sort((a, b) => Math.abs(b.log_fold_change) - Math.abs(a.log_fold_change));

  const clamp01 = (v: number) => Number(Math.max(0.05, Math.min(1, 1 - Math.exp(-v * 0.78))).toFixed(3));
  const apoptosisDrive = clamp01(apopScore);
  const cellStressDrive = clamp01(stressScore + apopScore * 0.35);
  const immuneVulnerabilityDrive = clamp01(immuneScore);
  const adaptationResistanceDrive = clamp01(adaptScore);

  let dominantOutcome: CellGemmaVisualSignals['dominantOutcome'] = 'mixed';
  if (adaptationResistanceDrive >= 0.58 && adaptationResistanceDrive > apoptosisDrive + 0.1) {
    dominantOutcome = 'adapted';
  } else if (immuneVulnerabilityDrive >= 0.58 && immuneVulnerabilityDrive >= apoptosisDrive) {
    dominantOutcome = 'immunotherapy_sensitized';
  } else if (apoptosisDrive >= 0.5) {
    dominantOutcome = 'weakened';
  }

  // Calibration modifiers that translate CellGemma predicted shifts into 3D kinetic behavior
  const dnaDamageMultiplier = Number(
    Math.max(0.55, Math.min(1.85, 1 + cellStressDrive * 0.55 + apoptosisDrive * 0.3 - adaptationResistanceDrive * 0.45)).toFixed(3)
  );
  const apoptosisThresholdShift = Number(
    Math.max(-0.26, Math.min(0.18, -apoptosisDrive * 0.22 + adaptationResistanceDrive * 0.16)).toFixed(3)
  );
  const immuneClearanceMultiplier = Number(
    Math.max(0.5, Math.min(2.1, 1 + immuneVulnerabilityDrive * 0.95 - adaptationResistanceDrive * 0.35)).toFixed(3)
  );
  const repairMultiplier = Number(
    Math.max(0.5, Math.min(1.75, 1 + adaptationResistanceDrive * 0.55 - cellStressDrive * 0.32)).toFixed(3)
  );

  return {
    apoptosisDrive,
    cellStressDrive,
    immuneVulnerabilityDrive,
    adaptationResistanceDrive,
    immuneSurfaceMarkers: immuneSurfaceMarkers.slice(0, 6),
    dominantOutcome,
    calibrationModifiers: {
      dnaDamageMultiplier,
      apoptosisThresholdShift,
      immuneClearanceMultiplier,
      repairMultiplier,
    },
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function parseDoseScale(doseOrContext?: string): number {
  if (!doseOrContext) return 1.0;
  const umMatch = doseOrContext.match(/(\d+(?:\.\d+)?)\s*(?:uM|µM)/i);
  if (umMatch) {
    const val = Number(umMatch[1]);
    if (Number.isFinite(val)) {
      return Math.max(0.45, Math.min(1.45, 0.65 + Math.log1p(val) * 0.34));
    }
  }
  if (/control|vehicle|untreated/i.test(doseOrContext)) return 0.2;
  return 1.0;
}

/**
 * Deterministic, biologically structured Preview Mode fallback when local
 * CellGemma (`http://localhost:8000/predict`) is unreachable or Preview Mode is enabled.
 */
export function buildPreviewCellGemmaPrediction(
  payload: CellGemmaRequestPayload
): CellGemmaPredictionResponse {
  const val = payload.perturbation_value.trim().toLowerCase();
  const cellLine = payload.cell_line.trim().toLowerCase();
  const doseScale = parseDoseScale(payload.dose_or_context);
  const jitter = (gene: string) =>
    (hashSeed(`${payload.cell_line}|${payload.perturbation_type}|${payload.perturbation_value}|${gene}`) - 0.5) * 0.24;

  let baseGenes: Array<{ gene: string; lfc: number }> = [];

  if (payload.perturbation_type === 'cytokine') {
    if (/tgf|tgfb/i.test(val)) {
      baseGenes = [
        { gene: 'VIM', lfc: 2.35 },
        { gene: 'ZEB1', lfc: 1.94 },
        { gene: 'FN1', lfc: 2.18 },
        { gene: 'PDL1', lfc: 1.48 },
        { gene: 'SNAI1', lfc: 1.62 },
        { gene: 'HLA-A', lfc: -1.36 },
        { gene: 'B2M', lfc: -1.14 },
        { gene: 'CXCL10', lfc: -1.52 },
        { gene: 'BAX', lfc: -0.78 },
        { gene: 'CDKN1A', lfc: 0.64 },
      ];
    } else if (/tnf/i.test(val)) {
      baseGenes = [
        { gene: 'ICAM1', lfc: 2.48 },
        { gene: 'CASP8', lfc: 1.82 },
        { gene: 'BAX', lfc: 1.66 },
        { gene: 'DDIT3', lfc: 1.54 },
        { gene: 'CXCL10', lfc: 1.92 },
        { gene: 'TNFRSF10B', lfc: 1.44 },
        { gene: 'BCL2', lfc: -1.58 },
        { gene: 'BIRC5', lfc: -1.32 },
        { gene: 'MKI67', lfc: -1.46 },
        { gene: 'VEGFA', lfc: -0.85 },
      ];
    } else {
      // IFN-gamma / IFN-alpha / IL-2 immune-priming profile
      baseGenes = [
        { gene: 'HLA-A', lfc: 2.62 },
        { gene: 'B2M', lfc: 2.38 },
        { gene: 'CXCL10', lfc: 2.84 },
        { gene: 'TAP1', lfc: 2.12 },
        { gene: 'STAT1', lfc: 2.26 },
        { gene: 'GPNMB', lfc: 1.54 },
        { gene: 'IRF1', lfc: 1.96 },
        { gene: 'PDL1', lfc: 1.18 },
        { gene: 'BCL2', lfc: -1.12 },
        { gene: 'MYC', lfc: -1.28 },
      ];
    }
  } else if (payload.perturbation_type === 'crispr') {
    if (/cd274|pdl1|pd-l1/i.test(val)) {
      baseGenes = [
        { gene: 'PDL1', lfc: -3.42 },
        { gene: 'HLA-A', lfc: 1.74 },
        { gene: 'B2M', lfc: 1.56 },
        { gene: 'GPNMB', lfc: 1.48 },
        { gene: 'CXCL9', lfc: 1.92 },
        { gene: 'ICAM1', lfc: 1.62 },
        { gene: 'BAX', lfc: 1.24 },
        { gene: 'BCL2', lfc: -1.08 },
        { gene: 'CD47', lfc: -0.68 },
        { gene: 'VEGFA', lfc: -0.92 },
      ];
    } else if (/bcl2/i.test(val)) {
      baseGenes = [
        { gene: 'BCL2', lfc: -3.35 },
        { gene: 'BAX', lfc: 2.42 },
        { gene: 'BBC3', lfc: 2.15 },
        { gene: 'CASP3', lfc: 1.96 },
        { gene: 'PMAIP1', lfc: 1.74 },
        { gene: 'DDIT3', lfc: 1.42 },
        { gene: 'GPNMB', lfc: 1.28 },
        { gene: 'BIRC5', lfc: -1.68 },
        { gene: 'MCL1', lfc: 0.72 },
        { gene: 'MKI67', lfc: -1.94 },
      ];
    } else if (/keap1|pten/i.test(val)) {
      baseGenes = [
        { gene: 'NFE2L2', lfc: 2.44 },
        { gene: 'NQO1', lfc: 2.68 },
        { gene: 'HMOX1', lfc: 2.25 },
        { gene: 'ABCG2', lfc: 1.84 },
        { gene: 'AKT1', lfc: 1.62 },
        { gene: 'MCL1', lfc: 1.38 },
        { gene: 'PDL1', lfc: 1.15 },
        { gene: 'BAX', lfc: -1.24 },
        { gene: 'CASP3', lfc: -1.06 },
        { gene: 'HLA-A', lfc: -0.94 },
      ];
    } else if (/b2m/i.test(val)) {
      baseGenes = [
        { gene: 'B2M', lfc: -3.55 },
        { gene: 'HLA-A', lfc: -2.42 },
        { gene: 'HLA-B', lfc: -2.18 },
        { gene: 'TAP1', lfc: -1.34 },
        { gene: 'ULBP1', lfc: 1.64 },
        { gene: 'MICA', lfc: 1.42 },
        { gene: 'GPNMB', lfc: 1.12 },
        { gene: 'CD47', lfc: 0.94 },
        { gene: 'DDIT3', lfc: 0.68 },
        { gene: 'BAX', lfc: -0.42 },
      ];
    } else if (/cd47/i.test(val)) {
      baseGenes = [
        { gene: 'CD47', lfc: -3.28 },
        { gene: 'CALR', lfc: 2.04 },
        { gene: 'GPNMB', lfc: 1.82 },
        { gene: 'ICAM1', lfc: 1.54 },
        { gene: 'HLA-A', lfc: 1.36 },
        { gene: 'CXCL10', lfc: 1.48 },
        { gene: 'PDL1', lfc: -0.84 },
        { gene: 'BCL2', lfc: -0.96 },
        { gene: 'BAX', lfc: 1.18 },
        { gene: 'VEGFA', lfc: -0.78 },
      ];
    } else {
      const targetSym =
        payload.perturbation_value
          .replace(/\b(ko|knockout|crispr|edit|del|sgRNA)\b/gi, '')
          .trim()
          .split(/\s+/)[0]
          ?.toUpperCase() || 'TARGET';
      baseGenes = [
        { gene: targetSym, lfc: -2.95 },
        { gene: 'CDKN1A', lfc: 1.72 },
        { gene: 'BAX', lfc: 1.54 },
        { gene: 'GPNMB', lfc: 1.38 },
        { gene: 'DDIT3', lfc: 1.26 },
        { gene: 'HLA-A', lfc: 1.18 },
        { gene: 'BCL2', lfc: -1.34 },
        { gene: 'PDL1', lfc: -1.05 },
        { gene: 'MKI67', lfc: -1.52 },
        { gene: 'BIRC5', lfc: -1.16 },
      ];
    }
  } else {
    // small_molecule profiles (including Silmitasertib, Osimertinib, Venetoclax, Doxorubicin, Vorinostat, Checkpoint, Hypoxia prodrug)
    if (/silmitasertib|cx-4945|ck2/i.test(val)) {
      // Classic CellGemma / C2S-Scale immune-antigen presentation & apoptosis signature
      baseGenes = [
        { gene: 'HLA-A', lfc: 2.38 },
        { gene: 'B2M', lfc: 2.12 },
        { gene: 'GPNMB', lfc: 2.24 },
        { gene: 'TAP1', lfc: 1.88 },
        { gene: 'BAX', lfc: 1.72 },
        { gene: 'DDIT3', lfc: 1.56 },
        { gene: 'BCL2', lfc: -1.68 },
        { gene: 'PDL1', lfc: -1.44 },
        { gene: 'MYC', lfc: -1.58 },
        { gene: 'BIRC5', lfc: -1.35 },
      ];
    } else if (/venetoclax|bcl2/i.test(val)) {
      baseGenes = [
        { gene: 'BAX', lfc: 2.54 },
        { gene: 'BBC3', lfc: 2.18 },
        { gene: 'CASP3', lfc: 2.02 },
        { gene: 'GPNMB', lfc: 1.46 },
        { gene: 'DDIT3', lfc: 1.62 },
        { gene: 'BCL2', lfc: -2.64 },
        { gene: 'BIRC5', lfc: -1.78 },
        { gene: 'MKI67', lfc: -1.92 },
        { gene: 'PDL1', lfc: -1.12 },
        { gene: 'MCL1', lfc: 0.88 },
      ];
    } else if (/doxorubicin|cisplatin|cytotoxic|dna/i.test(val)) {
      baseGenes = [
        { gene: 'CDKN1A', lfc: 2.74 },
        { gene: 'GADD45A', lfc: 2.48 },
        { gene: 'BAX', lfc: 2.16 },
        { gene: 'BBC3', lfc: 2.04 },
        { gene: 'DDIT3', lfc: 1.88 },
        { gene: 'ULBP1', lfc: 1.52 },
        { gene: 'CALR', lfc: 1.44 },
        { gene: 'BCL2', lfc: -1.64 },
        { gene: 'MKI67', lfc: -2.35 },
        { gene: 'BIRC5', lfc: -1.92 },
      ];
    } else if (/checkpoint|pembrolizumab|nivolumab|immune/i.test(val)) {
      baseGenes = [
        { gene: 'GPNMB', lfc: 2.32 },
        { gene: 'HLA-A', lfc: 2.46 },
        { gene: 'CXCL10', lfc: 2.28 },
        { gene: 'B2M', lfc: 1.98 },
        { gene: 'BAX', lfc: 1.68 },
        { gene: 'ICAM1', lfc: 1.76 },
        { gene: 'PDL1', lfc: -2.24 },
        { gene: 'CD47', lfc: -1.32 },
        { gene: 'BCL2', lfc: -1.46 },
        { gene: 'TGFB1', lfc: -1.18 },
      ];
    } else if (/hypoxia|tirapazamine|evofosfamide|prodrug/i.test(val)) {
      baseGenes = [
        { gene: 'DDIT3', lfc: 2.52 },
        { gene: 'GADD45A', lfc: 2.28 },
        { gene: 'BAX', lfc: 2.05 },
        { gene: 'ATF4', lfc: 1.92 },
        { gene: 'GPNMB', lfc: 1.48 },
        { gene: 'HIF1A', lfc: -2.14 },
        { gene: 'VEGFA', lfc: -1.96 },
        { gene: 'BCL2', lfc: -1.58 },
        { gene: 'PDL1', lfc: -1.22 },
        { gene: 'MKI67', lfc: -1.74 },
      ];
    } else if (/untreated|vehicle|dmso|control/i.test(val)) {
      baseGenes = [
        { gene: 'MKI67', lfc: 0.42 },
        { gene: 'MYC', lfc: 0.36 },
        { gene: 'BCL2', lfc: 0.28 },
        { gene: 'PDL1', lfc: 0.24 },
        { gene: 'VEGFA', lfc: 0.31 },
        { gene: 'BAX', lfc: -0.18 },
        { gene: 'CDKN1A', lfc: -0.22 },
        { gene: 'HLA-A', lfc: -0.14 },
      ];
    } else {
      // Osimertinib / Trametinib / Vorinostat / general targeted kinase inhibitor
      baseGenes = [
        { gene: 'GPNMB', lfc: 2.18 },
        { gene: 'BAX', lfc: 2.04 },
        { gene: 'CDKN1A', lfc: 1.86 },
        { gene: 'HLA-A', lfc: 1.72 },
        { gene: 'DDIT3', lfc: 1.54 },
        { gene: 'BIM', lfc: 1.66 },
        { gene: 'BCL2', lfc: -1.94 },
        { gene: 'PDL1', lfc: -1.62 },
        { gene: 'MYC', lfc: -1.78 },
        { gene: 'AXL', lfc: cellLine.includes('a549') || cellLine.includes('mda-mb') ? 1.18 : 0.44 },
      ];
    }
  }

  // Subtle cell-line specific modulation
  const lineMultiplier = cellLine.includes('u87') ? 0.94 : cellLine.includes('pc-9') ? 1.08 : 1.0;

  const decoded_expression: DecodedGeneExpression[] = baseGenes
    .map((entry) => {
      const scaled = (entry.lfc * doseScale * lineMultiplier) + jitter(entry.gene);
      return {
        gene: entry.gene,
        log_fold_change: Number(scaled.toFixed(2)),
      };
    })
    .sort((a, b) => Math.abs(b.log_fold_change) - Math.abs(a.log_fold_change));

  const raw_ranked_shifts = decoded_expression.map(
    (item) => `${item.log_fold_change >= 0 ? '+' : '-'}${item.gene}`
  );

  return {
    raw_ranked_shifts,
    decoded_expression,
    model_version: 'google/cellgemma-e4b',
  };
}

export function normalizeRemotePrediction(raw: unknown): CellGemmaPredictionResponse & {
  cached?: boolean;
  device?: string;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('CellGemma response must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const rawShifts = Array.isArray(obj.raw_ranked_shifts)
    ? obj.raw_ranked_shifts.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const decodedRaw = Array.isArray(obj.decoded_expression) ? obj.decoded_expression : [];

  // Deduplicate & normalize standard HGNC symbols, sorted by |log_fold_change| and capped at top 30
  const dedup = new Map<string, number>();
  for (const entry of decodedRaw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const gene = normalizeGeneSymbol(String(e.gene ?? ''));
    const lfc = Number(e.log_fold_change);
    if (!gene || !Number.isFinite(lfc)) continue;
    const prev = dedup.get(gene);
    if (prev === undefined || Math.abs(lfc) > Math.abs(prev)) {
      dedup.set(gene, Number(lfc.toFixed(3)));
    }
  }

  const decoded_expression: DecodedGeneExpression[] = Array.from(dedup.entries())
    .map(([gene, log_fold_change]) => ({ gene, log_fold_change }))
    .sort((a, b) => Math.abs(b.log_fold_change) - Math.abs(a.log_fold_change))
    .slice(0, MAX_CELLGEMMA_GENES);

  const normalizedShifts: string[] = [];
  const seenShiftGenes = new Set<string>();
  for (const token of rawShifts) {
    const sign = token.startsWith('-') ? '-' : '+';
    const sym = normalizeGeneSymbol(token);
    if (!sym || seenShiftGenes.has(sym)) continue;
    seenShiftGenes.add(sym);
    normalizedShifts.push(`${sign}${sym}`);
    if (normalizedShifts.length >= MAX_CELLGEMMA_GENES) break;
  }

  if (normalizedShifts.length === 0 && decoded_expression.length === 0) {
    throw new Error('CellGemma returned empty raw_ranked_shifts and decoded_expression.');
  }

  const finalShifts =
    normalizedShifts.length > 0
      ? normalizedShifts
      : decoded_expression.map((d) => `${d.log_fold_change >= 0 ? '+' : '-'}${d.gene}`);

  return {
    raw_ranked_shifts: finalShifts,
    decoded_expression,
    model_version:
      typeof obj.model_version === 'string' && obj.model_version.trim()
        ? obj.model_version.trim()
        : 'google/cellgemma-e4b',
    cached: typeof obj.cached === 'boolean' ? obj.cached : undefined,
    device: typeof obj.device === 'string' && obj.device.trim() ? obj.device.trim() : undefined,
  };
}

/**
 * Lightweight reachability check for the configured local CellGemma endpoint.
 * Used to drive the header status badge: "CellGemma: Local Connected" vs "CellGemma: Preview Mode".
 */
export async function probeCellGemmaEndpoint(config?: CellGemmaConfig): Promise<{
  status: CellGemmaConnectionStatus;
  latencyMs: number;
  detail: string;
  healthMeta?: CellGemmaHealthMeta;
  mixedContentBlocked?: boolean;
}> {
  const cfg = config ?? loadCellGemmaConfig();
  if (cfg.previewMode) {
    return {
      status: 'preview_mode',
      latencyMs: 0,
      detail: 'Preview Mode toggled ON in CellGemma settings.',
    };
  }

  const validUrl = validateEndpointUrl(cfg.endpointUrl);
  if (!validUrl) {
    return {
      status: 'preview_mode',
      latencyMs: 0,
      detail: 'Invalid endpoint URL; falling back to Preview Mode.',
    };
  }

  const mixedContent = isHttpsToHttpMixedContent(validUrl);
  const started = performance.now();
  const parsed = new URL(validUrl);
  const healthUrl = `${parsed.origin}/health`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2400);
  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      let healthMeta: CellGemmaHealthMeta | undefined;
      let authenticCellGemma = false;
      try {
        const json = (await res.json()) as Record<string, unknown>;
        authenticCellGemma = Boolean(
          (typeof json.service === 'string' && /cellgemma/i.test(json.service)) ||
            (typeof json.model_version === 'string' && json.model_version.trim().length > 0) ||
            (Array.isArray(json.cell_lines_loaded) && json.cell_lines_loaded.length > 0) ||
            (Array.isArray(json.capabilities) && json.capabilities.includes('predict'))
        );
        if (authenticCellGemma) {
          healthMeta = {
            status: typeof json.status === 'string' ? json.status : 'ok',
            ready: typeof json.ready === 'boolean' ? json.ready : true,
            modelVersion:
              typeof json.model_version === 'string' ? json.model_version : 'google/cellgemma-e4b',
            device: typeof json.device === 'string' ? json.device : undefined,
            dtype: typeof json.dtype === 'string' ? json.dtype : undefined,
            cacheSize: typeof json.cache_size === 'number' ? json.cache_size : undefined,
            cacheMaxSize: typeof json.cache_max_size === 'number' ? json.cache_max_size : undefined,
            cacheHits: typeof json.cache_hits === 'number' ? json.cache_hits : undefined,
            cacheMisses: typeof json.cache_misses === 'number' ? json.cache_misses : undefined,
            uptimeSeconds: typeof json.uptime_seconds === 'number' ? json.uptime_seconds : undefined,
          };
        }
      } catch {
        authenticCellGemma = false;
      }

      if (!authenticCellGemma) {
        return {
          status: 'preview_mode',
          latencyMs: Math.round(performance.now() - started),
          detail: `Non-CellGemma service responded at ${parsed.origin}/health (missing CellGemma model metadata). Start scripts/cellgemma_server.py on port 8000.`,
        };
      }

      if (healthMeta?.ready === false || healthMeta?.status === 'degraded') {
        return {
          status: 'preview_mode',
          latencyMs: Math.round(performance.now() - started),
          detail: `CellGemma server reachable at ${parsed.origin} but model weights are still loading or degraded.`,
          healthMeta,
        };
      }

      const deviceTag = healthMeta?.device ? ` · ${healthMeta.device}` : '';
      const cacheTag =
        typeof healthMeta?.cacheSize === 'number' ? ` · LRU ${healthMeta.cacheSize}` : '';
      return {
        status: 'local_connected',
        latencyMs: Math.round(performance.now() - started),
        detail: `Reachable at ${parsed.origin}${deviceTag}${cacheTag}`,
        healthMeta,
      };
    }
    return {
      status: 'preview_mode',
      latencyMs: Math.round(performance.now() - started),
      detail: `Endpoint returned HTTP ${res.status}; local CellGemma not connected.`,
    };
  } catch {
    clearTimeout(timer);
    return {
      status: 'preview_mode',
      latencyMs: Math.round(performance.now() - started),
      mixedContentBlocked: mixedContent,
      detail: mixedContent
        ? `Browser blocked HTTP ${parsed.origin} from an HTTPS page (mixed content). Use an HTTPS tunnel (Cloudflare Tunnel / ngrok) or run Project C.U.R.E. locally on http://localhost:3000.`
        : `Local endpoint ${validUrl} unreachable; using Preview Mode fallback.`,
    };
  }
}

/**
 * Stage 1 of the Project C.U.R.E. two-stage biological pipeline:
 * Calls local CellGemma (`google/cellgemma-e4b`) at `endpointUrl` (default `http://localhost:8000/predict`)
 * with configurable timeout and clean automatic Preview Mode fallback if unreachable.
 */
export async function predictWithCellGemma(
  payload: CellGemmaRequestPayload,
  configOverride?: CellGemmaConfig
): Promise<CellGemmaRunResult> {
  const cfg = configOverride ?? loadCellGemmaConfig();
  const started = performance.now();
  const validUrl = validateEndpointUrl(cfg.endpointUrl) || DEFAULT_CELLGEMMA_URL;
  const timeoutMs = clampCellGemmaTimeoutMs(cfg.timeoutMs);

  if (cfg.previewMode) {
    const mock = buildPreviewCellGemmaPrediction(payload);
    return {
      ...mock,
      mode: 'preview',
      latencyMs: Math.max(12, Math.round(performance.now() - started)),
      endpointUrl: validUrl,
      fallbackReason: 'Preview Mode enabled in settings',
      request: payload,
      visualSignals: deriveVisualSignalsFromCellGemma(mock),
      timestamp: new Date().toISOString(),
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(validUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cell_line: payload.cell_line,
        perturbation_type: payload.perturbation_type,
        perturbation_value: payload.perturbation_value,
        ...(payload.dose_or_context ? { dose_or_context: payload.dose_or_context } : {}),
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`CellGemma endpoint returned HTTP ${res.status}`);
    }
    const rawJson = (await res.json()) as unknown;
    const normalized = normalizeRemotePrediction(rawJson);

    return {
      raw_ranked_shifts: normalized.raw_ranked_shifts,
      decoded_expression: normalized.decoded_expression,
      model_version: normalized.model_version,
      cached: normalized.cached,
      device: normalized.device,
      mode: 'local',
      latencyMs: Math.round(performance.now() - started),
      endpointUrl: validUrl,
      request: payload,
      visualSignals: deriveVisualSignalsFromCellGemma(normalized),
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    clearTimeout(timeout);
    const mixedContent = isHttpsToHttpMixedContent(validUrl);
    const reason =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Timeout after ${(timeoutMs / 1000).toFixed(1)}s waiting for ${validUrl} (increase timeout in CellGemma Settings)`
          : mixedContent
            ? `Blocked HTTP ${validUrl} from HTTPS preview (use an HTTPS tunnel or run locally on http://localhost:3000)`
            : err.message
        : `Unable to reach ${validUrl}`;
    const mock = buildPreviewCellGemmaPrediction(payload);
    return {
      ...mock,
      mode: 'preview',
      latencyMs: Math.round(performance.now() - started),
      endpointUrl: validUrl,
      fallbackReason: `${reason} — using Preview Mode fallback`,
      request: payload,
      visualSignals: deriveVisualSignalsFromCellGemma(mock),
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Stage 2B of the Project C.U.R.E. biological pipeline:
 * Interprets CellGemma's exact `raw_ranked_shifts` and `decoded_expression` via C.U.R.E.'s
 * local Pathology Reasoning Engine by default (zero GEMINI_API_KEY required, zero automatic cloud egress).
 */
export async function interpretCellGemmaWithGemini(
  runResult: CellGemmaRunResult,
  options?: { enhanceWithSecondaryLlm?: boolean }
): Promise<{
  interpretation: CellGemmaGeminiInterpretation;
  groundingAudit?: CellGemmaGroundingAudit;
  modelUsed: string;
  tokensUsed: number;
  latencyMs: number;
  failoverTriggered: boolean;
  failoverNote?: string;
}> {
  const res = await fetch('/api/ai/interpret-cellgemma', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cell_line: runResult.request.cell_line,
      perturbation_type: runResult.request.perturbation_type,
      perturbation_value: runResult.request.perturbation_value,
      dose_or_context: runResult.request.dose_or_context,
      model_version: runResult.model_version,
      raw_ranked_shifts: runResult.raw_ranked_shifts,
      decoded_expression: runResult.decoded_expression,
      enhanceWithSecondaryLlm: Boolean(options?.enhanceWithSecondaryLlm),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `CellGemma interpretation failed (${res.status})`);
  }
  return data;
}

export type CellularOperationType =
  | 'cell_image_interpretation'
  | 'morphology_analysis'
  | 'classification'
  | 'pattern_recognition'
  | 'biological_reasoning'
  | 'pathology_interpretation';

export interface CellGemmaServerStatusResponse {
  architecture: {
    centralAuthoritativeModel: string;
    pipeline: string[];
    localFirstEnforced: boolean;
    geminiApiKeyRequired: boolean;
    automaticCloudRequests: boolean;
    secondaryLlmRole: string;
  };
  monitor: {
    status: 'connected' | 'degraded' | 'wrong_service' | 'offline';
    endpointOrigin: string;
    predictUrl: string;
    analyzeCellularUrl: string;
    healthUrl: string;
    ready: boolean;
    modelVersion: string | null;
    device: string | null;
    dtype: string | null;
    capabilities: string[];
    cellLinesLoaded: string[];
    cacheSize: number | null;
    uptimeSeconds: number | null;
    latencyMs: number | null;
    lastCheckedAt: string | null;
    lastVerifiedInferenceAt: string | null;
    totalInferences: number;
    failedInferences: number;
    consecutiveFailures: number;
    lastError: string | null;
    remediation: string | null;
  };
}

export async function fetchServerCellGemmaStatus(
  endpointUrl?: string
): Promise<CellGemmaServerStatusResponse> {
  const q = endpointUrl ? `?endpointUrl=${encodeURIComponent(endpointUrl)}` : '';
  const res = await fetch(`/api/cellgemma/status${q}`, {
    method: 'GET',
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Unable to query CellGemma connection monitor (${res.status})`);
  }
  return data as CellGemmaServerStatusResponse;
}
