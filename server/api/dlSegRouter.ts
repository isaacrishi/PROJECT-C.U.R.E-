import express, { type Request, type Response } from 'express';
import { requireAuth } from '../auth.js';
import { writeAuditLog } from '../db.js';

export const dlSegRouter = express.Router();

function getDlSegUrl(): string {
  return (process.env.DL_SEG_SERVER_URL || 'http://127.0.0.1:8002').trim().replace(/\/+$/, '');
}

dlSegRouter.get('/dl-seg/status', async (_req: Request, res: Response) => {
  const sidecarUrl = getDlSegUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const resp = await fetch(`${sidecarUrl}/health`, { signal: controller.signal });
    if (resp.ok) {
      const data = (await resp.json()) as any;
      return res.json({
        online: true,
        sidecarUrl,
        availableBackends: Array.isArray(data.backends) ? data.backends : [],
        activeModels: data.models || {},
        launchCommand: 'uvicorn scripts.dl_seg_server:app --host 127.0.0.1 --port 8002',
      });
    }
  } catch {
    // offline
  } finally {
    clearTimeout(timer);
  }

  res.json({
    online: false,
    sidecarUrl,
    availableBackends: [],
    activeModels: {},
    launchCommand: 'uvicorn scripts.dl_seg_server:app --host 127.0.0.1 --port 8002',
    hint: 'Local Cellpose / StarDist / HoVer-Net Python CV sidecar is offline. Engine A deterministic Ruifrok-Otsu remains active until started.',
  });
});

dlSegRouter.post('/dl-seg/segment', requireAuth, async (req: Request, res: Response) => {
  const { width, height, pixels, model, micronsPerPixel } = req.body ?? {};
  const allowedModels = new Set(['stardist', 'cellpose', 'hovernet']);
  const selectedModel = allowedModels.has(model) ? String(model) : 'stardist';

  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || width > 1024 || height > 1024) {
    return res.status(400).json({ error: 'Valid tile width/height (16–1024 px) are required.' });
  }
  if (!Array.isArray(pixels) || pixels.length !== width * height * 4) {
    return res.status(400).json({ error: 'RGBA pixel buffer length must equal width * height * 4.' });
  }

  const sidecarUrl = getDlSegUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const resp = await fetch(`${sidecarUrl}/segment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        width,
        height,
        pixels,
        model: selectedModel,
        microns_per_pixel: Number(micronsPerPixel) || 0.25,
      }),
      signal: controller.signal,
    });

    const data = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok) {
      return res.status(resp.status).json({
        error: data?.detail || data?.error || `DL Segmentation sidecar returned HTTP ${resp.status}`,
      });
    }

    writeAuditLog({
      userId: req.user!.id,
      action: 'DL_NUCLEAR_SEGMENTATION_EXECUTED',
      entityType: 'pathology_segmentation',
      entityId: selectedModel,
      details: {
        model: selectedModel,
        cellCount: data?.cellCount ?? 0,
        mitoticCount: data?.classCounts?.mitotic ?? 0,
      },
      ipAddress: req.ip,
    });

    return res.json({ analysis: data });
  } catch {
    return res.status(503).json({
      error: `Deep-Learning Nuclear Segmentation sidecar (${selectedModel}) is not reachable at ${sidecarUrl}. Start it with: uvicorn scripts.dl_seg_server:app --host 127.0.0.1 --port 8002 — or switch back to Engine A Deterministic Ruifrok-Otsu.`,
      sidecarOffline: true,
    });
  } finally {
    clearTimeout(timer);
  }
});
