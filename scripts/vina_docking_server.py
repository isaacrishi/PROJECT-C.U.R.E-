#!/usr/bin/env python3
"""
PROJECT C.U.R.E. — Local AutoDock Vina 3D Molecular Docking Sidecar
Runs quantitative ligand-receptor binding affinity (delta G, kcal/mol) locally.

Launch:
    pip install fastapi uvicorn rdkit vina meeko
    uvicorn scripts.vina_docking_server:app --host 127.0.0.1 --port 8003
"""

from __future__ import annotations

import os
import tempfile
import time
from typing import Any, Dict, List

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

VINA_AVAILABLE = False
RDKIT_AVAILABLE = False

try:
    from vina import Vina  # type: ignore
    VINA_AVAILABLE = True
except Exception:
    Vina = None  # type: ignore

try:
    from rdkit import Chem  # type: ignore
    from rdkit.Chem import AllChem  # type: ignore
    RDKIT_AVAILABLE = True
except Exception:
    Chem = None  # type: ignore
    AllChem = None  # type: ignore

app = FastAPI(title="PROJECT C.U.R.E. AutoDock Vina Sidecar", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class DockRequest(BaseModel):
    receptor_pdb: str = Field(..., description="Receptor PDB text")
    ligand_smiles: str = Field(..., description="Ligand SMILES string")
    center: List[float] = Field(..., min_length=3, max_length=3, description="[x, y, z] pocket center in Angstroms")
    box_size: List[float] = Field(default=[22.0, 22.0, 22.0], min_length=3, max_length=3)
    exhaustiveness: int = Field(8, ge=1, le=32)
    n_poses: int = Field(5, ge=1, le=10)


@app.get("/vina/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "cure-autodock-vina-sidecar",
        "vina_available": VINA_AVAILABLE,
        "rdkit_available": RDKIT_AVAILABLE,
        "ready": VINA_AVAILABLE and RDKIT_AVAILABLE,
    }


def _simple_pdb_to_pdbqt(pdb_text: str) -> str:
    """Minimal PDB -> PDBQT conversion for standard protein ATOM records when meeko/obabel is absent."""
    out_lines: List[str] = []
    for line in pdb_text.splitlines():
        if line.startswith("ATOM  "):
            padded = line.ljust(78)
            elem = padded[76:78].strip() or padded[12:14].strip()[0]
            ad_type = elem if elem in ("C", "N", "O", "S", "P", "H") else "C"
            out_lines.append(f"{padded[:54]}  1.00  0.00     0.000 {ad_type:<2}")
    return "\n".join(out_lines) + "\n"


@app.post("/vina/dock")
def run_docking(req: DockRequest) -> Dict[str, Any]:
    if not VINA_AVAILABLE or not RDKIT_AVAILABLE:
        raise HTTPException(
            status_code=503,
            detail="AutoDock Vina and RDKit are not installed in this Python environment. Install via: pip install vina rdkit meeko",
        )

    started = time.perf_counter()
    mol = Chem.MolFromSmiles(req.ligand_smiles)
    if mol is None:
        raise HTTPException(status_code=400, detail="Invalid ligand SMILES string.")

    mol_h = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = 42
    if AllChem.EmbedMolecule(mol_h, params) != 0:
        raise HTTPException(status_code=400, detail="RDKit failed to generate 3D conformer for ligand SMILES.")
    AllChem.MMFFOptimizeMolecule(mol_h)

    try:
        from meeko import MoleculePreparation, PDBQTWriterLegacy  # type: ignore

        prep = MoleculePreparation()
        setups = prep.prepare(mol_h)
        lig_pdbqt, is_ok, err_msg = PDBQTWriterLegacy.write_string(setups[0])
        if not is_ok:
            raise RuntimeError(err_msg)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Meeko ligand PDBQT preparation required: {exc}") from exc

    with tempfile.TemporaryDirectory(prefix="cure_vina_") as tmpdir:
        rec_path = os.path.join(tmpdir, "receptor.pdbqt")
        with open(rec_path, "w", encoding="utf-8") as fh:
            fh.write(_simple_pdb_to_pdbqt(req.receptor_pdb))

        v = Vina(sf_name="vina")
        v.set_receptor(rec_path)
        v.set_ligand_from_string(lig_pdbqt)
        v.compute_vina_maps(center=req.center, box_size=req.box_size)
        v.dock(exhaustiveness=req.exhaustiveness, n_poses=req.n_poses)
        energies = v.energies(n_poses=req.n_poses)
        poses_pdbqt = v.poses(n_poses=req.n_poses)

    modes = [
        {
            "mode": idx + 1,
            "affinityKcalMol": round(float(row[0]), 3),
            "rmsdLb": round(float(row[1]), 3),
            "rmsdUb": round(float(row[2]), 3),
        }
        for idx, row in enumerate(energies)
    ]

    return {
        "engine": "autodock_vina_local",
        "bestAffinityKcalMol": modes[0]["affinityKcalMol"] if modes else None,
        "modes": modes,
        "posesPdbqtPreview": poses_pdbqt[:4000],
        "executionMs": max(1, int((time.perf_counter() - started) * 1000)),
    }
