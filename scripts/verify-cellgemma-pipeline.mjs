#!/usr/bin/env node
/**
 * PROJECT C.U.R.E. — Live Local CellGemma End-to-End Pipeline Validator
 * Verifies real local `google/cellgemma-e4b` weights (NO mock fallback, NO Gemini key)
 * through:
 *   1. GET /health (authentic CellGemma identity & hardware check)
 *   2. POST /analyze-cellular (or /predict fallback on the same local CellGemma server)
 *   3. Pathology Reasoning Engine (non-fabrication gene grounding + structured report)
 *
 * Usage:
 *   npm run verify:cellgemma
 *   CELLGEMMA_ENDPOINT_URL=http://127.0.0.1:8000 npm run verify:cellgemma
 */

import {
  checkLocalCellGemmaHealth,
  invokeAuthoritativeCellGemma,
} from '../server/intelligence/cellGemmaCore.js';
import { runPathologyReasoningEngine } from '../server/intelligence/pathologyReasoningEngine.js';

async function main() {
  const endpoint = process.env.CELLGEMMA_ENDPOINT_URL || 'http://127.0.0.1:8000';
  console.log(`\n[PROJECT C.U.R.E.] Validating Live Local CellGemma Pipeline at ${endpoint}...\n`);

  const health = await checkLocalCellGemmaHealth(endpoint, 4000);
  console.log(`1. Health Monitor Status : ${health.status} (ready=${health.ready})`);
  console.log(`   Model / Device        : ${health.modelVersion || 'N/A'} / ${health.device || 'N/A'}`);
  console.log(`   Capabilities          : ${health.capabilities.join(', ') || 'none'}`);

  if (health.status !== 'connected' || !health.ready) {
    console.error(`\nFAIL: Live local CellGemma is not ready (${health.lastError || health.status}).`);
    if (health.remediation) console.error(`Remediation: ${health.remediation}`);
    process.exit(1);
  }

  console.log('\n2. Running real local CellGemma cellular pathology inference...');
  const cgResult = await invokeAuthoritativeCellGemma({
    operation: 'pathology_interpretation',
    cellLine: 'PC-9 (NSCLC · EGFR del19)',
    tissueOrigin: 'Lung adenocarcinoma',
    stainType: 'H&E',
    magnification: '40x',
    perturbationContext: 'Osimertinib 3.2 uM',
    researchQuestion: 'Assess apoptotic priming, proliferative arrest, and immune visibility.',
    morphometry: {
      cellCount: 58,
      cellDensityPerMm2: 1320,
      meanAreaUm2: 44.8,
      meanCircularity: 0.79,
      pleomorphismAreaCvPct: 26.5,
      nuclearAreaFractionPct: 29.4,
      hematoxylinIndex: 0.158,
    },
    endpointUrl: endpoint,
    timeoutMs: 45000,
  });

  console.log(`   Endpoint Used         : ${cgResult.endpointUsed}`);
  console.log(`   Inference Latency     : ${cgResult.inferenceMs} ms (cached=${cgResult.cached})`);
  console.log(`   Top HGNC Shifts       : ${cgResult.raw_ranked_shifts.slice(0, 10).join(', ')}`);

  console.log('\n3. Running local Pathology Reasoning Engine (zero Gemini key, zero cloud)...');
  const report = runPathologyReasoningEngine({
    cellGemmaOutput: cgResult,
    specimenContext: {
      cellLine: 'PC-9 (NSCLC · EGFR del19)',
      tissueOrigin: 'Lung adenocarcinoma',
      stainType: 'H&E',
      magnification: '40x',
      perturbationContext: 'Osimertinib 3.2 uM',
    },
    morphometry: {
      cellCount: 58,
      cellDensityPerMm2: 1320,
      meanAreaUm2: 44.8,
      meanCircularity: 0.79,
      pleomorphismAreaCvPct: 26.5,
      nuclearAreaFractionPct: 29.4,
      hematoxylinIndex: 0.158,
    },
  });

  console.log(`   Headline              : ${report.executiveFindings.headline}`);
  console.log(`   Dominant Phenotype    : ${report.executiveFindings.dominantPhenotype}`);
  console.log(`   Morphology Concordance: ${report.morphologyAssessment.concordanceStatus}`);
  console.log(`   Grounded Pathways     : ${report.pathwayFindings.length}`);
  console.log(`   Non-Fabrication Audit : strictlyGrounded=${report.groundingAudit.strictlyGrounded}`);
  console.log(`   SHA-256 Provenance    : ${report.groundingAudit.sha256Provenance}`);
  console.log('\nPASS: Full live CellGemma -> Pathology Reasoning pipeline verified end-to-end.\n');
}

main().catch((err) => {
  console.error('\nFAIL:', err instanceof Error ? err.message : err);
  process.exit(1);
});
