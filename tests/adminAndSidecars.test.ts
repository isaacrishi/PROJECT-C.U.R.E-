import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await wait(200);
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

function startIsolatedServer(params: {
  port: number;
  dbPath: string;
  uploadDir: string;
  bootstrapToken?: string;
}): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(params.port),
    CURE_HOST: '127.0.0.1',
    CURE_DB_PATH: params.dbPath,
    CURE_UPLOAD_DIR: params.uploadDir,
    NODE_ENV: 'production',
    DEMO_MODE: 'false',
  };
  if (params.bootstrapToken) {
    env.ADMIN_BOOTSTRAP_TOKEN = params.bootstrapToken;
  } else {
    delete env.ADMIN_BOOTSTRAP_TOKEN;
  }

  return spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env,
    stdio: 'pipe',
  });
}

async function stopServer(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.killed) return;
  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 4000);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/cure_session=([^;]+)/);
  return match ? `cure_session=${match[1]}` : '';
}

test('First-Admin Bootstrap, Admin Role-Approval Roster, Last-Admin Guard, and Sidecar Runtime Status', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cure-admin-sidecar-test-'));
  const dbPath = path.join(tmpDir, 'cure-admin.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const port = 3960 + Math.floor(Math.random() * 150);
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = startIsolatedServer({ port, dbPath, uploadDir });

  try {
    await waitForHealth(baseUrl);

    // 1. Fresh non-demo workstation requires initial administrator bootstrap
    const meBefore = (await (await fetch(`${baseUrl}/api/auth/me`)).json()) as {
      user: unknown;
      demoMode: boolean;
      needsAdminBootstrap: boolean;
      bootstrapTokenRequired: boolean;
    };
    assert.equal(meBefore.user, null);
    assert.equal(meBefore.demoMode, false);
    assert.equal(meBefore.needsAdminBootstrap, true);
    assert.equal(meBefore.bootstrapTokenRequired, false);

    // Password shorter than 8 characters rejected
    const weakBootstrap = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'lead@cure.org',
        name: 'Dr. Lead Admin',
        password: 'short',
      }),
    });
    assert.equal(weakBootstrap.status, 400);

    // 2. Claim initial administrator account
    const claimRes = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'lead@cure.org',
        name: 'Dr. Lead Admin',
        password: 'strong-admin-password-123',
        title: 'Chief Informatics Officer',
        institution: 'CURE Oncology Institute',
      }),
    });
    assert.equal(claimRes.status, 201);
    const adminCookie = extractSessionCookie(claimRes);
    assert.ok(adminCookie.startsWith('cure_session='));
    const claimJson = (await claimRes.json()) as { user: { id: string; role: string; email: string } };
    assert.equal(claimJson.user.role, 'administrator');

    // 3. Bootstrap locks permanently after first administrator exists
    const secondClaim = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'attacker@cure.org',
        name: 'Attacker',
        password: 'attacker-password-123',
      }),
    });
    assert.equal(secondClaim.status, 409);

    const meAfter = (await (await fetch(`${baseUrl}/api/auth/me`)).json()) as {
      needsAdminBootstrap: boolean;
    };
    assert.equal(meAfter.needsAdminBootstrap, false);

    // 4. Self-registered collaborator starts as read_only and cannot view admin roster
    const collabRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'new.scientist@cure.org',
        name: 'Dr. New Scientist',
        password: 'scientist-password-123',
        role: 'administrator',
      }),
    });
    assert.equal(collabRes.status, 201);
    const collabCookie = extractSessionCookie(collabRes);
    const collabJson = (await collabRes.json()) as { user: { id: string; role: string } };
    assert.equal(collabJson.user.role, 'read_only');

    assert.equal((await fetch(`${baseUrl}/api/admin/users`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users`, { headers: { Cookie: collabCookie } })).status,
      403
    );

    // 5. Admin views user roster with pending approval count
    const rosterRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(rosterRes.status, 200);
    const rosterJson = (await rosterRes.json()) as {
      users: Array<{ id: string; role: string; email: string }>;
      summary: { totalUsers: number; pendingApprovalCount: number; administratorCount: number };
    };
    assert.equal(rosterJson.summary.totalUsers, 2);
    assert.equal(rosterJson.summary.pendingApprovalCount, 1);
    assert.equal(rosterJson.summary.administratorCount, 1);
    assert.equal(rosterJson.users[0].role, 'read_only', 'Pending approval accounts should appear first');

    // 6. Last-admin demotion protection
    const demoteLastAdmin = await fetch(`${baseUrl}/api/admin/users/${claimJson.user.id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ role: 'researcher' }),
    });
    assert.equal(demoteLastAdmin.status, 400);

    // 7. Admin promotes collaborator to researcher
    const promoteRes = await fetch(`${baseUrl}/api/admin/users/${collabJson.user.id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ role: 'researcher' }),
    });
    assert.equal(promoteRes.status, 200);
    const promoteJson = (await promoteRes.json()) as { user: { role: string } };
    assert.equal(promoteJson.user.role, 'researcher');

    // 8. Live Packaged Sidecar Runtime Status API returns all 5 sidecars & orchestration commands
    const sidecarRes = await fetch(`${baseUrl}/api/sidecars/status`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(sidecarRes.status, 200);
    const sidecarJson = (await sidecarRes.json()) as {
      summary: { totalCount: number };
      orchestration: { dockerCoreUp: string; dockerAllUp: string; condaSetup: string; condaUp: string };
      sidecars: Array<{ id: string; port: number; healthPath: string }>;
    };
    assert.equal(sidecarJson.summary.totalCount, 5);
    assert.deepEqual(
      sidecarJson.sidecars.map((s) => s.id),
      ['cellgemma', 'openslide_wsi', 'dl_seg', 'vina_docking', 'anndata']
    );
    assert.match(sidecarJson.orchestration.dockerCoreUp, /docker-compose\.sidecars\.yml/);
    assert.match(sidecarJson.orchestration.condaSetup, /scripts\/sidecars\.sh/);

    // 9. Verify packaged orchestration files exist and enforce loopback bindings
    const root = process.cwd();
    const composeContent = fs.readFileSync(path.join(root, 'docker-compose.sidecars.yml'), 'utf8');
    assert.match(composeContent, /127\.0\.0\.1:8000:8000/);
    assert.match(composeContent, /127\.0\.0\.1:8001:8001/);
    assert.match(composeContent, /127\.0\.0\.1:8002:8002/);
    assert.match(composeContent, /127\.0\.0\.1:8003:8003/);
    assert.match(composeContent, /127\.0\.0\.1:8004:8004/);
    assert.equal(fs.existsSync(path.join(root, 'sidecars/Dockerfile.sidecars')), true);
    assert.equal(fs.existsSync(path.join(root, 'environment.sidecars.yml')), true);
    assert.equal(fs.existsSync(path.join(root, 'scripts/sidecars.sh')), true);
  } finally {
    await stopServer(proc);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ADMIN_BOOTSTRAP_TOKEN enforces token verification before allowing initial administrator creation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cure-token-bootstrap-'));
  const dbPath = path.join(tmpDir, 'cure-token.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const port = 4120 + Math.floor(Math.random() * 150);
  const baseUrl = `http://127.0.0.1:${port}`;
  const secretToken = 'cure-bootstrap-secret-987654321';
  const proc = startIsolatedServer({ port, dbPath, uploadDir, bootstrapToken: secretToken });

  try {
    await waitForHealth(baseUrl);

    const meRes = (await (await fetch(`${baseUrl}/api/auth/me`)).json()) as {
      needsAdminBootstrap: boolean;
      bootstrapTokenRequired: boolean;
    };
    assert.equal(meRes.needsAdminBootstrap, true);
    assert.equal(meRes.bootstrapTokenRequired, true);

    // Missing token -> 403
    const missingTokenRes = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@cure.org',
        name: 'Token Admin',
        password: 'strong-admin-password-123',
      }),
    });
    assert.equal(missingTokenRes.status, 403);

    // Wrong token -> 403
    const wrongTokenRes = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@cure.org',
        name: 'Token Admin',
        password: 'strong-admin-password-123',
        bootstrapToken: 'wrong-token',
      }),
    });
    assert.equal(wrongTokenRes.status, 403);

    // Correct token -> 201
    const okRes = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@cure.org',
        name: 'Token Admin',
        password: 'strong-admin-password-123',
        bootstrapToken: secretToken,
      }),
    });
    assert.equal(okRes.status, 201);
    const okJson = (await okRes.json()) as { user: { role: string } };
    assert.equal(okJson.user.role, 'administrator');
  } finally {
    await stopServer(proc);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
