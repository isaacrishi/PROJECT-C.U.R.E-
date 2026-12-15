import express, { type Request, type Response } from 'express';
import { canAccessRecord, hasProjectAccess, listAccessibleProjectIds, requireAuth } from '../auth.js';
import { db, writeAuditLog } from '../db.js';
import { checkLocalCellGemmaHealth } from '../intelligence/cellGemmaCore.js';
import {
  CellGemmaServiceError,
  formatBenchmarkCsvReport,
  formatBenchmarkMarkdownReport,
  getBenchmarkRunById,
  LINCS_DEPMAP_REFERENCE_COHORT,
  listBenchmarkRuns,
  LOCAL_CELLGEMMA_START_CMD,
  parseCustomBenchmarkCsv,
  persistBenchmarkRun,
  runCellGemmaPerturbationBenchmark,
  runDeterministicEnginesBenchmark,
  sha256String,
  type CellGemmaSuiteResult,
  type DeterministicSuiteResult,
} from '../validation/benchmarkHarness.js';

export const benchmarkRouter = express.Router();

// GET /api/benchmarks/datasets — Public metadata of built-in reference cohorts & live CellGemma readiness
benchmarkRouter.get('/benchmarks/datasets', async (_req: Request, res: Response) => {
  const cgHealth = await checkLocalCellGemmaHealth(undefined, 1800).catch(() => null);
  res.json({
    referenceCohort: {
      id: 'lincs_depmap_oncology_v1',
      name: 'LINCS L1000 / DepMap PRISM Oncology Perturbation Cohort',
      caseCount: LINCS_DEPMAP_REFERENCE_COHORT.length,
      sha256: sha256String(JSON.stringify(LINCS_DEPMAP_REFERENCE_COHORT)),
      cellLines: Array.from(new Set(LINCS_DEPMAP_REFERENCE_COHORT.map((c) => c.cellLine))),
      cases: LINCS_DEPMAP_REFERENCE_COHORT,
    },
    deterministicSuite: {
      id: 'cure_deterministic_engines_v2',
      name: 'C.U.R.E. Core Engines Calibration Suite (Engines A, B, C, E)',
      caseCount: 4,
    },
    cellGemmaReadiness: cgHealth
      ? {
          status: cgHealth.status,
          ready: cgHealth.ready,
          modelVersion: cgHealth.modelVersion,
          device: cgHealth.device,
          endpointOrigin: cgHealth.endpointOrigin,
          startCommand: LOCAL_CELLGEMMA_START_CMD,
        }
      : {
          status: 'offline',
          ready: false,
          modelVersion: null,
          device: null,
          endpointOrigin: 'http://127.0.0.1:8000',
          startCommand: LOCAL_CELLGEMMA_START_CMD,
        },
  });
});

// GET /api/benchmarks/runs — List persisted benchmark runs
benchmarkRouter.get('/benchmarks/runs', requireAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user!, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
  }
  const runs = listBenchmarkRuns(projectId, 30, {
    userId: req.user!.id,
    accessibleProjectIds: listAccessibleProjectIds(req.user),
    isAdmin: req.user!.role === 'administrator',
  });
  res.json({ runs });
});

// POST /api/benchmarks/run — Execute Deterministic Engines, Live CellGemma Perturbation, or Combined Benchmark
benchmarkRouter.post('/benchmarks/run', requireAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const modeRaw = String(body.mode || 'deterministic_engines').trim();
    const mode: 'deterministic_engines' | 'cellgemma_perturbation' | 'combined' =
      modeRaw === 'cellgemma_perturbation' || modeRaw === 'combined'
        ? modeRaw
        : 'deterministic_engines';

    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;
    if (projectId) {
      const access = hasProjectAccess(req.user!, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    }

    const customCsv = typeof body.customCsv === 'string' && body.customCsv.trim() ? body.customCsv : null;
    const customDatasetName =
      typeof body.datasetName === 'string' && body.datasetName.trim()
        ? body.datasetName.trim().slice(0, 120)
        : customCsv
        ? 'Investigator Custom CSV Perturbation Cohort'
        : 'LINCS-L1000 / DepMap-PRISM Oncology Reference Cohort (n=8)';
    const endpointUrl =
      typeof body.endpointUrl === 'string' && body.endpointUrl.trim() ? body.endpointUrl.trim() : undefined;
    const maxCases = Number.isFinite(Number(body.maxCases)) ? Number(body.maxCases) : undefined;

    let customCohort = undefined;
    if (customCsv) {
      customCohort = parseCustomBenchmarkCsv(customCsv);
    }

    const started = Date.now();
    let deterministic: DeterministicSuiteResult | null = null;
    let cellGemma: CellGemmaSuiteResult | null = null;

    if (mode === 'deterministic_engines' || mode === 'combined') {
      deterministic = runDeterministicEnginesBenchmark();
    }

    if (mode === 'cellgemma_perturbation' || mode === 'combined') {
      cellGemma = await runCellGemmaPerturbationBenchmark({
        cohort: customCohort,
        datasetName: customDatasetName,
        endpointUrl,
        maxCases,
      });
    }

    const totalMs = Math.max(1, Date.now() - started);
    const datasetName =
      mode === 'deterministic_engines'
        ? 'C.U.R.E. Core Engines Reference Suite (Engines A/B/C/E)'
        : cellGemma?.datasetName || customDatasetName;
    const datasetSha256 =
      cellGemma?.datasetSha256 || sha256String(JSON.stringify(deterministic?.cases || []));

    const summary: Record<string, unknown> = {
      ...(deterministic
        ? {
            deterministicPassRatePct: deterministic.passRatePct,
            deterministicPassed: deterministic.passedCount,
            deterministicTotal: deterministic.totalCount,
            engineAF1: deterministic.engineAF1,
            engineAIoU: deterministic.engineAIoU,
            engineCAucError: deterministic.engineCAucError,
            engineELipinskiAccuracyPct: deterministic.engineELipinskiAccuracyPct,
          }
        : {}),
      ...(cellGemma
        ? {
            cellGemmaCases: cellGemma.totalCases,
            meanDirectionalConcordancePct: cellGemma.meanDirectionalConcordancePct,
            meanTopKRecallPct: cellGemma.meanTopKRecallPct,
            meanJaccardOverlap: cellGemma.meanJaccardOverlap,
            meanSpearmanRho: cellGemma.meanSpearmanRho,
            sensitivityAuroc: cellGemma.sensitivityAuroc,
            meanInferenceMs: cellGemma.meanInferenceMs,
          }
        : {}),
    };

    const casesPayload =
      mode === 'deterministic_engines'
        ? deterministic?.cases || []
        : mode === 'cellgemma_perturbation'
        ? cellGemma?.cases || []
        : [...(deterministic?.cases || []), ...(cellGemma?.cases || [])];

    const tempRunId = `bench_preview`;
    const markdownDraft = formatBenchmarkMarkdownReport({
      runId: tempRunId,
      mode,
      deterministic,
      cellGemma,
    });

    const saved = persistBenchmarkRun({
      projectId,
      userId: req.user!.id,
      suiteName:
        mode === 'deterministic_engines'
          ? 'Deterministic Core Engines Suite'
          : mode === 'cellgemma_perturbation'
          ? 'Live Local CellGemma Perturbation Suite'
          : 'Combined Engines + Live CellGemma Suite',
      mode,
      datasetName,
      datasetSha256,
      cellgemmaModel: cellGemma?.modelVersion || '',
      cellgemmaEndpoint: cellGemma?.endpointUrl || '',
      summary,
      cases: casesPayload,
      markdownReport: markdownDraft,
      executionMs: totalMs,
    });

    // Replace temp runId in saved markdown report and persist to SQLite for crisp publication export
    const finalMarkdown = formatBenchmarkMarkdownReport({
      runId: saved.id,
      mode,
      deterministic,
      cellGemma,
      createdAt: saved.created_at,
    });
    saved.markdown_report = finalMarkdown;
    db.prepare('UPDATE benchmark_runs SET markdown_report = ? WHERE id = ?').run(finalMarkdown, saved.id);

    writeAuditLog({
      userId: req.user!.id,
      projectId,
      action: 'benchmark_run_executed',
      entityType: 'benchmark_run',
      entityId: saved.id,
      details: { mode, datasetName, summary },
    });

    res.status(201).json({
      run: saved,
      deterministic,
      cellGemma,
    });
  } catch (err) {
    if (err instanceof CellGemmaServiceError) {
      return res.status(err.httpStatus).json({
        error: err.message,
        code: err.code,
        endpointUrl: err.endpointUrl,
        remediation: err.remediation,
        mockFallbackDisabled: true,
      });
    }
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Benchmark execution failed.',
    });
  }
});

// GET /api/benchmarks/runs/:id/export?format=markdown|json|csv
benchmarkRouter.get('/benchmarks/runs/:id/export', requireAuth, (req: Request, res: Response) => {
  const run = getBenchmarkRunById(String(req.params.id || ''));
  if (!run) return res.status(404).json({ error: 'Benchmark run not found.' });
  const access = canAccessRecord(req.user, run, 'read_only');
  if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });

  const fmt = String(req.query.format || 'markdown').toLowerCase();
  const safeId = run.id.replace(/[^a-zA-Z0-9_-]/g, '');

  if (fmt === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cure-benchmark-${safeId}.json"`);
    return res.send(JSON.stringify(run, null, 2));
  }
  if (fmt === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cure-benchmark-${safeId}.csv"`);
    return res.send(formatBenchmarkCsvReport(run));
  }

  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="cure-benchmark-${safeId}.md"`);
  return res.send(run.markdown_report);
});
