import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import { db, newId, writeAuditLog } from '../db.js';
import { hasProjectAccess, requireAuth } from '../auth.js';

export const wsiRouter = Router();

export const WSI_NATIVE_EXTENSIONS = new Set([
  '.svs',
  '.ndpi',
  '.mrxs',
  '.scn',
  '.bif',
  '.vms',
  '.vmu',
  '.tif',
  '.tiff',
]);

export function getWsiTileServerUrl(): string {
  const raw = (process.env.WSI_TILE_SERVER_URL || 'http://127.0.0.1:8001').trim();
  return raw.replace(/\/+$/, '');
}

export function isGigapixelWsiFilename(filename: string): boolean {
  const ext = path.extname(filename || '').toLowerCase();
  return WSI_NATIVE_EXTENSIONS.has(ext);
}

interface SlideRow {
  id: string;
  project_id: string | null;
  user_id: string;
  title: string;
  filename: string;
  file_path: string;
  mime_type: string;
  file_size: number;
  stain_type: string;
  magnification: string;
  tissue_origin: string;
}

function loadAuthorizedSlide(req: Request, res: Response, slideId: string): SlideRow | null {
  const img = db.prepare('SELECT * FROM pathology_images WHERE id = ?').get(slideId) as SlideRow | undefined;
  if (!img) {
    res.status(404).json({ error: 'Pathology slide not found.' });
    return null;
  }
  if (img.project_id) {
    const access = hasProjectAccess(req.user, img.project_id, 'read_only');
    if (!access.allowed) {
      res.status(403).json({ error: access.reason });
      return null;
    }
  } else if (img.user_id !== req.user?.id && req.user?.role !== 'administrator') {
    res.status(403).json({ error: 'Forbidden' });
    return null;
  }
  return img;
}

/**
 * Deterministic procedural SVG tile generator for the built-in 16,384 x 16,384 px
 * DeepZoom calibration pyramid slide. Allows verifying multi-resolution OpenSeadragon
 * tile streaming, 40x zoom, mini-navigator, and ROI extraction with zero external files.
 */
const CALIBRATION_WSI_WIDTH = 16384;
const CALIBRATION_WSI_HEIGHT = 16384;
const CALIBRATION_TILE_SIZE = 256;
const CALIBRATION_MAX_LEVEL = 14; // 2^14 = 16384

function hashTile(level: number, col: number, row: number, i: number): number {
  let h = (level * 73856093) ^ (col * 19349663) ^ (row * 83492791) ^ (i * 2654435761);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function renderCalibrationDeepZoomTileSvg(level: number, col: number, row: number): string {
  const scaleFactor = Math.pow(2, CALIBRATION_MAX_LEVEL - level);
  const levelW = Math.ceil(CALIBRATION_WSI_WIDTH / scaleFactor);
  const levelH = Math.ceil(CALIBRATION_WSI_HEIGHT / scaleFactor);
  const tileX = col * CALIBRATION_TILE_SIZE;
  const tileY = row * CALIBRATION_TILE_SIZE;
  const tileW = Math.max(1, Math.min(CALIBRATION_TILE_SIZE, levelW - tileX));
  const tileH = Math.max(1, Math.min(CALIBRATION_TILE_SIZE, levelH - tileY));

  // Normalized world center of this tile in [0, 1] x [0, 1]
  const wx = (tileX + tileW * 0.5) / Math.max(1, levelW);
  const wy = (tileY + tileH * 0.5) / Math.max(1, levelH);
  // Tissue biopsy section silhouette (elliptical tumor core + stromal rim + necrotic niche)
  const distFromCenter = Math.hypot((wx - 0.5) * 1.15, (wy - 0.5) * 1.32);
  const inTissue = distFromCenter < 0.44;
  const inTumorCore = Math.hypot((wx - 0.48) * 1.2, (wy - 0.47) * 1.2) < 0.24;
  const inLymphoidInfiltrate = Math.hypot(wx - 0.65, wy - 0.44) < 0.11;

  // Authentic H&E background tint: white glass outside tissue, eosinophilic pink stroma, dense tumor bed
  const bgColor = !inTissue
    ? '#f3f1f5'
    : inLymphoidInfiltrate
      ? '#d8b7d4'
      : inTumorCore
        ? '#e8c4d8'
        : '#f2d5df';

  const elements: string[] = [];
  elements.push(`<rect width="${tileW}" height="${tileH}" fill="${bgColor}" />`);

  if (inTissue) {
    // Eosinophilic collagen stroma ribbons
    const ribbonCount = level >= 11 ? 7 : 4;
    for (let r = 0; r < ribbonCount; r++) {
      const y0 = hashTile(level, col, row, r * 3 + 1) * tileH;
      const y1 = hashTile(level, col, row, r * 3 + 2) * tileH;
      const strokeW = 2 + hashTile(level, col, row, r * 3 + 3) * 5;
      elements.push(
        `<path d="M 0 ${y0.toFixed(1)} Q ${(tileW * 0.5).toFixed(1)} ${((y0 + y1) * 0.5 + 14).toFixed(1)} ${tileW} ${y1.toFixed(1)}" stroke="#e39bb5" stroke-opacity="0.45" stroke-width="${strokeW.toFixed(1)}" fill="none" />`
      );
    }

    // Hematoxylin-stained cellular nuclei scaled appropriately by DeepZoom pyramid level
    const baseCount = inLymphoidInfiltrate ? 42 : inTumorCore ? 28 : 11;
    const cellCount = level < 9 ? Math.min(10, baseCount) : baseCount;
    for (let i = 0; i < cellCount; i++) {
      const cx = hashTile(level, col, row, i * 7 + 11) * tileW;
      const cy = hashTile(level, col, row, i * 7 + 13) * tileH;
      const rx = inLymphoidInfiltrate
        ? 2.2 + hashTile(level, col, row, i * 7 + 17) * 1.8
        : inTumorCore
          ? 4.2 + hashTile(level, col, row, i * 7 + 17) * 5.2
          : 3.0 + hashTile(level, col, row, i * 7 + 17) * 2.5;
      const ry = rx * (0.68 + hashTile(level, col, row, i * 7 + 19) * 0.5);
      const rot = Math.round(hashTile(level, col, row, i * 7 + 23) * 180);
      const fill = inLymphoidInfiltrate
        ? '#2d1b69'
        : inTumorCore
          ? '#4b236e'
          : '#6c4989';
      const opacity = (0.72 + hashTile(level, col, row, i * 7 + 29) * 0.24).toFixed(2);
      elements.push(
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" transform="rotate(${rot} ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${fill}" fill-opacity="${opacity}" />`
      );
      // Prominent nucleoli visible at high magnification (levels 12-14 -> 20x-40x equivalent)
      if (level >= 12 && inTumorCore && rx > 5.5) {
        elements.push(
          `<circle cx="${(cx + rx * 0.18).toFixed(1)}" cy="${(cy - ry * 0.12).toFixed(1)}" r="${(rx * 0.24).toFixed(1)}" fill="#230b3b" fill-opacity="0.9" />`
        );
      }
    }
  }

  // Subtle calibration coordinate hairline only at high zoom
  if (level >= 13) {
    elements.push(
      `<text x="6" y="13" fill="#475569" fill-opacity="0.45" font-family="monospace" font-size="9">L${level} (${col},${row}) · 0.25 µm/px</text>`
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tileW}" height="${tileH}" viewBox="0 0 ${tileW} ${tileH}">${elements.join('')}</svg>`;
}

/**
 * GET /api/wsi/status
 * Probes the local Python OpenSlide DeepZoom server (if running) and reports supported WSI formats.
 */
wsiRouter.get('/wsi/status', async (_req: Request, res: Response) => {
  const tileServerUrl = getWsiTileServerUrl();
  const t0 = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    const resp = await fetch(`${tileServerUrl}/wsi/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const payload = (await resp.json()) as Record<string, unknown>;
    return res.json({
      openslideServerOnline: true,
      openslideAvailable: Boolean(payload.openslide_available),
      openslideVersion: payload.openslide_version ?? null,
      tileServerUrl,
      latencyMs: Date.now() - t0,
      calibrationPyramidAvailable: true,
      supportedExtensions: ['.svs', '.ndpi', '.mrxs', '.scn', '.bif', '.tif', '.tiff', '.png', '.jpg'],
      launchCommand: 'uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001',
    });
  } catch (err) {
    return res.json({
      openslideServerOnline: false,
      openslideAvailable: false,
      openslideVersion: null,
      tileServerUrl,
      latencyMs: Date.now() - t0,
      calibrationPyramidAvailable: true,
      supportedExtensions: ['.svs', '.ndpi', '.mrxs', '.scn', '.bif', '.tif', '.tiff', '.png', '.jpg'],
      launchCommand: 'uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001',
      detail: err instanceof Error ? err.message : 'Local OpenSlide tile server offline',
    });
  }
});

/**
 * POST /api/wsi/register-local
 * Registers a local gigapixel WSI file path (.svs/.ndpi/.mrxs/.tif) directly from disk
 * so researchers on desktop/local workstations don't have to upload multi-GB files over HTTP.
 */
wsiRouter.post('/wsi/register-local', requireAuth, (req: Request, res: Response) => {
  const { filePath, title, stainType, magnification, tissueOrigin, projectId } = req.body ?? {};
  const rawPath = String(filePath || '').trim();
  if (!rawPath) {
    return res.status(400).json({ error: 'Local filePath to a WSI slide (.svs, .ndpi, .mrxs, .tiff) is required.' });
  }
  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return res.status(404).json({ error: `Slide file does not exist on local disk: ${resolved}` });
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!WSI_NATIVE_EXTENSIONS.has(ext) && !['.png', '.jpg', '.jpeg'].includes(ext)) {
    return res.status(400).json({
      error: `Unsupported slide extension "${ext}". Allowed: .svs, .ndpi, .mrxs, .scn, .bif, .tif, .tiff, .png, .jpg`,
    });
  }

  const scopedProjectId = projectId ? String(projectId) : null;
  if (scopedProjectId) {
    const access = hasProjectAccess(req.user, scopedProjectId, 'researcher');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }

  const stat = fs.statSync(resolved);
  const id = newId('img');
  const filename = path.basename(resolved);
  const mime = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/x-wsi-openslide';

  db.prepare(
    `INSERT INTO pathology_images (id, project_id, user_id, title, filename, file_path, mime_type, file_size, stain_type, magnification, tissue_origin, notes, model_connected)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'openslide_wsi')`
  ).run(
    id,
    scopedProjectId,
    req.user!.id,
    String(title || filename).trim(),
    filename,
    resolved,
    mime,
    stat.size,
    String(stainType || 'H&E'),
    String(magnification || '40x WSI'),
    String(tissueOrigin || 'Whole-Slide Tissue Section'),
    'Registered local disk gigapixel WSI via OpenSlide DeepZoom bridge'
  );

  writeAuditLog({
    userId: req.user!.id,
    projectId: scopedProjectId,
    action: 'wsi_local_slide_registered',
    entityType: 'pathology_image',
    entityId: id,
    details: { filename, size: stat.size, ext },
    ipAddress: req.ip,
  });

  return res.status(201).json({
    image: db.prepare('SELECT * FROM pathology_images WHERE id = ?').get(id),
  });
});

/**
 * Built-in 16,384 x 16,384 px DeepZoom Calibration Pyramid endpoints (no external files required).
 */
wsiRouter.get('/wsi/calibration/slide.dzi', (_req: Request, res: Response) => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Image xmlns="http://schemas.microsoft.com/deepzoom/2008" Format="svg" Overlap="0" TileSize="${CALIBRATION_TILE_SIZE}">
  <Size Width="${CALIBRATION_WSI_WIDTH}" Height="${CALIBRATION_WSI_HEIGHT}" />
</Image>`;
  res.setHeader('Content-Type', 'application/xml');
  res.send(xml);
});

wsiRouter.get('/wsi/calibration/slide_files/:level/:tile', (req: Request, res: Response) => {
  const level = Number(req.params.level);
  const match = String(req.params.tile || '').match(/^(\d+)_(\d+)\.(svg|png|jpg|jpeg)$/i);
  if (!match || !Number.isInteger(level) || level < 0 || level > CALIBRATION_MAX_LEVEL) {
    return res.status(400).json({ error: 'Invalid DeepZoom tile coordinate.' });
  }
  const col = Number(match[1]);
  const row = Number(match[2]);
  const svg = renderCalibrationDeepZoomTileSvg(level, col, row);
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(svg);
});

/**
 * GET /api/wsi/slides/:id/metadata
 * Returns slide dimensions & pyramid metadata (from OpenSlide if WSI, or direct image info).
 */
wsiRouter.get('/wsi/slides/:id/metadata', requireAuth, async (req: Request, res: Response) => {
  const slide = loadAuthorizedSlide(req, res, String(req.params.id));
  if (!slide) return;

  const isWsi = isGigapixelWsiFilename(slide.filename) || slide.mime_type === 'application/x-wsi-openslide';
  if (!isWsi) {
    return res.json({
      slideId: slide.id,
      mode: 'standard_image',
      filename: slide.filename,
      mimeType: slide.mime_type,
      fileSize: slide.file_size,
      imageUrl: `/api/pathology/images/${slide.id}/file`,
    });
  }

  const tileServerUrl = getWsiTileServerUrl();
  try {
    const resp = await fetch(`${tileServerUrl}/wsi/metadata?path=${encodeURIComponent(slide.file_path)}`);
    if (!resp.ok) {
      const detail = await resp.text();
      return res.status(resp.status).json({
        slideId: slide.id,
        mode: 'openslide_unavailable',
        error: `OpenSlide tile server returned HTTP ${resp.status}: ${detail.slice(0, 200)}`,
        launchCommand: 'uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001',
      });
    }
    const meta = (await resp.json()) as Record<string, unknown>;
    return res.json({
      slideId: slide.id,
      mode: 'openslide_deepzoom',
      dziUrl: `/api/wsi/slides/${slide.id}/slide.dzi`,
      ...meta,
    });
  } catch (err) {
    return res.status(503).json({
      slideId: slide.id,
      mode: 'openslide_offline',
      error: `Local OpenSlide DeepZoom server (${tileServerUrl}) is unreachable. Start it locally to stream ${slide.filename}.`,
      detail: err instanceof Error ? err.message : String(err),
      launchCommand: 'uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001',
    });
  }
});

/**
 * GET /api/wsi/slides/:id/slide.dzi
 * Proxies DeepZoom XML descriptor from local OpenSlide tile server.
 */
wsiRouter.get('/wsi/slides/:id/slide.dzi', requireAuth, async (req: Request, res: Response) => {
  const slide = loadAuthorizedSlide(req, res, String(req.params.id));
  if (!slide) return;
  const tileServerUrl = getWsiTileServerUrl();
  try {
    const resp = await fetch(`${tileServerUrl}/wsi/dzi?path=${encodeURIComponent(slide.file_path)}`);
    if (!resp.ok) return res.status(resp.status).send(await resp.text());
    res.setHeader('Content-Type', 'application/xml');
    return res.send(await resp.text());
  } catch (err) {
    return res.status(503).json({
      error: 'Local OpenSlide tile server offline.',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

/**
 * GET /api/wsi/slides/:id/slide_files/:level/:tile
 * Proxies individual DeepZoom JPEG/PNG pyramid tiles from local OpenSlide tile server.
 */
wsiRouter.get('/wsi/slides/:id/slide_files/:level/:tile', requireAuth, async (req: Request, res: Response) => {
  const slide = loadAuthorizedSlide(req, res, String(req.params.id));
  if (!slide) return;
  const level = encodeURIComponent(String(req.params.level));
  const tile = encodeURIComponent(String(req.params.tile));
  const tileServerUrl = getWsiTileServerUrl();
  try {
    const resp = await fetch(
      `${tileServerUrl}/wsi/tile/${level}/${tile}?path=${encodeURIComponent(slide.file_path)}`
    );
    if (!resp.ok) return res.status(resp.status).send(await resp.text());
    const buf = Buffer.from(await resp.arrayBuffer());
    res.setHeader('Content-Type', resp.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(buf);
  } catch (err) {
    return res.status(503).json({
      error: 'Local OpenSlide tile server offline.',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

/**
 * GET /api/wsi/slides/:id/region
 * Extracts a normalized ROI crop PNG from a gigapixel WSI for Engine A + CellGemma.
 */
wsiRouter.get('/wsi/slides/:id/region', requireAuth, async (req: Request, res: Response) => {
  const slide = loadAuthorizedSlide(req, res, String(req.params.id));
  if (!slide) return;
  const x = Math.max(0, Math.min(1, Number(req.query.x ?? 0)));
  const y = Math.max(0, Math.min(1, Number(req.query.y ?? 0)));
  const w = Math.max(0.01, Math.min(1, Number(req.query.w ?? 0.25)));
  const h = Math.max(0.01, Math.min(1, Number(req.query.h ?? 0.25)));
  const maxDim = Math.max(64, Math.min(1024, Number(req.query.maxDim ?? 512)));
  const tileServerUrl = getWsiTileServerUrl();
  try {
    const resp = await fetch(
      `${tileServerUrl}/wsi/region?path=${encodeURIComponent(slide.file_path)}&x=${x}&y=${y}&w=${w}&h=${h}&max_dim=${maxDim}`
    );
    if (!resp.ok) return res.status(resp.status).send(await resp.text());
    const buf = Buffer.from(await resp.arrayBuffer());
    res.setHeader('Content-Type', 'image/png');
    return res.send(buf);
  } catch (err) {
    return res.status(503).json({
      error: 'Local OpenSlide tile server offline.',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});
