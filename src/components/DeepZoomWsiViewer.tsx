import React, { useEffect, useRef, useState } from 'react';
import OpenSeadragon from 'openseadragon';
import {
  Crosshair,
  Layers,
  Maximize2,
  MousePointerSquareDashed,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export interface NormalizedRoiBox {
  x: number; // 0..100 percent of viewport container
  y: number;
  w: number;
  h: number;
}

export interface WsiAnnotationOverlay {
  id: string;
  label: string;
  region_json: string;
}

export interface DeepZoomWsiViewerProps {
  /** 'calibration_dzi' | 'openslide_dzi' | 'standard_image' | 'empty' */
  mode: 'calibration_dzi' | 'openslide_dzi' | 'standard_image' | 'empty';
  /** DZI URL (for calibration_dzi / openslide_dzi) or image URL (for standard_image) */
  sourceUrl: string | null;
  slideTitle?: string;
  micronsPerPixel?: number;
  slideDimensions?: { width: number; height: number } | null;
  drawRoiMode: boolean;
  onToggleDrawRoi: () => void;
  roiDraft: NormalizedRoiBox | null;
  onChangeRoiDraft: (roi: NormalizedRoiBox | null) => void;
  annotations: WsiAnnotationOverlay[];
  cellularOverlay?: {
    width: number;
    height: number;
    cells: Array<{ id: number; centroidX: number; centroidY: number; bbox: { x: number; y: number; w: number; h: number } }>;
  } | null;
  showCellOverlay: boolean;
  onViewerCanvasReady?: (captureFn: () => HTMLCanvasElement | null) => void;
  offlineHint?: string | null;
}

export const DeepZoomWsiViewer: React.FC<DeepZoomWsiViewerProps> = ({
  mode,
  sourceUrl,
  slideTitle,
  micronsPerPixel = 0.25,
  slideDimensions,
  drawRoiMode,
  onToggleDrawRoi,
  roiDraft,
  onChangeRoiDraft,
  annotations,
  cellularOverlay,
  showCellOverlay,
  onViewerCanvasReady,
  offlineHint,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);
  const roiOverlayRef = useRef<HTMLDivElement | null>(null);
  const roiStartRef = useRef<{ x: number; y: number } | null>(null);

  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(slideDimensions ?? null);
  const [cursorCoords, setCursorCoords] = useState<{ x: number; y: number } | null>(null);
  const [loadError, setLoadError] = useState<string>('');
  const [showNavigator, setShowNavigator] = useState<boolean>(true);

  useEffect(() => {
    if (slideDimensions) setImageDims(slideDimensions);
  }, [slideDimensions]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mode === 'empty' || !sourceUrl) {
      if (viewerRef.current) {
        viewerRef.current.destroy();
        viewerRef.current = null;
      }
      onViewerCanvasReady?.(() => null);
      return;
    }

    setLoadError('');
    if (viewerRef.current) {
      viewerRef.current.destroy();
      viewerRef.current = null;
    }

    const tileSources: any =
      mode === 'standard_image'
        ? {
            type: 'image',
            url: sourceUrl,
            buildPyramid: true,
          }
        : sourceUrl;

    const viewer = OpenSeadragon({
      element: el,
      tileSources,
      showNavigationControl: false,
      showNavigator,
      navigatorPosition: 'BOTTOM_RIGHT',
      navigatorHeight: '92px',
      navigatorWidth: '124px',
      navigatorAutoFade: false,
      animationTime: 0.45,
      blendTime: 0.15,
      constrainDuringPan: true,
      maxZoomPixelRatio: 8,
      minZoomImageRatio: 0.65,
      visibilityRatio: 0.6,
      zoomPerScroll: 1.25,
      gestureSettingsMouse: {
        clickToZoom: false,
        dblClickToZoom: true,
        scrollToZoom: true,
        dragToPan: !drawRoiMode,
      },
      crossOriginPolicy: 'Anonymous',
      loadTilesWithAjax: true,
      ajaxWithCredentials: true,
    });

    viewer.addHandler('open', () => {
      const tiledImage = viewer.world.getItemAt(0);
      if (tiledImage) {
        const size = tiledImage.getContentSize();
        if (size && size.x > 0 && size.y > 0) {
          setImageDims({ width: Math.round(size.x), height: Math.round(size.y) });
        }
      }
      setZoomLevel(Number(viewer.viewport.getZoom(true).toFixed(2)));
    });

    viewer.addHandler('zoom', (evt: any) => {
      const z = typeof evt?.zoom === 'number' ? evt.zoom : viewer.viewport.getZoom(true);
      setZoomLevel(Number(z.toFixed(2)));
    });

    viewer.addHandler('open-failed', (evt: any) => {
      setLoadError(
        evt?.message ||
          'Unable to stream DeepZoom pyramid tiles. Ensure the local OpenSlide server is running on port 8001.'
      );
    });

    viewerRef.current = viewer;

    onViewerCanvasReady?.(() => {
      const canvas = viewer.drawer?.canvas as HTMLCanvasElement | undefined;
      if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
      return canvas;
    });

    return () => {
      onViewerCanvasReady?.(() => null);
      viewer.destroy();
      viewerRef.current = null;
    };
  }, [mode, sourceUrl, showNavigator]);

  // Toggle OpenSeadragon mouse drag when switching between Pan and Draw ROI mode
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.setMouseNavEnabled(!drawRoiMode);
  }, [drawRoiMode]);

  const handleRoiMouseDown = (e: React.MouseEvent) => {
    if (!drawRoiMode || !roiOverlayRef.current) return;
    const rect = roiOverlayRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    roiStartRef.current = { x, y };
    onChangeRoiDraft({ x, y, w: 0, h: 0 });
  };

  const handleRoiMouseMove = (e: React.MouseEvent) => {
    if (roiOverlayRef.current) {
      const rect = roiOverlayRef.current.getBoundingClientRect();
      const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      if (viewerRef.current && imageDims) {
        const vpPt = viewerRef.current.viewport.pointFromPixel(
          new OpenSeadragon.Point(e.clientX - rect.left, e.clientY - rect.top)
        );
        const imgPt = viewerRef.current.viewport.viewportToImageCoordinates(vpPt);
        setCursorCoords({
          x: Math.max(0, Math.min(imageDims.width, Math.round(imgPt.x))),
          y: Math.max(0, Math.min(imageDims.height, Math.round(imgPt.y))),
        });
      } else {
        setCursorCoords({ x: Math.round(relX * 1000), y: Math.round(relY * 1000) });
      }
    }

    if (!drawRoiMode || !roiStartRef.current || !roiOverlayRef.current) return;
    const rect = roiOverlayRef.current.getBoundingClientRect();
    const cx = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const cy = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    onChangeRoiDraft({
      x: Math.min(roiStartRef.current.x, cx),
      y: Math.min(roiStartRef.current.y, cy),
      w: Math.abs(cx - roiStartRef.current.x),
      h: Math.abs(cy - roiStartRef.current.y),
    });
  };

  const handleRoiMouseUp = () => {
    roiStartRef.current = null;
  };

  const handleZoomIn = () => viewerRef.current?.viewport.zoomBy(1.5);
  const handleZoomOut = () => viewerRef.current?.viewport.zoomBy(1 / 1.5);
  const handleReset = () => viewerRef.current?.viewport.goHome();

  // Compute physical scale bar label based on current viewport zoom & MPP
  const effectiveObjectiveX = Math.max(0.5, Number((zoomLevel * 4).toFixed(1)));
  const approxMicronsPerScreenPx = micronsPerPixel / Math.max(0.25, zoomLevel);
  const scaleBarMicrons =
    approxMicronsPerScreenPx * 80 >= 500
      ? '500 µm'
      : approxMicronsPerScreenPx * 80 >= 200
        ? '200 µm'
        : approxMicronsPerScreenPx * 80 >= 100
          ? '100 µm'
          : approxMicronsPerScreenPx * 80 >= 50
            ? '50 µm'
            : '20 µm';

  return (
    <div className="space-y-2">
      {/* DeepZoom Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={mode === 'empty'}
            className="flex items-center gap-1 px-2.5 py-1.5 border border-slate-700 hover:border-cyan-500 rounded text-slate-200 disabled:opacity-40 whitespace-nowrap"
          >
            <ZoomIn className="w-3.5 h-3.5" /> Zoom +
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={mode === 'empty'}
            className="flex items-center gap-1 px-2.5 py-1.5 border border-slate-700 hover:border-cyan-500 rounded text-slate-200 disabled:opacity-40 whitespace-nowrap"
          >
            <ZoomOut className="w-3.5 h-3.5" /> Zoom -
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={mode === 'empty'}
            className="flex items-center gap-1 px-2.5 py-1.5 border border-slate-700 hover:border-cyan-500 rounded text-slate-200 disabled:opacity-40 whitespace-nowrap font-mono tabular-nums"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset ({effectiveObjectiveX}x)
          </button>
          <button
            type="button"
            onClick={onToggleDrawRoi}
            disabled={mode === 'empty'}
            className={`flex items-center gap-1 px-2.5 py-1.5 border rounded whitespace-nowrap ${
              drawRoiMode
                ? 'border-cyan-500 bg-cyan-950/50 text-cyan-300'
                : 'border-slate-700 text-slate-200 hover:border-cyan-500'
            } disabled:opacity-40`}
          >
            <MousePointerSquareDashed className="w-3.5 h-3.5" />
            {drawRoiMode ? 'Drawing ROI Box' : 'Draw Tissue ROI'}
          </button>
          <button
            type="button"
            onClick={() => setShowNavigator((v) => !v)}
            disabled={mode === 'empty'}
            className={`flex items-center gap-1 px-2.5 py-1.5 border rounded whitespace-nowrap ${
              showNavigator
                ? 'border-slate-600 bg-slate-900 text-slate-200'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            } disabled:opacity-40`}
          >
            <Layers className="w-3.5 h-3.5" /> Mini-Map
          </button>
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400 tabular-nums">
          <span>
            {mode === 'openslide_dzi'
              ? 'OpenSlide DeepZoom Pyramid'
              : mode === 'calibration_dzi'
                ? '16K Calibration DeepZoom Pyramid'
                : mode === 'standard_image'
                  ? 'OpenSeadragon Image Pyramid'
                  : 'No Slide Loaded'}
          </span>
          {imageDims && (
            <span className="text-slate-300">
              {imageDims.width.toLocaleString()} × {imageDims.height.toLocaleString()} px
            </span>
          )}
        </div>
      </div>

      {/* Main OpenSeadragon Viewport */}
      <div
        className={`relative h-[440px] border border-slate-800 bg-[#05080E] rounded overflow-hidden select-none ${
          drawRoiMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        {mode === 'empty' ? (
          <div className="h-full flex flex-col items-center justify-center text-xs text-slate-500 gap-2 p-6 text-center">
            <Maximize2 className="w-6 h-6 text-slate-600" />
            <span>
              Upload a clinical whole-slide image (.svs, .ndpi, .mrxs, .tiff, .png, .jpg), register a local disk WSI path,
              or launch the 16,384 × 16,384 px Calibration DeepZoom Pyramid.
            </span>
          </div>
        ) : (
          <div ref={containerRef} className="w-full h-full" />
        )}

        {/* Interactive ROI Drawing & Coordinate Overlay */}
        {mode !== 'empty' && (
          <div
            ref={roiOverlayRef}
            onMouseDown={handleRoiMouseDown}
            onMouseMove={handleRoiMouseMove}
            onMouseUp={handleRoiMouseUp}
            onMouseLeave={handleRoiMouseUp}
            className={`absolute inset-0 ${drawRoiMode ? 'pointer-events-auto' : 'pointer-events-none'}`}
          >
            {annotations.map((ann) => {
              try {
                const r = JSON.parse(ann.region_json);
                if (typeof r.x !== 'number' || typeof r.w !== 'number' || r.w <= 0) return null;
                return (
                  <div
                    key={ann.id}
                    style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` }}
                    className="absolute border border-cyan-400 bg-cyan-500/10 pointer-events-none"
                  >
                    <span className="bg-[#070B12]/90 text-cyan-300 text-[10px] font-mono px-1">
                      {ann.label}
                    </span>
                  </div>
                );
              } catch {
                return null;
              }
            })}

            {roiDraft && roiDraft.w > 0 && (
              <div
                style={{ left: `${roiDraft.x}%`, top: `${roiDraft.y}%`, width: `${roiDraft.w}%`, height: `${roiDraft.h}%` }}
                className="absolute border border-dashed border-amber-400 bg-amber-400/15 pointer-events-none"
              >
                <span className="bg-[#070B12]/95 text-amber-300 text-[10px] font-mono px-1">
                  Active ROI ({roiDraft.w.toFixed(0)}% × {roiDraft.h.toFixed(0)}%)
                </span>
              </div>
            )}

            {cellularOverlay && showCellOverlay && (
              <svg
                viewBox={`0 0 ${cellularOverlay.width} ${cellularOverlay.height}`}
                preserveAspectRatio="xMidYMid meet"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {(cellularOverlay.cells || []).slice(0, 250).map((cell) => (
                  <g key={cell.id}>
                    <rect
                      x={cell.bbox.x}
                      y={cell.bbox.y}
                      width={cell.bbox.w}
                      height={cell.bbox.h}
                      fill="none"
                      stroke="#22d3ee"
                      strokeWidth="0.9"
                      opacity="0.85"
                    />
                    <circle cx={cell.centroidX} cy={cell.centroidY} r="1.2" fill="#f59e0b" />
                  </g>
                ))}
              </svg>
            )}
          </div>
        )}

        {/* Top-Left Minimal Optical Telemetry & Calibrated Scale Bar */}
        {mode !== 'empty' && (
          <div className="absolute top-2.5 left-2.5 bg-[#070B12]/90 border border-slate-800 rounded px-2.5 py-1.5 text-[10.5px] font-mono text-slate-300 space-y-1 pointer-events-none">
            <div className="flex items-center gap-2">
              <span className="text-cyan-300 font-semibold truncate max-w-[200px]">
                {slideTitle || 'Whole-Slide Viewport'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-emerald-300 tabular-nums">{effectiveObjectiveX}x</span>
            </div>
            <div className="flex items-center gap-2 text-[10px] text-slate-400 tabular-nums">
              <span className="inline-block w-16 h-1.5 border-b border-l border-r border-cyan-400" />
              <span>{scaleBarMicrons}</span>
              {cursorCoords && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-0.5 text-slate-300">
                    <Crosshair className="w-2.5 h-2.5 text-cyan-400" />
                    {cursorCoords.x}, {cursorCoords.y}
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Offline OpenSlide / Load Error Banner */}
        {(loadError || offlineHint) && (
          <div className="absolute bottom-2.5 left-2.5 right-36 bg-amber-950/95 border border-amber-700/80 rounded px-3 py-2 text-[11px] font-mono text-amber-200 space-y-1">
            <div>{loadError || offlineHint}</div>
            <div className="text-[10px] text-cyan-300">
              Start local OpenSlide server: uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
