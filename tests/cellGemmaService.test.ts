import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreviewCellGemmaPrediction,
  clampCellGemmaTimeoutMs,
  DEFAULT_CELLGEMMA_TIMEOUT_MS,
  deriveVisualSignalsFromCellGemma,
  MAX_CELLGEMMA_GENES,
  normalizeRemotePrediction,
  predictWithCellGemma,
  validateEndpointUrl,
} from '../src/services/cellGemmaService.js';
import {
  DEFAULT_CALIBRATION_PARAMS,
  runDeterministicBioSimulation,
} from '../src/simulation/bioSimCore.js';
import { auditCellGemmaGeneGrounding } from '../server/services/gemini.js';

test('CellGemma Service: validates endpoint URLs and clamps timeout safely', () => {
  assert.equal(validateEndpointUrl('http://localhost:8000/predict'), 'http://localhost:8000/predict');
  assert.equal(validateEndpointUrl('https://cellgemma.internal/predict'), 'https://cellgemma.internal/predict');
  assert.equal(validateEndpointUrl('javascript:alert(1)'), null);
  assert.equal(validateEndpointUrl('not-a-url'), null);

  assert.equal(clampCellGemmaTimeoutMs(undefined), DEFAULT_CELLGEMMA_TIMEOUT_MS);
  assert.equal(clampCellGemmaTimeoutMs(500), 3000);
  assert.equal(clampCellGemmaTimeoutMs(18000), 18000);
  assert.equal(clampCellGemmaTimeoutMs(999999), 60000);
});

test('CellGemma Service: normalizes remote HGNC predictions, caps top 30, and preserves device/cache telemetry', () => {
  const manyGenes = Array.from({ length: 42 }, (_, idx) => ({
    gene: `gene${idx}`,
    log_fold_change: Number(((idx + 1) * 0.1).toFixed(2)),
  }));
  manyGenes.push({ gene: ' gpnmb ', log_fold_change: 2.45 });
  manyGenes.push({ gene: 'GPNMB', log_fold_change: 1.1 }); // duplicate lower magnitude

  const normalized = normalizeRemotePrediction({
    model_version: 'google/cellgemma-e4b',
    raw_ranked_shifts: ['+gpnmb', '-bcl2', '+GPNMB'],
    decoded_expression: manyGenes,
    cached: true,
    device: 'mps',
  });

  assert.equal(normalized.decoded_expression.length, MAX_CELLGEMMA_GENES);
  assert.equal(normalized.decoded_expression[0].gene, 'GENE41');
  assert.ok(normalized.decoded_expression.some((d) => d.gene === 'GPNMB' && d.log_fold_change === 2.45));
  assert.deepEqual(normalized.raw_ranked_shifts, ['+GPNMB', '-BCL2']);
  assert.equal(normalized.cached, true);
  assert.equal(normalized.device, 'mps');
});

test('CellGemma Service: Preview Mode covers small_molecule, cytokine, and crispr payloads', async () => {
  const sm = await predictWithCellGemma(
    {
      cell_line: 'PC-9 (NSCLC · EGFR del19)',
      perturbation_type: 'small_molecule',
      perturbation_value: 'Silmitasertib',
      dose_or_context: '4.0 uM · continuous',
    },
    { endpointUrl: 'http://localhost:8000/predict', previewMode: true }
  );
  assert.equal(sm.mode, 'preview');
  assert.equal(sm.model_version, 'google/cellgemma-e4b');
  assert.ok(sm.raw_ranked_shifts.length >= 6);
  assert.ok(sm.decoded_expression.some((d) => d.gene === 'GPNMB' && d.log_fold_change > 0));
  assert.ok(sm.decoded_expression.some((d) => d.gene === 'PDL1' && d.log_fold_change < 0));
  assert.ok(sm.visualSignals.immuneVulnerabilityDrive > 0.5);

  const cyto = buildPreviewCellGemmaPrediction({
    cell_line: 'A549 (NSCLC · KRAS G12S)',
    perturbation_type: 'cytokine',
    perturbation_value: 'IFN-gamma',
  });
  assert.ok(cyto.decoded_expression.some((d) => d.gene === 'HLA-A' && d.log_fold_change > 1.0));

  const crispr = buildPreviewCellGemmaPrediction({
    cell_line: 'U87-MG (Glioblastoma)',
    perturbation_type: 'crispr',
    perturbation_value: 'CD274 (PDL1) KO',
  });
  assert.ok(crispr.decoded_expression.some((d) => d.gene === 'PDL1' && d.log_fold_change < -2.0));
});

test('CellGemma Visual Signals: distinguishes immune-sensitized weakening vs adaptive resistance and drives bioSimCore', () => {
  const sensitized = deriveVisualSignalsFromCellGemma({
    model_version: 'google/cellgemma-e4b',
    raw_ranked_shifts: ['+GPNMB', '+BAX', '+HLA-A', '-BCL2', '-PDL1'],
    decoded_expression: [
      { gene: 'GPNMB', log_fold_change: 2.3 },
      { gene: 'BAX', log_fold_change: 2.1 },
      { gene: 'HLA-A', log_fold_change: 2.2 },
      { gene: 'BCL2', log_fold_change: -1.9 },
      { gene: 'PDL1', log_fold_change: -1.8 },
    ],
  });
  assert.ok(sensitized.apoptosisDrive > 0.5);
  assert.ok(sensitized.immuneVulnerabilityDrive > 0.6);
  assert.ok(sensitized.immuneSurfaceMarkers.some((m) => m.gene === 'GPNMB' && m.direction === 'up'));
  assert.ok(sensitized.immuneSurfaceMarkers.some((m) => m.gene === 'PDL1' && m.direction === 'down'));

  const adapted = deriveVisualSignalsFromCellGemma({
    model_version: 'google/cellgemma-e4b',
    raw_ranked_shifts: ['+ABCB1', '+AXL', '+BCL2', '+VIM', '-BAX'],
    decoded_expression: [
      { gene: 'ABCB1', log_fold_change: 2.4 },
      { gene: 'AXL', log_fold_change: 2.1 },
      { gene: 'BCL2', log_fold_change: 1.9 },
      { gene: 'VIM', log_fold_change: 2.0 },
      { gene: 'BAX', log_fold_change: -1.5 },
    ],
  });
  assert.equal(adapted.dominantOutcome, 'adapted');
  assert.ok(adapted.adaptationResistanceDrive > sensitized.adaptationResistanceDrive);

  // Coupling into bioSimCore: sensitized CellGemma shifts reduce final tumor viability vs adapted shifts
  const baseCfg = {
    scenarioName: 'CellGemma Coupling Test',
    treatmentAgent: 'Silmitasertib',
    treatmentMechanism: 'targeted_kinase_inhibitor' as const,
    concentrationUM: 3.0,
    initialCancerCells: 24,
    initialHealthyCells: 10,
    resistanceFactor: 0.25,
    durationHours: 48,
    seed: 104729,
    calibration: DEFAULT_CALIBRATION_PARAMS,
  };
  const simSensitized = runDeterministicBioSimulation({ ...baseCfg, cellGemmaSignals: sensitized });
  const simAdapted = runDeterministicBioSimulation({ ...baseCfg, cellGemmaSignals: adapted });

  assert.ok(
    simSensitized.finalMetrics.cellViabilityPct < simAdapted.finalMetrics.cellViabilityPct,
    `Expected sensitized viability (${simSensitized.finalMetrics.cellViabilityPct}%) < adapted (${simAdapted.finalMetrics.cellViabilityPct}%)`
  );
  const sampleCancerCell = simSensitized.finalCells.find((c) => c.isCancer);
  assert.ok(sampleCancerCell && typeof sampleCancerCell.immuneSurfaceExpression === 'number');
  assert.ok((sampleCancerCell?.immuneSurfaceExpression ?? 0) > 0.2);
});

test('CellGemma Grounding Audit: verifies cited genes and strips off-list hallucinations', () => {
  const rawShifts = ['+GPNMB', '+BAX', '-BCL2', '-PDL1'];
  const decoded = [
    { gene: 'GPNMB', log_fold_change: 2.24 },
    { gene: 'BAX', log_fold_change: 1.72 },
    { gene: 'BCL2', log_fold_change: -1.68 },
    { gene: 'PDL1', log_fold_change: -1.44 },
  ];

  const { audited, groundingAudit } = auditCellGemmaGeneGrounding(
    {
      headline: 'Immune sensitization with mitochondrial priming',
      plain_english_summary: 'Summary grounded in CellGemma output.',
      triggered_pathways: [
        {
          pathway: 'Intrinsic Apoptosis',
          supporting_genes: ['+BAX', '-BCL2', '+FAKEGENE99'],
          explanation: 'Pro-apoptotic shift.',
        },
        {
          pathway: 'Immune Checkpoint Attenuation',
          supporting_genes: ['+GPNMB', '-CD274'], // CD274 is canonical alias of PDL1
          explanation: 'Enhanced CAR-T visibility.',
        },
      ],
      tumor_fate_assessment: {
        status: 'immunotherapy_sensitized',
        summary: 'Tumor cells weakened and primed for immune clearance.',
        immunotherapy_vulnerability: 'Elevated GPNMB and reduced PDL1/CD274.',
      },
      next_steps: {
        combination_suggestions: ['Anti-GPNMB CAR-T'],
        wet_lab_validations: ['Flow cytometry for GPNMB and PD-L1'],
      },
    },
    rawShifts,
    decoded
  );

  assert.equal(groundingAudit.strictlyGrounded, false);
  assert.deepEqual(groundingAudit.ungroundedGenesRemoved, ['+FAKEGENE99']);
  assert.deepEqual(audited.triggered_pathways[0].supporting_genes, ['+BAX', '-BCL2']);
  assert.deepEqual(audited.triggered_pathways[1].supporting_genes, ['+GPNMB', '-CD274']);
  assert.ok(groundingAudit.citedGenes.includes('CD274'));

  // Clean input passes strictlyGrounded === true
  const clean = auditCellGemmaGeneGrounding(audited, rawShifts, decoded);
  assert.equal(clean.groundingAudit.strictlyGrounded, true);
  assert.equal(clean.groundingAudit.ungroundedGenesRemoved.length, 0);
});

test('CellGemma Server Bridge & SQLite Persistence: scores perturbation, persists shifts/narration, and logs SHA-256 provenance', async () => {
  const { predictCellGemmaOnServer } = await import('../server/services/cellGemmaServerBridge.js');
  const { runAndPersistSimulation } = await import('../server/services/simulationEngine.js');
  const { db, initDatabase } = await import('../server/db.js');
  initDatabase();

  // Ensure a deterministic test user exists
  const testUserId = 'usr_cellgemma_persist_test';
  db.prepare(
    `INSERT OR IGNORE INTO users (id, org_id, email, password_hash, name, role, title, institution)
     VALUES (?, NULL, 'cg_persist_test@iraicorp.local', 'hash_unused', 'CG Test', 'researcher', 'Researcher', 'I.R.A.I. Corp')`
  ).run(testUserId);

  const cgRun = await predictCellGemmaOnServer(
    {
      cell_line: 'PC-9 (NSCLC · EGFR del19)',
      perturbation_type: 'small_molecule',
      perturbation_value: 'Silmitasertib',
      dose_or_context: '3.0 uM · continuous',
    },
    { previewMode: true }
  );

  assert.equal(cgRun.model_version, 'google/cellgemma-e4b');
  assert.ok(cgRun.raw_ranked_shifts.length >= 6);
  assert.ok(cgRun.visualSignals.immuneVulnerabilityDrive > 0.4);

  const persisted = runAndPersistSimulation({
    userId: testUserId,
    projectId: null,
    scenarioName: 'SQLite Persistence Verification Run',
    treatmentAgent: 'Silmitasertib',
    treatmentMechanism: 'targeted_kinase_inhibitor',
    concentrationUM: 3.0,
    initialCancerCells: 18,
    initialHealthyCells: 8,
    resistanceFactor: 0.25,
    durationHours: 24,
    seed: 104729,
    cellGemmaPayload: cgRun,
    cellGemmaInterpretation: {
      interpretation: {
        headline: 'Immune sensitization via GPNMB upregulation',
        plain_english_summary: 'Silmitasertib shifted GPNMB upward and reduced PDL1 in PC-9.',
        triggered_pathways: [],
        tumor_fate_assessment: {
          status: 'immunotherapy_sensitized',
          summary: 'Sensitized.',
          immunotherapy_vulnerability: 'GPNMB+ / PDL1-',
        },
        next_steps: { combination_suggestions: [], wet_lab_validations: [] },
      },
      modelUsed: 'gemini-4-hydrogen',
      tokensUsed: 120,
      latencyMs: 310,
      groundingAudit: {
        strictlyGrounded: true,
        citedGenes: ['GPNMB', 'PDL1'],
        allowedGenesCount: cgRun.decoded_expression.length,
        ungroundedGenesRemoved: [],
      },
    },
  });

  const savedRow = db
    .prepare('SELECT cellgemma_payload_json, cellgemma_interpretation_json FROM simulation_runs WHERE id = ?')
    .get(persisted.id) as { cellgemma_payload_json: string; cellgemma_interpretation_json: string } | undefined;

  assert.ok(savedRow && savedRow.cellgemma_payload_json, 'Expected persisted cellgemma_payload_json');
  assert.ok(savedRow && savedRow.cellgemma_interpretation_json, 'Expected persisted cellgemma_interpretation_json');

  const decodedPayload = JSON.parse(savedRow!.cellgemma_payload_json);
  assert.equal(decodedPayload.model_version, 'google/cellgemma-e4b');
  assert.deepEqual(decodedPayload.raw_ranked_shifts, cgRun.raw_ranked_shifts);

  const decodedInterp = JSON.parse(savedRow!.cellgemma_interpretation_json);
  assert.equal(decodedInterp.groundingAudit.strictlyGrounded, true);

  const provRow = db
    .prepare("SELECT engine_name, dataset_sha256 FROM analysis_provenance WHERE engine_name = 'CellGemma + BioSim3D' ORDER BY executed_at DESC LIMIT 1")
    .get() as { engine_name: string; dataset_sha256: string } | undefined;
  assert.ok(provRow && provRow.dataset_sha256.length === 64, 'Expected 64-char SHA-256 provenance hash');

  // Cleanup test rows
  db.prepare('DELETE FROM simulation_runs WHERE id = ?').run(persisted.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
});


