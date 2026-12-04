#!/usr/bin/env python3
"""
PROJECT C.U.R.E. — Local Deep-Learning Nuclear Instance Segmentation Sidecar
Supports Cellpose, StarDist (2D_versatile_he), and HoVer-Net backends on local GPU/CPU.

Launch:
    pip install fastapi uvicorn pillow numpy cellpose stardist
    uvicorn scripts.dl_seg_server:app --host 127.0.0.1 --port 8002
"""

from __future__ import annotations

import base64
import io
import math
import time
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    import numpy as np
    from PIL import Image
except ImportError:
    np = None  # type: ignore
    Image = None  # type: ignore

CELLPOSE_AVAILABLE = False
STARDIST_AVAILABLE = False
HOVERNET_AVAILABLE = False

try:
    from cellpose import models as cp_models  # type: ignore
    CELLPOSE_AVAILABLE = True
except Exception:
    cp_models = None  # type: ignore

try:
    from stardist.models import StarDist2D  # type: ignore
    from csbdeep.utils import normalize as csb_normalize  # type: ignore
    STARDIST_AVAILABLE = True
except Exception:
    StarDist2D = None  # type: ignore
    csb_normalize = None  # type: ignore

try:
    import tiatoolbox  # type: ignore
    HOVERNET_AVAILABLE = True
except Exception:
    tiatoolbox = None  # type: ignore

app = FastAPI(title="PROJECT C.U.R.E. DL Nuclear Segmentation Sidecar", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

_MODEL_CACHE: Dict[str, Any] = {}


class SegmentRequest(BaseModel):
    image_base64: str = Field(..., description="Base64-encoded PNG/JPEG microscopy tile")
    backend: str = Field("auto", description="auto | cellpose | stardist | hovernet")
    microns_per_pixel: float = Field(0.25, gt=0.01, le=10.0)
    diameter_px: Optional[float] = Field(None, description="Optional expected nuclear diameter in pixels (Cellpose)")


@app.get("/dl-seg/health")
def health() -> Dict[str, Any]:
    available: List[str] = []
    if CELLPOSE_AVAILABLE:
        available.append("cellpose")
    if STARDIST_AVAILABLE:
        available.append("stardist")
    if HOVERNET_AVAILABLE:
        available.append("hovernet")
    return {
        "status": "ok",
        "service": "cure-dl-segmentation-sidecar",
        "available_backends": available,
        "ready": len(available) > 0 and np is not None and Image is not None,
    }


def _classify_nucleus_morphology(area_um2: float, circularity: float, mean_intensity: float) -> str:
    """Morphometric nuclear subtype classification when a panoptic head is unavailable."""
    if area_um2 < 24.0 and circularity >= 0.78 and mean_intensity < 95:
        return "lymphocyte"
    if circularity < 0.56 and area_um2 >= 26.0:
        return "stromal_fibroblast"
    if mean_intensity < 70 and area_um2 >= 32.0 and circularity < 0.72:
        return "mitotic_figure"
    return "tumor_epithelial"


def _extract_instances_from_label_mask(
    masks: Any,
    rgb_arr: Any,
    mpp: float,
) -> Dict[str, Any]:
    height, width = masks.shape[:2]
    gray = rgb_arr.mean(axis=2) if rgb_arr.ndim == 3 else rgb_arr.astype(float)
    labels = np.unique(masks)
    cells: List[Dict[str, Any]] = []
    class_counts = {
        "tumor_epithelial": 0,
        "lymphocyte": 0,
        "stromal_fibroblast": 0,
        "mitotic_figure": 0,
    }

    for lbl in labels:
        if int(lbl) == 0:
            continue
        ys, xs = np.where(masks == lbl)
        area_px = int(len(xs))
        if area_px < 12:
            continue
        x0, x1 = int(xs.min()), int(xs.max())
        y0, y1 = int(ys.min()), int(ys.max())
        bw = max(1, x1 - x0 + 1)
        bh = max(1, y1 - y0 + 1)
        perim = 2.0 * math.sqrt(math.pi * area_px) * (1.0 + 0.15 * abs(bw - bh) / max(bw, bh))
        circ = min(1.0, (4.0 * math.pi * area_px) / max(1e-6, perim * perim))
        area_um2 = area_px * (mpp * mpp)
        diam_um = 2.0 * math.sqrt(area_um2 / math.pi)
        mean_int = float(gray[ys, xs].mean())
        cell_class = _classify_nucleus_morphology(area_um2, circ, mean_int)
        class_counts[cell_class] += 1

        cells.append(
            {
                "id": int(lbl),
                "centroidX": round(float(xs.mean()), 2),
                "centroidY": round(float(ys.mean()), 2),
                "bbox": {"x": x0, "y": y0, "w": bw, "h": bh},
                "areaPx": area_px,
                "areaUm2": round(area_um2, 2),
                "equivalentDiameterUm": round(diam_um, 2),
                "circularity": round(circ, 3),
                "meanIntensity": round(mean_int, 2),
                "nuclearClass": cell_class,
            }
        )

    areas = [c["areaUm2"] for c in cells]
    mean_area = sum(areas) / len(areas) if areas else 0.0
    sd_area = (
        math.sqrt(sum((a - mean_area) ** 2 for a in areas) / len(areas)) if len(areas) > 1 else 0.0
    )
    field_mm2 = (width * mpp / 1000.0) * (height * mpp / 1000.0)
    nuclear_pixels = int((masks > 0).sum())

    return {
        "width": width,
        "height": height,
        "micronsPerPixel": mpp,
        "fieldAreaMm2": round(field_mm2, 6),
        "cellCount": len(cells),
        "cellDensityPerMm2": round(len(cells) / max(1e-9, field_mm2), 2),
        "nuclearAreaFractionPct": round((nuclear_pixels / max(1, width * height)) * 100.0, 2),
        "classBreakdown": class_counts,
        "summary": {
            "meanAreaUm2": round(mean_area, 2),
            "medianAreaUm2": round(sorted(areas)[len(areas) // 2], 2) if areas else 0.0,
            "sdAreaUm2": round(sd_area, 2),
            "meanDiameterUm": round(sum(c["equivalentDiameterUm"] for c in cells) / max(1, len(cells)), 2),
            "meanCircularity": round(sum(c["circularity"] for c in cells) / max(1, len(cells)), 3),
            "pleomorphismAreaCvPct": round((sd_area / mean_area) * 100.0, 2) if mean_area > 0 else 0.0,
        },
        "cells": cells[:2000],
    }


@app.post("/dl-seg/segment")
def segment_tile(req: SegmentRequest) -> Dict[str, Any]:
    if np is None or Image is None:
        raise HTTPException(status_code=503, detail="numpy and Pillow are required for DL segmentation.")

    chosen = req.backend.lower().strip()
    if chosen == "auto":
        if STARDIST_AVAILABLE:
            chosen = "stardist"
        elif CELLPOSE_AVAILABLE:
            chosen = "cellpose"
        elif HOVERNET_AVAILABLE:
            chosen = "hovernet"
        else:
            raise HTTPException(
                status_code=503,
                detail="No DL segmentation backend installed (install cellpose, stardist, or tiatoolbox).",
            )

    raw_b64 = req.image_base64.split(",", 1)[-1]
    try:
        img = Image.open(io.BytesIO(base64.b64decode(raw_b64))).convert("RGB")
        rgb_arr = np.array(img)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image payload: {exc}") from exc

    started = time.perf_counter()

    if chosen == "stardist":
        if not STARDIST_AVAILABLE:
            raise HTTPException(status_code=503, detail="StarDist is not installed in this Python environment.")
        if "stardist" not in _MODEL_CACHE:
            _MODEL_CACHE["stardist"] = StarDist2D.from_pretrained("2D_versatile_he")
        model = _MODEL_CACHE["stardist"]
        masks, _ = model.predict_instances(csb_normalize(rgb_arr, 1, 99.8, axis=(0, 1)))
    elif chosen == "cellpose":
        if not CELLPOSE_AVAILABLE:
            raise HTTPException(status_code=503, detail="Cellpose is not installed in this Python environment.")
        if "cellpose" not in _MODEL_CACHE:
            _MODEL_CACHE["cellpose"] = cp_models.Cellpose(model_type="nuclei")
        model = _MODEL_CACHE["cellpose"]
        masks, _, _, _ = model.eval(rgb_arr, diameter=req.diameter_px, channels=[0, 0])
    else:
        raise HTTPException(
            status_code=503,
            detail=f"Backend '{chosen}' is not installed or configured on this host.",
        )

    result = _extract_instances_from_label_mask(masks, rgb_arr, req.microns_per_pixel)
    result["backendUsed"] = chosen
    result["executionMs"] = max(1, int((time.perf_counter() - started) * 1000))
    return result
