# Dependency Audit & Verification — PROJECT C.U.R.E.

Every production and development dependency in `package.json` is actively referenced in source code or build scripts. Unused dependencies (`motion`, `autoprefixer`) identified during the Phase 1 audit were removed, and TypeScript type definitions (`@types/*`) were consolidated cleanly into `devDependencies`.

## Runtime Dependencies
| Package | Purpose | Active Usage |
|---|---|---|
| `react`, `react-dom` | Workstation UI rendering | `/src/main.tsx`, `/src/App.tsx`, `/src/modules/*` |
| `express` | REST, SSE, and static server | `/server.ts`, `/server/api/*` |
| `ws` | Real-time multi-investigator WebSocket collaboration | `/server.ts` (`/ws/collaboration`) |
| `better-sqlite3` | Embedded ACID SQLite WAL persistence | `/server/db.ts`, `/server/database/*` |
| `bcryptjs` | Salted password hashing | `/server/db.ts`, `/server.ts` |
| `multer` | Multipart dataset & histopathology image upload handling | `/server.ts` |
| `@google/genai` | Official Google Gemini SDK (server-side only) | `/server/services/gemini.ts`, `/server/intelligence/aiOrchestrator.ts` |
| `three` | 3D Biological Simulation & Volumetric TME WebGL rendering | `/src/modules/BiologicalSimulation.tsx`, `/src/modules/TumourMicroenvironment.tsx` |
| `lucide-react` | Workstation scientific UI iconography | `/src/App.tsx`, `/src/modules/*` |
| `dotenv` | Local `.env` environment loading | `/server.ts` |

## Development & Packaging Dependencies
| Package | Purpose |
|---|---|
| `typescript`, `tsx` | Strict TypeScript checking (`tsc --noEmit`), dev server execution, and `tsx --test` runner |
| `vite`, `@vitejs/plugin-react` | Frontend bundling (`dist/`) and dev middleware |
| `esbuild` | Standalone Node.js backend bundling (`dist-server/server.mjs`) |
| `tailwindcss`, `@tailwindcss/vite` | Utility-first styling pipeline |
| `@types/node`, `@types/express`, `@types/bcryptjs`, `@types/multer`, `@types/three`, `@types/ws` | TypeScript declarations |

## Optional macOS Desktop Packaging Toolchain
Installed automatically on Apple Silicon macOS by `scripts/build-macos-arm64.sh` (kept out of Linux container runtime `dependencies` to avoid downloading ~200 MB Electron binaries on non-macOS hosts):
- `electron`
- `electron-builder`
