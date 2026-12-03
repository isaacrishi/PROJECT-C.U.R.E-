import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve(process.cwd(), 'dist-server');
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: ['server.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(outDir, 'server.mjs'),
  sourcemap: true,
  // Keep native C++ addons and dev-only Vite middleware external
  external: ['better-sqlite3', 'vite', '@vitejs/plugin-react', '@tailwindcss/vite'],
  banner: {
    js: "import { createRequire as __cureCreateRequire } from 'node:module'; const require = __cureCreateRequire(import.meta.url);",
  },
});

const stat = fs.statSync(path.join(outDir, 'server.mjs'));
console.log(
  `[PROJECT C.U.R.E.] Standalone backend bundled cleanly -> dist-server/server.mjs (${(stat.size / 1024).toFixed(1)} KB)`
);
