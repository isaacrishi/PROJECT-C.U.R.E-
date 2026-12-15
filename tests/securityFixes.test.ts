import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import Database from 'better-sqlite3';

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
  demoMode?: string;
}): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(params.port),
    CURE_HOST: '127.0.0.1',
    CURE_DB_PATH: params.dbPath,
    CURE_UPLOAD_DIR: params.uploadDir,
    NODE_ENV: 'production',
  };
  if (params.demoMode !== undefined) {
    env.DEMO_MODE = params.demoMode;
  } else {
    delete env.DEMO_MODE;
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

async function registerUser(
  baseUrl: string,
  payload: { email: string; name: string; password: string; role?: string }
): Promise<{ status: number; cookie: string; user: { id: string; role: string; email: string } }> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/cure_session=([^;]+)/);
  const json = (await res.json()) as { user: { id: string; role: string; email: string } };
  return {
    status: res.status,
    cookie: match ? `cure_session=${match[1]}` : '',
    user: json.user,
  };
}

test('Security Fixes 1-5: Auth Isolation, Read-Only Self-Registration, External Slide Preservation, DEMO_MODE Gating & Storage Docs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cure-sec-test-'));
  const dbPath = path.join(tmpDir, 'cure-sec.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const externalSlidePath = path.join(tmpDir, 'external_clinical_slide.tiff');
  const externalSlideContent = Buffer.from('EXTERNAL-WSI-SOURCE-FILE-DO-NOT-DELETE');
  fs.writeFileSync(externalSlidePath, externalSlideContent);

  const port = 3400 + Math.floor(Math.random() * 400);
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = startIsolatedServer({ port, dbPath, uploadDir });

  try {
    await waitForHealth(baseUrl);

    // ---------------------------------------------------------------
    // FIX 4: Default seed accounts disabled by default (DEMO_MODE off)
    // ---------------------------------------------------------------
    const meRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { user: unknown; demoMode: boolean };
    assert.equal(meJson.user, null);
    assert.equal(meJson.demoMode, false);

    const inspectDb = new Database(dbPath, { readonly: true });
    const seedCount = (
      inspectDb
        .prepare("SELECT COUNT(*) as c FROM users WHERE id IN ('usr_pi_default', 'usr_reviewer_default')")
        .get() as { c: number }
    ).c;
    inspectDb.close();
    assert.equal(seedCount, 0, 'Default demo seed accounts must NOT be created when DEMO_MODE is off');

    const demoLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pi@cure.local', password: 'cure-pi-local' }),
    });
    assert.equal(demoLogin.status, 401);

    // ---------------------------------------------------------------
    // FIX 1a: Unauthenticated requests rejected with 401 Unauthorized
    // ---------------------------------------------------------------
    const protectedGets = [
      '/api/dashboard',
      '/api/projects',
      '/api/projects/prj_nonexistent',
      '/api/engines/cellular/history',
      '/api/engines/genomic/sequences',
      '/api/engines/drug/compounds',
      '/api/single-cell/datasets',
      '/api/docking/runs',
      '/api/benchmarks/runs',
      '/api/cases',
      '/api/variants/analyses',
      '/api/signoff',
      '/api/lims/connections',
      '/api/verification/audits',
      '/api/verification/provenance',
      '/api/ai/usage',
      '/api/datasets',
      '/api/pathology/images',
    ];
    for (const ep of protectedGets) {
      const r = await fetch(`${baseUrl}${ep}`);
      assert.equal(r.status, 401, `Expected 401 Unauthorized for unauthenticated GET ${ep}, got ${r.status}`);
    }

    // ---------------------------------------------------------------
    // FIX 2: Self-registration ignores requested role -> forced read_only
    // ---------------------------------------------------------------
    const alice = await registerUser(baseUrl, {
      email: 'alice@lab.org',
      name: 'Dr. Alice',
      password: 'alice-password-123',
      role: 'administrator',
    });
    assert.equal(alice.status, 201);
    assert.equal(alice.user.role, 'read_only', 'Self-registered account must ignore role=administrator');

    const bob = await registerUser(baseUrl, {
      email: 'bob@lab.org',
      name: 'Dr. Bob',
      password: 'bob-password-123',
      role: 'principal_investigator',
    });
    assert.equal(bob.status, 201);
    assert.equal(bob.user.role, 'read_only', 'Self-registered account must ignore role=principal_investigator');

    // Non-admin cannot promote roles
    const unauthorizedPromote = await fetch(`${baseUrl}/api/admin/users/${bob.user.id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({ role: 'researcher' }),
    });
    assert.equal(unauthorizedPromote.status, 403);

    // Promote Alice to administrator directly in DB to verify admin-only promotion flow
    const adminDb = new Database(dbPath);
    adminDb.prepare("UPDATE users SET role = 'administrator' WHERE id = ?").run(alice.user.id);
    adminDb.close();

    const carol = await registerUser(baseUrl, {
      email: 'carol@lab.org',
      name: 'Dr. Carol',
      password: 'carol-password-123',
      role: 'researcher',
    });
    assert.equal(carol.user.role, 'read_only');

    const adminPromote = await fetch(`${baseUrl}/api/admin/users/${carol.user.id}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({ role: 'researcher' }),
    });
    assert.equal(adminPromote.status, 200);
    const promotedJson = (await adminPromote.json()) as { user: { role: string } };
    assert.equal(promotedJson.user.role, 'researcher');

    // ---------------------------------------------------------------
    // FIX 1b: Strict cross-project & cross-user isolation (403 Forbidden)
    // ---------------------------------------------------------------
    // Carol creates a restricted project and adds private records
    const prjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({
        name: 'Carol Private Restricted Study',
        cancer_area: 'NSCLC',
        visibility: 'restricted',
      }),
    });
    assert.equal(prjRes.status, 201);
    const prjJson = (await prjRes.json()) as { project: { id: string } };
    const carolProjectId = prjJson.project.id;

    // Create private dataset, benchmark run, single-cell dataset, and case in Carol's project
    const dsRes = await fetch(`${baseUrl}/api/datasets/synthetic-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({ projectId: carolProjectId }),
    });
    assert.equal(dsRes.status, 201);
    const dsJson = (await dsRes.json()) as { dataset: { id: string } };

    // Also create an unscoped (project_id IS NULL) private dataset owned by Carol
    const unscopedDsRes = await fetch(`${baseUrl}/api/datasets/synthetic-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({}),
    });
    assert.equal(unscopedDsRes.status, 201);
    const unscopedDsJson = (await unscopedDsRes.json()) as { dataset: { id: string } };

    const benchRes = await fetch(`${baseUrl}/api/benchmarks/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({ mode: 'deterministic_engines', projectId: carolProjectId }),
    });
    assert.equal(benchRes.status, 201);
    const benchJson = (await benchRes.json()) as { run: { id: string } };

    const scRes = await fetch(`${baseUrl}/api/single-cell/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({ mode: 'reference_atlas', projectId: carolProjectId }),
    });
    assert.equal(scRes.status, 201);

    const caseRes = await fetch(`${baseUrl}/api/cases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({ projectId: carolProjectId, caseCode: 'CAROL-CASE-01' }),
    });
    assert.equal(caseRes.status, 201);

    // Bob (not a member of Carol's project) must be denied with 403 on every direct query
    const bobForbiddenChecks: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: `/api/projects/${carolProjectId}` },
      { method: 'GET', path: `/api/datasets/${dsJson.dataset.id}` },
      { method: 'GET', path: `/api/datasets/${dsJson.dataset.id}/versions` },
      { method: 'GET', path: `/api/datasets/${unscopedDsJson.dataset.id}/versions` },
      { method: 'GET', path: `/api/engines/cellular/history?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/engines/genomic/sequences?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/engines/drug/compounds?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/single-cell/datasets?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/docking/runs?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/benchmarks/runs?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/benchmarks/runs/${benchJson.run.id}/export?format=json` },
      { method: 'GET', path: `/api/cases?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/variants/analyses?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/signoff?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/lims/connections?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/verification/audits?projectId=${carolProjectId}` },
      { method: 'GET', path: `/api/verification/provenance?projectId=${carolProjectId}` },
      {
        method: 'POST',
        path: '/api/engines/biomarker/roc',
        body: {
          datasetId: unscopedDsJson.dataset.id,
          featureCol: 'TP53_expr',
          labelCol: 'response',
          positiveLabel: 'Responder',
        },
      },
    ];

    for (const chk of bobForbiddenChecks) {
      const r = await fetch(`${baseUrl}${chk.path}`, {
        method: chk.method,
        headers: { 'Content-Type': 'application/json', Cookie: bob.cookie },
        body: chk.body ? JSON.stringify(chk.body) : undefined,
      });
      assert.equal(
        r.status,
        403,
        `Expected 403 Forbidden for Bob on ${chk.method} ${chk.path}, got ${r.status}`
      );
    }

    // Bob's unscoped list endpoints must NOT leak Carol's private records
    const bobProjects = (await (await fetch(`${baseUrl}/api/projects`, { headers: { Cookie: bob.cookie } })).json()) as {
      projects: Array<{ id: string }>;
    };
    assert.equal(bobProjects.projects.some((p) => p.id === carolProjectId), false);

    const bobSc = (await (
      await fetch(`${baseUrl}/api/single-cell/datasets`, { headers: { Cookie: bob.cookie } })
    ).json()) as { datasets: unknown[] };
    assert.equal(bobSc.datasets.length, 0);

    const bobBench = (await (
      await fetch(`${baseUrl}/api/benchmarks/runs`, { headers: { Cookie: bob.cookie } })
    ).json()) as { runs: unknown[] };
    assert.equal(bobBench.runs.length, 0);

    // ---------------------------------------------------------------
    // FIX 3: Deleting a registered slide record preserves external disk file
    // ---------------------------------------------------------------
    const regSlideRes = await fetch(`${baseUrl}/api/wsi/register-local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: carol.cookie },
      body: JSON.stringify({
        filePath: externalSlidePath,
        title: 'External Registered WSI Slide',
        projectId: carolProjectId,
      }),
    });
    assert.equal(regSlideRes.status, 201);
    const regSlideJson = (await regSlideRes.json()) as { image: { id: string } };
    const slideId = regSlideJson.image.id;

    // Bob cannot read or delete Carol's slide
    const bobDelSlide = await fetch(`${baseUrl}/api/pathology/images/${slideId}`, {
      method: 'DELETE',
      headers: { Cookie: bob.cookie },
    });
    assert.equal(bobDelSlide.status, 403);

    // Carol deletes the registered slide record
    const delSlideRes = await fetch(`${baseUrl}/api/pathology/images/${slideId}`, {
      method: 'DELETE',
      headers: { Cookie: carol.cookie },
    });
    assert.equal(delSlideRes.status, 200);

    // Verify DB record is removed
    const slideAfterDel = await fetch(`${baseUrl}/api/pathology/images/${slideId}/annotations`, {
      headers: { Cookie: carol.cookie },
    });
    assert.equal(slideAfterDel.status, 404);

    // Verify external source file on disk is STILL intact and unmodified
    assert.equal(fs.existsSync(externalSlidePath), true, 'External slide file on disk must NOT be deleted');
    assert.deepEqual(fs.readFileSync(externalSlidePath), externalSlideContent);

    // ---------------------------------------------------------------
    // FIX 5: Active storage encryption documentation accuracy
    // ---------------------------------------------------------------
    const securityMd = fs.readFileSync(path.resolve(process.cwd(), 'SECURITY.md'), 'utf8');
    assert.match(securityMd, /OS\/disk-level encryption/i);
    const settingsTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/SettingsModule.tsx'), 'utf8');
    assert.match(settingsTsx, /OS\/disk-level encryption/i);
    assert.ok(!settingsTsx.includes('inspect encrypted SQLite data files'));
  } finally {
    await stopServer(proc);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Security Fix 4b: DEMO_MODE=true initializes default seed accounts and allows login, and disabling DEMO_MODE blocks login even if seed rows exist', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cure-demo-test-'));
  const dbPath = path.join(tmpDir, 'cure-demo.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const port1 = 3850 + Math.floor(Math.random() * 100);
  const baseUrl1 = `http://127.0.0.1:${port1}`;

  // Phase 1: DEMO_MODE=true
  const proc1 = startIsolatedServer({ port: port1, dbPath, uploadDir, demoMode: 'true' });
  try {
    await waitForHealth(baseUrl1);
    const me = (await (await fetch(`${baseUrl1}/api/auth/me`)).json()) as { demoMode: boolean };
    assert.equal(me.demoMode, true);

    const loginRes = await fetch(`${baseUrl1}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pi@cure.local', password: 'cure-pi-local' }),
    });
    assert.equal(loginRes.status, 200, 'Demo account login should succeed when DEMO_MODE=true');
  } finally {
    await stopServer(proc1);
  }

  // Phase 2: Restart against the SAME DB with DEMO_MODE=false — existing seed rows must be blocked
  const port2 = port1 + 1;
  const baseUrl2 = `http://127.0.0.1:${port2}`;
  const proc2 = startIsolatedServer({ port: port2, dbPath, uploadDir, demoMode: 'false' });
  try {
    await waitForHealth(baseUrl2);
    const blockedLogin = await fetch(`${baseUrl2}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pi@cure.local', password: 'cure-pi-local' }),
    });
    assert.equal(
      blockedLogin.status,
      403,
      'Existing default demo seed account login must be blocked when DEMO_MODE is disabled'
    );
  } finally {
    await stopServer(proc2);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
