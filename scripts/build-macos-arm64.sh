#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo " PROJECT C.U.R.E. — macOS Apple Silicon (ARM64) DMG Builder"
echo " I.R.A.I. Corp · Biomedical Research Workstation"
echo "============================================================"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "ERROR: Building and signing a native macOS ARM64 .dmg requires macOS (Darwin)."
  echo "Current host: $(uname -s) $(uname -m)"
  echo "You can still verify standalone frontend + backend bundles on Linux with:"
  echo "  npm run build:standalone && npm run check:runtime"
  exit 1
fi

echo "[1/4] Building standalone Vite frontend and bundled Node backend..."
npm run build:standalone

echo "[2/4] Verifying desktop runtime prerequisites..."
npm run check:runtime

echo "[3/4] Installing macOS Electron packaging toolchain (if not present)..."
if ! npx --no-install electron-builder --version >/dev/null 2>&1; then
  npm install --no-save electron electron-builder
fi

echo "[4/4] Packaging PROJECT-CURE-macOS-arm64.dmg..."
npx electron-builder --config desktop/electron-builder.yml --mac dmg --arm64

echo "Done! Inspect ./release/PROJECT-CURE-macOS-arm64.dmg"
