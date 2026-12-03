import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rawArgs = process.argv.slice(2);
const wantWin = rawArgs.includes('--win');
const wantMac = rawArgs.includes('--mac');
const wantLinux = rawArgs.includes('--linux');
const archArg = rawArgs.find((a) => a === '--arm64' || a === '--x64');

const host = process.platform; // 'win32' | 'darwin' | 'linux'
const target = wantWin
  ? 'win'
  : wantMac
    ? 'mac'
    : wantLinux
      ? 'linux'
      : host === 'win32'
        ? 'win'
        : host === 'darwin'
          ? 'mac'
          : 'linux';

const isWindowsHost = host === 'win32';
const npmBin = isWindowsHost ? 'npm.cmd' : 'npm';
const npxBin = isWindowsHost ? 'npx.cmd' : 'npx';

function run(bin, args) {
  const res = spawnSync(bin, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: isWindowsHost,
  });
  if (res.error) {
    console.error(`[PROJECT C.U.R.E.] Failed to run ${bin}:`, res.error.message);
    process.exit(1);
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

console.log('===================================================================');
console.log(` PROJECT C.U.R.E. — Cross-Platform Desktop Builder (target: ${target})`);
console.log(' I.R.A.I. Corp · Standalone .exe / .dmg / .AppImage Packager');
console.log('===================================================================');

if (target === 'mac' && host !== 'darwin') {
  console.error('\nERROR: Building a native macOS .dmg requires a macOS (Darwin) runner for hdiutil & native ARM64/x64 SQLite binaries.');
  console.error(`Current host: ${host} (${process.arch}).`);
  console.error('\nTo build BOTH Windows .exe AND macOS .dmg directly from Windows:');
  console.error('  1. Push this repository to GitHub.');
  console.error('  2. Open Actions -> "Build Standalone Installers (.exe & .dmg)" -> Run workflow (or push a tag like v2.0.0).');
  console.error('  3. Download both PROJECT-CURE-Windows-x64-Setup-*.exe and PROJECT-CURE-macOS-*-*.dmg from the release artifacts.\n');
  process.exit(1);
}

console.log('\n[1/4] Building standalone Vite frontend and bundled Node.js backend...');
run(npmBin, ['run', 'build:standalone']);

console.log('\n[2/4] Verifying runtime & standalone bundle integrity...');
run(npmBin, ['run', 'check:runtime']);

console.log('\n[3/4] Ensuring Electron, electron-builder & electron-updater toolchain is installed...');
const builderBinPath = path.join(
  process.cwd(),
  'node_modules',
  '.bin',
  isWindowsHost ? 'electron-builder.cmd' : 'electron-builder'
);
const updaterDirPath = path.join(process.cwd(), 'node_modules', 'electron-updater');
if (!fs.existsSync(builderBinPath) || !fs.existsSync(updaterDirPath)) {
  run(npmBin, ['install', '--no-save', 'electron', 'electron-builder', 'electron-updater']);
}

console.log(`\n[4/4] Packaging standalone ${target.toUpperCase()} distribution...`);
const builderArgs = ['electron-builder', '--config', 'desktop/electron-builder.yml'];

if (target === 'win') {
  builderArgs.push('--win', 'nsis', 'portable', archArg || '--x64');
} else if (target === 'mac') {
  builderArgs.push('--mac', 'dmg');
  if (archArg) {
    builderArgs.push(archArg);
  } else {
    builderArgs.push(process.arch === 'arm64' ? '--arm64' : '--x64');
  }
} else {
  builderArgs.push('--linux', 'AppImage', archArg || '--x64');
}

builderArgs.push('--publish', process.env.CURE_PUBLISH_RELEASE === '1' ? 'always' : 'never');

run(npxBin, builderArgs);

console.log('\nBuild complete! Inspect your standalone installer(s) in ./release/');
