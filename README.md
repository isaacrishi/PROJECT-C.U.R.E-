cd ~/Project-CURE
cat << 'EOF' > README.md
# PROJECT C.U.R.E. (v2.0.0)
**Continuous Understanding and Research Engine**

> An open-source, local-first oncology research workstation integrating **Google DeepMind's `google/cellgemma-e4b`** natively on Apple Silicon alongside 3D Tumor Microenvironment (TME) simulation, Whole Slide Imaging (WSI), single-cell spatial analysis, and AutoDock Vina protein docking.

Built independently by **I.R.A.I. Corp** (Isaac Rishi Artificial Intelligence Corp).

<!-- Paste your GitHub user-attachments demo video URL on the line below once uploaded -->
<!-- https://github.com/user-attachments/assets/YOUR-VIDEO-ID -->

---

## Why PROJECT C.U.R.E.?

Translating transcriptional perturbation predictions into spatial pathology, 3D tumor microenvironment dynamics, and downstream target prioritization typically requires fragmented cloud pipelines—creating data-privacy barriers for clinical and translational oncology labs.

**PROJECT C.U.R.E.** brings `google/cellgemma-e4b` directly to a researcher's local workstation so sensitive assay, genomic, and pathology workflows run privately on-device with full auditability.

---

## Core Capabilities

| Module | Description | Key Components |
| :--- | :--- | :--- |
| **Local CellGemma Engine** | Offline `google/cellgemma-e4b` perturbation & cell-sentence inference on Apple Silicon Metal (`mps`) via FastAPI, with optional cloud GPU offload. | `scripts/cellgemma_server.py`, `server/intelligence/cellGemmaCore.ts`, `src/components/CellGemmaPipelinePanel.tsx` |
| **3D Tumor Microenvironment** | Interactive WebGL/Three.js 3D TME simulation and cellular morphology atlas linked to live perturbation outputs. | `src/simulation/ThreeBioViewport.tsx`, `src/simulation/cellMorphologyAtlas.ts`, `src/modules/BiologicalSimulation.tsx` |
| **Whole Slide Imaging (WSI)** | DeepZoom WSI tile server, interactive pathology viewer, and deep-learning cellular segmentation bridge. | `scripts/wsi_tile_server.py`, `scripts/dl_seg_server.py`, `src/components/DeepZoomWsiViewer.tsx` |
| **Single-Cell & Spatial** | AnnData bridge and spatial transcriptomics engine for exploring cell states and gene expression shifts. | `scripts/anndata_bridge.py`, `server/engines/singleCellEngine.ts`, `src/modules/SingleCellSpatial.tsx` |
| **Protein-Ligand Docking** | Integrated AutoDock Vina sidecar for structural target prioritization and binding-affinity exploration. | `scripts/vina_docking_server.py`, `src/components/ProteinDockingLab.tsx` |
| **Clinical & Institutional Suite** | DICOM parser, variant actionability, clinical case dossiers, LIMS connector, and electronic sign-off with encrypted local SQLite storage. | `server/services/dicomParser.ts`, `src/modules/ClinicalCaseDossier.tsx`, `src/components/ElectronicSignoffPanel.tsx` |
| **Validation & Benchmarking** | Automated benchmark harness and test suite for verifying CellGemma pipeline integrity and WSI/morphology workflows. | `server/validation/benchmarkHarness.ts`, `scripts/run-benchmark-harness.mjs`, `tests/` |

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│                PROJECT C.U.R.E. Desktop (Electron)                 │
│         React 19 • TypeScript • Three.js • DeepZoom WSI            │
└───────────────────────────────┬────────────────────────────────────┘
                                │
                 ┌──────────────▼──────────────┐
                 │   Local Node / Express API  │
                 │  Encrypted SQLite • Crypto  │
                 └──────┬───────────────┬──────┘
                        │               │
      ┌─────────────────▼───┐       ┌───▼────────────────────────┐
      │  CellGemma Sidecar  │       │  Scientific Python Bridges │
      │ FastAPI (127.0.0.1) │       │ • wsi_tile_server.py       │
      │ google/cellgemma-e4b│       │ • anndata_bridge.py        │
      │ Apple Silicon (MPS) │       │ • dl_seg_server.py         │
      └─────────────────────┘       │ • vina_docking_server.py   │
                                    └────────────────────────────┘
