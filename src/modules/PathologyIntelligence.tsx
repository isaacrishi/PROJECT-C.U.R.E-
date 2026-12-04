import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Columns,
  Cpu,
  FolderOpen,
  Layers,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { CellGemmaPathologyPanel } from '../components/CellGemmaPathologyPanel';
import { DeepZoomWsiViewer } from '../components/DeepZoomWsiViewer';
import { ElectronicSignoffPanel } from '../components/ElectronicSignoffPanel';
import { LimsConnectorPanel } from '../components/LimsConnectorPanel';
import type { CellGemmaConfig, CellGemmaConnectionStatus } from '../services/cellGemmaService';
import type { User } from '../types';

interface PathologyImageRow {
  id: string;
  title: string;
  filename: string;
  mime_type: string;
  file_size: number;
  stain_type: string;
  magnification: string;
  tissue_origin: string;
  notes: string;
  model_connected: string;
  created_at: string;
}

interface ImageAnnotationRow {
  id: string;
  label: string;
  annotation_type: string;
  region_json: string;
  measurement_source: string;
  notes: string;
  author_name: string;
  created_at: string;
}

interface RoiOpticalMetrics {
  pixelsSampled: number;
  meanLuminance: number;
  hematoxylinIndex: number;
  eosinIndex: number;
  darkNucleiPixelPct: number;
  regionLabel: string;
}

interface PathologyIntelligenceProps {
  user: User | null;
  activeProjectId: string | null;
  cellGemmaConfig?: CellGemmaConfig;
  cellGemmaStatus?: CellGemmaConnectionStatus;
  onOpenCellGemmaSettings?: () => void;
  onOpenAuth: () => void;
}

export const PathologyIntelligence: React.FC<PathologyIntelligenceProps> = ({
  user,
  activeProjectId,
  cellGemmaConfig,
  cellGemmaStatus,
  onOpenCellGemmaSettings,
  onOpenAuth,
}) => {
  const [images, setImages] = useState<PathologyImageRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [annotations, setAnnotations] = useState<ImageAnnotationRow[]>([]);

  const [title, setTitle] = useState('');
  const [stainType, setStainType] = useState('H&E');
  const [magnification, setMagnification] = useState('20x');
  const [tissueOrigin, setTissueOrigin] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  // OpenSlide / DeepZoom WSI state
  const [wsiStatus, setWsiStatus] = useState<{
    openslideServerOnline: boolean;
    openslideAvailable: boolean;
    openslideVersion: string | null;
    tileServerUrl: string;
    launchCommand: string;
  } | null>(null);
  const [wsiSlideMeta, setWsiSlideMeta] = useState<{
    mode: string;
    dziUrl?: string;
    width?: number;
    height?: number;
    mpp_x?: number | null;
    objective_power?: number | null;
    error?: string;
  } | null>(null);
  const [useCalibrationPyramid, setUseCalibrationPyramid] = useState(false);
  const [localWsiPath, setLocalWsiPath] = useState('');
  const [registeringLocalWsi, setRegisteringLocalWsi] = useState(false);

  // Viewer ROI & Engine A state
  const [drawRoiMode, setDrawRoiMode] = useState(false);
  const [roiDraft, setRoiDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const captureViewerCanvasRef = useRef<() => HTMLCanvasElement | null>(() => null);
  const [opticalMetrics, setOpticalMetrics] = useState<RoiOpticalMetrics | null>(null);
  const [cellularResult, setCellularResult] = useState<any | null>(null);
  const [cellularBusy, setCellularBusy] = useState(false);
  const [showCellOverlay, setShowCellOverlay] = useState(true);
  const [cellularIsBenchmark, setCellularIsBenchmark] = useState(false);
  const [segEngine, setSegEngine] = useState<'ruifrok_otsu' | 'stardist' | 'cellpose' | 'hovernet'>('ruifrok_otsu');
  const [dlSegStatus, setDlSegStatus] = useState<{ online: boolean; availableBackends: string[]; sidecarUrl: string } | null>(null);

  const [roiLabel, setRoiLabel] = useState('');
  const [roiNotes, setRoiNotes] = useState('');

  const loadImages = async () => {
    if (!user) {
      setImages([]);
      setSelectedId(null);
      setCompareId(null);
      setAnnotations([]);
      return;
    }
    try {
      const q = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const res = await apiFetch<{ images: PathologyImageRow[] }>(`/api/pathology/images${q}`);
      setImages(res.images);
      if (res.images.length > 0 && (!selectedId || !res.images.some((i) => i.id === selectedId))) {
        setSelectedId(res.images[0].id);
      } else if (res.images.length === 0) {
        setSelectedId(null);
      }
      if (compareId && !res.images.some((i) => i.id === compareId)) {
        setCompareId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load histopathology slides');
    }
  };

  useEffect(() => {
    loadImages();
    apiFetch<any>('/api/wsi/status')
      .then((s) => setWsiStatus(s))
      .catch(() => setWsiStatus(null));
    apiFetch<any>('/api/dl-seg/status')
      .then((s) => setDlSegStatus(s))
      .catch(() => setDlSegStatus(null));
  }, [user?.id, activeProjectId]);

  useEffect(() => {
    setOpticalMetrics(null);
    setCellularResult(null);
    setCellularIsBenchmark(false);
    setWsiSlideMeta(null);
    if (!selectedId || !user) {
      setAnnotations([]);
      return;
    }
    apiFetch<{ annotations: ImageAnnotationRow[] }>(`/api/pathology/images/${selectedId}/annotations`)
      .then((res) => setAnnotations(res.annotations))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load ROI annotations');
      });

    apiFetch<any>(`/api/wsi/slides/${selectedId}/metadata`)
      .then((meta) => setWsiSlideMeta(meta))
      .catch((err) => {
        setWsiSlideMeta({
          mode: 'openslide_offline',
          error: err instanceof Error ? err.message : 'Unable to probe slide WSI metadata.',
        });
      });
  }, [selectedId, user?.id]);

  const handleRegisterLocalWsi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return onOpenAuth();
    if (!localWsiPath.trim()) return;
    setRegisteringLocalWsi(true);
    setError('');
    try {
      const res = await apiFetch<{ image: PathologyImageRow }>('/api/wsi/register-local', {
        method: 'POST',
        body: JSON.stringify({
          filePath: localWsiPath.trim(),
          title: title.trim() || undefined,
          stainType,
          magnification: magnification || '40x WSI',
          tissueOrigin,
          projectId: activeProjectId,
        }),
      });
      setLocalWsiPath('');
      setTitle('');
      setUseCalibrationPyramid(false);
      await loadImages();
      setSelectedId(res.image.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register local WSI slide.');
    } finally {
      setRegisteringLocalWsi(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!user) return onOpenAuth();
    setUploading(true);
    setError('');
    try {
      const form = new FormData();
      form.append('image', file);
      form.append('title', title.trim() || file.name);
      form.append('stainType', stainType);
      form.append('magnification', magnification);
      form.append('tissueOrigin', tissueOrigin);
      if (activeProjectId) form.append('projectId', activeProjectId);
      const res = await apiFetch<{ image: PathologyImageRow }>('/api/pathology/upload', {
        method: 'POST',
        body: form,
      });
      setTitle('');
      setTissueOrigin('');
      setUseCalibrationPyramid(false);
      await loadImages();
      setSelectedId(res.image.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleDeleteImage = async (id: string) => {
    try {
      await apiFetch(`/api/pathology/images/${id}`, { method: 'DELETE' });
      if (compareId === id) setCompareId(null);
      await loadImages();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete slide');
    }
  };

  const handleDeleteAnnotation = async (annId: string) => {
    if (!selectedId) return;
    try {
      await apiFetch(`/api/pathology/annotations/${annId}`, { method: 'DELETE' });
      const res = await apiFetch<{ annotations: ImageAnnotationRow[] }>(`/api/pathology/images/${selectedId}/annotations`);
      setAnnotations(res.annotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete annotation');
    }
  };

  const extractViewportPixels = (maxDim: number): { width: number; height: number; data: Uint8ClampedArray } | null => {
    const osdCanvas = captureViewerCanvasRef.current();
    if (!osdCanvas || osdCanvas.width === 0 || osdCanvas.height === 0) return null;

    const sx = roiDraft && roiDraft.w > 2 ? Math.floor((roiDraft.x / 100) * osdCanvas.width) : 0;
    const sy = roiDraft && roiDraft.h > 2 ? Math.floor((roiDraft.y / 100) * osdCanvas.height) : 0;
    const sw = roiDraft && roiDraft.w > 2 ? Math.max(8, Math.floor((roiDraft.w / 100) * osdCanvas.width)) : osdCanvas.width;
    const sh = roiDraft && roiDraft.h > 2 ? Math.max(8, Math.floor((roiDraft.h / 100) * osdCanvas.height)) : osdCanvas.height;

    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(32, Math.round(sw * scale));
    const outH = Math.max(32, Math.round(sh * scale));

    const offscreen = document.createElement('canvas');
    offscreen.width = outW;
    offscreen.height = outH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(osdCanvas, sx, sy, Math.min(osdCanvas.width - sx, sw), Math.min(osdCanvas.height - sy, sh), 0, 0, outW, outH);
    return {
      width: outW,
      height: outH,
      data: ctx.getImageData(0, 0, outW, outH).data,
    };
  };

  const measureOpticalStainDensity = () => {
    const sample = extractViewportPixels(512);
    if (!sample) {
      setError('Wait for the DeepZoom slide viewport to render before measuring optical stain density.');
      return;
    }
    setError('');
    const data = sample.data;
    const totalPixels = data.length / 4;
    if (totalPixels === 0) return;

    let lumSum = 0;
    let blueDominantSum = 0;
    let pinkDominantSum = 0;
    let darkNucleiCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lumSum += lum;
      if (b > g && lum < 0.65) blueDominantSum += (b - g) / 255;
      if (r > g) pinkDominantSum += (r - g) / 255;
      if (lum < 0.42) darkNucleiCount++;
    }

    setOpticalMetrics({
      pixelsSampled: totalPixels,
      meanLuminance: Number(((lumSum / totalPixels) * 100).toFixed(1)),
      hematoxylinIndex: Number((blueDominantSum / totalPixels).toFixed(3)),
      eosinIndex: Number((pinkDominantSum / totalPixels).toFixed(3)),
      darkNucleiPixelPct: Number(((darkNucleiCount / totalPixels) * 100).toFixed(1)),
      regionLabel: roiDraft && roiDraft.w > 2 ? 'Drawn WSI ROI Box' : 'Visible DeepZoom Viewport',
    });
  };

  const runCellularSegmentation = async (useSyntheticBenchmark = false) => {
    if (!user) return onOpenAuth();
    setCellularBusy(true);
    setError('');
    try {
      if (!useSyntheticBenchmark && segEngine !== 'ruifrok_otsu') {
        const sample = extractViewportPixels(256);
        if (!sample) {
          setError('Load a slide or launch the 16K Calibration DeepZoom Pyramid before running deep-learning nuclear segmentation.');
          setCellularBusy(false);
          return;
        }
        const dlRes = await apiFetch<{ analysis: any }>('/api/dl-seg/segment', {
          method: 'POST',
          body: JSON.stringify({
            width: sample.width,
            height: sample.height,
            pixels: Array.from(sample.data),
            model: segEngine,
            micronsPerPixel: wsiSlideMeta?.mpp_x || (selectedImg?.magnification?.includes('40') ? 0.25 : 0.5),
          }),
        });
        setCellularResult(dlRes.analysis);
        setCellularIsBenchmark(false);
        setShowCellOverlay(true);
        return;
      }

      let bodyPayload: Record<string, unknown>;
      if (useSyntheticBenchmark) {
        bodyPayload = {
          projectId: activeProjectId,
          useSyntheticBenchmark: true,
          benchmarkSeed: 202604,
          stainMode: 'he_hematoxylin',
          micronsPerPixel: 0.25,
        };
      } else {
        const sample = extractViewportPixels(256);
        if (!sample) {
          setError('Load a slide or launch the 16K Calibration DeepZoom Pyramid first, or run Synthetic Phantom Calibration.');
          setCellularBusy(false);
          return;
        }
        bodyPayload = {
          projectId: activeProjectId,
          imageId: useCalibrationPyramid ? undefined : selectedImg?.id,
          width: sample.width,
          height: sample.height,
          pixels: Array.from(sample.data),
          channelMode: 'rgba',
          stainMode: 'he_hematoxylin',
          micronsPerPixel: wsiSlideMeta?.mpp_x || (selectedImg?.magnification?.includes('40') ? 0.25 : 0.5),
        };
      }

      const res = await apiFetch<{ analysis: any; groundTruthSummary?: any }>(
        '/api/engines/cellular/analyze',
        {
          method: 'POST',
          body: JSON.stringify(bodyPayload),
        }
      );
      setCellularResult(res.analysis);
      setCellularIsBenchmark(Boolean(useSyntheticBenchmark));
      setShowCellOverlay(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cellular segmentation engine failed.');
    } finally {
      setCellularBusy(false);
    }
  };

  const saveAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedId) return;
    if (!roiLabel.trim()) return;
    try {
      await apiFetch(`/api/pathology/images/${selectedId}/annotations`, {
        method: 'POST',
        body: JSON.stringify({
          label: roiLabel.trim(),
          annotation_type: roiDraft ? 'manual_roi_box' : 'manual_observation',
          region: roiDraft ?? { noteOnly: true },
          notes: roiNotes.trim(),
        }),
      });
      setRoiLabel('');
      setRoiNotes('');
      setRoiDraft(null);
      setDrawRoiMode(false);
      const res = await apiFetch<{ annotations: ImageAnnotationRow[] }>(`/api/pathology/images/${selectedId}/annotations`);
      setAnnotations(res.annotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save annotation');
    }
  };

  const selectedImg = images.find((i) => i.id === selectedId) || null;
  const compareImg = images.find((i) => i.id === compareId) || null;

  const isSelectedGigapixelWsi = Boolean(
    selectedImg &&
      (/\.(svs|ndpi|mrxs|scn|bif|vms|vmu|tif|tiff)$/i.test(selectedImg.filename) ||
        selectedImg.mime_type === 'application/x-wsi-openslide' ||
        selectedImg.mime_type === 'image/tiff')
  );

  const deepZoomMode: 'calibration_dzi' | 'openslide_dzi' | 'standard_image' | 'empty' = useCalibrationPyramid
    ? 'calibration_dzi'
    : !selectedImg
      ? 'empty'
      : isSelectedGigapixelWsi
        ? wsiSlideMeta?.mode === 'openslide_deepzoom' && wsiSlideMeta.dziUrl
          ? 'openslide_dzi'
          : 'empty'
        : 'standard_image';

  const deepZoomSourceUrl =
    deepZoomMode === 'calibration_dzi'
      ? '/api/wsi/calibration/slide.dzi'
      : deepZoomMode === 'openslide_dzi'
        ? wsiSlideMeta?.dziUrl || null
        : deepZoomMode === 'standard_image' && selectedImg
          ? `/api/pathology/images/${selectedImg.id}/file`
          : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Pathology Intelligence · OpenSlide DeepZoom &amp; CellGemma Core</h1>
          <p className="text-xs text-slate-400 mt-1">
            Gigapixel OpenSlide / DeepZoom whole-slide viewer (.svs, .ndpi, .mrxs, .tiff, .png, .jpg) paired with Engine A morphometry, stain optics &amp; authoritative local CellGemma pathology reasoning
          </p>
        </div>
        <div className="text-[11px] font-mono text-amber-300 border border-amber-800/60 bg-amber-950/30 px-3 py-1.5 rounded">
          Exploratory Research Only — Not for diagnostic, malignancy, or clinical treatment decisions
        </div>
      </div>

      {error && (
        <div className="p-3 border border-rose-800/60 bg-rose-950/30 rounded text-xs text-rose-300">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Upload, Local Disk WSI Registration & Slide List */}
        <aside className="lg:col-span-1 space-y-4">
          <div className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-2.5">
            <div className="text-xs font-semibold text-slate-200">Upload Histopathology / WSI Slide</div>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Slide title / sample ID"
              className="w-full px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-100"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={stainType}
                onChange={(e) => setStainType(e.target.value)}
                placeholder="Stain (H&E, IHC)"
                className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
              <input
                value={magnification}
                onChange={(e) => setMagnification(e.target.value)}
                placeholder="Mag (20x, 40x)"
                className="px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
            </div>
            <input
              value={tissueOrigin}
              onChange={(e) => setTissueOrigin(e.target.value)}
              placeholder="Tissue origin (e.g., Lung adenocarcinoma)"
              className="w-full px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-100"
            />
            <label className="flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> {uploading ? 'Uploading...' : 'Select SVS / NDPI / TIFF / PNG'}
              <input
                type="file"
                accept=".svs,.ndpi,.mrxs,.scn,.bif,.tif,.tiff,.png,.jpg,.jpeg,image/png,image/jpeg,image/tiff"
                onChange={handleUpload}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => setUseCalibrationPyramid((v) => !v)}
              className={`w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[11px] font-mono rounded border ${
                useCalibrationPyramid
                  ? 'border-emerald-600 bg-emerald-950/40 text-emerald-200'
                  : 'border-slate-700 hover:border-cyan-500 text-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              {useCalibrationPyramid ? '16K Calibration WSI Active' : 'Load 16K Calibration WSI Pyramid'}
            </button>
          </div>

          {/* Local Disk Gigapixel WSI Registration */}
          <form onSubmit={handleRegisterLocalWsi} className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-cyan-400" /> Local Disk Gigapixel WSI
              </span>
              <span className={`font-mono text-[10px] ${wsiStatus?.openslideAvailable ? 'text-emerald-400' : 'text-amber-400'}`}>
                {wsiStatus?.openslideAvailable ? 'OpenSlide Ready' : 'OpenSlide Standby'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Mount multi-GB <span className="font-mono text-slate-300">.svs / .ndpi / .mrxs</span> files directly from local workstation disk without copying over HTTP.
            </p>
            <input
              value={localWsiPath}
              onChange={(e) => setLocalWsiPath(e.target.value)}
              placeholder="/path/to/TCGA-slide.svs"
              className="w-full px-2.5 py-1.5 font-mono text-[11px] bg-[#070B12] border border-slate-800 rounded text-slate-100"
            />
            <button
              type="submit"
              disabled={registeringLocalWsi || !localWsiPath.trim()}
              className="w-full py-1.5 border border-cyan-800/80 hover:border-cyan-500 bg-cyan-950/30 text-cyan-200 rounded font-medium text-[11px] disabled:opacity-50"
            >
              {registeringLocalWsi ? 'Mounting Slide...' : 'Mount Local WSI Path'}
            </button>
            <div className="font-mono text-[10px] text-slate-500 break-all">
              Tile Server: {wsiStatus?.tileServerUrl || 'http://127.0.0.1:8001'}
            </div>
          </form>

          {/* OMERO / DICOMweb Slide Repository Sync */}
          <LimsConnectorPanel
            user={user}
            activeProjectId={activeProjectId}
            mode="wsi_repository"
            onOpenAuth={onOpenAuth}
          />

          <div className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Uploaded &amp; Mounted Slides ({images.length})
            </div>
            {images.length === 0 ? (
              <p className="text-xs text-slate-500">No histopathology images uploaded.</p>
            ) : (
              images.map((img) => (
                <div
                  key={img.id}
                  className={`flex items-start justify-between gap-2 p-2.5 rounded border text-xs ${
                    !useCalibrationPyramid && selectedId === img.id
                      ? 'border-cyan-600/80 bg-[#070B12] text-slate-100'
                      : 'border-slate-800/70 bg-[#0A0F18] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <button
                    onClick={() => {
                      setUseCalibrationPyramid(false);
                      setSelectedId(img.id);
                    }}
                    className="flex-1 text-left min-w-0"
                  >
                    <div className="font-medium truncate">{img.title}</div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                      {img.stain_type} · {img.magnification} · {(img.file_size / 1024).toFixed(1)} KB
                    </div>
                  </button>
                  <button
                    onClick={() => handleDeleteImage(img.id)}
                    title="Delete slide"
                    className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Main OpenSeadragon DeepZoom WSI Viewer & ROI Annotator */}
        <div className="lg:col-span-3 space-y-4">
          <div className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-3">
            {/* Analysis Action Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={measureOpticalStainDensity}
                  disabled={deepZoomMode === 'empty'}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs border border-teal-700 text-teal-300 hover:bg-teal-950/40 rounded disabled:opacity-40 whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" /> Measure Stain Optical Density
                </button>
                <select
                  value={segEngine}
                  onChange={(e) => setSegEngine(e.target.value as any)}
                  title="Select deterministic Engine A or local Python DL nuclear segmentation sidecar"
                  className="px-2 py-1.5 text-xs font-mono bg-[#070B12] border border-slate-700 rounded text-slate-200"
                >
                  <option value="ruifrok_otsu">Engine A: Ruifrok-Otsu (Built-in)</option>
                  <option value="stardist">DL Sidecar: StarDist {dlSegStatus?.online ? '(Online)' : '(Standby)'}</option>
                  <option value="cellpose">DL Sidecar: Cellpose {dlSegStatus?.online ? '(Online)' : '(Standby)'}</option>
                  <option value="hovernet">DL Sidecar: HoVer-Net {dlSegStatus?.online ? '(Online)' : '(Standby)'}</option>
                </select>
                <button
                  onClick={() => runCellularSegmentation(false)}
                  disabled={cellularBusy || deepZoomMode === 'empty'}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs border border-cyan-600 bg-cyan-950/40 text-cyan-200 hover:bg-cyan-900/50 rounded disabled:opacity-40 whitespace-nowrap"
                >
                  <Cpu className="w-3.5 h-3.5" />{' '}
                  {cellularBusy
                    ? 'Segmenting...'
                    : segEngine === 'ruifrok_otsu'
                      ? 'Run Engine A Cell Segmentation'
                      : `Run ${segEngine.toUpperCase()} DL Nuclei`}
                </button>
                <button
                  onClick={() => runCellularSegmentation(true)}
                  disabled={cellularBusy}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs border border-amber-700/80 text-amber-300 hover:bg-amber-950/30 rounded disabled:opacity-40 whitespace-nowrap"
                >
                  Synthetic Phantom Calibration
                </button>
                <button
                  onClick={() => setCompareMode((v) => !v)}
                  className={`flex items-center gap-1 px-2.5 py-1.5 text-xs border rounded whitespace-nowrap ${
                    compareMode
                      ? 'border-teal-500 bg-teal-950/50 text-teal-300'
                      : 'border-slate-700 text-slate-200 hover:border-teal-500'
                  }`}
                >
                  <Columns className="w-3.5 h-3.5" /> Compare Slides
                </button>
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                {useCalibrationPyramid
                  ? 'Calibration DeepZoom Pyramid · 16,384 × 16,384 px (H&E)'
                  : selectedImg
                    ? `${selectedImg.filename} · ${selectedImg.tissue_origin || 'Origin N/A'}`
                    : 'No slide selected'}
              </div>
            </div>

            {/* OpenSeadragon Viewport (+ Optional Side-by-Side Comparison) */}
            <div className={`grid gap-3 ${compareMode ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
              <DeepZoomWsiViewer
                mode={deepZoomMode}
                sourceUrl={deepZoomSourceUrl}
                slideTitle={useCalibrationPyramid ? 'Calibration 16K H&E WSI' : selectedImg?.title}
                micronsPerPixel={wsiSlideMeta?.mpp_x || (selectedImg?.magnification?.includes('40') ? 0.25 : 0.5)}
                slideDimensions={
                  useCalibrationPyramid
                    ? { width: 16384, height: 16384 }
                    : wsiSlideMeta?.width && wsiSlideMeta?.height
                      ? { width: wsiSlideMeta.width, height: wsiSlideMeta.height }
                      : null
                }
                drawRoiMode={drawRoiMode}
                onToggleDrawRoi={() => setDrawRoiMode((v) => !v)}
                roiDraft={roiDraft}
                onChangeRoiDraft={setRoiDraft}
                annotations={useCalibrationPyramid ? [] : annotations}
                cellularOverlay={!cellularIsBenchmark ? cellularResult : null}
                showCellOverlay={showCellOverlay}
                onViewerCanvasReady={(fn) => {
                  captureViewerCanvasRef.current = fn;
                }}
                offlineHint={
                  !useCalibrationPyramid && isSelectedGigapixelWsi && wsiSlideMeta?.error ? wsiSlideMeta.error : null
                }
              />

              {compareMode && (
                <div className="h-[480px] border border-slate-800 bg-[#05080E] rounded flex flex-col">
                  <div className="p-2 border-b border-slate-800">
                    <select
                      value={compareId || ''}
                      onChange={(e) => setCompareId(e.target.value)}
                      className="w-full px-2 py-1 text-xs bg-[#0D131F] border border-slate-800 rounded text-slate-200"
                    >
                      <option value="">Select comparison slide...</option>
                      {images.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.title} ({i.stain_type})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1 flex items-center justify-center overflow-hidden">
                    {compareImg ? (
                      /\.(svs|ndpi|mrxs|scn|bif|tif|tiff)$/i.test(compareImg.filename) ? (
                        <div className="p-4 text-center text-xs space-y-1">
                          <div className="font-mono text-cyan-400">OpenSlide WSI ({compareImg.filename})</div>
                          <p className="text-slate-400">
                            Select this gigapixel WSI as the primary slide to stream multi-level DeepZoom tiles.
                          </p>
                        </div>
                      ) : (
                        <img
                          src={`/api/pathology/images/${compareImg.id}/file`}
                          alt={compareImg.title}
                          className="w-full h-full object-contain"
                        />
                      )
                    ) : (
                      <span className="text-xs text-slate-500">Choose a second slide to compare morphology</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Manual ROI Annotation Form */}
            <form onSubmit={saveAnnotation} className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-2.5 text-xs">
              <div className="font-mono text-[11px] text-cyan-400">
                Manual Tissue-Region Annotation (Human-Entered)
              </div>
              <input
                value={roiLabel}
                onChange={(e) => setRoiLabel(e.target.value)}
                placeholder="Region label (e.g., Stromal lymphocytic infiltrate)"
                className="w-full px-3 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
              <textarea
                rows={2}
                value={roiNotes}
                onChange={(e) => setRoiNotes(e.target.value)}
                placeholder="Morphological notes..."
                className="w-full px-3 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
              <button
                type="submit"
                disabled={!selectedId || !roiLabel.trim()}
                className="px-3.5 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-semibold rounded disabled:opacity-50"
              >
                Save Manual Annotation
              </button>

              {annotations.length > 0 && (
                <div className="pt-2 border-t border-slate-800 space-y-1.5 max-h-36 overflow-y-auto">
                  {annotations.map((a) => (
                    <div key={a.id} className="border border-slate-800 bg-[#070B12] p-2 rounded flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-200">
                          {a.label}{' '}
                          <span className="text-[10px] font-mono text-slate-500">· {a.measurement_source}</span>
                        </div>
                        {a.notes && <div className="text-slate-400 mt-0.5">{a.notes}</div>}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteAnnotation(a.id)}
                        title="Delete annotation"
                        className="text-slate-500 hover:text-rose-400 p-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </form>

            {/* Pixel Optical Density & Engine A Cellular Segmentation Panel */}
            <div className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-mono text-[11px] text-cyan-400">
                  Engine A · Deterministic Cellular Segmentation & Stain Quantification
                </div>
                {cellularResult && (
                  <button
                    onClick={() => setShowCellOverlay((v) => !v)}
                    className="text-[10px] font-mono text-slate-300 border border-slate-700 px-2 py-0.5 rounded"
                  >
                    {showCellOverlay ? 'Hide Overlay' : 'Show Overlay'}
                  </button>
                )}
              </div>

              {cellularResult && (
                <div className="border border-cyan-800/70 bg-[#070B12] rounded p-3 space-y-2 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-cyan-300">
                    <span>
                      {cellularIsBenchmark ? '[SYNTHETIC BENCHMARK PHANTOM]' : 'Slide Segmentation'} · {cellularResult.evidenceLevel}
                    </span>
                    <span>{cellularResult.executionMs} ms · Otsu T={cellularResult.thresholdUsed}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-200">
                    <div>Cells: <span className="text-cyan-300 font-bold">{cellularResult.cellCount}</span></div>
                    <div>Density: <span className="text-teal-300">{cellularResult.cellDensityPerMm2}/mm²</span></div>
                    <div>Mean Area: <span className="text-slate-100">{cellularResult.summary?.meanAreaUm2} µm²</span></div>
                    <div>Circularity: <span className="text-amber-300">{cellularResult.summary?.meanCircularity}</span></div>
                  </div>
                  {cellularResult.classCounts && (
                    <div className="grid grid-cols-4 gap-1.5 pt-1 text-[10px]">
                      <div className="px-2 py-1 rounded bg-rose-950/40 border border-rose-800/60 text-rose-200">
                        Tumor: {cellularResult.classCounts.tumor ?? 0}
                      </div>
                      <div className="px-2 py-1 rounded bg-cyan-950/40 border border-cyan-800/60 text-cyan-200">
                        Lymphocyte: {cellularResult.classCounts.lymphocyte ?? 0}
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-slate-300">
                        Stroma: {cellularResult.classCounts.stromal ?? 0}
                      </div>
                      <div className="px-2 py-1 rounded bg-amber-950/40 border border-amber-700/70 text-amber-200">
                        Mitotic: {cellularResult.classCounts.mitotic ?? 0}
                      </div>
                    </div>
                  )}
                  <div className="text-[10px] text-amber-300/90">
                    {cellularResult.disclaimer}
                  </div>
                  {cellularResult.cells?.length > 0 && (
                    <div className="max-h-32 overflow-y-auto border-t border-slate-800 pt-1.5">
                      <table className="w-full text-[10px] text-left">
                        <thead>
                          <tr className="text-slate-500">
                            <th>Cell #</th>
                            <th>Area (µm²)</th>
                            <th>Diam (µm)</th>
                            <th>Circ</th>
                            <th>Ecc</th>
                            <th>IOD</th>
                          </tr>
                        </thead>
                        <tbody className="text-slate-300">
                          {cellularResult.cells.slice(0, 15).map((c: any) => (
                            <tr key={c.id}>
                              <td>#{c.id}</td>
                              <td>{c.areaUm2}</td>
                              <td>{c.equivalentDiameterUm}</td>
                              <td>{c.circularity}</td>
                              <td>{c.eccentricity}</td>
                              <td>{c.integratedOpticalDensity}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {opticalMetrics ? (
                <div className="border border-teal-800/70 bg-[#070B12] rounded p-3 space-y-2 font-mono text-[11px]">
                  <div className="text-teal-300 flex justify-between">
                    <span>Measured Region: {opticalMetrics.regionLabel}</span>
                    <span>{opticalMetrics.pixelsSampled.toLocaleString()} px</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-slate-200">
                    <div>Basophilia (Hematoxylin): <span className="text-cyan-300">{opticalMetrics.hematoxylinIndex}</span></div>
                    <div>Eosinophilia (Eosin): <span className="text-rose-300">{opticalMetrics.eosinIndex}</span></div>
                    <div>Mean Luminance: <span className="text-slate-100">{opticalMetrics.meanLuminance}%</span></div>
                    <div>Dark Chromatin Area: <span className="text-amber-300">{opticalMetrics.darkNucleiPixelPct}%</span></div>
                  </div>
                </div>
              ) : !cellularResult ? (
                <div className="p-2.5 border border-slate-800 bg-[#070B12] rounded font-mono text-[11px] text-slate-300">
                  Run Engine A Ruifrok-Johnston H&E Deconvolution + Otsu Connected-Components Cell Segmentation on any loaded PNG/JPEG slide or Synthetic Benchmark Phantom.
                </div>
              ) : null}
              <p className="text-slate-400 leading-relaxed">
                LEVEL 4 computational morphometry only — never intended for clinical diagnosis or malignancy grading without validated pathology review.
              </p>
            </div>
          </div>

          {/* Central CellGemma Integration Layer -> Pathology Reasoning Engine -> Research Intelligence */}
          <CellGemmaPathologyPanel
            user={user}
            activeProjectId={activeProjectId}
            selectedImage={selectedImg}
            cellularResult={cellularResult}
            opticalMetrics={opticalMetrics}
            roiAnnotations={annotations.map((a) => ({ label: a.label, notes: a.notes }))}
            cellGemmaConfig={cellGemmaConfig}
            cellGemmaStatus={cellGemmaStatus}
            onOpenCellGemmaSettings={onOpenCellGemmaSettings}
            onOpenAuth={onOpenAuth}
            onSlideAnalyzed={loadImages}
          />

          {/* 21 CFR Part 11 Cryptographic Pathology Sign-Off */}
          <ElectronicSignoffPanel
            user={user}
            activeProjectId={activeProjectId}
            entityType="pathology_report"
            entityId={selectedImg?.id || (useCalibrationPyramid ? 'calibration_wsi_16k' : 'pathology_session')}
            entityTitle={selectedImg?.title || (useCalibrationPyramid ? '16K Calibration H&E WSI Report' : 'Active Pathology Review')}
            payloadSnapshot={{
              slideId: selectedImg?.id || 'calibration',
              segmentationEngine: segEngine,
              cellCount: cellularResult?.cellCount ?? null,
              opticalMetrics,
              annotationCount: annotations.length,
            }}
            onOpenAuth={onOpenAuth}
          />
        </div>
      </div>
    </div>
  );
};
