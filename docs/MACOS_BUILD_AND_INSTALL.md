# Standalone macOS Apple Silicon (ARM64) Build & Installation Guide
**PROJECT C.U.R.E. — I.R.A.I. Corp**

## Prerequisites (Apple Silicon Mac — M1 / M2 / M3 / M4)
- **macOS 13 (Ventura) or later** running natively on `arm64` (`uname -m` prints `arm64`)
- **Node.js v20+ or v22+** (ARM64 native build)
- **Xcode Command Line Tools** (`xcode-select --install`) for native `better-sqlite3` ARM64 compilation and Apple signing tools (`codesign`, `xcrun notarytool`, `hdiutil`)

> **Important Cross-Platform Note:** Native Apple Silicon `.dmg` packaging, Mach-O code signing, and Apple Notary Service submission **must** be executed on a macOS Apple Silicon host (or GitHub Actions `macos-14` / `macos-15` ARM64 runner). On Linux hosts, `npm run build:standalone && npm run check:runtime && npm test` validates the complete frontend bundle (`dist/`), standalone server bundle (`dist-server/server.mjs`), desktop configuration files, and all analytical engines.

---

## Step 1: Build Standalone Bundles & Verify Runtime
```bash
npm ci
npm run build:standalone
npm run check:runtime
npm test
```

## Step 2: Build the macOS ARM64 `.dmg` Installer
```bash
npm run desktop:dist:mac
```
This runs `scripts/build-macos-arm64.sh`, which:
1. Builds `dist/` (Vite production SPA) and `dist-server/server.mjs` (bundled Express + WebSocket + Biomedical Engines backend via `esbuild`).
2. Runs `scripts/check-runtime.mjs` to validate artifacts and native SQLite bindings.
3. Invokes `electron-builder --config desktop/electron-builder.yml --mac dmg --arm64` with Hardened Runtime entitlements (`desktop/entitlements.mac.plist`) and native `better-sqlite3` `asarUnpack`.
4. Produces `./release/PROJECT-CURE-macOS-arm64.dmg`.

## Step 3: Optional Apple Developer Code Signing & Notarization
To sign and notarize for distribution outside your local Mac (so macOS Gatekeeper accepts the `.dmg` without warning):
```bash
export CSC_NAME="Developer ID Application: I.R.A.I. Corp (YOUR_TEAM_ID)"
export APPLE_ID="developer@iraicorp.example"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
export APPLE_TEAM_ID="YOUR_TEAM_ID"

npm run desktop:dist:mac
```
`scripts/notarize.cjs` automatically submits the signed `.app` bundle via `xcrun notarytool submit --wait` and staples the ticket via `xcrun stapler staple`.

## Step 4: Installing & Running on macOS
1. Double-click `PROJECT-CURE-macOS-arm64.dmg` and drag **PROJECT C.U.R.E.** into `/Applications`.
2. Launch **PROJECT C.U.R.E.** from Applications or Spotlight.
3. Local persistent SQLite database, uploads, and encrypted backups are automatically isolated inside:
   `~/Library/Application Support/PROJECT C.U.R.E./data/`
4. To enable completely offline on-device AI inference on Apple Silicon, install [Ollama](https://ollama.com), pull a local model (`ollama pull llama3.1:8b`), and select **Local Ollama** in **Settings → Active AI Provider Architecture**.
