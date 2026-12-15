import express, { type Request, type Response } from 'express';
import { canAccessRecord, hasProjectAccess, listAccessibleProjectIds, requireAuth } from '../auth.js';
import { db, newId, writeAuditLog } from '../db.js';
import {
  buildAndExportBenchlingProtocol,
  createElectronicSignature,
  listElectronicSignatures,
  pullSlidesFromRepository,
  registerLimsConnection,
  verifyElectronicSignature,
} from '../services/limsAndSignoffService.js';

export const limsSignoffRouter = express.Router();

// --- 21 CFR Part 11 Cryptographic E-Sign-Off ---

limsSignoffRouter.get('/signoff', requireAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
  const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim() : undefined;
  const entityId = typeof req.query.entityId === 'string' ? req.query.entityId.trim() : undefined;

  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Access denied to project signatures.' });
    }
  }

  const signatures = listElectronicSignatures({
    projectId,
    entityType,
    entityId,
    signerUserId: req.user!.id,
    accessibleProjectIds: listAccessibleProjectIds(req.user),
    isAdmin: req.user!.role === 'administrator',
  });
  res.json({ signatures });
});

limsSignoffRouter.post('/signoff', requireAuth, (req: Request, res: Response) => {
  const { projectId, entityType, entityId, entityTitle, meaning, comment, password, payloadSnapshot } = req.body ?? {};
  if (typeof entityType !== 'string' || !entityType.trim() || typeof entityId !== 'string' || !entityId.trim()) {
    return res.status(400).json({ error: 'entityType and entityId are required for electronic sign-off.' });
  }
  if (projectId) {
    const access = hasProjectAccess(req.user, String(projectId), 'reviewer');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Reviewer or PI role required to sign off project records.' });
    }
  }

  try {
    const record = createElectronicSignature({
      projectId: projectId || null,
      entityType: entityType.trim(),
      entityId: entityId.trim(),
      entityTitle: String(entityTitle || `${entityType}:${entityId}`).trim(),
      signerUserId: req.user!.id,
      password: String(password || ''),
      meaning: String(meaning || 'Reviewed'),
      comment: typeof comment === 'string' ? comment : '',
      payloadSnapshot: payloadSnapshot ?? { entityType, entityId, entityTitle },
    });

    writeAuditLog({
      userId: req.user!.id,
      action: 'ELECTRONIC_SIGNATURE_RECORDED',
      entityType: record.entity_type,
      entityId: record.entity_id,
      details: {
        signatureId: record.id,
        meaning: record.meaning,
        payloadSha256: record.payload_sha256,
      },
      ipAddress: req.ip,
    });

    res.status(201).json({ signature: record });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Electronic signature failed.';
    res.status(msg.includes('Password') ? 401 : 400).json({ error: msg });
  }
});

limsSignoffRouter.get('/signoff/:id/verify', requireAuth, (req: Request, res: Response) => {
  const verification = verifyElectronicSignature(req.params.id);
  if (!verification.record) {
    return res.status(404).json({ error: 'Electronic signature record not found.' });
  }
  const access = canAccessRecord(
    req.user,
    {
      project_id: verification.record.project_id,
      user_id: verification.record.signer_user_id,
    },
    'read_only'
  );
  if (!access.allowed) {
    return res.status(403).json({ error: access.reason || 'Access denied to this electronic signature.' });
  }
  res.json(verification);
});

// --- Wet-Lab LIMS / OMERO / DICOMweb / Benchling ELN ---

limsSignoffRouter.get('/lims/connections', requireAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
  const benchlingConfigured = Boolean(process.env.BENCHLING_TENANT_URL && process.env.BENCHLING_API_KEY);

  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Access denied to project LIMS connections.' });
    }
    const rows = db
      .prepare('SELECT * FROM lims_connections WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId);
    return res.json({ connections: rows, benchlingConfigured });
  }

  const rows = db
    .prepare('SELECT * FROM lims_connections WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id);
  res.json({ connections: rows, benchlingConfigured });
});

limsSignoffRouter.post('/lims/connections', requireAuth, (req: Request, res: Response) => {
  const { projectId, provider, label, baseUrl } = req.body ?? {};
  if (typeof label !== 'string' || !label.trim() || typeof baseUrl !== 'string' || !baseUrl.trim()) {
    return res.status(400).json({ error: 'Connection label and baseUrl are required.' });
  }
  if (projectId) {
    const access = hasProjectAccess(req.user, String(projectId), 'researcher');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Insufficient project permissions.' });
    }
  }
  try {
    const conn = registerLimsConnection({
      projectId: projectId || null,
      userId: req.user!.id,
      provider: String(provider || 'omero'),
      label,
      baseUrl,
    });
    res.status(201).json({ connection: conn });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save LIMS connection.' });
  }
});

limsSignoffRouter.post('/lims/pull-slides', requireAuth, async (req: Request, res: Response) => {
  const { provider, baseUrl, limit, registerToProjectId } = req.body ?? {};
  if (provider !== 'omero' && provider !== 'dicomweb') {
    return res.status(400).json({ error: 'Slide repository provider must be "omero" or "dicomweb".' });
  }
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    return res.status(400).json({ error: 'Repository baseUrl is required.' });
  }
  if (registerToProjectId) {
    const access = hasProjectAccess(req.user, String(registerToProjectId), 'researcher');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Insufficient project permissions.' });
    }
  }

  try {
    const result = await pullSlidesFromRepository({
      provider,
      baseUrl,
      limit: Number(limit) || 10,
    });

    writeAuditLog({
      userId: req.user!.id,
      action: 'LIMS_WSI_REPOSITORY_QUERIED',
      entityType: 'lims_repository',
      entityId: provider,
      details: { endpoint: result.endpointQueried, slidesFound: result.slides.length },
      ipAddress: req.ip,
    });

    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to query OMERO / DICOMweb repository.',
    });
  }
});

limsSignoffRouter.post('/lims/export-benchling', requireAuth, async (req: Request, res: Response) => {
  const { title, objective, cellModel, perturbation, reagents, steps, pushToBenchling } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Protocol title is required for Benchling/ELN export.' });
  }

  try {
    const bundle = await buildAndExportBenchlingProtocol({
      title: title.trim().slice(0, 140),
      objective: String(objective || 'Validate CellGemma-prioritized therapeutic perturbation in vitro.').slice(0, 1200),
      cellModel: String(cellModel || 'PC-9 (EGFR del19 NSCLC)').slice(0, 120),
      perturbation: String(perturbation || 'Osimertinib 1.0 µM').slice(0, 160),
      reagents: Array.isArray(reagents) ? reagents.slice(0, 20).map((r) => String(r).slice(0, 120)) : [],
      steps: Array.isArray(steps) ? steps.slice(0, 25).map((s) => String(s).slice(0, 240)) : [],
      pushToBenchling: Boolean(pushToBenchling),
    });

    writeAuditLog({
      userId: req.user!.id,
      action: 'BENCHLING_ELN_PROTOCOL_EXPORTED',
      entityType: 'eln_protocol',
      entityId: newId('eln'),
      details: {
        sha256: bundle.protocolSha256,
        phiFindingsScrubbed: bundle.phiRedaction.findingsScrubbed,
        pushed: bundle.pushResult.pushed,
      },
      ipAddress: req.ip,
    });

    res.json(bundle);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Benchling/ELN protocol export failed.',
    });
  }
});
