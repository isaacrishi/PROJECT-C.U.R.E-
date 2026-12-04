import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { initDatabase, db, newId } from '../server/db.js';
import {
  CellGemmaServiceError,
  checkLocalCellGemmaHealth,
  invokeAuthoritativeCellGemma,
  isAuthenticCellGemmaHealthPayload,
} from '../server/intelligence/cellGemmaCore.js';
import {
  interpretCellGemmaWithLocalPathologyEngine,
  runPathologyReasoningEngine,
} from '../server/intelligence/pathologyReasoningEngine.js';
import { executeCellGemmaPathologyPipeline } from '../server/intelligence/cureCoreOrchestrator.js';

initDatabase();

function startTestHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void
): Promise<{ server: http.Server; origin: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => handler(req, res, body));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('CellGemma Connection Monitor: rejects unrelated /health service and reports wrong_service cleanly', async () => {
  const { server, origin } = await startTestHttpServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy', timestamp: new Date().toISOString() }));
      return;
    }
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
  });

  try {
    assert.equal(isAuthenticCellGemmaHealthPayload({ status: 'healthy' }), false);
    const monitor = await checkLocalCellGemmaHealth(origin, 2000);
    assert.equal(monitor.status, 'wrong_service');
    assert.equal(monitor.ready, false);
    assert.equal(monitor.localFirstEnforced, true);
    assert.equal(monitor.cloudAutoFallbackDisabled, true);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('CellGemma Core: strictly refuses offline endpoint and dry-run mode (zero mock fallback)', async () => {
  // 1. Offline port -> must throw CELLGEMMA_OFFLINE, never return mock results
  await assert.rejects(
    () =>
      invokeAuthoritativeCellGemma({
        operation: 'pathology_interpretation',
        cellLine: 'PC-9',
        endpointUrl: 'http://127.0.0.1:59999',
        timeoutMs: 1500,
      }),
    (err: unknown) => {
      assert.ok(err instanceof CellGemmaServiceError);
      assert.equal(err.code, 'CELLGEMMA_OFFLINE');
      return true;
    }
  );

  // 2. Dry-run endpoint -> must throw CELLGEMMA_DRY_RUN_REJECTED
  const { server, origin } = await startTestHttpServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        model_version: 'google/cellgemma-e4b (dry-run)',
        device: 'dry_run',
        raw_ranked_shifts: ['+BAX', '-BCL2'],
        decoded_expression: [
          { gene: 'BAX', log_fold_change: 1.8 },
          { gene: 'BCL2', log_fold_change: -1.5 },
        ],
      })
    );
  });

  try {
    await assert.rejects(
      () =>
        invokeAuthoritativeCellGemma({
          operation: 'morphology_analysis',
          cellLine: 'PC-9',
          endpointUrl: origin,
        }),
      (err: unknown) => {
        assert.ok(err instanceof CellGemmaServiceError);
        assert.equal(err.code, 'CELLGEMMA_DRY_RUN_REJECTED');
        return true;
      }
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Full 4-Stage C.U.R.E. -> CellGemma -> Pathology Reasoning -> Research Intelligence pipeline (zero GEMINI_API_KEY)', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  // Spin up an authentic local HTTP server adhering to scripts/cellgemma_server.py contract
  const { server, origin } = await startTestHttpServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          service: 'PROJECT C.U.R.E. CellGemma Inference Server',
          status: 'ok',
          ready: true,
          model_version: 'google/cellgemma-e4b',
          capabilities: ['predict', 'analyze_cellular', 'cell_sentence_inference'],
          device: 'mps',
          dtype: 'bfloat16',
          cell_lines_loaded: ['PC-9', 'A549', 'U87-MG'],
        })
      );
      return;
    }

    if (req.url === '/analyze-cellular' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model_version: 'google/cellgemma-e4b',
          operation: 'pathology_interpretation',
          device: 'mps',
          cached: false,
          inference_ms: 42,
          cell_line_profile: 'PC-9',
          raw_ranked_shifts: ['+HLA-A', '+B2M', '+BAX', '+CASP3', '-BCL2', '-PDL1', '-MKI67'],
          decoded_expression: [
            { gene: 'HLA-A', log_fold_change: 2.34 },
            { gene: 'B2M', log_fold_change: 2.08 },
            { gene: 'BAX', log_fold_change: 1.92 },
            { gene: 'CASP3', log_fold_change: 1.74 },
            { gene: 'BCL2', log_fold_change: -1.85 },
            { gene: 'PDL1', log_fold_change: -1.62 },
            { gene: 'MKI67', log_fold_change: -1.55 },
          ],
          cellular_classification: 'CellGemma PC-9 pro-apoptotic and MHC-I immune-primed state',
          morphology_patterns: ['Elevated MHC-I antigen presentation module (HLA-A, B2M)'],
          cell_level_reasoning:
            'Local google/cellgemma-e4b decoded apoptotic priming (+BAX, +CASP3, -BCL2) with immune visibility (+HLA-A, +B2M, -PDL1).',
          raw_model_output: '+HLA-A +B2M +BAX +CASP3 -BCL2 -PDL1 -MKI67',
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  const testUserId = newId('usr');
  const testEmail = `cellgemma-arch-${Date.now()}@cure.local`;
  let savedReportId: string | null = null;

  try {
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, ?, ?, ?)`
    ).run(testUserId, testEmail, 'Pathology Architect Test', 'hash', 'researcher');

    const monitor = await checkLocalCellGemmaHealth(origin, 2000);
    assert.equal(monitor.status, 'connected');
    assert.equal(monitor.ready, true);
    assert.equal(monitor.modelVersion, 'google/cellgemma-e4b');
    assert.equal(monitor.device, 'mps');

    const pipelineResult = await executeCellGemmaPathologyPipeline({
      userId: testUserId,
      projectId: null,
      operation: 'pathology_interpretation',
      cellLine: 'PC-9 (NSCLC · EGFR del19)',
      tissueOrigin: 'Lung adenocarcinoma',
      stainType: 'H&E',
      magnification: '40x',
      perturbationContext: 'Osimertinib 3.2 uM',
      researchQuestion: 'Evaluate apoptotic priming and MHC-I immune visibility',
      roiAnnotations: ['Dense atypical epithelial nest with lymphocytic border'],
      morphometry: {
        cellCount: 64,
        cellDensityPerMm2: 1480,
        meanAreaUm2: 46.2,
        meanCircularity: 0.78,
        pleomorphismAreaCvPct: 28.4,
        nuclearAreaFractionPct: 31.5,
        hematoxylinIndex: 0.165,
        eosinIndex: 0.142,
      },
      endpointUrl: origin,
    });

    savedReportId = pipelineResult.savedReportId;
    assert.equal(pipelineResult.pipelineStages.length, 4);
    assert.deepEqual(
      pipelineResult.pipelineStages.map((s) => s.stage),
      [
        'CURE_CORE',
        'CELLGEMMA_INTEGRATION_LAYER',
        'PATHOLOGY_REASONING_ENGINE',
        'RESEARCH_INTELLIGENCE',
      ]
    );

    const { report, researchIntelligence } = pipelineResult;
    assert.equal(report.authoritativeModel.verifiedRealInference, true);
    assert.equal(report.authoritativeModel.endpointUsed, '/analyze-cellular');
    assert.equal(report.morphologyAssessment.hasMorphometryData, true);
    assert.ok(report.pathwayFindings.length >= 3);
    assert.equal(report.groundingAudit.strictlyGrounded, true);
    assert.equal(report.groundingAudit.ungroundedGenesRemoved.length, 0);
    assert.equal(report.groundingAudit.sha256Provenance.length, 64);
    assert.equal(researchIntelligence.secondaryLlmUsed, false);
    assert.equal(researchIntelligence.cloudRequestsMade, false);
    assert.ok(researchIntelligence.candidateHypotheses.length >= 1);

    // Confirm SQLite persistence in pathology_reasoning_reports
    const persisted = db
      .prepare('SELECT id, model_version, device, sha256_provenance FROM pathology_reasoning_reports WHERE id = ?')
      .get(savedReportId) as { id: string; model_version: string; device: string; sha256_provenance: string } | undefined;
    assert.ok(persisted);
    assert.equal(persisted.model_version, 'google/cellgemma-e4b');
    assert.equal(persisted.device, 'mps');
    assert.equal(persisted.sha256_provenance, report.groundingAudit.sha256Provenance);

    // Confirm local zero-key interpretation helper works with zero GEMINI_API_KEY
    const localInterp = interpretCellGemmaWithLocalPathologyEngine({
      cell_line: 'PC-9',
      perturbation_type: 'small_molecule',
      perturbation_value: 'Osimertinib',
      model_version: 'google/cellgemma-e4b',
      raw_ranked_shifts: report.cellGemmaEvidence.raw_ranked_shifts,
      decoded_expression: report.cellGemmaEvidence.decoded_expression,
    });
    assert.equal(localInterp.tokensUsed, 0);
    assert.equal(localInterp.groundingAudit.strictlyGrounded, true);
    assert.ok(localInterp.interpretation.triggered_pathways.length >= 2);
  } finally {
    if (savedReportId) {
      db.prepare('DELETE FROM pathology_reasoning_reports WHERE id = ?').run(savedReportId);
    }
    db.prepare('DELETE FROM analysis_provenance WHERE user_id = ?').run(testUserId);
    db.prepare('DELETE FROM audit_logs WHERE user_id = ?').run(testUserId);
    db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
    await new Promise<void>((r) => server.close(() => r()));
    if (prevGeminiKey !== undefined) {
      process.env.GEMINI_API_KEY = prevGeminiKey;
    }
  }
});

test('Pathology Reasoning Engine: explicitly reports missing morphometry without fabricating slide metrics', () => {
  const report = runPathologyReasoningEngine({
    cellGemmaOutput: {
      verifiedRealInference: true,
      authoritativeEngine: 'CELLGEMMA_LOCAL',
      modelVersion: 'google/cellgemma-e4b',
      operation: 'biological_reasoning',
      endpointUrl: 'http://127.0.0.1:8000/analyze-cellular',
      endpointUsed: '/analyze-cellular',
      device: 'cuda',
      cached: false,
      inferenceMs: 55,
      latencyMs: 60,
      raw_ranked_shifts: ['+ABCB1', '+VIM', '+AXL', '-BAX'],
      decoded_expression: [
        { gene: 'ABCB1', log_fold_change: 2.15 },
        { gene: 'VIM', log_fold_change: 1.94 },
        { gene: 'AXL', log_fold_change: 1.72 },
        { gene: 'BAX', log_fold_change: -1.18 },
      ],
      cellular_classification: 'Adaptive resistance / EMT state',
      morphology_patterns: ['Elevated efflux/EMT transcripts: ABCB1, VIM, AXL'],
      cell_level_reasoning: 'Local CellGemma predicted efflux and mesenchymal resistance markers.',
      raw_model_output: '+ABCB1 +VIM +AXL -BAX',
      visualSignals: {
        apoptosisDrive: 0.08,
        cellStressDrive: 0.14,
        immuneVulnerabilityDrive: 0.05,
        adaptationResistanceDrive: 0.84,
        immuneSurfaceMarkers: [],
        dominantOutcome: 'adapted',
        calibrationModifiers: {
          dnaDamageMultiplier: 0.72,
          apoptosisThresholdShift: 0.12,
          immuneClearanceMultiplier: 0.74,
          repairMultiplier: 1.42,
        },
      },
      timestamp: new Date().toISOString(),
    },
    specimenContext: {
      cellLine: 'MDA-MB-231 (TNBC)',
      tissueOrigin: 'Triple-negative breast carcinoma',
    },
  });

  assert.equal(report.morphologyAssessment.hasMorphometryData, false);
  assert.equal(report.morphologyAssessment.concordanceStatus, 'transcriptome_only');
  assert.equal(report.executiveFindings.dominantPhenotype, 'adapted');
  assert.equal(report.groundingAudit.strictlyGrounded, true);
  assert.ok(
    report.limitationsAndUncertainties.some((l) => /No quantitative histopathology slide segmentation/i.test(l))
  );
});
