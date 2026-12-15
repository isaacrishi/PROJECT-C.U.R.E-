# PROJECT C.U.R.E.
**Computational Understanding, Research & Exploration**  
*An I.R.A.I. Corp Biomedical Intelligence & Computational Research Workstation*  
**Project Owner:** Isaac Rishi

---

## Scientific Integrity & Scope Notice
PROJECT C.U.R.E. is a specialised **computational biomedical research workstation** designed strictly for qualified scientific researchers. It is **not** a clinical decision support system, diagnostic medical device, or treatment recommendation engine.

Every analytical output, dataset insight, literature citation, and AI synthesis is explicitly separated across a 5-level Evidence Classification taxonomy:
- **LEVEL 1** — Established Textbook & Consensus Scientific Knowledge
- **LEVEL 2** — Peer-Reviewed Published Research Findings (verified PMID / DOI)
- **LEVEL 3** — Observational & Exploratory Dataset Findings (correlation ≠ causation)
- **LEVEL 4** — Computational Inference, Segmentation & In-Silico Simulation Predictions
- **LEVEL 5** — AI-Generated Research Hypotheses (unverified, requiring experimental validation)

---

## Core Capabilities

### Deterministic Biomedical Analytical Engines
- **Engine A — Cellular Analysis Engine** (`/server/engines/cellularEngine.ts`): Ruifrok-Johnston H&E optical density deconvolution, Otsu global thresholding, morphological opening, 8-connected components cell segmentation, and quantitative cellular morphology (area, perimeter, circularity, eccentricity, equivalent diameter, integrated optical density) plus deterministic synthetic calibration phantoms.
- **Engine B — Genomic Research Engine** (`/server/engines/genomicEngine.ts`): FASTA/FASTQ Sanger Phred+33 QC (Q20/Q30%, N50, per-cycle quality profiles, overrepresented 10-mers), 6-frame ORF detection & translation, exact Needleman-Wunsch global and Smith-Waterman local pairwise aligners with CIGAR output, and live Ensembl, UniProtKB, and NCBI Gene reference connectors.
- **Engine C — Biomarker Research Engine** (`/server/engines/biomarkerEngine.ts`): Empirical ROC curves, trapezoidal AUC with Hanley-McNeil 95% confidence intervals, Youden's J optimal cutoff metrics (Sensitivity, Specificity, Precision, NPV, F1, Confusion Matrix), and multi-feature biomarker ranking.
- **Engine D — 3D Biological Simulation & Volumetric TME** (`/server/services/simulationEngine.ts`): Deterministic seeded 3D cellular automaton & PK/PD multi-regimen simulator (cyclic clinical dosing, Bliss Independence / Loewe Additivity 2-drug synergy, clonal resistance sub-populations) + spatial transcriptomics 3D tumour microenvironment clustering.
- **Engine E — Drug Discovery & Chemoinformatics Studio** (`/server/engines/drugDiscoveryEngine.ts`): Deterministic SMILES parser, ring detection, Kamada-Kawai 2D molecular graph layout, Hill molecular formula, IUPAC MW, HBD/HBA, rotatable bonds, Ertl TPSA, fragment LogP, Fsp3, Lipinski Rule-of-5, Veber oral bioavailability screening, and live ChEMBL/PubChem bioactivity grounding.

### Independent Scientific Verification & Governance
- **Verification Engine** (`/server/validation/verificationEngine.ts`): Live deterministic PMID (NCBI PubMed E-summary), DOI (Crossref REST), PMCID (Europe PMC), and NCT (ClinicalTrials.gov v2) verification, retraction detection, >10-year outdated-study flags, overclaim detection, and an immutable SHA-256 **Analysis Provenance Ledger**.
- **Local-First AI & Foundation Core** (`/server/intelligence/cellGemmaCore.ts`, `/server/intelligence/aiOrchestrator.ts`): Local **CellGemma (`google/cellgemma-e4b`)** authoritative cellular/pathology engine plus optional **Local Ollama** (on-device offline inference) and OpenAI-compatible gateways with automatic HIPAA Safe-Harbor PHI/PII cloud-egress redaction and daily token budget caps.
- **Security & Persistence** (`/server/database/`, `/server/security/`): Transactional SQLite WAL schema migrations, PostgreSQL-ready `RelationalDatabaseAdapter` abstraction, immutable SHA-256 dataset versioning, strict project isolation, RBAC with in-app Admin Role-Approval and one-time First-Admin Bootstrap, audit logging, OS/disk-level encryption for active SQLite/file storage, and optional one-click AES-256-GCM encrypted SQLite backup exports.

---

## Quick Start (Web Workstation)

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`.

### Initial Administrator Setup (Non-Demo Mode)
By default (`DEMO_MODE=false`), no seed accounts are created. When no administrator exists in the database:
1. Open the authentication dialog and use the **Initial Admin Setup** tab (`POST /api/auth/bootstrap-admin`) to claim the first Administrator account.
2. For shared or team deployments, set `ADMIN_BOOTSTRAP_TOKEN` in `.env` before first boot so only an authorized operator can claim the initial admin account.
3. Once the first administrator is created, bootstrap locks permanently. New self-registered users start as `read_only` and can be approved/promoted directly in **Settings → Admin Role-Approval & User Governance**.

### Packaged Local Sidecar Runtime (Docker Compose or Conda/Mamba)
All five optional local Python biomedical sidecars — **CellGemma** (`:8000`), **OpenSlide WSI** (`:8001`), **DL Nuclear Segmentation** (`:8002`), **AutoDock Vina** (`:8003`), and **AnnData `.h5ad` Bridge** (`:8004`) — bind strictly to `127.0.0.1` and can be managed with one command:

```bash
# Docker Compose — Core CPU sidecars (OpenSlide, AutoDock Vina, AnnData)
npm run sidecars:up

# Docker Compose — Full suite (+ CellGemma & DL Nuclear Segmentation)
npm run sidecars:up:all

# Conda / Mamba (no Docker required)
./scripts/sidecars.sh conda-setup
npm run sidecars:conda

# Check live health across all 5 sidecars (or open Settings → Packaged Local Sidecar Runtime)
npm run sidecars:status
```

### Automated Tests & Standalone Build Verification
```bash
npm run build:standalone   # Builds Vite frontend (dist/) + standalone Node backend (dist-server/server.mjs)
npm run check:runtime      # Verifies Node runtime, native SQLite binding, and build artifacts
npm test                   # Executes deterministic unit, benchmark, security, DB, and API integration tests
```

### Standalone macOS Apple Silicon (ARM64) `.dmg`
See [`docs/MACOS_BUILD_AND_INSTALL.md`](docs/MACOS_BUILD_AND_INSTALL.md) for complete Apple Silicon compilation, Hardened Runtime signing, and Apple Notary Service instructions.
