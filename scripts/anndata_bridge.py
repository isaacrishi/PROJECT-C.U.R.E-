#!/usr/bin/env python3
"""
PROJECT C.U.R.E. — Local AnnData (.h5ad) / Scanpy Single-Cell Bridge
Reads native HDF5 .h5ad single-cell and spatial transcriptomics objects locally.

Launch:
    pip install fastapi uvicorn anndata scanpy numpy
    uvicorn scripts.anndata_bridge:app --host 127.0.0.1 --port 8004
"""

from __future__ import annotations

import os
import tempfile
from typing import Any, Dict, List

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

ANNDATA_AVAILABLE = False
try:
    import anndata as ad  # type: ignore
    import numpy as np  # type: ignore
    ANNDATA_AVAILABLE = True
except Exception:
    ad = None  # type: ignore
    np = None  # type: ignore

app = FastAPI(title="PROJECT C.U.R.E. AnnData (.h5ad) Bridge", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/anndata/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "cure-anndata-bridge",
        "anndata_available": ANNDATA_AVAILABLE,
        "ready": ANNDATA_AVAILABLE,
    }


@app.post("/anndata/parse-h5ad")
async def parse_h5ad(file: UploadFile = File(...)) -> Dict[str, Any]:
    if not ANNDATA_AVAILABLE:
        raise HTTPException(
            status_code=503,
            detail="anndata is not installed. Run: pip install anndata scanpy numpy",
        )
    if not file.filename or not file.filename.lower().endswith(".h5ad"):
        raise HTTPException(status_code=400, detail="Only .h5ad AnnData files are accepted.")

    raw = await file.read()
    with tempfile.NamedTemporaryFile(suffix=".h5ad", delete=False) as tf:
        tf.write(raw)
        tmp_path = tf.name

    try:
        adata = ad.read_h5ad(tmp_path)
        n_cells = min(int(adata.n_obs), 1500)
        n_genes = min(int(adata.n_vars), 80)
        sub = adata[:n_cells, :n_genes]
        X = sub.X.toarray() if hasattr(sub.X, "toarray") else np.asarray(sub.X)
        barcodes = [str(b) for b in sub.obs_names.tolist()]
        genes = [str(g) for g in sub.var_names.tolist()]

        umap = None
        for key in ("X_umap", "X_tsne", "X_pca"):
            if key in sub.obsm:
                arr = np.asarray(sub.obsm[key])[:, :2]
                umap = [[round(float(r[0]), 4), round(float(r[1]), 4)] for r in arr]
                break

        spatial = None
        if "spatial" in sub.obsm:
            arr = np.asarray(sub.obsm["spatial"])[:, :2]
            spatial = [[round(float(r[0]), 2), round(float(r[1]), 2)] for r in arr]

        cluster_labels: List[str] | None = None
        for col in ("cell_type", "leiden", "louvain", "cluster", "seurat_clusters"):
            if col in sub.obs.columns:
                cluster_labels = [str(v) for v in sub.obs[col].tolist()]
                break

        return {
            "totalObs": int(adata.n_obs),
            "totalVars": int(adata.n_vars),
            "sampledCells": n_cells,
            "barcodes": barcodes,
            "genes": genes,
            "matrix": [[round(float(v), 3) for v in row] for row in X.tolist()],
            "embedding": umap,
            "spatial": spatial,
            "clusterLabels": cluster_labels,
        }
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
