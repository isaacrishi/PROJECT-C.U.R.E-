import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { hasProjectAccess, listAccessibleProjectIds, requireAuth } from '../auth.js';
import { db, newId, writeAuditLog } from '../db.js';
import {
  analyzeSingleCellMatrix,
  buildNsclcSpatialReferenceAtlas,
  parse10xMatrixMarket,
  parseSingleCellCsv,
} from '../engines/singleCellEngine.js';
import {
  CellGemmaServiceError,
  invokeAuthoritativeCellGemma,
} from '../intelligence/cellGemmaCore.js';

export const singleCellRouter = express.Router();

const h5adUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.h5ad$/i.test(file.originalname)) cb(null, true);
    else cb(new Error('Only .h5ad AnnData files are accepted on this endpoint.'));
  },
});

function getAnnDataBridgeUrl(): string {
  return (process.env.ANNDATA_BRIDGE_URL || 'http://127.0.0.1:8004').trim().replace(/\/+$/, '');
}

singleCellRouter.get('/single-cell/status', async (_req: Request, res: Response) => {
  const bridgeUrl = getAnnDataBridgeUrl();
  let bridgeOnline = false;
  let anndataAvailable = false;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 1500);
    const resp = await fetch(`${bridgeUrl}/anndata/health`, { signal: controller.signal });
    clearTimeout(t);
    if (resp.ok) {
      const json = (await resp.json()) as { ready?: boolean; anndata_available?: boolean };
      bridgeOnline = true;
      anndataAvailable = Boolean(json.ready || json.anndata_available);
    }
  } catch {
    bridgeOnline = false;
  }

  res.json({
    bridgeUrl,
    bridgeOnline,
    anndataAvailable,
    launchCommand: 'uvicorn scripts.anndata_bridge:app --host 127.0.0.1 --port 8004',
    nativeFormatsInBrowser: ['.csv', '.tsv', '.mtx (10x Genomics)', '.h5ad (via local AnnData bridge)'],
  });
});

singleCellRouter.get('/single-cell/datasets', requireAuth, (req: Request, res: Response) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user!, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    const rows = db
      .prepare(
        'SELECT id, name, source_format, cell_count, gene_count, cluster_count, has_spatial, sha256_checksum, created_at FROM single_cell_datasets WHERE project_id = ? ORDER BY created_at DESC LIMIT 20'
      )
      .all(projectId);
    return res.json({ datasets: rows });
  }

  if (req.user!.role === 'administrator') {
    const rows = db
      .prepare(
        'SELECT id, name, source_format, cell_count, gene_count, cluster_count, has_spatial, sha256_checksum, created_at FROM single_cell_datasets ORDER BY created_at DESC LIMIT 20'
      )
      .all();
    return res.json({ datasets: rows });
  }

  const accessibleIds = listAccessibleProjectIds(req.user);
  const rows = accessibleIds.length
    ? db
        .prepare(
          `SELECT id, name, source_format, cell_count, gene_count, cluster_count, has_spatial, sha256_checksum, created_at
           FROM single_cell_datasets
           WHERE project_id IN (${accessibleIds.map(() => '?').join(',')}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT 20`
        )
        .all(...accessibleIds, req.user!.id)
    : db
        .prepare(
          `SELECT id, name, source_format, cell_count, gene_count, cluster_count, has_spatial, sha256_checksum, created_at
           FROM single_cell_datasets
           WHERE project_id IS NULL AND user_id = ?
           ORDER BY created_at DESC LIMIT 20`
        )
        .all(req.user!.id);
  res.json({ datasets: rows });
});

singleCellRouter.post('/single-cell/analyze', requireAuth, (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;
    if (projectId) {
      const access = hasProjectAccess(req.user!, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    }

    const mode = String(body.mode || 'reference_atlas');
    let parsed;
    if (mode === 'csv') {
      parsed = parseSingleCellCsv(String(body.csvText || ''), String(body.name || 'Uploaded scRNA-seq CSV'));
    } else if (mode === 'mtx_10x') {
      parsed = parse10xMatrixMarket({
        mtxText: String(body.mtxText || ''),
        barcodesText: typeof body.barcodesText === 'string' ? body.barcodesText : undefined,
        featuresText: typeof body.featuresText === 'string' ? body.featuresText : undefined,
        name: String(body.name || '10x Genomics Matrix Market'),
      });
    } else {
      parsed = buildNsclcSpatialReferenceAtlas();
    }

    const analysis = analyzeSingleCellMatrix(parsed);
    const sha256 = crypto
      .createHash('sha256')
      .update(`${analysis.name}|${analysis.cellCount}|${analysis.genes.join(',')}`)
      .digest('hex');

    const id = newId('sc');
    db.prepare(
      `INSERT INTO single_cell_datasets (
        id, project_id, user_id, name, source_format, cell_count, gene_count,
        cluster_count, has_spatial, sha256_checksum, summary_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      projectId,
      req.user!.id,
      analysis.name,
      analysis.sourceFormat,
      analysis.cellCount,
      analysis.geneCount,
      analysis.clusterCount,
      analysis.hasSpatial ? 1 : 0,
      sha256,
      JSON.stringify({ clusters: analysis.clusters.map((c) => ({ label: c.label, count: c.cellCount })) })
    );

    writeAuditLog({
      userId: req.user!.id,
      projectId,
      action: 'single_cell_analyzed',
      entityType: 'single_cell_dataset',
      entityId: id,
      details: { name: analysis.name, cells: analysis.cellCount, clusters: analysis.clusterCount },
    });

    res.status(201).json({ id, sha256, analysis });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Single-cell matrix analysis failed.' });
  }
});

// POST /api/single-cell/upload-h5ad — Proxy native .h5ad file to local Python AnnData bridge
singleCellRouter.post(
  '/single-cell/upload-h5ad',
  requireAuth,
  h5adUpload.single('file'),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'No .h5ad file provided.' });
      const bridgeUrl = getAnnDataBridgeUrl();
      const form = new FormData();
      const blob = new Blob([new Uint8Array(req.file.buffer)], { type: 'application/octet-stream' });
      form.append('file', blob, req.file.originalname);

      let bridgeResp;
      try {
        bridgeResp = await fetch(`${bridgeUrl}/anndata/parse-h5ad`, {
          method: 'POST',
          body: form,
        });
      } catch {
        return res.status(503).json({
          error: `Local AnnData (.h5ad) bridge is offline at ${bridgeUrl}. Launch it with: uvicorn scripts.anndata_bridge:app --host 127.0.0.1 --port 8004 (or upload 10x .mtx / .csv directly).`,
        });
      }

      if (!bridgeResp.ok) {
        const txt = await bridgeResp.text();
        return res.status(bridgeResp.status).json({ error: txt || 'AnnData bridge failed to parse .h5ad.' });
      }

      const data = (await bridgeResp.json()) as {
        barcodes: string[];
        genes: string[];
        matrix: number[][];
        embedding?: Array<[number, number]> | null;
        spatial?: Array<[number, number]> | null;
        clusterLabels?: string[] | null;
      };

      const analysis = analyzeSingleCellMatrix({
        name: req.file.originalname,
        sourceFormat: 'h5ad',
        barcodes: data.barcodes,
        genes: data.genes,
        matrix: data.matrix,
        precomputedEmbedding: data.embedding,
        spatialCoords: data.spatial,
        clusterLabels: data.clusterLabels,
      });

      res.status(201).json({ analysis });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '.h5ad upload failed.' });
    }
  }
);

// POST /api/single-cell/screen-cluster — Directly screen a tumor subpopulation in local CellGemma (zero mock fabrication)
singleCellRouter.post('/single-cell/screen-cluster', requireAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const clusterLabel = String(body.clusterLabel || '').trim();
    const cellLine = String(body.cellLine || 'PC-9').trim();
    const perturbation = String(body.perturbation || '').trim();
    const perturbationType =
      body.perturbationType === 'cytokine' || body.perturbationType === 'crispr'
        ? body.perturbationType
        : 'small_molecule';
    const topMarkers: string[] = Array.isArray(body.topMarkers)
      ? body.topMarkers.map(String).slice(0, 10)
      : [];

    if (!clusterLabel || !perturbation) {
      return res.status(400).json({ error: 'clusterLabel and perturbation are required.' });
    }

    const cg = await invokeAuthoritativeCellGemma({
      operation: 'biological_reasoning',
      cellLine,
      perturbationType,
      perturbationContext: `${perturbation} on scRNA-seq cluster "${clusterLabel}" (top markers: ${topMarkers.join(', ')})`,
      researchQuestion: `Predict virtual perturbation transcriptomic shifts and drug sensitivity for single-cell subpopulation "${clusterLabel}" characterized by markers ${topMarkers.join(', ')} exposed to ${perturbation}.`,
      endpointUrl: typeof body.endpointUrl === 'string' ? body.endpointUrl : undefined,
    });

    res.json({
      clusterLabel,
      perturbation,
      cellGemma: cg,
    });
  } catch (err) {
    if (err instanceof CellGemmaServiceError) {
      return res.status(err.httpStatus).json({
        error: err.message,
        code: err.code,
        remediation: err.remediation,
        mockFallbackDisabled: true,
      });
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Cluster screening failed.' });
  }
});
