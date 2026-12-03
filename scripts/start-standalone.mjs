import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = process.cwd();
const bundledServer = path.join(root, 'dist-server', 'server.mjs');
const env = {
  ...process.env,
  NODE_ENV: 'production',
};

let cmd;
let args;
let shell = false;

if (fs.existsSync(bundledServer)) {
  cmd = process.execPath;
  args = [bundledServer];
} else {
  cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  args = ['tsx', 'server.ts'];
  shell = process.platform === 'win32';
}

const child = spawn(cmd, args, {
  cwd: root,
  env,
  stdio: 'inherit',
  shell,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
