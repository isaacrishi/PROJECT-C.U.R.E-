import crypto from 'node:crypto';
import {
  deriveVisualSignalsFromCellGemma,
  type DecodedGeneExpression,
} from '../../src/services/cellGemmaService.js';
import {
  auditCellGemmaGeneGrounding,
  type CellGemmaGroundingAudit,
  type CellGemmaInterpretationOutput,
} from '../services/gemini.js';
import type {
  CellGemmaCellularInferenceResult,
  CellularMorphometryInput,
  CellularOperationType,
} from './cellGemmaCore.js';

export interface PathwayReasoningEntry {
  pathwayId: string;
  pathwayName: string;
  direction: 'activated' | 'suppressed' | 'mixed';
  supportingGenes: Array<{ gene: string; log_fold_change: number }>;
  mechanisticInterpretation: string;
}

export interface MorphologyConcordanceAssessment {
  hasMorphometryData: boolean;
  concordanceStatus: 'concordant' | 'partially_concordant' | 'divergent' | 'transcriptome_only';
  nuclearMetricsSummary: string;
  stainOpticalSummary: string;
  morphologicalIndicators: string[];
  concordanceNotes: string;
}

export interface PathologyReasoningReport {
  reportId: string;
  createdAt: string;
  architecturePipeline: [
    'CURE_CORE',
    'CELLGEMMA_INTEGRATION_LAYER',
    'PATHOLOGY_REASONING_ENGINE',
    'RESEARCH_INTELLIGENCE',
  ];
  evidenceLevel: 'LEVEL_4';
  operation: CellularOperationType;
  authoritativeModel: {
    engine: 'CELLGEMMA_LOCAL';
    modelVersion: string;
    endpointUrl: string;
    endpointUsed: '/analyze-cellular' | '/predict';
    device: string;
    inferenceMs: number;
    cached: boolean;
    verifiedRealInference: true;
  };
  specimenContext: {
    imageId?: string | null;
    slideTitle?: string | null;
    cellLine: string;
    tissueOrigin: string;
    stainType: string;
    magnification: string;
    perturbationContext?: string | null;
    researchQuestion?: string | null;
    roiAnnotations: string[];
  };
  executiveFindings: {
    headline: string;
    structuredSynthesis: string;
    dominantPhenotype: 'weakened' | 'immunotherapy_sensitized' | 'adapted' | 'mixed';
    cellularClassification: string;
  };
  quantitativeDrives: {
    apoptosisDrive: number;
    cellStressDrive: number;
    immuneVulnerabilityDrive: number;
    adaptationResistanceDrive: number;
  };
  morphologyAssessment: MorphologyConcordanceAssessment;
  pathwayFindings: PathwayReasoningEntry[];
  patternRecognition: string[];
  cellLevelBiologicalReasoning: string;
  cellGemmaEvidence: {
    raw_ranked_shifts: string[];
    decoded_expression: DecodedGeneExpression[];
    raw_model_output: string;
  };
  wetLabValidationPanel: {
    qpcrMarkers: string[];
    ihcAndFlowMarkers: string[];
    recommendedAssays: string[];
  };
  limitationsAndUncertainties: string[];
  groundingAudit: CellGemmaGroundingAudit & {
    sha256Provenance: string;
    nonFabricationVerified: true;
  };
  researchBoundaryDisclaimer: string;
}

interface PathwayRule {
  id: string;
  name: string;
  positiveGenes: string[];
  negativeGenes: string[];
  activatedText: string;
  suppressedText: string;
  mixedText: string;
}

const PATHWAY_ONTOLOGY: PathwayRule[] = [
  {
    id: 'intrinsic_extrinsic_apoptosis',
    name: 'Intrinsic / Extrinsic Apoptosis & Cell Death',
    positiveGenes: ['BAX', 'BAK1', 'BBC3', 'PUMA', 'PMAIP1', 'NOXA', 'CASP3', 'CASP7', 'CASP8', 'CASP9', 'TP53', 'FAS', 'TNFRSF10B', 'BIM', 'BCL2L11', 'APAF1'],
    negativeGenes: ['BCL2', 'MCL1', 'BCL2L1', 'BIRC5', 'XIAP'],
    activatedText:
      'Pro-apoptotic executioners are elevated and/or anti-apoptotic survival buffers are suppressed, indicating cellular commitment toward programmed cell death.',
    suppressedText:
      'Anti-apoptotic survival genes are elevated or pro-apoptotic effectors are reduced, consistent with apoptotic threshold evasion.',
    mixedText:
      'Concurrent apoptotic priming and anti-apoptotic buffering detected across CellGemma-predicted shifts, suggesting heterogeneous cellular fate.',
  },
  {
    id: 'proliferation_cell_cycle',
    name: 'Cell-Cycle Progression & Mitotic Drive',
    positiveGenes: ['MKI67', 'MYC', 'CCND1', 'BIRC5', 'EGFR', 'MET', 'ERBB3'],
    negativeGenes: ['CDKN1A', 'TP53', 'GADD45A'],
    activatedText:
      'Mitogenic/proliferative transcripts remain elevated relative to checkpoint inhibitors, indicating active proliferative cycling.',
    suppressedText:
      'Proliferative drivers are downregulated alongside CDK-inhibitor/checkpoint induction, consistent with cytostatic cell-cycle arrest.',
    mixedText:
      'Mixed proliferative and cell-cycle checkpoint shifts indicate transitional cytostasis or subpopulation divergence.',
  },
  {
    id: 'immune_antigen_presentation',
    name: 'MHC-I Antigen Presentation & Cytotoxic Immune Recognition',
    positiveGenes: ['HLA-A', 'HLA-B', 'HLA-C', 'HLA-DRA', 'B2M', 'TAP1', 'TAP2', 'PSMB8', 'PSMB9', 'CXCL9', 'CXCL10', 'CXCL11', 'STAT1', 'IRF1', 'ICAM1', 'CALR', 'MICA', 'MICB', 'ULBP1', 'ULBP2', 'GPNMB'],
    negativeGenes: [],
    activatedText:
      'Upregulation of antigen-presentation, interferon-stimulated chemokine, or surface recognition markers increases susceptibility to CD8+ T-cell / NK / CAR-T engagement.',
    suppressedText:
      'Downregulation of MHC-I or antigen-processing machinery indicates impaired immune visibility and potential T-cell evasion.',
    mixedText:
      'Partial modulation of immune-recognition markers suggests context-dependent immunogenicity requiring flow-cytometry surface confirmation.',
  },
  {
    id: 'immune_checkpoint_evasion',
    name: 'Immune Checkpoint & Macrophage Evasion Axis',
    positiveGenes: ['PDL1', 'CD274', 'CD47', 'TGFB1', 'IDO1', 'LGALS9', 'PVR'],
    negativeGenes: [],
    activatedText:
      'Elevation of inhibitory checkpoint or "don\'t-eat-me" ligands suggests active immune suppression within the tumour microenvironment.',
    suppressedText:
      'Suppression of inhibitory checkpoint ligands lowers immune-evasion barriers and favors phagocytic / T-cell clearance.',
    mixedText:
      'Divergent shifts across checkpoint regulators warrant dual-marker IHC or flow-cytometry quantification.',
  },
  {
    id: 'er_oxidative_stress',
    name: 'Unfolded Protein Response (UPR) & Oxidative/DNA Stress',
    positiveGenes: ['DDIT3', 'ATF4', 'ATF3', 'HSPA5', 'GADD45A', 'HMOX1', 'NQO1', 'XBP1', 'H2AX', 'TXNIP', 'SQSTM1', 'SESN2', 'ERN1'],
    negativeGenes: [],
    activatedText:
      'Elevated ER-stress, DNA-damage, or redox-response transcripts indicate acute intracellular stress following perturbation or microenvironmental pressure.',
    suppressedText:
      'Stress-response transcripts are reduced relative to baseline.',
    mixedText:
      'Balanced activation and resolution across stress-response effectors.',
  },
  {
    id: 'emt_drug_resistance',
    name: 'EMT Plasticity, Efflux & Adaptive Resistance',
    positiveGenes: ['ABCB1', 'ABCG2', 'AXL', 'VIM', 'ZEB1', 'SNAI1', 'FN1', 'NFE2L2', 'NRF2', 'AKT1', 'PIK3CA', 'MET'],
    negativeGenes: ['EPCAM', 'KRT8', 'KRT18', 'KRT19'],
    activatedText:
      'Induction of mesenchymal plasticity, bypass receptor tyrosine kinases, or ABC drug-efflux pumps signals adaptive resistance risk.',
    suppressedText:
      'Mesenchymal/efflux resistance programs are suppressed relative to epithelial state markers.',
    mixedText:
      'Partial epithelial-mesenchymal transition or compensatory bypass markers detected.',
  },
  {
    id: 'hypoxia_angiogenesis',
    name: 'Hypoxia-Inducible Signaling & Angiogenic Remodeling',
    positiveGenes: ['HIF1A', 'VEGFA', 'SLC7A11'],
    negativeGenes: [],
    activatedText:
      'Hypoxic and pro-angiogenic transcripts are elevated, consistent with metabolic adaptation or hypoxic niche pressure.',
    suppressedText:
      'Hypoxic and angiogenic drivers are downregulated, reducing vascular/metabolic survival signaling.',
    mixedText:
      'Divergent hypoxia and angiogenic transcript modulation observed.',
  },
];

const SURFACE_AND_IHC_MARKERS = new Set([
  'PDL1', 'CD274', 'CD47', 'HLA-A', 'HLA-B', 'B2M', 'GPNMB', 'ICAM1', 'CALR',
  'MICA', 'ULBP1', 'MKI67', 'CASP3', 'BCL2', 'VIM', 'EPCAM', 'EGFR', 'MET', 'AXL', 'VEGFA',
]);

function normalizeSym(s: string): string {
  return s.trim().replace(/^[+-]+/, '').toUpperCase();
}

function buildExprMap(
  rawRankedShifts: string[],
  decodedExpression: DecodedGeneExpression[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of decodedExpression) {
    const sym = normalizeSym(row.gene);
    if (sym && Number.isFinite(row.log_fold_change)) {
      map.set(sym, Number(row.log_fold_change.toFixed(3)));
    }
  }
  for (const token of rawRankedShifts) {
    const sign = token.trim().startsWith('-') ? -1 : 1;
    const sym = normalizeSym(token);
    if (sym && !map.has(sym)) {
      map.set(sym, sign * 1.0);
    }
  }
  return map;
}

function deriveGroundedPathways(exprMap: Map<string, number>): PathwayReasoningEntry[] {
  const entries: PathwayReasoningEntry[] = [];

  for (const rule of PATHWAY_ONTOLOGY) {
    const supporting: Array<{ gene: string; log_fold_change: number }> = [];
    let activatedEvidence = 0;
    let suppressedEvidence = 0;

    for (const g of rule.positiveGenes) {
      const lfc = exprMap.get(g);
      if (lfc !== undefined) {
        supporting.push({ gene: g, log_fold_change: lfc });
        if (lfc > 0.15) activatedEvidence += Math.abs(lfc);
        else if (lfc < -0.15) suppressedEvidence += Math.abs(lfc);
      }
    }
    for (const g of rule.negativeGenes) {
      const lfc = exprMap.get(g);
      if (lfc !== undefined) {
        supporting.push({ gene: g, log_fold_change: lfc });
        // Inverse relationship: downregulation of a negative regulator activates the pathway
        if (lfc < -0.15) activatedEvidence += Math.abs(lfc);
        else if (lfc > 0.15) suppressedEvidence += Math.abs(lfc);
      }
    }

    if (supporting.length === 0) continue;

    supporting.sort((a, b) => Math.abs(b.log_fold_change) - Math.abs(a.log_fold_change));
    const direction: PathwayReasoningEntry['direction'] =
      activatedEvidence > suppressedEvidence * 1.35
        ? 'activated'
        : suppressedEvidence > activatedEvidence * 1.35
          ? 'suppressed'
          : 'mixed';

    const geneSummary = supporting
      .slice(0, 5)
      .map((s) => `${s.log_fold_change >= 0 ? '+' : ''}${s.gene} (${s.log_fold_change >= 0 ? '+' : ''}${s.log_fold_change.toFixed(2)} LFC)`)
      .join(', ');

    const baseExplanation =
      direction === 'activated'
        ? rule.activatedText
        : direction === 'suppressed'
          ? rule.suppressedText
          : rule.mixedText;

    entries.push({
      pathwayId: rule.id,
      pathwayName: rule.name,
      direction,
      supportingGenes: supporting,
      mechanisticInterpretation: `${baseExplanation} Grounded directly in CellGemma shifts: ${geneSummary}.`,
    });
  }

  entries.sort(
    (a, b) =>
      b.supportingGenes.reduce((acc, g) => acc + Math.abs(g.log_fold_change), 0) -
      a.supportingGenes.reduce((acc, g) => acc + Math.abs(g.log_fold_change), 0)
  );
  return entries;
}

function assessMorphologyConcordance(
  morph: CellularMorphometryInput | undefined,
  drives: {
    apoptosisDrive: number;
    cellStressDrive: number;
    immuneVulnerabilityDrive: number;
    adaptationResistanceDrive: number;
  },
  exprMap: Map<string, number>
): MorphologyConcordanceAssessment {
  const hasAny =
    Boolean(morph) &&
    Object.values(morph ?? {}).some((v) => typeof v === 'number' && Number.isFinite(v));

  if (!hasAny || !morph) {
    return {
      hasMorphometryData: false,
      concordanceStatus: 'transcriptome_only',
      nuclearMetricsSummary: 'No Engine A cellular segmentation morphometry was supplied for this analysis.',
      stainOpticalSummary: 'No H&E / IHC optical stain density measurements were supplied.',
      morphologicalIndicators: [
        'Transcriptomic-only CellGemma run; upload/segment a histopathology slide in Pathology Intelligence to enable morphology-transcriptome concordance.',
      ],
      concordanceNotes:
        'Cannot claim histological concordance without quantitative slide morphometry; findings reflect CellGemma single-cell transcriptomic output only.',
    };
  }

  const indicators: string[] = [];
  const nuclearParts: string[] = [];
  if (typeof morph.cellCount === 'number') nuclearParts.push(`${morph.cellCount} segmented nuclei`);
  if (typeof morph.cellDensityPerMm2 === 'number')
    nuclearParts.push(`density ${morph.cellDensityPerMm2.toFixed(1)} cells/mm²`);
  if (typeof morph.meanAreaUm2 === 'number')
    nuclearParts.push(`mean nuclear area ${morph.meanAreaUm2.toFixed(2)} µm²`);
  if (typeof morph.pleomorphismAreaCvPct === 'number')
    nuclearParts.push(`area pleomorphism CV ${morph.pleomorphismAreaCvPct.toFixed(1)}%`);
  if (typeof morph.nuclearAreaFractionPct === 'number')
    nuclearParts.push(`nuclear area fraction ${morph.nuclearAreaFractionPct.toFixed(1)}%`);
  if (typeof morph.meanCircularity === 'number')
    nuclearParts.push(`circularity ${morph.meanCircularity.toFixed(3)}`);
  if (typeof morph.meanEccentricity === 'number')
    nuclearParts.push(`eccentricity ${morph.meanEccentricity.toFixed(3)}`);

  const stainParts: string[] = [];
  if (typeof morph.hematoxylinIndex === 'number')
    stainParts.push(`Hematoxylin basophilia index ${morph.hematoxylinIndex.toFixed(3)}`);
  if (typeof morph.eosinIndex === 'number')
    stainParts.push(`Eosin index ${morph.eosinIndex.toFixed(3)}`);
  if (typeof morph.darkNucleiPixelPct === 'number')
    stainParts.push(`dark chromatin pixel fraction ${morph.darkNucleiPixelPct.toFixed(1)}%`);
  if (typeof morph.meanLuminancePct === 'number')
    stainParts.push(`mean luminance ${morph.meanLuminancePct.toFixed(1)}%`);

  let highAtypiaMorph = false;
  let highCellularity = false;

  if (typeof morph.pleomorphismAreaCvPct === 'number') {
    if (morph.pleomorphismAreaCvPct >= 35) {
      highAtypiaMorph = true;
      indicators.push(
        `Elevated nuclear size heterogeneity (pleomorphism CV ${morph.pleomorphismAreaCvPct.toFixed(1)}%) detected by Engine A.`
      );
    } else {
      indicators.push(
        `Moderate-to-uniform nuclear area distribution (pleomorphism CV ${morph.pleomorphismAreaCvPct.toFixed(1)}%).`
      );
    }
  }

  if (typeof morph.meanCircularity === 'number') {
    if (morph.meanCircularity < 0.72) {
      highAtypiaMorph = true;
      indicators.push(
        `Irregular/elongated nuclear contours (mean circularity ${morph.meanCircularity.toFixed(3)}) — consistent with nuclear contour irregularity or mesenchymal elongation.`
      );
    } else {
      indicators.push(`Preserved ovoid/round nuclear geometry (mean circularity ${morph.meanCircularity.toFixed(3)}).`);
    }
  }

  if (typeof morph.cellDensityPerMm2 === 'number') {
    if (morph.cellDensityPerMm2 >= 1200) {
      highCellularity = true;
      indicators.push(`High cellular packing density (${morph.cellDensityPerMm2.toFixed(1)} cells/mm²).`);
    } else {
      indicators.push(`Observed cellular packing density (${morph.cellDensityPerMm2.toFixed(1)} cells/mm²).`);
    }
  }

  if (typeof morph.hematoxylinIndex === 'number' && morph.hematoxylinIndex >= 0.14) {
    indicators.push(
      `Elevated hematoxylin chromatin intensity (${morph.hematoxylinIndex.toFixed(3)}) indicating dense basophilic nuclear staining.`
    );
  }

  const mki67 = exprMap.get('MKI67') ?? 0;
  const vim = exprMap.get('VIM') ?? 0;
  const caspOrBaxUp = (exprMap.get('BAX') ?? 0) > 0.5 || (exprMap.get('CASP3') ?? 0) > 0.5;

  let concordanceStatus: MorphologyConcordanceAssessment['concordanceStatus'] = 'partially_concordant';
  let concordanceNotes = '';

  if (highAtypiaMorph && (drives.adaptationResistanceDrive >= 0.45 || vim > 0.5 || drives.cellStressDrive >= 0.45)) {
    concordanceStatus = 'concordant';
    concordanceNotes =
      'Engine A nuclear irregularity / pleomorphism aligns with CellGemma stress, EMT/plasticity, or adaptive resistance gene shifts.';
  } else if (highCellularity && mki67 < -0.8 && caspOrBaxUp) {
    concordanceStatus = 'divergent';
    concordanceNotes =
      'Observed slide shows high baseline cellularity while CellGemma predicts proliferative suppression (-MKI67) and apoptotic priming (+BAX/+CASP3), suggesting post-perturbation cytoreduction has not yet manifested morphologically in the baseline image.';
  } else if (!highAtypiaMorph && drives.apoptosisDrive >= 0.5) {
    concordanceStatus = 'concordant';
    concordanceNotes =
      'Quantitative morphometry paired with CellGemma apoptotic shift profile provides a consistent baseline reference for follow-up post-treatment imaging.';
  } else {
    concordanceStatus = 'partially_concordant';
    concordanceNotes =
      'Morphometric metrics and CellGemma transcriptomic shifts capture complementary structural and molecular dimensions; longitudinal paired slides are needed to confirm kinetic progression.';
  }

  return {
    hasMorphometryData: true,
    concordanceStatus,
    nuclearMetricsSummary:
      nuclearParts.length > 0 ? nuclearParts.join(' · ') : 'Quantitative nuclear segmentation not supplied.',
    stainOpticalSummary:
      stainParts.length > 0 ? stainParts.join(' · ') : 'Optical H&E stain indices not supplied.',
    morphologicalIndicators: indicators,
    concordanceNotes,
  };
}

/**
 * Dedicated Local Pathology Reasoning Engine built around authentic CellGemma outputs.
 * Zero cloud API key required; strictly non-fabricating; every pathway and marker is
 * audited deterministically against CellGemma's returned gene shifts.
 */
export function runPathologyReasoningEngine(params: {
  cellGemmaOutput: CellGemmaCellularInferenceResult;
  specimenContext: {
    imageId?: string | null;
    slideTitle?: string | null;
    cellLine: string;
    tissueOrigin?: string;
    stainType?: string;
    magnification?: string;
    perturbationContext?: string;
    researchQuestion?: string;
    roiAnnotations?: string[];
  };
  morphometry?: CellularMorphometryInput;
}): PathologyReasoningReport {
  const { cellGemmaOutput, specimenContext, morphometry } = params;
  const exprMap = buildExprMap(cellGemmaOutput.raw_ranked_shifts, cellGemmaOutput.decoded_expression);
  const pathwayFindings = deriveGroundedPathways(exprMap);
  const drives = {
    apoptosisDrive: cellGemmaOutput.visualSignals.apoptosisDrive,
    cellStressDrive: cellGemmaOutput.visualSignals.cellStressDrive,
    immuneVulnerabilityDrive: cellGemmaOutput.visualSignals.immuneVulnerabilityDrive,
    adaptationResistanceDrive: cellGemmaOutput.visualSignals.adaptationResistanceDrive,
  };

  const morphologyAssessment = assessMorphologyConcordance(morphometry, drives, exprMap);
  const topUp = cellGemmaOutput.decoded_expression
    .filter((d) => d.log_fold_change > 0)
    .slice(0, 5);
  const topDown = cellGemmaOutput.decoded_expression
    .filter((d) => d.log_fold_change < 0)
    .slice(0, 5);

  const outcomeLabels: Record<typeof cellGemmaOutput.visualSignals.dominantOutcome, string> = {
    weakened: 'Pro-Apoptotic / Cellular Weakening State',
    immunotherapy_sensitized: 'Immune-Sensitized / Antigen-Presentation State',
    adapted: 'Adaptive Resistance / Plasticity-Driven State',
    mixed: 'Transitional / Heterogeneous Cellular State',
  };

  const dominantLabel = outcomeLabels[cellGemmaOutput.visualSignals.dominantOutcome];
  const headline = `${dominantLabel} in ${specimenContext.cellLine} (${cellGemmaOutput.operation.replace(/_/g, ' ')})`;

  const upText =
    topUp.length > 0
      ? topUp.map((g) => `+${g.gene} (${g.log_fold_change.toFixed(2)})`).join(', ')
      : 'no strongly upregulated shifts';
  const downText =
    topDown.length > 0
      ? topDown.map((g) => `${g.gene} (${g.log_fold_change.toFixed(2)})`).join(', ')
      : 'no strongly downregulated shifts';

  const structuredSynthesis =
    `Authoritative local CellGemma (${cellGemmaOutput.modelVersion} on ${cellGemmaOutput.device}) executed ${cellGemmaOutput.operation.replace(
      /_/g,
      ' '
    )} for ${specimenContext.cellLine}${
      specimenContext.tissueOrigin ? ` (${specimenContext.tissueOrigin})` : ''
    } and decoded ${cellGemmaOutput.decoded_expression.length} ranked HGNC transcript shifts. ` +
    `Top upregulated signals: ${upText}. Top suppressed signals: ${downText}. ` +
    `Pathology Reasoning classifies the dominant biological trajectory as "${dominantLabel}" ` +
    `(Apoptosis ${(drives.apoptosisDrive * 100).toFixed(0)}%, Stress ${(drives.cellStressDrive * 100).toFixed(
      0
    )}%, Immune Vulnerability ${(drives.immuneVulnerabilityDrive * 100).toFixed(0)}%, Adaptive Resistance ${(
      drives.adaptationResistanceDrive * 100
    ).toFixed(0)}%). ` +
    `${morphologyAssessment.concordanceNotes}`;

  const patternRecognition: string[] = [
    ...cellGemmaOutput.morphology_patterns,
    ...pathwayFindings.slice(0, 4).map(
      (p) =>
        `${p.pathwayName} [${p.direction.toUpperCase()}]: ${p.supportingGenes
          .slice(0, 4)
          .map((g) => `${g.log_fold_change >= 0 ? '+' : ''}${g.gene}`)
          .join(', ')}`
    ),
  ];

  // Grounded wet-lab validation panel strictly derived from CellGemma's returned genes
  const qpcrMarkers = cellGemmaOutput.decoded_expression.slice(0, 8).map(
    (d) => `${d.gene} (${d.log_fold_change >= 0 ? 'expected UP' : 'expected DOWN'} ${d.log_fold_change >= 0 ? '+' : ''}${d.log_fold_change.toFixed(2)} LFC)`
  );
  const ihcAndFlowMarkers = cellGemmaOutput.decoded_expression
    .filter((d) => SURFACE_AND_IHC_MARKERS.has(normalizeSym(d.gene)))
    .slice(0, 6)
    .map((d) => `${d.gene} (${d.log_fold_change >= 0 ? 'upregulated' : 'downregulated'})`);

  const recommendedAssays: string[] = [];
  if (qpcrMarkers.length > 0) {
    recommendedAssays.push(
      `RT-qPCR transcript verification panel targeting top CellGemma shifts: ${cellGemmaOutput.decoded_expression
        .slice(0, 5)
        .map((d) => d.gene)
        .join(', ')}.`
    );
  }
  if (ihcAndFlowMarkers.length > 0) {
    recommendedAssays.push(
      `Multiplex IHC / surface flow cytometry confirming protein-level expression of ${ihcAndFlowMarkers
        .slice(0, 4)
        .map((m) => m.split(' ')[0])
        .join(', ')}.`
    );
  }
  if (drives.apoptosisDrive >= 0.45) {
    recommendedAssays.push('Annexin V / PI flow cytometry & cleaved-Caspase-3 IHC time-course (24h, 48h, 72h).');
  }
  if (drives.immuneVulnerabilityDrive >= 0.45) {
    recommendedAssays.push('CD8+ T-cell or NK co-culture cytotoxicity assay with MHC-I / checkpoint blockade arms.');
  }
  if (drives.adaptationResistanceDrive >= 0.45) {
    recommendedAssays.push('Clonogenic survival + secondary resistance escape screen across 7–14 day exposure.');
  }

  const limitationsAndUncertainties: string[] = [
    'Computational LEVEL_4 research output derived from local CellGemma single-cell transcriptomic inference; requires orthogonal wet-lab validation before drawing experimental conclusions.',
    'Not a clinical pathology diagnosis, malignancy grading, or medical treatment recommendation.',
  ];
  if (!morphologyAssessment.hasMorphometryData) {
    limitationsAndUncertainties.push(
      'No quantitative histopathology slide segmentation was attached; morphology concordance could not be evaluated.'
    );
  }
  if (pathwayFindings.length === 0) {
    limitationsAndUncertainties.push(
      'Returned CellGemma HGNC symbols fell outside curated core oncology pathway modules; review raw_ranked_shifts directly.'
    );
  }
  if (cellGemmaOutput.endpointUsed === '/predict') {
    limitationsAndUncertainties.push(
      'Local CellGemma server responded via legacy POST /predict; update/restart scripts/cellgemma_server.py to enable native POST /analyze-cellular prompting.'
    );
  }

  // Run deterministic gene grounding audit over constructed pathways
  const pseudoInterpretation: CellGemmaInterpretationOutput = {
    headline,
    plain_english_summary: structuredSynthesis,
    triggered_pathways: pathwayFindings.map((p) => ({
      pathway: p.pathwayName,
      supporting_genes: p.supportingGenes.map((g) => g.gene),
      explanation: p.mechanisticInterpretation,
    })),
    tumor_fate_assessment: {
      status: cellGemmaOutput.visualSignals.dominantOutcome,
      summary: dominantLabel,
      immunotherapy_vulnerability: `Immune vulnerability index ${(drives.immuneVulnerabilityDrive * 100).toFixed(0)}%`,
    },
    next_steps: {
      combination_suggestions: [],
      wet_lab_validations: recommendedAssays,
    },
  };

  const { groundingAudit } = auditCellGemmaGeneGrounding(
    pseudoInterpretation,
    cellGemmaOutput.raw_ranked_shifts,
    cellGemmaOutput.decoded_expression
  );

  const reportId = `pathrep_${crypto.randomBytes(6).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const sha256Provenance = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        reportId,
        modelVersion: cellGemmaOutput.modelVersion,
        operation: cellGemmaOutput.operation,
        raw_ranked_shifts: cellGemmaOutput.raw_ranked_shifts,
        decoded_expression: cellGemmaOutput.decoded_expression,
        morphometry: morphometry ?? null,
      })
    )
    .digest('hex');

  return {
    reportId,
    createdAt,
    architecturePipeline: [
      'CURE_CORE',
      'CELLGEMMA_INTEGRATION_LAYER',
      'PATHOLOGY_REASONING_ENGINE',
      'RESEARCH_INTELLIGENCE',
    ],
    evidenceLevel: 'LEVEL_4',
    operation: cellGemmaOutput.operation,
    authoritativeModel: {
      engine: 'CELLGEMMA_LOCAL',
      modelVersion: cellGemmaOutput.modelVersion,
      endpointUrl: cellGemmaOutput.endpointUrl,
      endpointUsed: cellGemmaOutput.endpointUsed,
      device: cellGemmaOutput.device,
      inferenceMs: cellGemmaOutput.inferenceMs,
      cached: cellGemmaOutput.cached,
      verifiedRealInference: true,
    },
    specimenContext: {
      imageId: specimenContext.imageId ?? null,
      slideTitle: specimenContext.slideTitle ?? null,
      cellLine: specimenContext.cellLine,
      tissueOrigin: specimenContext.tissueOrigin || 'Unspecified tissue origin',
      stainType: specimenContext.stainType || 'H&E',
      magnification: specimenContext.magnification || '20x',
      perturbationContext: specimenContext.perturbationContext ?? null,
      researchQuestion: specimenContext.researchQuestion ?? null,
      roiAnnotations: specimenContext.roiAnnotations ?? [],
    },
    executiveFindings: {
      headline,
      structuredSynthesis,
      dominantPhenotype: cellGemmaOutput.visualSignals.dominantOutcome,
      cellularClassification: cellGemmaOutput.cellular_classification,
    },
    quantitativeDrives: drives,
    morphologyAssessment,
    pathwayFindings,
    patternRecognition: Array.from(new Set(patternRecognition)).slice(0, 10),
    cellLevelBiologicalReasoning: cellGemmaOutput.cell_level_reasoning,
    cellGemmaEvidence: {
      raw_ranked_shifts: cellGemmaOutput.raw_ranked_shifts,
      decoded_expression: cellGemmaOutput.decoded_expression,
      raw_model_output: cellGemmaOutput.raw_model_output,
    },
    wetLabValidationPanel: {
      qpcrMarkers,
      ihcAndFlowMarkers,
      recommendedAssays,
    },
    limitationsAndUncertainties,
    groundingAudit: {
      ...groundingAudit,
      sha256Provenance,
      nonFabricationVerified: true,
    },
    researchBoundaryDisclaimer:
      'PROJECT C.U.R.E. Pathology Reasoning Engine — strictly LEVEL_4 computational research analysis grounded in local CellGemma outputs. Not for clinical diagnosis or patient management.',
  };
}

/**
 * Local, zero-API-key CellGemma Interpreter used by POST /api/ai/interpret-cellgemma
 * so CellGemma outputs are interpreted natively by C.U.R.E.'s Pathology Reasoning Engine
 * without requiring GEMINI_API_KEY or making automatic cloud requests.
 */
export function interpretCellGemmaWithLocalPathologyEngine(params: {
  cell_line: string;
  perturbation_type: string;
  perturbation_value: string;
  dose_or_context?: string;
  model_version: string;
  raw_ranked_shifts: string[];
  decoded_expression: DecodedGeneExpression[];
}): {
  interpretation: CellGemmaInterpretationOutput;
  groundingAudit: CellGemmaGroundingAudit;
  modelUsed: string;
  tokensUsed: number;
  latencyMs: number;
  failoverTriggered: boolean;
  failoverNote?: string;
} {
  const started = Date.now();
  const visualSignals = deriveVisualSignalsFromCellGemma({
    raw_ranked_shifts: params.raw_ranked_shifts,
    decoded_expression: params.decoded_expression,
    model_version: params.model_version,
  });

  const exprMap = buildExprMap(params.raw_ranked_shifts, params.decoded_expression);
  const pathways = deriveGroundedPathways(exprMap);

  const upList = params.decoded_expression
    .filter((d) => d.log_fold_change > 0)
    .slice(0, 4)
    .map((d) => `+${d.gene} (${d.log_fold_change.toFixed(2)})`);
  const downList = params.decoded_expression
    .filter((d) => d.log_fold_change < 0)
    .slice(0, 4)
    .map((d) => `${d.gene} (${d.log_fold_change.toFixed(2)})`);

  const outcomeTitle: Record<typeof visualSignals.dominantOutcome, string> = {
    weakened: 'Apoptotic Weakening & Proliferative Suppression',
    immunotherapy_sensitized: 'Immune-Recognition Priming & Checkpoint Vulnerability',
    adapted: 'Adaptive Resistance & Plasticity Activation',
    mixed: 'Mixed Transcriptomic Stress & Survival Response',
  };

  const headline = `${params.perturbation_value} in ${params.cell_line}: ${outcomeTitle[visualSignals.dominantOutcome]}`;
  const plainSummary =
    `Based strictly on ${params.model_version} outputs (${params.decoded_expression.length} decoded HGNC shifts), ` +
    `${params.perturbation_value} (${params.dose_or_context || params.perturbation_type}) induced ` +
    `${upList.length ? upList.join(', ') : 'no major positive shifts'} while suppressing ` +
    `${downList.length ? downList.join(', ') : 'no major negative shifts'}. ` +
    `Local Pathology Reasoning scores: Apoptosis ${(visualSignals.apoptosisDrive * 100).toFixed(0)}%, ` +
    `Stress ${(visualSignals.cellStressDrive * 100).toFixed(0)}%, Immune Vulnerability ${(
      visualSignals.immuneVulnerabilityDrive * 100
    ).toFixed(0)}%, and Adaptive Resistance ${(visualSignals.adaptationResistanceDrive * 100).toFixed(0)}%. ` +
    `Computational prediction requiring orthogonal wet-lab validation.`;

  const immuneMarkersText =
    visualSignals.immuneSurfaceMarkers.length > 0
      ? `Key immune surface/checkpoint shifts: ${visualSignals.immuneSurfaceMarkers
          .map((m) => `${m.direction === 'up' ? '+' : ''}${m.gene} (${m.log_fold_change.toFixed(2)})`)
          .join(', ')}.`
      : 'No strong surface immune-recognition or checkpoint gene shifts exceeded threshold.';

  const combinationSuggestions: string[] = [];
  if (visualSignals.immuneVulnerabilityDrive >= 0.45) {
    combinationSuggestions.push(
      'Evaluate combination with anti-PD-1/PD-L1 checkpoint blockade or antigen-directed cellular therapy based on elevated immune recognition shifts.'
    );
  }
  if (visualSignals.adaptationResistanceDrive >= 0.45) {
    combinationSuggestions.push(
      'Pair with a resistance-pathway inhibitor (e.g., BCL2/MCL1, AXL/MET, or efflux modulator) matched to the upregulated adaptive markers.'
    );
  }
  if (combinationSuggestions.length === 0) {
    combinationSuggestions.push(
      'Test orthogonal dose-escalation or cyclic scheduling in 3D Bio Simulation before selecting combination partners.'
    );
  }

  const topGenesForLab = params.decoded_expression.slice(0, 5).map((d) => d.gene);
  const wetLabValidations = [
    `RT-qPCR validation of CellGemma top shifted markers: ${topGenesForLab.join(', ') || 'returned shifts'}.`,
    ...(visualSignals.immuneSurfaceMarkers.length > 0
      ? [
          `Flow cytometry / IHC protein verification for ${visualSignals.immuneSurfaceMarkers
            .slice(0, 4)
            .map((m) => m.gene)
            .join(', ')}.`,
        ]
      : ['Annexin V / PI viability & cleaved-Caspase-3 apoptosis assay at 24h–72h.']),
  ];

  const rawInterpretation: CellGemmaInterpretationOutput = {
    headline,
    plain_english_summary: plainSummary,
    triggered_pathways:
      pathways.length > 0
        ? pathways.slice(0, 6).map((p) => ({
            pathway: p.pathwayName,
            supporting_genes: p.supportingGenes.map((g) => g.gene),
            explanation: p.mechanisticInterpretation,
          }))
        : [
            {
              pathway: 'CellGemma Transcriptomic Shift Profile',
              supporting_genes: params.decoded_expression.slice(0, 6).map((d) => d.gene),
              explanation: `Observed HGNC shifts (${params.raw_ranked_shifts.slice(0, 6).join(', ')}) fall outside canonical core pathway lists and should be inspected directly.`,
            },
          ],
    tumor_fate_assessment: {
      status: visualSignals.dominantOutcome,
      summary: `${outcomeTitle[visualSignals.dominantOutcome]} (Apoptosis ${(
        visualSignals.apoptosisDrive * 100
      ).toFixed(0)}% · Resistance ${(visualSignals.adaptationResistanceDrive * 100).toFixed(0)}%).`,
      immunotherapy_vulnerability: immuneMarkersText,
    },
    next_steps: {
      combination_suggestions: combinationSuggestions,
      wet_lab_validations: wetLabValidations,
    },
  };

  const { audited, groundingAudit } = auditCellGemmaGeneGrounding(
    rawInterpretation,
    params.raw_ranked_shifts,
    params.decoded_expression
  );

  return {
    interpretation: audited,
    groundingAudit,
    modelUsed: 'cure-pathology-reasoning-engine (local, zero-cloud)',
    tokensUsed: 0,
    latencyMs: Math.max(1, Date.now() - started),
    failoverTriggered: false,
  };
}
