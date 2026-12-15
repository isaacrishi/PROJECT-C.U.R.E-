import express, { type Request, type Response } from 'express';
import { hasProjectAccess, listAccessibleProjectIds, requireAuth } from '../auth.js';
import { db, newId, writeAuditLog } from '../db.js';
import {
  evaluateLigandDocking,
  fetchProteinStructure,
  ONCOLOGY_TARGET_CATALOG,
  probeVinaServer,
} from '../services/proteinDockingService.js';

export const dockingRouter = express.Router();

dockingRouter.get('/docking/catalog', async (_req: Request, res: Response) => {
  const vina = await probeVinaServer();
  res.json({
    targets: ONCOLOGY_TARGET_CATALOG,
    vinaStatus: vina,
  });
});

dockingRouter.get('/docking/structure', async (req: Request, res: Response) => {
  try {
    const pdbId = typeof req.query.pdbId === 'string' && req.query.pdbId.trim() ? req.query.pdbId.trim() : undefined;
    const uniprotId =
      typeof req.query.uniprotId === 'string' && req.query.uniprotId.trim() ? req.query.uniprotId.trim() : undefined;
    const { parsed } = await fetchProteinStructure({ pdbId, uniprotId });
    res.json({ structure: parsed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to fetch protein structure.' });
  }
});

dockingRouter.get('/docking/runs', requireAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user!, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    const rows = db
      .prepare('SELECT * FROM docking_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(projectId);
    return res.json({ runs: rows });
  }

  if (req.user!.role === 'administrator') {
    const rows = db.prepare('SELECT * FROM docking_runs ORDER BY created_at DESC LIMIT 20').all();
    return res.json({ runs: rows });
  }

  const accessibleIds = listAccessibleProjectIds(req.user);
  const rows = accessibleIds.length
    ? db
        .prepare(
          `SELECT * FROM docking_runs
           WHERE project_id IN (${accessibleIds.map(() => '?').join(',')}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT 20`
        )
        .all(...accessibleIds, req.user!.id)
    : db
        .prepare('SELECT * FROM docking_runs WHERE project_id IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT 20')
        .all(req.user!.id);
  res.json({ runs: rows });
});

dockingRouter.post('/docking/run', requireAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;
    if (projectId) {
      const access = hasProjectAccess(req.user!, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    }

    const pdbId = typeof body.pdbId === 'string' && body.pdbId.trim() ? body.pdbId.trim() : undefined;
    const uniprotId = typeof body.uniprotId === 'string' && body.uniprotId.trim() ? body.uniprotId.trim() : undefined;
    const ligandName = String(body.ligandName || 'Candidate Ligand').trim();
    const ligandSmiles = String(body.ligandSmiles || '').trim();
    if (!ligandSmiles) return res.status(400).json({ error: 'ligandSmiles is required.' });

    const { parsed, rawPdb } = await fetchProteinStructure({ pdbId, uniprotId });
    const evaluation = await evaluateLigandDocking({
      ligandName,
      ligandSmiles,
      structure: parsed,
      rawPdb,
      runLocalVina: Boolean(body.runLocalVina),
      exhaustiveness: Number(body.exhaustiveness) || 8,
    });

    const id = newId('dock');
    db.prepare(
      `INSERT INTO docking_runs (
        id, project_id, user_id, target_name, pdb_id, uniprot_id, ligand_name,
        ligand_smiles, engine_used, best_affinity_kcal_mol, result_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      projectId,
      req.user!.id,
      parsed.title.slice(0, 140),
      pdbId || '',
      uniprotId || '',
      ligandName,
      ligandSmiles,
      evaluation.engineUsed,
      evaluation.bestAffinityKcalMol,
      JSON.stringify({
        pocketCenter: parsed.pocketCenter,
        pocketRadiusA: parsed.pocketRadiusA,
        vinaModes: evaluation.vinaModes,
        pocketComplementarity: evaluation.pocketComplementarity,
      })
    );

    writeAuditLog({
      userId: req.user!.id,
      projectId,
      action: 'protein_docking_evaluated',
      entityType: 'docking_run',
      entityId: id,
      details: { pdbId, uniprotId, ligandName, engineUsed: evaluation.engineUsed },
    });

    res.status(201).json({ id, structure: parsed, evaluation });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Docking evaluation failed.' });
  }
});
