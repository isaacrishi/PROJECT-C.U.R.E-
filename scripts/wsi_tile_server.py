#!/usr/bin/env python3
"""
PROJECT C.U.R.E. — Local OpenSlide / DeepZoom Whole-Slide Imaging (WSI) Tile Server
===================================================================================
Serves gigapixel clinical pathology slides (.svs, .ndpi, .mrxs, .scn, .bif, .tif, .tiff)
as multi-resolution DeepZoom (DZI) pyramid tiles and extracts calibrated high-resolution
ROI crops for Engine A deterministic morphometry and local CellGemma pathology reasoning.

Zero cloud egress. Runs strictly locally alongside Project C.U.R.E.

Install dependencies (local workstation):
  pip install fastapi uvicorn openslide-python pillow
  # macOS (Apple Silicon / Intel): brew install openslide
  # Ubuntu / Debian: sudo apt-get install libopenslide0 openslide-tools

Launch:
  uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001
"""

from __future__ import annotations

import io
import os
import time
from collections import OrderedDict
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

try:
    import openslide
    from openslide.deepzoom import DeepZoomGenerator

    OPENSLIDE_AVAILABLE = True
    OPENSLIDE_VERSION = getattr(openslide, "__library_version__", "unknown")
except Exception as exc:  # pragma: no cover - optional runtime dependency
    openslide = None  # type: ignore
    DeepZoomGenerator = None  # type: ignore
    OPENSLIDE_AVAILABLE = False
    OPENSLIDE_VERSION = f"unavailable ({exc})"

try:
    from PIL import Image

    PILLOW_AVAILABLE = True
except Exception:  # pragma: no cover
    Image = None  # type: ignore
    PILLOW_AVAILABLE = False


TILE_SIZE = int(os.environ.get("WSI_TILE_SIZE", "256"))
TILE_OVERLAP = int(os.environ.get("WSI_TILE_OVERLAP", "1"))
MAX_OPEN_SLIDES = int(os.environ.get("WSI_MAX_OPEN_SLIDES", "8"))
ALLOWED_WSI_EXTENSIONS = {
    ".svs",
    ".ndpi",
    ".mrxs",
    ".scn",
    ".bif",
    ".vms",
    ".vmu",
    ".tif",
    ".tiff",
    ".png",
    ".jpg",
    ".jpeg",
}


class SlideHandleCache:
    """Thread-safe-ish LRU cache of open OpenSlide handles and DeepZoom generators."""

    def __init__(self, max_items: int = MAX_OPEN_SLIDES):
        self.max_items = max(1, max_items)
        self._store: "OrderedDict[str, Tuple[Any, Any]]" = OrderedDict()

    def get(self, slide_path: str) -> Tuple[Any, Any]:
        resolved = str(Path(slide_path).expanduser().resolve())
        if not os.path.isfile(resolved):
            raise HTTPException(status_code=404, detail=f"Slide file not found on disk: {resolved}")

        ext = Path(resolved).suffix.lower()
        if ext not in ALLOWED_WSI_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"Unsupported slide extension: {ext}")

        if resolved in self._store:
            self._store.move_to_end(resolved)
            return self._store[resolved]

        if not OPENSLIDE_AVAILABLE:
            raise HTTPException(
                status_code=503,
                detail=(
                    "openslide-python / libopenslide is not installed on this workstation. "
                    "Install with: brew install openslide && pip install openslide-python pillow"
                ),
            )

        try:
            slide = openslide.OpenSlide(resolved)
            dz = DeepZoomGenerator(slide, tile_size=TILE_SIZE, overlap=TILE_OVERLAP, limit_bounds=True)
        except Exception as exc:
            raise HTTPException(status_code=422, detail=f"OpenSlide could not open slide: {exc}") from exc

        self._store[resolved] = (slide, dz)
        while len(self._store) > self.max_items:
            _, (old_slide, _) = self._store.popitem(last=False)
            try:
                old_slide.close()
            except Exception:
                pass
        return slide, dz


cache = SlideHandleCache()
START_TIME = time.time()

app = FastAPI(
    title="PROJECT C.U.R.E. OpenSlide DeepZoom WSI Tile Server",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/wsi/health")
def wsi_health() -> Dict[str, Any]:
    return {
        "service": "PROJECT C.U.R.E. OpenSlide DeepZoom WSI Server",
        "status": "ready" if OPENSLIDE_AVAILABLE else "degraded_no_openslide",
        "openslide_available": OPENSLIDE_AVAILABLE,
        "openslide_version": OPENSLIDE_VERSION,
        "pillow_available": PILLOW_AVAILABLE,
        "tile_size": TILE_SIZE,
        "tile_overlap": TILE_OVERLAP,
        "supported_extensions": sorted(ALLOWED_WSI_EXTENSIONS),
        "uptime_seconds": round(time.time() - START_TIME, 1),
    }


@app.get("/wsi/metadata")
def wsi_metadata(path: str = Query(..., description="Absolute path to WSI file")) -> Dict[str, Any]:
    slide, dz = cache.get(path)
    props = dict(slide.properties)
    mpp_x = props.get("openslide.mpp-x") or props.get("aperio.MPP")
    mpp_y = props.get("openslide.mpp-y") or mpp_x
    objective = props.get("openslide.objective-power") or props.get("aperio.AppMag")
    vendor = props.get("openslide.vendor") or "generic"
    width, height = slide.dimensions
    return {
        "path": str(Path(path).expanduser().resolve()),
        "vendor": vendor,
        "width": int(width),
        "height": int(height),
        "level_count": int(slide.level_count),
        "level_dimensions": [list(dim) for dim in slide.level_dimensions],
        "level_downsamples": [round(float(ds), 4) for ds in slide.level_downsamples],
        "dz_level_count": int(dz.level_count),
        "dz_tile_count": int(dz.tile_count),
        "tile_size": TILE_SIZE,
        "tile_overlap": TILE_OVERLAP,
        "mpp_x": float(mpp_x) if mpp_x else None,
        "mpp_y": float(mpp_y) if mpp_y else None,
        "objective_power": float(objective) if objective else None,
    }


@app.get("/wsi/dzi")
def wsi_dzi(path: str = Query(..., description="Absolute path to WSI file")) -> Response:
    _, dz = cache.get(path)
    xml = dz.get_dzi("jpeg")
    return Response(content=xml, media_type="application/xml")


@app.get("/wsi/tile/{level}/{col}_{row}.{fmt}")
def wsi_tile(
    level: int,
    col: int,
    row: int,
    fmt: str,
    path: str = Query(..., description="Absolute path to WSI file"),
) -> Response:
    fmt_clean = fmt.lower()
    if fmt_clean not in {"jpg", "jpeg", "png"}:
        raise HTTPException(status_code=400, detail="Tile format must be jpeg or png.")
    _, dz = cache.get(path)
    try:
        tile = dz.get_tile(level, (col, row))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=f"Tile out of bounds: {exc}") from exc

    buf = io.BytesIO()
    if fmt_clean in {"jpg", "jpeg"}:
        tile.convert("RGB").save(buf, format="JPEG", quality=85)
        media = "image/jpeg"
    else:
        tile.save(buf, format="PNG")
        media = "image/png"
    return Response(
        content=buf.getvalue(),
        media_type=media,
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/wsi/region")
def wsi_region(
    path: str = Query(..., description="Absolute path to WSI file"),
    x: float = Query(0.0, ge=0.0, le=1.0, description="Normalized ROI left [0..1]"),
    y: float = Query(0.0, ge=0.0, le=1.0, description="Normalized ROI top [0..1]"),
    w: float = Query(0.25, gt=0.0, le=1.0, description="Normalized ROI width (0..1]"),
    h: float = Query(0.25, gt=0.0, le=1.0, description="Normalized ROI height (0..1]"),
    max_dim: int = Query(512, ge=64, le=1024, description="Maximum output crop dimension in pixels"),
) -> Response:
    """
    Extracts a calibrated PNG crop from any normalized ROI inside a gigapixel slide
    at the optimal pyramid level so Engine A segmentation & CellGemma analysis stay fast.
    """
    slide, _ = cache.get(path)
    full_w, full_h = slide.dimensions
    px_x = max(0, min(full_w - 1, int(x * full_w)))
    px_y = max(0, min(full_h - 1, int(y * full_h)))
    px_w = max(16, min(full_w - px_x, int(w * full_w)))
    px_h = max(16, min(full_h - px_y, int(h * full_h)))

    desired_downsample = max(1.0, max(px_w, px_h) / float(max_dim))
    level = slide.get_best_level_for_downsample(desired_downsample)
    level_ds = float(slide.level_downsamples[level])
    read_w = max(16, int(round(px_w / level_ds)))
    read_h = max(16, int(round(px_h / level_ds)))

    region = slide.read_region((px_x, px_y), level, (read_w, read_h)).convert("RGB")
    if max(region.width, region.height) > max_dim and PILLOW_AVAILABLE:
        region.thumbnail((max_dim, max_dim))

    buf = io.BytesIO()
    region.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")
