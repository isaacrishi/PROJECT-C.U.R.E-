import { db, newId, writeAuditLog } from '../db.js';
import { recordAnalysisProvenance } from '../validation/verificationEngine.js';
import type { PerturbationType } from '../../src/services/cellGemmaService.js';
import {
  invokeAuthoritativeCellGemma,
  type CellularMorphometryInput,
  type CellularOperationType,
} from './cellGemmaCore.js';
import {
  runPathologyReasoningEngine,
  type PathologyReasoningReport,
} from './pathologyReasoningEngine.js';

export interface PipelineStageTrace {
  stage:
    | 'CURE_CORE'
    | 'CELLGEMMA_INTEGRATION_LAYER'
    | 'PATHOLOGY_REASONING_ENGINE'
    | 'RESEARCH_INTELLIGENCE';
  status: 'completed' | 'failed';
  durationMs: number;
  summary: string;
}

export interface ResearchIntelligenceSynthesis {
  linkedProjectLiterature: Array<{
    id: string;
    identifier: string;
    title: string;
    matchedGenes: string[];
    url: string;
  }>;
  candidateHypotheses: Array<{
    title: string;
    proposedMechanism: string;
    supportingCellGemmaGenes: string[];
    validationApproach: string;
  }>;
  nextResearchActions: string[];
  secondaryLlmUsed: false;
  cloudRequestsMade: false;
}

export interface CellGemmaPathologyPipelineOutput {
  savedReportId: string;
  provenanceId: string;
  pipelineStages: PipelineStageTrace[];
  report: PathologyReasoningReport;
  researchIntelligence: ResearchIntelligenceSynthesis;
  totalExecutionMs: number;
}

function inferCellLineFromTissue(tissueOrigin?: string, fallback = 'PC-9 (NSCLC · EGFR del19)'): string {
  const t = (tissueOrigin || '').toLowerCase();
  if (t.includes('glioblastoma') || t.includes('gbm') || t.includes('brain')) return 'U87-MG (Glioblastoma)';
  if (t.includes('breast') || t.includes('tnbc') || t.includes('mammary')) return 'MDA-MB-231 (TNBC)';
  if (t.includes('melanoma') || t.includes('skin')) return 'SK-MEL-28 (Melanoma · BRAF V600E)';
  if (t.includes('colon') || t.includes('colorectal') || t.includes('crc')) return 'HCT116 (Colorectal · KRAS G13D)';
  if (t.includes('leukemia') || t.includes('cml') || t.includes('myeloid')) return 'K562 (CML · BCR-ABL1)';
  if (t.includes('kras') || t.includes('a549')) return 'A549 (NSCLC · KRAS G12S)';
  if (t.includes('lung') || t.includes('nsclc') || t.includes('adenocarcinoma')) return 'PC-9 (NSCLC · EGFR del19)';
  return fallback;
}

function buildResearchIntelligenceFromReport(params: {
  projectId: string | null;
  report: PathologyReasoningReport;
}): ResearchIntelligenceSynthesis {
  const { projectId, report } = params;
  const topGenes = report.cellGemmaEvidence.decoded_expression.slice(0, 12).map((d) => d.gene.toUpperCase());

  // Query ONLY local project SQLite literature — zero automatic cloud calls
  const savedLitRows = projectId
    ? (db
        .prepare(
          'SELECT id, external_id, pmid, doi, title, abstract, url FROM literature_sources WHERE project_id = ? ORDER BY created_at DESC LIMIT 30'
        )
        .all(projectId) as Array<{
        id: string;
        external_id: string;
        pmid: string | null;
        doi: string | null;
        title: string;
        abstract: string;
        url: string;
      }>)
    : [];

  const linkedProjectLiterature = savedLitRows
    .map((row) => {
      const hay = `${row.title} ${row.abstract}`.toUpperCase();
      const matchedGenes = topGenes.filter((g) => g.length >= 3 && hay.includes(g));
      return {
        id: row.id,
        identifier: row.pmid ? `PMID:${row.pmid}` : row.doi ? `DOI:${row.doi}` : row.external_id,
        title: row.title,
        matchedGenes,
        url: row.url || '',
      };
    })
    .filter((entry) => entry.matchedGenes.length > 0)
    .slice(0, 6);

  const candidateHypotheses: ResearchIntelligenceSynthesis['candidateHypotheses'] = [];
  for (const pw of report.pathwayFindings.slice(0, 3)) {
    const genes = pw.supportingGenes.slice(0, 5).map((g) => g.gene);
    candidateHypotheses.push({
      title: `${pw.pathwayName} (${pw.direction}) in ${report.specimenContext.cellLine}`,
      proposedMechanism: pw.mechanisticInterpretation,
      supportingCellGemmaGenes: genes,
      validationApproach:
        report.wetLabValidationPanel.recommendedAssays[0] ||
        `Validate ${genes.slice(0, 3).join(', ')} via RT-qPCR and IHC.`,
    });
  }

  if (candidateHypotheses.length === 0 && topGenes.length > 0) {
    candidateHypotheses.push({
      title: `CellGemma Transcriptomic Shift Hypothesis in ${report.specimenContext.cellLine}`,
      proposedMechanism: report.executiveFindings.structuredSynthesis,
      supportingCellGemmaGenes: topGenes.slice(0, 5),
      validationApproach: `Confirm ${topGenes.slice(0, 4).join(', ')} transcript and protein modulation in vitro.`,
    });
  }

  const nextResearchActions: string[] = [
    ...report.wetLabValidationPanel.recommendedAssays.slice(0, 2),
    'Promote validated findings to Hypothesis Lab or Experiment Design for blinded 96-well plate validation.',
  ];
  if (linkedProjectLiterature.length === 0) {
    nextResearchActions.push(
      `No saved project papers matched ${topGenes.slice(0, 4).join(', ')} locally; optionally search Literature Intelligence to cross-check peer-reviewed studies.`
    );
  }

  return {
    linkedProjectLiterature,
    candidateHypotheses,
    nextResearchActions,
    secondaryLlmUsed: false,
    cloudRequestsMade: false,
  };
}

/**
 * Central PROJECT C.U.R.E. 4-Stage CellGemma-Centric Orchestrator:
 *   1. C.U.R.E. Core (context assembly, Engine A morphometry & ROI retrieval)
 *   2. CellGemma Integration Layer (authoritative local google/cellgemma-e4b inference)
 *   3. Pathology Reasoning Engine (deterministic, non-fabricating biomedical interpretation)
 *   4. Research Intelligence Layer (local SQLite literature linkage, hypothesis generation,
 *      SHA-256 provenance, and persistence)
 */
export async function executeCellGemmaPathologyPipeline(params: {
  userId: string;
  projectId: string | null;
  imageId?: string | null;
  operation: CellularOperationType;
  cellLine?: string;
  tissueOrigin?: string;
  stainType?: string;
  magnification?: string;
  perturbationType?: PerturbationType;
  perturbationContext?: string;
  researchQuestion?: string;
  roiAnnotations?: string[];
  morphometry?: CellularMorphometryInput;
  endpointUrl?: string;
  timeoutMs?: number;
  ipAddress?: string;
}): Promise<CellGemmaPathologyPipelineOutput> {
  const pipelineStarted = Date.now();
  const pipelineStages: PipelineStageTrace[] = [];

  // -----------------------------------------------------------------------
  // STAGE 1: C.U.R.E. CORE — Assemble slide metadata, Engine A morphometry & ROIs
  // -----------------------------------------------------------------------
  const s1Start = Date.now();
  let slideRow:
    | {
        id: string;
        title: string;
        stain_type: string;
        magnification: string;
        tissue_origin: string;
        project_id: string | null;
      }
    | undefined;

  if (params.imageId) {
    slideRow = db
      .prepare('SELECT id, title, stain_type, magnification, tissue_origin, project_id FROM pathology_images WHERE id = ?')
      .get(params.imageId) as typeof slideRow;
  }

  const effectiveProjectId = params.projectId ?? slideRow?.project_id ?? null;
  const effectiveTissue = params.tissueOrigin?.trim() || slideRow?.tissue_origin || '';
  const effectiveStain = params.stainType?.trim() || slideRow?.stain_type || 'H&E';
  const effectiveMag = params.magnification?.trim() || slideRow?.magnification || '20x';
  const effectiveCellLine =
    params.cellLine?.trim() || inferCellLineFromTissue(effectiveTissue, 'PC-9 (NSCLC · EGFR del19)');

  // Merge supplied morphometry with the latest persisted Engine A cellular analysis for this slide if absent
  let mergedMorphometry: CellularMorphometryInput | undefined = params.morphometry
    ? { ...params.morphometry }
    : undefined;

  if (slideRow && !mergedMorphometry?.cellCount) {
    const latestSeg = db
      .prepare(
        'SELECT cell_count, cell_density_per_mm2, mean_cell_area_um2, mean_circularity, nuclear_area_fraction, summary_json FROM cellular_analyses WHERE image_id = ? ORDER BY created_at DESC LIMIT 1'
      )
      .get(slideRow.id) as
      | {
          cell_count: number;
          cell_density_per_mm2: number;
          mean_cell_area_um2: number;
          mean_circularity: number;
          nuclear_area_fraction: number;
          summary_json: string;
        }
      | undefined;

    if (latestSeg) {
      let summaryObj: Record<string, number> = {};
      try {
        summaryObj = JSON.parse(latestSeg.summary_json || '{}');
      } catch {
        summaryObj = {};
      }
      mergedMorphometry = {
        ...(mergedMorphometry ?? {}),
        cellCount: latestSeg.cell_count,
        cellDensityPerMm2: latestSeg.cell_density_per_mm2,
        meanAreaUm2: latestSeg.mean_cell_area_um2,
        meanCircularity: latestSeg.mean_circularity,
        nuclearAreaFractionPct: latestSeg.nuclear_area_fraction,
        meanEccentricity: summaryObj.meanEccentricity,
        pleomorphismAreaCvPct: summaryObj.pleomorphismAreaCvPct,
        meanDiameterUm: summaryObj.meanDiameterUm,
      };
    }
  }

  // Gather persisted human ROI annotations if slide is attached
  const roiAnnotations: string[] = [...(params.roiAnnotations ?? [])];
  if (slideRow) {
    const dbAnns = db
      .prepare('SELECT label, notes FROM image_annotations WHERE image_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(slideRow.id) as Array<{ label: string; notes: string }>;
    for (const a of dbAnns) {
      const entry = a.notes ? `${a.label}: ${a.notes}` : a.label;
      if (entry && !roiAnnotations.includes(entry)) roiAnnotations.push(entry);
    }
  }

  pipelineStages.push({
    stage: 'CURE_CORE',
    status: 'completed',
    durationMs: Math.max(1, Date.now() - s1Start),
    summary: `Assembled cellular context (${effectiveCellLine}, ${effectiveStain} ${effectiveMag}${
      slideRow ? `, slide "${slideRow.title}"` : ''
    }${mergedMorphometry?.cellCount ? `, ${mergedMorphometry.cellCount} segmented nuclei` : ''}, ${
      roiAnnotations.length
    } ROI note(s)).`,
  });

  // -----------------------------------------------------------------------
  // STAGE 2: CELLGEMMA INTEGRATION LAYER — Authoritative local inference
  // -----------------------------------------------------------------------
  const s2Start = Date.now();
  const cellGemmaOutput = await invokeAuthoritativeCellGemma({
    operation: params.operation,
    cellLine: effectiveCellLine,
    tissueOrigin: effectiveTissue || undefined,
    stainType: effectiveStain,
    magnification: effectiveMag,
    perturbationType: params.perturbationType,
    perturbationContext: params.perturbationContext,
    researchQuestion: params.researchQuestion,
    roiAnnotations,
    morphometry: mergedMorphometry,
    endpointUrl: params.endpointUrl,
    timeoutMs: params.timeoutMs,
  });

  pipelineStages.push({
    stage: 'CELLGEMMA_INTEGRATION_LAYER',
    status: 'completed',
    durationMs: Math.max(1, Date.now() - s2Start),
    summary: `Executed real local ${cellGemmaOutput.modelVersion} inference on ${cellGemmaOutput.device} via ${cellGemmaOutput.endpointUsed} (${cellGemmaOutput.inferenceMs} ms, ${cellGemmaOutput.decoded_expression.length} HGNC shifts).`,
  });

  // -----------------------------------------------------------------------
  // STAGE 3: PATHOLOGY REASONING ENGINE — Grounded biomedical reasoning
  // -----------------------------------------------------------------------
  const s3Start = Date.now();
  const report = runPathologyReasoningEngine({
    cellGemmaOutput,
    specimenContext: {
      imageId: slideRow?.id ?? null,
      slideTitle: slideRow?.title ?? null,
      cellLine: effectiveCellLine,
      tissueOrigin: effectiveTissue || 'Unspecified tissue origin',
      stainType: effectiveStain,
      magnification: effectiveMag,
      perturbationContext: params.perturbationContext,
      researchQuestion: params.researchQuestion,
      roiAnnotations,
    },
    morphometry: mergedMorphometry,
  });

  pipelineStages.push({
    stage: 'PATHOLOGY_REASONING_ENGINE',
    status: 'completed',
    durationMs: Math.max(1, Date.now() - s3Start),
    summary: `Synthesized ${report.pathwayFindings.length} grounded pathway finding(s), concordance=${report.morphologyAssessment.concordanceStatus}, non-fabrication audit=${
      report.groundingAudit.strictlyGrounded ? 'PASSED' : 'FILTERED'
    }.`,
  });

  // -----------------------------------------------------------------------
  // STAGE 4: RESEARCH INTELLIGENCE — Local literature linkage, SQLite & provenance
  // -----------------------------------------------------------------------
  const s4Start = Date.now();
  const researchIntelligence = buildResearchIntelligenceFromReport({
    projectId: effectiveProjectId,
    report,
  });

  const savedReportId = report.reportId || newId('pathrep');
  const totalExecutionMs = Math.max(1, Date.now() - pipelineStarted);

  db.prepare(
    `INSERT INTO pathology_reasoning_reports (
      id, project_id, image_id, user_id, operation, cell_line, model_version, device,
      endpoint_url, dominant_phenotype, concordance_status, sha256_provenance, report_json, execution_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    savedReportId,
    effectiveProjectId,
    slideRow?.id ?? null,
    params.userId,
    report.operation,
    report.specimenContext.cellLine,
    report.authoritativeModel.modelVersion,
    report.authoritativeModel.device,
    report.authoritativeModel.endpointUrl,
    report.executiveFindings.dominantPhenotype,
    report.morphologyAssessment.concordanceStatus,
    report.groundingAudit.sha256Provenance,
    JSON.stringify({ report, researchIntelligence, pipelineStages }),
    totalExecutionMs
  );

  // Stamp the pathology image record with the authoritative CellGemma model that analyzed it
  if (slideRow) {
    db.prepare('UPDATE pathology_images SET model_connected = ? WHERE id = ?').run(
      report.authoritativeModel.modelVersion,
      slideRow.id
    );
  }

  const provenanceId = recordAnalysisProvenance({
    projectId: effectiveProjectId,
    userId: params.userId,
    engineName: 'CELLGEMMA_PATHOLOGY_REASONING',
    analysisType: `cellgemma_${report.operation}`,
    datasetSha256: report.groundingAudit.sha256Provenance,
    modelVersion: report.authoritativeModel.modelVersion,
    evidenceLevel: 'LEVEL_4',
    parameters: {
      operation: report.operation,
      cellLine: report.specimenContext.cellLine,
      imageId: slideRow?.id ?? null,
      endpointUrl: report.authoritativeModel.endpointUrl,
      hasMorphometry: report.morphologyAssessment.hasMorphometryData,
    },
    outputSummary: {
      reportId: savedReportId,
      dominantPhenotype: report.executiveFindings.dominantPhenotype,
      concordanceStatus: report.morphologyAssessment.concordanceStatus,
      shiftsCount: report.cellGemmaEvidence.decoded_expression.length,
      pathwaysCount: report.pathwayFindings.length,
      strictlyGrounded: report.groundingAudit.strictlyGrounded,
    },
    references: researchIntelligence.linkedProjectLiterature.map((l) => l.identifier),
    executionMs: totalExecutionMs,
  });

  writeAuditLog({
    userId: params.userId,
    projectId: effectiveProjectId,
    action: 'cellgemma.pathology_reasoning_completed',
    entityType: 'pathology_reasoning_report',
    entityId: savedReportId,
    details: {
      operation: report.operation,
      modelVersion: report.authoritativeModel.modelVersion,
      device: report.authoritativeModel.device,
      endpointUsed: report.authoritativeModel.endpointUsed,
      shiftsCount: report.cellGemmaEvidence.decoded_expression.length,
      provenanceId,
    },
    ipAddress: params.ipAddress,
  });

  pipelineStages.push({
    stage: 'RESEARCH_INTELLIGENCE',
    status: 'completed',
    durationMs: Math.max(1, Date.now() - s4Start),
    summary: `Linked ${researchIntelligence.linkedProjectLiterature.length} local literature ref(s), generated ${researchIntelligence.candidateHypotheses.length} grounded hypothesis/hypotheses, persisted report ${savedReportId} (SHA-256 ${report.groundingAudit.sha256Provenance.slice(0, 12)}…).`,
  });

  // Update persisted JSON with completed Stage 4 trace
  db.prepare('UPDATE pathology_reasoning_reports SET report_json = ? WHERE id = ?').run(
    JSON.stringify({ report, researchIntelligence, pipelineStages }),
    savedReportId
  );

  return {
    savedReportId,
    provenanceId,
    pipelineStages,
    report,
    researchIntelligence,
    totalExecutionMs,
  };
}
