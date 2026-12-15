import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { canAccessRecord, hasProjectAccess, requireAuth } from '../auth.js';
import { db, newId, writeAuditLog } from '../db.js';
import {
  computeRecist11Response,
  generateReferenceCtStack,
  parseDicomBuffer,
} from '../services/dicomParser.js';

export const caseTimelineRouter = express.Router();

const dicomUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const ALLOWED_MODALITIES = new Set([
  'radiology_dicom',
  'pathology_wsi',
  'genomics_vcf',
  'cellgemma_prediction',
  'treatment',
  'clinical_note',
]);

function normalizeModality(input: unknown): string {
  const s = String(input || '');
  if (ALLOWED_MODALITIES.has(s)) return s;
  if (s === 'radiology_ct' || s === 'radiology_mri') return 'radiology_dicom';
  if (s === 'cellgemma_screen') return 'cellgemma_prediction';
  if (s === 'therapy') return 'treatment';
  return 'clinical_note';
}

caseTimelineRouter.get('/cases/reference-dicom', (_req: Request, res: Response) => {
  res.json(generateReferenceCtStack());
});

caseTimelineRouter.post('/cases/recist', (req: Request, res: Response) => {
  const baselineMm = Number(req.body?.baselineMm);
  const nadirMm = Number(req.body?.nadirMm ?? baselineMm);
  const currentMm = Number(req.body?.currentMm);
  if (!Number.isFinite(baselineMm) || !Number.isFinite(currentMm) || baselineMm <= 0 || currentMm < 0) {
    return res.status(400).json({ error: 'Valid positive baselineMm and non-negative currentMm are required.' });
  }
  res.json(computeRecist11Response(baselineMm, Number.isFinite(nadirMm) ? nadirMm : baselineMm, currentMm));
});

caseTimelineRouter.post(
  '/cases/dicom/parse',
  requireAuth,
  dicomUpload.single('file'),
  (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload an uncompressed DICOM (.dcm) file.' });
    }
    try {
      const parsed = parseDicomBuffer(req.file.buffer);
      const caseId = typeof req.body?.caseId === 'string' && req.body.caseId ? req.body.caseId : null;
      const projectId = typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null;
      const lesionDiameterMm =
        req.body?.lesionDiameterMm !== undefined && req.body.lesionDiameterMm !== ''
          ? Number(req.body.lesionDiameterMm)
          : null;

      let studyRecordId: string | null = null;
      let effectiveProjectId = projectId;
      if (effectiveProjectId) {
        const projAccess = hasProjectAccess(req.user, effectiveProjectId, 'researcher');
        if (!projAccess.allowed) {
          return res.status(403).json({ error: projAccess.reason || 'Insufficient project permissions.' });
        }
      }
      if (caseId) {
        const caseRow = db
          .prepare('SELECT id, user_id, project_id FROM clinical_cases WHERE id = ?')
          .get(caseId) as { id: string; user_id: string; project_id: string | null } | undefined;
        if (!caseRow) {
          return res.status(404).json({ error: 'Case dossier not found.' });
        }
        const caseAccess = canAccessRecord(req.user, caseRow, 'researcher');
        if (!caseAccess.allowed) {
          return res.status(403).json({ error: caseAccess.reason || 'Insufficient permissions for this case dossier.' });
        }
        effectiveProjectId = caseRow.project_id ?? effectiveProjectId;
        studyRecordId = newId('dcm');
        db.prepare(
          `INSERT INTO dicom_studies
           (id, case_id, project_id, user_id, study_label, modality, study_date, rows, cols, pixel_spacing_mm, window_center, window_width, lesion_diameters_json, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          studyRecordId,
          caseId,
          effectiveProjectId,
          req.user!.id,
          parsed.seriesDescription.slice(0, 120),
          parsed.modality,
          parsed.studyDate,
          parsed.rows,
          parsed.columns,
          parsed.pixelSpacingMm[0],
          parsed.windowCenter,
          parsed.windowWidth,
          JSON.stringify(Number.isFinite(lesionDiameterMm) ? [lesionDiameterMm] : []),
          JSON.stringify({
            studyInstanceUid: parsed.studyInstanceUid,
            sliceThicknessMm: parsed.sliceThicknessMm,
            pixelSpacingMm: parsed.pixelSpacingMm,
            bitsAllocated: parsed.bitsAllocated,
          })
        );
      }

      writeAuditLog({
        userId: req.user!.id,
        action: 'DICOM_SLICE_PARSED',
        entityType: 'dicom_study',
        entityId: studyRecordId || parsed.studyInstanceUid,
        details: {
          modality: parsed.modality,
          rows: parsed.rows,
          cols: parsed.columns,
          studyDate: parsed.studyDate,
        },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: studyRecordId, dicom: parsed });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to parse DICOM file.',
      });
    }
  }
);

caseTimelineRouter.get('/cases', requireAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';

  let cases: any[] = [];
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Access denied to project.' });
    }
    cases = db
      .prepare('SELECT * FROM clinical_cases WHERE project_id = ? ORDER BY updated_at DESC LIMIT 30')
      .all(projectId) as any[];
  } else if (req.user) {
    cases = db
      .prepare('SELECT * FROM clinical_cases WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30')
      .all(req.user.id) as any[];
  }

  const enriched = cases.map((c) => {
    const events = db
      .prepare(
        'SELECT * FROM case_timeline_events WHERE case_id = ? ORDER BY event_date ASC, created_at ASC'
      )
      .all(c.id) as any[];
    const dicomStudies = db
      .prepare(
        'SELECT id, study_label, modality, study_date, rows, cols, pixel_spacing_mm, lesion_diameters_json, created_at FROM dicom_studies WHERE case_id = ? ORDER BY study_date ASC'
      )
      .all(c.id) as any[];
    return {
      ...c,
      primary_driver: c.biomarker_summary,
      cancer_type: c.cancer_diagnosis,
      events: events.map((e) => ({
        ...e,
        recist_diameter_mm: e.recist_sum_mm,
        payload: JSON.parse(e.metadata_json || '{}'),
      })),
      dicomStudies,
    };
  });

  const linkedContext: {
    pathologySlides: any[];
    variantPanels: any[];
    simulations: any[];
  } = { pathologySlides: [], variantPanels: [], simulations: [] };

  if (req.user) {
    const scopeVal = projectId || req.user.id;
    linkedContext.pathologySlides = projectId
      ? (db
          .prepare(
            'SELECT id, title, stain_type, magnification, created_at FROM pathology_images WHERE project_id = ? ORDER BY created_at DESC LIMIT 8'
          )
          .all(scopeVal) as any[])
      : (db
          .prepare(
            'SELECT id, title, stain_type, magnification, created_at FROM pathology_images WHERE user_id = ? ORDER BY created_at DESC LIMIT 8'
          )
          .all(scopeVal) as any[]);

    linkedContext.variantPanels = projectId
      ? (db
          .prepare(
            'SELECT id, sample_name, variant_count, actionable_count, created_at FROM variant_analyses WHERE project_id = ? ORDER BY created_at DESC LIMIT 8'
          )
          .all(scopeVal) as any[])
      : (db
          .prepare(
            'SELECT id, sample_name, variant_count, actionable_count, created_at FROM variant_analyses WHERE user_id = ? ORDER BY created_at DESC LIMIT 8'
          )
          .all(scopeVal) as any[]);

    linkedContext.simulations = projectId
      ? (db
          .prepare(
            'SELECT id, scenario_name, treatment_agent, created_at FROM simulation_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 8'
          )
          .all(scopeVal) as any[])
      : (db
          .prepare(
            'SELECT id, scenario_name, treatment_agent, created_at FROM simulation_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 8'
          )
          .all(scopeVal) as any[]);
  }

  res.json({ cases: enriched, linkedContext });
});

caseTimelineRouter.post('/cases', requireAuth, (req: Request, res: Response) => {
  const { projectId, caseCode, cancerType, stage, primaryDriver, seedDemoTimeline } = req.body ?? {};
  if (typeof caseCode !== 'string' || !caseCode.trim()) {
    return res.status(400).json({ error: 'A de-identified case code (e.g., CURE-NSCLC-042) is required.' });
  }
  if (projectId) {
    const access = hasProjectAccess(req.user, String(projectId), 'researcher');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Insufficient project permissions.' });
    }
  }

  const id = newId('case');
  db.prepare(
    `INSERT INTO clinical_cases (id, project_id, user_id, case_code, cancer_diagnosis, stage, biomarker_summary, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`
  ).run(
    id,
    projectId || null,
    req.user!.id,
    caseCode.trim().slice(0, 64),
    String(cancerType || 'Non-Small Cell Lung Cancer').trim().slice(0, 120),
    String(stage || 'Stage IV').trim().slice(0, 40),
    String(primaryDriver || 'EGFR L858R / T790M').trim().slice(0, 160)
  );

  if (seedDemoTimeline) {
    const insertEvent = db.prepare(
      `INSERT INTO case_timeline_events (id, case_id, user_id, event_date, modality, title, summary, recist_sum_mm, recist_category, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const seedEvents = [
      ['2026-01-10', 'radiology_dicom', 'Baseline Thoracic CT — Right Upper Lobe Target Lesion', '34.0 mm spiculated mass', 34.0, 'Baseline', { sliceWindow: 'Lung (-550/1500 HU)' }],
      ['2026-01-12', 'pathology_wsi', 'Core Needle Biopsy H&E WSI — Lung Adenocarcinoma (Cellularity 68%)', 'Engine A + CellGemma pathology review', null, '', { stain: 'H&E', mitoticFigures: 9 }],
      ['2026-01-15', 'genomics_vcf', 'NGS Somatic VCF — EGFR p.L858R (38% VAF) + Acquired EGFR p.T790M (22% VAF)', 'Tier I-A Osimertinib indicated', null, '', { tier: 'Tier I-A', recommendation: 'Osimertinib' }],
      ['2026-01-18', 'cellgemma_prediction', 'CellGemma Perturbation Run — Osimertinib 2.5 µM predicts +apoptosis / -MYC shift', 'Therapeutic index 82/100', null, '', { therapeuticIndex: 82 }],
      ['2026-03-07', 'radiology_dicom', 'Week 8 Restaging CT — Target Lesion Shrinkage to 21.2 mm (-37.6%)', 'RECIST 1.1 Partial Response', 21.2, 'PR', { therapy: 'Osimertinib 80 mg QD' }],
      ['2026-05-02', 'radiology_dicom', 'Week 16 Restaging CT — Sustained Partial Response 14.4 mm (-57.6%)', 'Continued Osimertinib response', 14.4, 'PR', { therapy: 'Osimertinib 80 mg QD' }],
    ] as const;

    for (const ev of seedEvents) {
      insertEvent.run(
        newId('cev'),
        id,
        req.user!.id,
        ev[0],
        ev[1],
        ev[2],
        ev[3],
        ev[4],
        ev[5],
        JSON.stringify(ev[6])
      );
    }
  }

  writeAuditLog({
    userId: req.user!.id,
    action: 'CLINICAL_CASE_CREATED',
    entityType: 'clinical_case',
    entityId: id,
    details: { caseCode: caseCode.trim() },
    ipAddress: req.ip,
  });

  res.status(201).json({ id });
});

caseTimelineRouter.post('/cases/:caseId/events', requireAuth, (req: Request, res: Response) => {
  const { caseId } = req.params;
  const caseRow = db.prepare('SELECT id, user_id, project_id FROM clinical_cases WHERE id = ?').get(caseId) as any;
  if (!caseRow) {
    return res.status(404).json({ error: 'Case dossier not found.' });
  }
  if (caseRow.project_id) {
    const access = hasProjectAccess(req.user, caseRow.project_id, 'researcher');
    if (!access.allowed) {
      return res.status(403).json({ error: access.reason || 'Insufficient project permissions.' });
    }
  } else if (caseRow.user_id !== req.user!.id && req.user!.role !== 'administrator') {
    return res.status(403).json({ error: 'You do not own this case dossier.' });
  }

  const { eventDate, modality, title, recistDiameterMm, recistCategory, linkedResourceId, notes } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Timeline event title is required.' });
  }

  const safeModality = normalizeModality(modality);
  const diameter =
    recistDiameterMm !== undefined && recistDiameterMm !== null && recistDiameterMm !== ''
      ? Number(recistDiameterMm)
      : null;

  const eventId = newId('cev');
  db.prepare(
    `INSERT INTO case_timeline_events
     (id, case_id, user_id, event_date, modality, title, summary, recist_sum_mm, recist_category, linked_entity_id, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    eventId,
    caseId,
    req.user!.id,
    String(eventDate || new Date().toISOString().slice(0, 10)).slice(0, 32),
    safeModality,
    title.trim().slice(0, 200),
    typeof notes === 'string' ? notes.slice(0, 400) : '',
    Number.isFinite(diameter) ? diameter : null,
    typeof recistCategory === 'string' ? recistCategory.slice(0, 24) : '',
    typeof linkedResourceId === 'string' ? linkedResourceId.slice(0, 128) : '',
    JSON.stringify({ notes: typeof notes === 'string' ? notes.slice(0, 600) : '' })
  );

  db.prepare("UPDATE clinical_cases SET updated_at = datetime('now') WHERE id = ?").run(caseId);
  res.status(201).json({ id: eventId });
});
