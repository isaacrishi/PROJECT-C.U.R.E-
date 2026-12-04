# PROJECT C.U.R.E. (v2.0.0)

📄 **[Read the Technical Report (PDF)](docs/PROJECT%20C.U.R.E.%20v2.0.0%20Technical%20Report.pdf)**


**Continuous Understanding and Research Engine** (C.U.R.E)

> An open-source, local-first, cross-platform (**macOS, Windows, and Linux**) oncology research workstation integrating **Google DeepMind's `google/cellgemma-e4b`** alongside 3D Tumor Microenvironment (TME) simulation, Whole Slide Imaging (WSI), single-cell spatial analysis, and AutoDock Vina protein docking.

Built independently by **I.R.A.I. Corp** (Isaac Rishi Artificial Intelligence Corp).

<!-- Paste your GitHub user-attachments demo video URL on the line below once uploaded -->
<!-- https://github.com/user-attachments/assets/YOUR-VIDEO-ID --> https://github.com/user-attachments/assets/c32fb4d4-8003-43a2-bbbd-d1a1b838b5a1


---

## Why PROJECT C.U.R.E.?

Translating transcriptional perturbation predictions into spatial pathology, 3D tumor microenvironment dynamics, and downstream target prioritization typically requires fragmented cloud pipelines—creating data-privacy barriers for clinical and translational oncology labs.

**PROJECT C.U.R.E.** brings `google/cellgemma-e4b` directly to a researcher's desktop (**macOS Apple Silicon, Windows, or Linux**) so sensitive assay, genomic, and pathology workflows run privately on-device with encrypted local storage, electronic sign-off, and full auditability.

---

## Core Capabilities

| Module | Description | Key Components |
| :--- | :--- | :--- |
| **Local & Cloud CellGemma Engine** | Offline `google/cellgemma-e4b` perturbation & pathology inference on Apple Silicon (`mps`), NVIDIA (`cuda`), or CPU via FastAPI, with Docker, Cloud Run, and Modal offload configs. | `scripts/cellgemma_server.py`, `server/intelligence/cellGemmaCore.ts`, `src/components/CellGemmaPipelinePanel.tsx`, `src/components/CellGemmaPathologyPanel.tsx` |
| **3D Tumor Microenvironment & Bio-Sim** | Interactive WebGL/Three.js 3D TME simulation, biological simulation core, and cellular morphology atlas linked to live perturbation outputs. | `src/simulation/ThreeTmeViewport.tsx`, `src/simulation/ThreeBioViewport.tsx`, `src/simulation/cellMorphologyAtlas.ts`, `src/modules/BiologicalSimulation.tsx` |
| **Whole Slide Imaging (WSI) & Pathology** | DeepZoom WSI tile server, interactive pathology viewer, deep-learning cellular segmentation, and pathology reasoning engine. | `scripts/wsi_tile_server.py`, `scripts/dl_seg_server.py`, `src/components/DeepZoomWsiViewer.tsx`, `server/intelligence/pathologyReasoningEngine.ts` |
| **Single-Cell & Spatial Transcriptomics** | AnnData bridge and single-cell spatial engine for exploring cell states and gene expression shifts. | `scripts/anndata_bridge.py`, `server/engines/singleCellEngine.ts`, `src/modules/SingleCellSpatial.tsx` |
| **Protein-Ligand Docking** | Integrated AutoDock Vina sidecar for structural target prioritization and binding-affinity exploration. | `scripts/vina_docking_server.py`, `server/services/proteinDockingService.ts`, `src/components/ProteinDockingLab.tsx` |
| **Clinical & Institutional Suite** | DICOM parser, variant actionability, clinical case dossiers, LIMS connector, electronic sign-off, and privacy guard with encrypted local SQLite storage. | `server/services/dicomParser.ts`, `server/services/limsAndSignoffService.ts`, `server/security/crypto.ts`, `server/security/privacyGuard.ts`, `src/modules/ClinicalCaseDossier.tsx` |
| **Validation & Benchmarking** | Automated benchmark harness, verification engine, and unit/integration test suite across CellGemma, WSI, morphology, and institutional workflows. | `server/validation/benchmarkHarness.ts`, `scripts/run-benchmark-harness.mjs`, `scripts/verify-cellgemma-pipeline.mjs`, `tests/` |

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│     PROJECT C.U.R.E. Desktop (Electron — macOS / Windows / Linux)  │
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
      │ MPS / CUDA / CPU    │       │ • dl_seg_server.py         │
      │ (or Docker/CloudRun)│       │ • vina_docking_server.py   │
      └─────────────────────┘       └────────────────────────────┘
Cross-Platform Support & Documentation
PROJECT C.U.R.E. is packaged as a standalone cross-platform desktop application via Electron (desktop/electron-builder.yml) with automated standalone build workflows (.github/workflows/build-standalone.yml) for macOS, Windows, and Linux.
• Local CellGemma Setup: docs/CELLGEMMA_LOCAL_SETUP.md
• Cross-Platform Deployment (Windows / macOS / Linux): docs/CROSS_PLATFORM_DEPLOYMENT.md
• macOS ARM64 Build & Install: docs/MACOS_BUILD_AND_INSTALL.md
• System Architecture: docs/ARCHITECTURE.md
• Dependencies: docs/DEPENDENCIES.md
• Security & Privacy: SECURITY.md | Changelog: CHANGELOG.md

Quick Start (macOS, Windows & Linux)
1. Prerequisites
• Operating System: macOS (Apple Silicon), Windows 10/11 (NVIDIA CUDA GPU recommended), or Linux
• Memory: 16 GB+ VRAM / unified memory (32 GB+ recommended for full bfloat16 without swap)
• Runtime: Node.js / Bun & Python 3.11+
• Model Weights: Local Hugging Face cache of google/cellgemma-e4b
2. Start the Local CellGemma Server
macOS / Linux:

python3 -m venv .venv-cellgemma
source .venv-cellgemma/bin/activate
pip install -r scripts/cellgemma-requirements.txt

HF_HUB_OFFLINE=1 python3 scripts/cellgemma_server.py

Windows (PowerShell):

python -m venv .venv-cellgemma
.\.venv-cellgemma\Scripts\Activate.ps1
pip install -r scripts/cellgemma-requirements.txt

$env:HF_HUB_OFFLINE="1"
python scripts/cellgemma_server.py

Verify readiness at http://127.0.0.1:8000/health ("ready": true).
(Optional cloud/containerized inference configs are also included in Dockerfile.cellgemma, deploy/cellgemma-cloudrun.yaml, and deploy/modal_cellgemma.py.)

3. Launch PROJECT C.U.R.E.

bun install
bun run dev

4. Run Verification & Benchmarks

node scripts/verify-cellgemma-pipeline.mjs
node scripts/run-benchmark-harness.mjs

Hardware Notes & Roadmap
• Tested Local Baseline (Apple M4, 16 GB Unified Memory): Full bfloat16 weights (~15.5 GB) run end-to-end offline via PyTorch mps, though concurrent 3D TME rendering induces macOS memory swap pressure.
• Windows / Linux GPU Workstations: Automatically utilizes NVIDIA cuda when PyTorch with CUDA is installed.
• Next Milestone: Benchmarking 6-bit and 8-bit quantization (MLX on Apple Silicon, bitsandbytes/GGUF on Windows/Linux) against full-precision google/cellgemma-e4b perturbation fidelity for zero-swap execution on 16 GB consumer laptops.
Disclaimer
PROJECT C.U.R.E. is an open-source computational research workstation intended strictly for research and educational use. It is not a certified medical device and is not intended for clinical diagnosis or patient treatment decisions.
License & Attribution
• PROJECT C.U.R.E. — Developed by Isaac Rishi Shanmuganathan (I.R.A.I. Corp).
• CellGemma (google/cellgemma-e4b) — Released by Google DeepMind under the Apache 2.0 License.


After you click **Commit changes** on GitHub, run `git pull origin main` in Terminal so your local folder matches.


