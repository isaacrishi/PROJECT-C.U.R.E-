import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const root = process.cwd();
const checks = [];

function check(name, pass, detail) {
  checks.push({ name, pass, detail });
}

check('Node.js Runtime >= 20', Number(process.versions.node.split('.')[0]) >= 20, `v${process.versions.node}`);
check('Host Architecture', true, `${process.platform} / ${process.arch}`);

try {
  const memDb = new Database(':memory:');
  const row = memDb.prepare('SELECT sqlite_version() AS v').get();
  memDb.close();
  check('SQLite Native Binding (better-sqlite3)', true, `SQLite ${row.v}`);
} catch (err) {
  check('SQLite Native Binding (better-sqlite3)', false, String(err));
}

const requiredFiles = [
  'package.json',
  'server.ts',
  'desktop/main.cjs',
  'desktop/preload.cjs',
  'desktop/electron-builder.yml',
  'desktop/entitlements.mac.plist',
  'desktop/icons/icon.png',
  'desktop/icons/icon.ico',
  'desktop/icons/icon.icns',
  'scripts/cellgemma_server.py',
  'Dockerfile.cellgemma',
  'deploy/modal_cellgemma.py',
  'deploy/cellgemma-cloudrun.yaml',
  'scripts/build-server.mjs',
  'scripts/start-standalone.mjs',
  'scripts/build-desktop.mjs',
  'scripts/notarize.cjs',
  'scripts/build-macos-arm64.sh',
  '.github/workflows/build-standalone.yml',
  'dist/index.html',
  'dist-server/server.mjs',
];

for (const rel of requiredFiles) {
  const abs = path.join(root, rel);
  check(`Artifact: ${rel}`, fs.existsSync(abs), fs.existsSync(abs) ? 'present' : 'MISSING');
}

const failed = checks.filter((c) => !c.pass);
for (const c of checks) {
  console.log(`${c.pass ? 'PASS' : 'FAIL'} | ${c.name} — ${c.detail}`);
}

if (failed.length > 0) {
  console.error(`\nRuntime check failed (${failed.length} issue(s)).`);
  process.exit(1);
}
console.log(`\nAll ${checks.length} PROJECT C.U.R.E. runtime and packaging integrity checks passed.`);
