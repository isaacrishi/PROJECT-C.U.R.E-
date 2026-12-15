import { Router } from 'express';
import { db, newId, writeAuditLog } from '../db.js';
import { requireAuth, optionalAuth, hasProjectAccess, listAccessibleProjectIds } from '../auth.js';
import {
  EVIDENCE_LEVEL_TAXONOMY,
  verifyScientificIdentifiers,
  auditScientificClaim,
  type EvidenceLevel,
} from '../validation/verificationEngine.js';
import {
  queryEnsemblGene,
  queryUniProtProtein,
  queryNcbiGene,
} from '../services/bioConnectors.js';

export const verificationRouter = Router();

verificationRouter.get('/verification/taxonomy', (_req, res) => {
  res.json({ levels: Object.values(EVIDENCE_LEVEL_TAXONOMY) });
});

verificationRouter.post('/verification/verify-identifiers', requireAuth, async (req, res) => {
  try {
    const { identifiers, offlineOnly } = req.body ?? {};
    const list: string[] = Array.isArray(identifiers)
      ? identifiers.map(String)
      : typeof identifiers === 'string'
        ? identifiers.split(/[\s,;]+/).filter(Boolean)
        : [];

    if (list.length === 0) {
      return res.status(400).json({ error: 'Provide at least one PMID, DOI, PMCID, or NCT identifier.' });
    }

    const results = await verifyScientificIdentifiers(list, { offlineOnly: Boolean(offlineOnly) });
    res.json({
      checkedAt: new Date().toISOString(),
      totalChecked: results.length,
      verifiedCount: results.filter((r) => r.exists === true).length,
      retractedCount: results.filter((r) => r.retracted).length,
      results,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Identifier verification failed.' });
  }
});

verificationRouter.post('/verification/audit-claim', requireAuth, async (req, res) => {
  try {
    const { projectId, claimText, auditTargetType, claimedEvidenceLevel, offlineOnly } = req.body ?? {};
    if (projectId) {
      const access = hasProjectAccess(req.user, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason });
    }
    if (typeof claimText !== 'string' || claimText.trim().length < 8) {
      return res.status(400).json({ error: 'Provide a scientific claim or hypothesis statement (>= 8 characters).' });
    }

    const validLevels: EvidenceLevel[] = ['LEVEL_1', 'LEVEL_2', 'LEVEL_3', 'LEVEL_4', 'LEVEL_5'];
    const level: EvidenceLevel | undefined = validLevels.includes(claimedEvidenceLevel)
      ? claimedEvidenceLevel
      : undefined;

    const audit = await auditScientificClaim({
      claimText: claimText.trim(),
      projectId: projectId || null,
      claimedEvidenceLevel: level,
      offlineOnly: Boolean(offlineOnly),
    });

    const id = newId('ver');
    db.prepare(
      `INSERT INTO verification_audits (
        id, project_id, user_id, audit_target_type, claim_text, assigned_evidence_level,
        verified_identifiers_json, unverified_identifiers_json, retraction_flags_json,
        outdated_flags_json, unsupported_statements_json, verification_status, provenance_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      projectId || null,
      req.user!.id,
      typeof auditTargetType === 'string' && auditTargetType.trim() ? auditTargetType.trim() : 'scientific_claim',
      audit.claimText,
      audit.assignedEvidenceLevel,
      JSON.stringify(audit.verifiedIdentifiers),
      JSON.stringify(audit.unverifiedIdentifiers),
      JSON.stringify(audit.retractionFlags),
      JSON.stringify(audit.outdatedFlags),
      JSON.stringify(audit.unsupportedStatements),
      audit.verificationStatus,
      JSON.stringify({
        deterministicNotes: audit.deterministicNotes,
        libraryMatches: audit.libraryMatches,
        auditedAt: audit.auditedAt,
      })
    );

    writeAuditLog({
      userId: req.user!.id,
      projectId: projectId || null,
      action: 'verification.claim_audited',
      entityType: 'verification_audit',
      entityId: id,
      details: {
        status: audit.verificationStatus,
        assignedEvidenceLevel: audit.assignedEvidenceLevel,
        verifiedIdentifiers: audit.verifiedIdentifiers.length,
        retractionFlags: audit.retractionFlags.length,
      },
      ipAddress: req.ip,
    });

    res.status(201).json({ id, audit: { ...audit, auditId: id } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Claim verification audit failed.' });
  }
});

verificationRouter.get('/verification/audits', requireAuth, (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }
  let rows: unknown[];
  if (projectId) {
    rows = db
      .prepare('SELECT * FROM verification_audits WHERE project_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(projectId);
  } else if (req.user!.role === 'administrator') {
    rows = db.prepare('SELECT * FROM verification_audits ORDER BY created_at DESC LIMIT 40').all();
  } else {
    const accessibleIds = listAccessibleProjectIds(req.user);
    if (accessibleIds.length > 0) {
      const ph = accessibleIds.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM verification_audits
           WHERE project_id IN (${ph}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT 40`
        )
        .all(...accessibleIds, req.user!.id);
    } else {
      rows = db
        .prepare('SELECT * FROM verification_audits WHERE project_id IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT 40')
        .all(req.user!.id);
    }
  }

  res.json({
    audits: (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      verifiedIdentifiers: JSON.parse(String(r.verified_identifiers_json || '[]')),
      unverifiedIdentifiers: JSON.parse(String(r.unverified_identifiers_json || '[]')),
      retractionFlags: JSON.parse(String(r.retraction_flags_json || '[]')),
      outdatedFlags: JSON.parse(String(r.outdated_flags_json || '[]')),
      unsupportedStatements: JSON.parse(String(r.unsupported_statements_json || '[]')),
      provenance: JSON.parse(String(r.provenance_json || '{}')),
    })),
  });
});

verificationRouter.get('/verification/provenance', requireAuth, (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }
  let rows: unknown[];
  if (projectId) {
    rows = db
      .prepare('SELECT * FROM analysis_provenance WHERE project_id = ? ORDER BY executed_at DESC LIMIT 60')
      .all(projectId);
  } else if (req.user!.role === 'administrator') {
    rows = db.prepare('SELECT * FROM analysis_provenance ORDER BY executed_at DESC LIMIT 60').all();
  } else {
    const accessibleIds = listAccessibleProjectIds(req.user);
    if (accessibleIds.length > 0) {
      const ph = accessibleIds.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM analysis_provenance
           WHERE project_id IN (${ph}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY executed_at DESC LIMIT 60`
        )
        .all(...accessibleIds, req.user!.id);
    } else {
      rows = db
        .prepare('SELECT * FROM analysis_provenance WHERE project_id IS NULL AND user_id = ? ORDER BY executed_at DESC LIMIT 60')
        .all(req.user!.id);
    }
  }

  res.json({
    provenance: (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      parameters: JSON.parse(String(r.parameters_json || '{}')),
      outputSummary: JSON.parse(String(r.output_summary_json || '{}')),
      references: JSON.parse(String(r.references_json || '[]')),
    })),
  });
});

// =========================================================================
// LIVE SCIENTIFIC DATABASE CONNECTORS: ENSEMBL, UNIPROT, NCBI GENE
// =========================================================================

verificationRouter.get('/connectors/ensembl', optionalAuth, async (req, res) => {
  const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
  const species = typeof req.query.species === 'string' ? req.query.species : 'homo_sapiens';
  if (!symbol.trim()) return res.status(400).json({ error: 'Query parameter "symbol" is required.' });
  const data = await queryEnsemblGene(symbol, species);
  res.json({ source: 'Ensembl REST API', evidenceLevel: 'LEVEL_1', ...data });
});

verificationRouter.get('/connectors/uniprot', optionalAuth, async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  if (!query.trim()) return res.status(400).json({ error: 'Query parameter "q" is required.' });
  const data = await queryUniProtProtein(query);
  res.json({ source: 'UniProtKB REST API', evidenceLevel: 'LEVEL_1', ...data });
});

verificationRouter.get('/connectors/ncbi-gene', optionalAuth, async (req, res) => {
  const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
  if (!symbol.trim()) return res.status(400).json({ error: 'Query parameter "symbol" is required.' });
  const data = await queryNcbiGene(symbol);
  res.json({ source: 'NCBI Gene E-utilities', evidenceLevel: 'LEVEL_1', ...data });
});
