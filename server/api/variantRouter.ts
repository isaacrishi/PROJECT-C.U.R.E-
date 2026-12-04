import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { hasProjectAccess, optionalAuth, requireAuth } from '../auth.js';
import { db, newId, writeAuditLog } from '../db.js';
import {
  SAMPLE_NSCLC_VCF,
  annotateSomaticVariants,
} from '../services/variantActionabilityService.js';

export const variantRouter = express.Router();

variantRouter.get('/variants/sample-vcf', (_req: Request, res: Response) => {
  res.json({
    filename: 'nsclc_acquired_resistance_reference.vcf',
    cancerType: 'Non-Small Cell Lung Cancer',
    vcfContent: SAMPLE_NSCLC_VCF,
  });
});

variantRouter.get('/variants/analyses', optionalAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Access denied to project.' });
    }
    const rows = db
      .prepare(
        `SELECT id, project_id, sample_name, variant_count, actionable_count, sha256_checksum, result_json, created_at
         FROM variant_analyses WHERE project_id = ? ORDER BY created_at DESC LIMIT 20`
      )
      .all(projectId) as any[];
    return res.json({
      analyses: rows.map((r) => {
        const parsed = JSON.parse(r.result_json || '{}');
        return {
          id: r.id,
          project_id: r.project_id,
          name: r.sample_name,
          total_variants: r.variant_count,
          actionable_count: r.actionable_count,
          matched_trials_count: parsed.matchedTrialCount ?? 0,
          sha256_checksum: r.sha256_checksum,
          created_at: r.created_at,
          summary: parsed,
        };
      }),
    });
  }

  if (!req.user) return res.json({ analyses: [] });
  const rows = db
    .prepare(
      `SELECT id, project_id, sample_name, variant_count, actionable_count, sha256_checksum, result_json, created_at
       FROM variant_analyses WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`
    )
    .all(req.user.id) as any[];
  res.json({
    analyses: rows.map((r) => {
      const parsed = JSON.parse(r.result_json || '{}');
      return {
        id: r.id,
        project_id: r.project_id,
        name: r.sample_name,
        total_variants: r.variant_count,
        actionable_count: r.actionable_count,
        matched_trials_count: parsed.matchedTrialCount ?? 0,
        sha256_checksum: r.sha256_checksum,
        created_at: r.created_at,
        summary: parsed,
      };
    }),
  });
});

variantRouter.post('/variants/annotate', requireAuth, async (req: Request, res: Response) => {
  const { projectId, name, content, cancerType, queryLiveDatabases, saveRecord } = req.body ?? {};
  if (typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'VCF content or HGVS variant list is required.' });
  }
  if (content.length > 2_000_000) {
    return res.status(413).json({ error: 'VCF payload exceeds 2 MB limit.' });
  }
  if (projectId) {
    const access = hasProjectAccess(req.user, String(projectId), 'researcher');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Insufficient project permissions.' });
    }
  }

  try {
    const result = await annotateSomaticVariants({
      vcfOrVariantText: content,
      cancerType: typeof cancerType === 'string' ? cancerType.trim() : undefined,
      queryLiveDatabases: queryLiveDatabases !== false,
    });

    const id = newId('var');
    const checksum = crypto.createHash('sha256').update(content).digest('hex');

    if (saveRecord !== false) {
      db.prepare(
        `INSERT INTO variant_analyses
         (id, project_id, user_id, sample_name, variant_count, actionable_count, sha256_checksum, result_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        projectId || null,
        req.user!.id,
        String(name || 'Somatic Variant Panel').trim().slice(0, 120),
        result.totalVariantsParsed,
        result.actionableCount,
        checksum,
        JSON.stringify(result)
      );

      writeAuditLog({
        userId: req.user!.id,
        action: 'SOMATIC_VARIANT_ACTIONABILITY_ANALYZED',
        entityType: 'variant_analysis',
        entityId: id,
        details: {
          totalVariants: result.totalVariantsParsed,
          actionableCount: result.actionableCount,
          matchedTrialCount: result.matchedTrialCount,
        },
        ipAddress: req.ip,
      });
    }

    res.status(201).json({ id, sha256: checksum, analysis: result });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Somatic variant annotation failed.',
    });
  }
});
