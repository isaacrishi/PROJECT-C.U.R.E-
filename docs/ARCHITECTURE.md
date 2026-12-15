# System Architecture — PROJECT C.U.R.E.

## Layered Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────────┐
│  Desktop Shell (Optional macOS ARM64 Electron — desktop/main.cjs)        │
│  contextIsolation: true · sandbox: true · 127.0.0.1 loopback only       │
└────────────────────────────────────┬─────────────────────────────────────┘
                                     │ HTTP / WebSocket (ws://127.0.0.1)
┌────────────────────────────────────▼─────────────────────────────────────┐
│  React 19 + TypeScript + Tailwind CSS Workstation UI (src/)              │
│  21 Domain Modules · Three.js 3D Bio/TME Studios · SVG Bio Visualizers   │
└────────────────────────────────────┬─────────────────────────────────────┘
                                     │ REST / SSE / WebSockets (/api/*)
┌────────────────────────────────────▼─────────────────────────────────────┐
│  Modular Express API Layer (server.ts + server/api/*)                    │
│  • Auth & RBAC Middleware (server/auth.ts)                               │
│  • enginesRouter.ts (Engines A, B, C, E & Dataset SHA-256 Versioning)    │
│  • verificationRouter.ts (5-Level Verification + Ensembl/UniProt/NCBI)   │
│  • aiRouter.ts (Provider Orchestration, PHI Guard, Migrations, Backups)  │
└───────────┬───────────────────────┬───────────────────────┬──────────────┘
            │                       │                       │
┌───────────▼───────────┐ ┌─────────▼──────────┐ ┌──────────▼──────────────┐
│ Analytical Engines    │ │ Verification &     │ │ Pluggable AI Layer      │
│ • Engine A: Cellular  │ │ Knowledge Services │ │ • Gemini Cloud Failover │
│ • Engine B: Genomic   │ │ • PubMed / Crossref│ │ • Local Ollama (Offline)│
│ • Engine C: Biomarker │ │ • Ensembl / UniProt│ │ • OpenAI-Compatible     │
│ • Engine D: 3D Sim    │ │ • cBioPortal / GDC │ │ • PHI Egress Redactor   │
│ • Engine E: Drug/Chem │ │ • ChEMBL / PubChem │ │ • Token Budget Guard    │
└───────────┬───────────┘ └─────────┬──────────┘ └──────────┬──────────────┘
            └───────────────────────┼───────────────────────┘
                                    ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  Persistence & Security Core (server/database/ + server/security/)       │
│  • SQLite WAL Mode + Transactional schema_migrations                     │
│  • PostgreSQL-Ready RelationalDatabaseAdapter Interface                  │
│  • Immutable SHA-256 dataset_versions & analysis_provenance Ledger       │
│  • Active Storage: Local SQLite/Files (OS/Disk-Level Encryption)         │
│  • Exported Backups: Optional AES-256-GCM Snapshots (VACUUM INTO)        │
└──────────────────────────────────────────────────────────────────────────┘
```

## Directory Responsibilities
- `/src/modules/` — 21 cohesive biomedical research workstation interfaces.
- `/server/engines/` — Self-contained deterministic scientific engines (`cellularEngine.ts`, `genomicEngine.ts`, `biomarkerEngine.ts`, `drugDiscoveryEngine.ts`).
- `/server/validation/` — Independent deterministic scientific verification engine and provenance ledger writer.
- `/server/intelligence/` — Multi-provider AI orchestrator (`aiOrchestrator.ts`).
- `/server/api/` — Modular Express routers mounted prior to the JSON 404 fallback.
- `/server/database/` — Migration engine (`migrations.ts`) and storage adapter (`adapter.ts`).
- `/server/security/` — Cryptographic primitives (`crypto.ts`) and HIPAA Safe-Harbor PHI scanner (`privacyGuard.ts`).
- `/desktop/` & `/scripts/` — Standalone macOS Apple Silicon Electron packaging, bundler, notarization, and runtime checks.
- `/tests/` — Automated deterministic unit, benchmark, security, database, and live API integration tests.
