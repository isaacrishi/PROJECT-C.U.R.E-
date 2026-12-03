# Changelog — PROJECT C.U.R.E.
**I.R.A.I. Corp · Biomedical Intelligence & Computational Research Platform**

## [2.0.0] — Master Engineering Release
### Added
- **Engine A — Cellular Analysis Engine**: Deterministic Ruifrok-Johnston H&E optical density deconvolution, Otsu thresholding, 3×3 morphological opening, 8-connected components cell segmentation, quantitative cellular morphometry, SVG bounding-box/centroid overlays in Pathology Intelligence, and synthetic calibration phantom generator.
- **Engine B — Genomic Research Engine & Module**: FASTA/FASTQ Sanger Phred+33 QC (Q20/Q30%, N50, GC%, per-cycle SVG quality plots, 10-mer overrepresentation), 6-frame ORF translation, exact Needleman-Wunsch global and Smith-Waterman local aligners, and live Ensembl, UniProtKB, and NCBI Gene reference connectors.
- **Engine C — Biomarker Research Engine**: Empirical ROC/AUC curves, Hanley-McNeil 95% confidence intervals, Youden's J optimal cutoff metrics (Sensitivity, Specificity, Precision, NPV, F1, Confusion Matrix), and multi-feature biomarker ranking integrated into Data Analytics.
- **Engine E — Drug Discovery & Chemoinformatics Studio**: Deterministic SMILES parser, Kamada-Kawai 2D molecular graph SVG viewer, Hill formula, IUPAC MW, HBD/HBA, rotatable bonds, Ertl TPSA, fragment LogP, Fsp3, Lipinski Rule-of-5, Veber compliance, and live ChEMBL/PubChem enrichment.
- **Independent Scientific Verification Centre & Provenance Ledger**: Standardized 5-level Evidence Classification (`LEVEL_1`–`LEVEL_5`), live deterministic PMID/DOI/PMCID/NCT verification, retraction & >10-year study warnings, overclaim auditing, and SHA-256 `analysis_provenance` ledger.
- **Modular Multi-Provider AI Orchestration**: Pluggable provider layer supporting Google Gemini Cloud API, Local Ollama (Apple Silicon offline inference), and OpenAI-compatible gateways with HIPAA Safe-Harbor PHI/PII cloud-egress redaction and daily token budget caps.
- **Database Migrations, Adapter & Encrypted Backups**: Transactional `schema_migrations` runner, PostgreSQL-ready `RelationalDatabaseAdapter` abstraction, immutable SHA-256 `dataset_versions`, and AES-256-GCM encrypted SQLite `VACUUM INTO` backups.
- **Standalone macOS Apple Silicon (ARM64) Packaging**: Hardened Electron main/preload shell (`desktop/`), Hardened Runtime entitlements, `esbuild` standalone server bundler (`scripts/build-server.mjs`), runtime integrity verifier (`scripts/check-runtime.mjs`), Apple notarytool hook (`scripts/notarize.cjs`), and ARM64 DMG build script (`scripts/build-macos-arm64.sh`).
- **Automated Test & Benchmark Suite**: Deterministic `node:test` suites covering Engines A/B/C/E (including synthetic cellular precision/recall/F1 benchmarks), AES-256-GCM crypto, PHI redaction, DB migrations/backups, verification engine, and live HTTP API/RBAC integration.

### Changed & Cleaned
- Consolidated `package.json` dependencies (removed unused `motion` and `autoprefixer`; separated `@types/*` into `devDependencies`).
- Upgraded session signing in `server/auth.ts` to use cryptographically random 256-bit local key persistence (`0600`) instead of `process.cwd()` derivation.
- Removed orphaned temporary `synth_*.csv` artifacts and unreferenced asset files.
