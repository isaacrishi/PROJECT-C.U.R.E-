import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = process.env.CURE_TEST_BASE_URL || 'http://127.0.0.1:3000';

async function serverIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

async function login(email: string, password: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const cookie = res.headers.get('set-cookie') || '';
  const match = cookie.match(/cure_session=([^;]+)/);
  assert.ok(match, 'Expected cure_session cookie');
  return `cure_session=${match[1]}`;
}

async function registerTempUser(suffix: string): Promise<{ cookie: string; role: string }> {
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `smoke_${suffix}@cure.test`,
      name: `Smoke User ${suffix}`,
      password: 'smoke-test-password',
      role: 'administrator',
    }),
  });
  assert.equal(res.status, 201, `Registration failed (${res.status})`);
  const cookie = res.headers.get('set-cookie') || '';
  const match = cookie.match(/cure_session=([^;]+)/);
  assert.ok(match, 'Expected cure_session cookie');
  const json = (await res.json()) as { user: { role: string } };
  return { cookie: `cure_session=${match[1]}`, role: json.user.role };
}

test('API Integration: Engines A/B/C/E, Verification, AI Orchestration, RBAC & Cleanup', async (t) => {
  const up = await serverIsUp();
  if (!up) {
    t.skip(`Dev server not listening on ${BASE}`);
    return;
  }

  const meRes = await fetch(`${BASE}/api/auth/me`);
  assert.equal(meRes.status, 200);
  const meJson = (await meRes.json()) as { user: unknown; demoMode?: boolean };

  // 1. Taxonomy & Migrations & AI Providers
  const taxRes = await fetch(`${BASE}/api/verification/taxonomy`);
  assert.equal(taxRes.status, 200);
  const taxJson = (await taxRes.json()) as { levels: unknown[] };
  assert.equal(taxJson.levels.length, 5);

  const migRes = await fetch(`${BASE}/api/system/migrations`);
  assert.equal(migRes.status, 200);
  const migJson = (await migRes.json()) as { appliedCount: number };
  assert.ok(migJson.appliedCount >= 3);

  const provRes = await fetch(`${BASE}/api/ai/providers`);
  assert.equal(provRes.status, 200);
  const provJson = (await provRes.json()) as { providers: unknown[] };
  assert.ok(provJson.providers.length >= 2);

  // 2. Auth session setup: demo accounts only allowed when DEMO_MODE=true
  let actorCookie: string;
  let restrictedCookie: string;
  if (meJson.demoMode) {
    actorCookie = await login('pi@cure.local', 'cure-pi-local');
    restrictedCookie = await login('reviewer@cure.local', 'cure-reviewer-local');
  } else {
    const demoAttempt = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pi@cure.local', password: 'cure-pi-local' }),
    });
    assert.ok(demoAttempt.status === 401 || demoAttempt.status === 403, 'Default demo login must be blocked when DEMO_MODE is off');

    const reg = await registerTempUser(`${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    assert.equal(reg.role, 'read_only', 'Self-registered account must default to read_only');
    actorCookie = reg.cookie;
    restrictedCookie = reg.cookie;
  }

  // 3. RBAC check: read_only / reviewer cannot trigger encrypted DB backup
  const deniedBackup = await fetch(`${BASE}/api/system/backup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: restrictedCookie },
    body: JSON.stringify({ encrypt: true }),
  });
  assert.equal(deniedBackup.status, 403);

  if (meJson.demoMode) {
    const okBackup = await fetch(`${BASE}/api/system/backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: actorCookie },
      body: JSON.stringify({ encrypt: true }),
    });
    assert.equal(okBackup.status, 201);
    const backupJson = (await okBackup.json()) as { manifest: { filePath: string; encrypted: boolean } };
    assert.equal(backupJson.manifest.encrypted, true);
    if (backupJson.manifest.filePath && fs.existsSync(backupJson.manifest.filePath)) {
      fs.unlinkSync(backupJson.manifest.filePath);
    }
  }

  // 4. Engine B: FASTA parse + delete cleanup
  const fastaRes = await fetch(`${BASE}/api/engines/genomic/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: actorCookie },
    body: JSON.stringify({
      name: 'SmokeTest_FASTA',
      format: 'fasta',
      content: '>smoke\nATGGCTGAATTCGGCTAA',
      saveRecord: true,
    }),
  });
  assert.equal(fastaRes.status, 201);
  const fastaJson = (await fastaRes.json()) as { id: string; analysis: { recordCount: number } };
  assert.equal(fastaJson.analysis.recordCount, 1);

  const delSeq = await fetch(`${BASE}/api/engines/genomic/sequences/${fastaJson.id}`, {
    method: 'DELETE',
    headers: { Cookie: actorCookie },
  });
  assert.equal(delSeq.status, 200);

  // 5. Engine B: Pairwise aligner
  const alignRes = await fetch(`${BASE}/api/engines/genomic/align`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: actorCookie },
    body: JSON.stringify({
      querySeq: 'ACGTACGT',
      targetSeq: 'ACGTACGT',
      algorithm: 'global',
    }),
  });
  assert.equal(alignRes.status, 200);
  const alignJson = (await alignRes.json()) as { alignment: { identityPct: number } };
  assert.equal(alignJson.alignment.identityPct, 100);

  // 6. Engine E: SMILES descriptor analysis + delete cleanup
  const drugRes = await fetch(`${BASE}/api/engines/drug/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: actorCookie },
    body: JSON.stringify({
      name: 'SmokeTest_Aspirin',
      smiles: 'CC(=O)Oc1ccccc1C(=O)O',
      enrichExternal: false,
      saveCompound: true,
    }),
  });
  assert.equal(drugRes.status, 201);
  const drugJson = (await drugRes.json()) as { id: string; descriptors: { molecularFormula: string } };
  assert.equal(drugJson.descriptors.molecularFormula, 'C9H8O4');

  const delDrug = await fetch(`${BASE}/api/engines/drug/compounds/${drugJson.id}`, {
    method: 'DELETE',
    headers: { Cookie: actorCookie },
  });
  assert.equal(delDrug.status, 200);

  // 7. PHI Privacy Scanner endpoint
  const phiRes = await fetch(`${BASE}/api/ai/privacy-scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: actorCookie },
    body: JSON.stringify({ text: 'MRN-112233 SSN 123-45-6789' }),
  });
  assert.equal(phiRes.status, 200);
  const phiJson = (await phiRes.json()) as { hasSensitiveData: boolean; redactedText: string };
  assert.equal(phiJson.hasSensitiveData, true);
  assert.ok(!phiJson.redactedText.includes('123-45-6789'));
});
