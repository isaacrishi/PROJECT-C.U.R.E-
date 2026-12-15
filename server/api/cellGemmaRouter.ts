import { Router } from 'express';
import { db, writeAuditLog } from '../db.js';
import { canAccessRecord, hasProjectAccess, optionalAuth, requireAuth } from '../auth.js';
import {
  CellGemmaServiceError,
  checkLocalCellGemmaHealth,
  type CellularOperationType,
} from '../intelligence/cellGemmaCore.js';
import { executeCellGemmaPathologyPipeline } from '../intelligence/cureCoreOrchestrator.js';

export const cellGemmaRouter = Router();

const VALID_OPERATIONS = new Set<CellularOperationType>([
  'cell_image_interpretation',
  'morphology_analysis',
  'classification',
  'pattern_recognition',
  'biological_reasoning',
  'pathology_interpretation',
]);

function parseOperation(raw: unknown): CellularOperationType {
  if (typeof raw === 'string' && VALID_OPERATIONS.has(raw as CellularOperationType)) {
    return raw as CellularOperationType;
  }
  return 'pathology_interpretation';
}

/**
 * GET /api/cellgemma/status
 * Real-time local CellGemma connection monitor & architectural health check.
 */
cellGemmaRouter.get('/cellgemma/status', optionalAuth, async (req, res) => {
  const endpointOverride =
    typeof req.query.endpointUrl === 'string' && req.query.endpointUrl.trim()
      ? req.query.endpointUrl.trim()
      : undefined;
  const monitor = await checkLocalCellGemmaHealth(endpointOverride);
  res.json({
    architecture: {
      centralAuthoritativeModel: 'google/cellgemma-e4b',
      pipeline: [
        'C.U.R.E. Core',
        'CellGemma Integration Layer (Local-First)',
        'Pathology Reasoning Engine (Grounded, Non-Fabricating)',
        'Research Intelligence & Structured Reports',
      ],
      localFirstEnforced: true,
      geminiApiKeyRequired: false,
      automaticCloudRequests: false,
      secondaryLlmRole: 'Optional supporting text/literature assistance only — never replaces CellGemma',
    },
    monitor,
  });
});

/**
 * POST /api/cellgemma/pathology/analyze
 * POST /api/cellgemma/cellular/reason
 * Runs the authoritative 4-stage C.U.R.E. Core -> Local CellGemma -> Pathology Reasoning -> Research Intelligence pipeline.
 * Strictly requires live local CellGemma inference (never fabricates mock results or substitutes a general LLM).
 */
async function handlePathologyOrCellularAnalysis(req: any, res: any) {
  try {
    const body = req.body ?? {};
    const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;
    if (projectId) {
      const access = hasProjectAccess(req.user, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason });
    }

    const operation = parseOperation(body.operation);
    const imageId = typeof body.imageId === 'string' && body.imageId.trim() ? body.imageId.trim() : null;
    if (imageId) {
      const imgRow = db
        .prepare('SELECT id, project_id, user_id FROM pathology_images WHERE id = ?')
        .get(imageId) as { id: string; project_id: string | null; user_id: string } | undefined;
      if (!imgRow) {
        return res.status(404).json({ error: 'Referenced pathology slide not found.' });
      }
      const imgAccess = canAccessRecord(req.user, imgRow, 'researcher');
      if (!imgAccess.allowed) {
        return res.status(403).json({ error: imgAccess.reason || 'Access denied to referenced pathology slide.' });
      }
    }
    const cellLine = typeof body.cellLine === 'string' ? body.cellLine.trim() : undefined;
    const tissueOrigin = typeof body.tissueOrigin === 'string' ? body.tissueOrigin.trim() : undefined;
    const stainType = typeof body.stainType === 'string' ? body.stainType.trim() : undefined;
    const magnification = typeof body.magnification === 'string' ? body.magnification.trim() : undefined;
    const perturbationContext =
      typeof body.perturbationContext === 'string' ? body.perturbationContext.trim() : undefined;
    const researchQuestion =
      typeof body.researchQuestion === 'string' ? body.researchQuestion.trim() : undefined;
    const endpointUrl =
      typeof body.endpointUrl === 'string' && body.endpointUrl.trim() ? body.endpointUrl.trim() : undefined;
    const timeoutMs =
      typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs) ? body.timeoutMs : undefined;

    const roiAnnotations = Array.isArray(body.roiAnnotations)
      ? body.roiAnnotations.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 12)
      : undefined;

    const morphometry =
      body.morphometry && typeof body.morphometry === 'object' ? body.morphometry : undefined;

    const result = await executeCellGemmaPathologyPipeline({
      userId: req.user!.id,
      projectId,
      imageId,
      operation,
      cellLine,
      tissueOrigin,
      stainType,
      magnification,
      perturbationType:
        body.perturbationType === 'cytokine' || body.perturbationType === 'crispr'
          ? body.perturbationType
          : 'small_molecule',
      perturbationContext,
      researchQuestion,
      roiAnnotations,
      morphometry,
      endpointUrl,
      timeoutMs,
      ipAddress: req.ip,
    });

    return res.status(201).json(result);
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
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'CellGemma pathology reasoning pipeline failed.',
    });
  }
}

cellGemmaRouter.post('/cellgemma/pathology/analyze', requireAuth, handlePathologyOrCellularAnalysis);
cellGemmaRouter.post('/cellgemma/cellular/reason', requireAuth, handlePathologyOrCellularAnalysis);

/**
 * GET /api/cellgemma/pathology/reports
 * Lists persisted CellGemma pathology reasoning reports.
 */
cellGemmaRouter.get('/cellgemma/pathology/reports', requireAuth, (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId.trim() ? req.query.projectId.trim() : null;
  const imageId = typeof req.query.imageId === 'string' && req.query.imageId.trim() ? req.query.imageId.trim() : null;

  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }
  if (imageId) {
    const imgRow = db
      .prepare('SELECT id, project_id, user_id FROM pathology_images WHERE id = ?')
      .get(imageId) as { id: string; project_id: string | null; user_id: string } | undefined;
    if (!imgRow) return res.status(404).json({ error: 'Pathology slide not found.' });
    const imgAccess = canAccessRecord(req.user, imgRow, 'read_only');
    if (!imgAccess.allowed) return res.status(403).json({ error: imgAccess.reason || 'Access denied.' });
  }

  const rows = imageId
    ? db
        .prepare('SELECT * FROM pathology_reasoning_reports WHERE image_id = ? ORDER BY created_at DESC LIMIT 30')
        .all(imageId)
    : projectId
      ? db
          .prepare('SELECT * FROM pathology_reasoning_reports WHERE project_id = ? ORDER BY created_at DESC LIMIT 30')
          .all(projectId)
      : db
          .prepare('SELECT * FROM pathology_reasoning_reports WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
          .all(req.user!.id);

  res.json({
    reports: (rows as Array<Record<string, unknown>>).map((row) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(String(row.report_json || '{}'));
      } catch {
        parsed = {};
      }
      return {
        id: row.id,
        project_id: row.project_id,
        image_id: row.image_id,
        operation: row.operation,
        cell_line: row.cell_line,
        model_version: row.model_version,
        device: row.device,
        endpoint_url: row.endpoint_url,
        dominant_phenotype: row.dominant_phenotype,
        concordance_status: row.concordance_status,
        sha256_provenance: row.sha256_provenance,
        execution_ms: row.execution_ms,
        created_at: row.created_at,
        ...parsed,
      };
    }),
  });
});

cellGemmaRouter.get('/cellgemma/pathology/reports/:id', requireAuth, (req, res) => {
  const row = db
    .prepare('SELECT * FROM pathology_reasoning_reports WHERE id = ?')
    .get(String(req.params.id)) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: 'Pathology reasoning report not found.' });
  if (row.project_id) {
    const access = hasProjectAccess(req.user, String(row.project_id), 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  } else if (row.user_id !== req.user!.id && req.user!.role !== 'administrator') {
    return res.status(403).json({ error: 'Access denied to this pathology reasoning report.' });
  }
  const parsed = JSON.parse(String(row.report_json || '{}'));
  res.json({ id: row.id, created_at: row.created_at, ...parsed });
});

cellGemmaRouter.delete('/cellgemma/pathology/reports/:id', requireAuth, (req, res) => {
  const row = db
    .prepare('SELECT id, project_id, user_id FROM pathology_reasoning_reports WHERE id = ?')
    .get(String(req.params.id)) as { id: string; project_id: string | null; user_id: string } | undefined;
  if (!row) return res.status(404).json({ error: 'Pathology reasoning report not found.' });
  if (row.project_id) {
    const access = hasProjectAccess(req.user, row.project_id, 'researcher');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  } else if (row.user_id !== req.user!.id && req.user!.role !== 'administrator') {
    return res.status(403).json({ error: 'Only the owner or administrator may delete this report.' });
  }
  db.prepare('DELETE FROM pathology_reasoning_reports WHERE id = ?').run(row.id);
  writeAuditLog({
    userId: req.user!.id,
    projectId: row.project_id,
    action: 'cellgemma.pathology_report_deleted',
    entityType: 'pathology_reasoning_report',
    entityId: row.id,
    ipAddress: req.ip,
  });
  res.json({ deleted: true, id: row.id });
});
