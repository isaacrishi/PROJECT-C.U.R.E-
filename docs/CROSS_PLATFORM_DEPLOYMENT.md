# Project C.U.R.E. — Cross-Platform Standalone Deployment Guide (`.exe` & `.dmg`)

Project C.U.R.E. is packaged as a self-contained **Electron + Embedded Node.js + Local SQLite** desktop workstation so any user can install and run it offline or online on **Windows**, **macOS (Apple Silicon & Intel)**, or **Linux**.

---

## 1. Build Windows `.exe` Installers Directly on Your Windows PC

Install **Node.js 22 LTS** on Windows, open PowerShell or Command Prompt in the Project C.U.R.E. folder, and run:

```powershell
npm install
npm run desktop:dist:win
```

This creates two ready-to-share Windows executables inside `release/`:
- `PROJECT-CURE-Windows-x64-Setup-2.0.0.exe` — Full Windows installer (Desktop + Start Menu shortcuts, selectable install directory).
- `PROJECT-CURE-Windows-x64-Portable-2.0.0.exe` — Zero-install standalone `.exe` that runs directly from any folder or USB drive.

---

## 2. Build macOS `.dmg` Installers on a Mac

On macOS (Apple Silicon or Intel), run:

```bash
npm install
npm run desktop:dist:mac
```

Or specify architecture explicitly:
```bash
node scripts/build-desktop.mjs --mac --arm64
node scripts/build-desktop.mjs --mac --x64
```

This creates `release/PROJECT-CURE-macOS-arm64-2.0.0.dmg` (or `x64`).

---

## 3. Build BOTH `.exe` AND `.dmg` Automatically from Windows (GitHub Actions)

Because Apple's `.dmg` disk image format and native macOS `better-sqlite3` binaries require macOS tooling, the repository includes **`.github/workflows/build-standalone.yml`**.

From your Windows computer:
1. Push Project C.U.R.E. to GitHub.
2. Open the **Actions** tab → select **Build Standalone Installers (.exe & .dmg)** → click **Run workflow** (or push a version tag like `git tag v2.0.0 && git push origin v2.0.0`).
3. GitHub spins up `windows-latest`, `macos-14` (Apple Silicon), `macos-13` (Intel), and `ubuntu-latest` in parallel, runs all unit tests, and publishes downloadable installers for every platform on the GitHub Release page.

---

## 4. End-User Experience & Local Data Storage

When an end user launches the installed `.exe` or `.dmg`:
- Project C.U.R.E. automatically starts its embedded local backend on `127.0.0.1` (no Windows Firewall prompt, no Node.js installation required, no black console window).
- User SQLite research databases and uploads are persisted per user:
  - **Windows**: `%APPDATA%\PROJECT C.U.R.E.\data\cure.db`
  - **macOS**: `~/Library/Application Support/PROJECT C.U.R.E./data/cure.db`
- Optional AI API keys (`GEMINI_API_KEY`) can be set anytime via **File → Open Configuration File (`cure.env`)** inside the desktop app menu and restarting.
- Optional Code Signing: Set `CSC_LINK` + `CSC_KEY_PASSWORD` (Windows Authenticode / macOS Developer ID) and `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` (macOS notarization) in GitHub Secrets so Windows SmartScreen and macOS Gatekeeper trust the installers automatically.
