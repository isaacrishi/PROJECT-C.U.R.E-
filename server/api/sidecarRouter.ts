import express, { type Request, type Response } from 'express';
import { optionalAuth } from '../auth.js';
import { checkLocalCellGemmaHealth, resolveLocalCellGemmaEndpoints } from '../intelligence/cellGemmaCore.js';

export const sidecarRouter = express.Router();

export interface SidecarProbeItem {
  id: 'cellgemma' | 'openslide_wsi' | 'dl_seg' | 'vina_docking' | 'anndata';
  name: string;
  description: string;
  port: number;
  url: string;
  healthPath: string;
  dockerService: string;
  profile: 'core' | 'gpu';
  online: boolean;
  ready: boolean;
  latencyMs: number;
  detail: string;
  capabilities: string[];
  launchCommand: string;
}

function normalizeBaseUrl(raw: string, fallback: string): string {
  const value = (raw || fallback).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return parsed.origin;
  } catch {
    return fallback;
  }
}

async function probeHttpSidecar(params: {
  url: string;
  healthPath: string;
  timeoutMs?: number;
}): Promise<{ online: boolean; latencyMs: number; payload: Record<string, unknown> | null; error?: string }> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 1500);
  try {
    const resp = await fetch(`${params.url}${params.healthPath}`, { signal: controller.signal });
    const latencyMs = Math.max(1, Date.now() - started);
    if (!resp.ok) {
      return { online: false, latencyMs, payload: null, error: `HTTP ${resp.status}` };
    }
    const payload = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    return { online: true, latencyMs, payload };
  } catch (err) {
    return {
      online: false,
      latencyMs: Math.max(1, Date.now() - started),
      payload: null,
      error: err instanceof Error ? err.message : 'Unreachable',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeAllLocalSidecars(): Promise<{
  checkedAt: string;
  summary: { onlineCount: number; readyCount: number; totalCount: number };
  orchestration: {
    dockerCoreUp: string;
    dockerAllUp: string;
    dockerDown: string;
    condaSetup: string;
    condaUp: string;
    scriptStatus: string;
  };
  sidecars: SidecarProbeItem[];
}> {
  const cgEndpoints = resolveLocalCellGemmaEndpoints();
  const wsiUrl = normalizeBaseUrl(process.env.WSI_TILE_SERVER_URL || '', 'http://127.0.0.1:8001');
  const dlSegUrl = normalizeBaseUrl(process.env.DL_SEG_SERVER_URL || '', 'http://127.0.0.1:8002');
  const vinaUrl = normalizeBaseUrl(process.env.VINA_DOCKING_URL || '', 'http://127.0.0.1:8003');
  const anndataUrl = normalizeBaseUrl(process.env.ANNDATA_BRIDGE_URL || '', 'http://127.0.0.1:8004');

  const [cgHealth, wsiProbe, dlProbe, vinaProbe, anndataProbe] = await Promise.all([
    checkLocalCellGemmaHealth(undefined, 1500),
    probeHttpSidecar({ url: wsiUrl, healthPath: '/wsi/health' }),
    probeHttpSidecar({ url: dlSegUrl, healthPath: '/health' }),
    probeHttpSidecar({ url: vinaUrl, healthPath: '/vina/health' }),
    probeHttpSidecar({ url: anndataUrl, healthPath: '/anndata/health' }),
  ]);

  const sidecars: SidecarProbeItem[] = [
    {
      id: 'cellgemma',
      name: 'CellGemma Foundation Engine',
      description: 'Local google/cellgemma-e4b cellular perturbation & pathology reasoning server',
      port: Number(new URL(cgEndpoints.origin).port || 8000),
      url: cgEndpoints.origin,
      healthPath: '/health',
      dockerService: 'cellgemma',
      profile: 'gpu',
      online: cgHealth.status !== 'offline',
      ready: cgHealth.ready,
      latencyMs: cgHealth.latencyMs ?? 0,
      detail: cgHealth.ready
        ? `Ready (${cgHealth.modelVersion || 'google/cellgemma-e4b'} on ${cgHealth.device || 'local'})`
        : cgHealth.lastError || `Status: ${cgHealth.status}`,
      capabilities: ['perturbation_prediction', 'pathology_reasoning', 'cell_sentence_decoding'],
      launchCommand: 'uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000',
    },
    {
      id: 'openslide_wsi',
      name: 'OpenSlide / DeepZoom WSI Server',
      description: 'Gigapixel whole-slide image (.svs, .ndpi, .mrxs, .tiff) pyramid tile streamer',
      port: Number(new URL(wsiUrl).port || 8001),
      url: wsiUrl,
      healthPath: '/wsi/health',
      dockerService: 'wsi-tile-server',
      profile: 'core',
      online: wsiProbe.online,
      ready: Boolean(wsiProbe.online && wsiProbe.payload?.openslide_available),
      latencyMs: wsiProbe.latencyMs,
      detail: wsiProbe.online
        ? wsiProbe.payload?.openslide_available
          ? `OpenSlide ${String(wsiProbe.payload.openslide_version || '')} active`
          : 'Server online (install libopenslide0 / openslide-python for native SVS/NDPI)'
        : 'Offline (built-in calibration pyramid & PNG/JPEG viewer remain active)',
      capabilities: ['deepzoom_tiles', 'svs_ndpi_mrxs', 'roi_extraction'],
      launchCommand: 'uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001',
    },
    {
      id: 'dl_seg',
      name: 'DL Nuclear Segmentation Sidecar',
      description: 'Cellpose, StarDist, and HoVer-Net nuclear instance segmentation & mitosis detection',
      port: Number(new URL(dlSegUrl).port || 8002),
      url: dlSegUrl,
      healthPath: '/health',
      dockerService: 'dl-seg-server',
      profile: 'gpu',
      online: dlProbe.online,
      ready: Boolean(
        dlProbe.online && Array.isArray(dlProbe.payload?.backends) && dlProbe.payload.backends.length > 0
      ),
      latencyMs: dlProbe.latencyMs,
      detail: dlProbe.online
        ? `Online (backends: ${
            Array.isArray(dlProbe.payload?.backends) && dlProbe.payload.backends.length > 0
              ? dlProbe.payload.backends.join(', ')
              : 'none installed'
          })`
        : 'Offline (Engine A deterministic Ruifrok-Otsu segmentation remains active)',
      capabilities: ['cellpose', 'stardist', 'hovernet', 'mitotic_flagging'],
      launchCommand: 'uvicorn scripts.dl_seg_server:app --host 127.0.0.1 --port 8002',
    },
    {
      id: 'vina_docking',
      name: 'AutoDock Vina 3D Docking Sidecar',
      description: 'Local RDKit + AutoDock Vina ligand-receptor binding affinity (kcal/mol) engine',
      port: Number(new URL(vinaUrl).port || 8003),
      url: vinaUrl,
      healthPath: '/vina/health',
      dockerService: 'vina-docking-server',
      profile: 'core',
      online: vinaProbe.online,
      ready: Boolean(vinaProbe.online && vinaProbe.payload?.vina_available && vinaProbe.payload?.rdkit_available),
      latencyMs: vinaProbe.latencyMs,
      detail: vinaProbe.online
        ? vinaProbe.payload?.vina_available && vinaProbe.payload?.rdkit_available
          ? 'AutoDock Vina + RDKit ready'
          : 'Server online (install vina + rdkit packages for native docking)'
        : 'Offline (3D RCSB/AlphaFold viewer & pocket complementarity scoring remain active)',
      capabilities: ['autodock_vina', 'rdkit_3d_conformer', 'binding_affinity_kcal_mol'],
      launchCommand: 'uvicorn scripts.vina_docking_server:app --host 127.0.0.1 --port 8003',
    },
    {
      id: 'anndata',
      name: 'AnnData (.h5ad) Single-Cell Bridge',
      description: 'Native HDF5 .h5ad / Scanpy parser for scRNA-seq and spatial transcriptomics',
      port: Number(new URL(anndataUrl).port || 8004),
      url: anndataUrl,
      healthPath: '/anndata/health',
      dockerService: 'anndata-bridge',
      profile: 'core',
      online: anndataProbe.online,
      ready: Boolean(anndataProbe.online && (anndataProbe.payload?.ready || anndataProbe.payload?.anndata_available)),
      latencyMs: anndataProbe.latencyMs,
      detail: anndataProbe.online
        ? anndataProbe.payload?.anndata_available
          ? 'AnnData / Scanpy parser ready'
          : 'Server online (install anndata package for .h5ad ingestion)'
        : 'Offline (native 10x .mtx & CSV/TSV ingestion remain active)',
      capabilities: ['h5ad_parsing', 'scanpy_embeddings', 'spatial_coordinates'],
      launchCommand: 'uvicorn scripts.anndata_bridge:app --host 127.0.0.1 --port 8004',
    },
  ];

  return {
    checkedAt: new Date().toISOString(),
    summary: {
      onlineCount: sidecars.filter((s) => s.online).length,
      readyCount: sidecars.filter((s) => s.ready).length,
      totalCount: sidecars.length,
    },
    orchestration: {
      dockerCoreUp: 'docker compose -f docker-compose.sidecars.yml up -d --build',
      dockerAllUp: 'docker compose -f docker-compose.sidecars.yml --profile gpu up -d --build',
      dockerDown: 'docker compose -f docker-compose.sidecars.yml --profile gpu down',
      condaSetup: './scripts/sidecars.sh conda-setup',
      condaUp: './scripts/sidecars.sh conda-up',
      scriptStatus: './scripts/sidecars.sh status',
    },
    sidecars,
  };
}

sidecarRouter.get('/sidecars/status', optionalAuth, async (_req: Request, res: Response) => {
  const report = await probeAllLocalSidecars();
  res.json(report);
});
