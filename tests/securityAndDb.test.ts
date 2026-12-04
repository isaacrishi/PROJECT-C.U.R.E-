import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  encryptSensitiveText,
  decryptSensitiveText,
  sha256Hex,
  sha256File,
} from '../server/security/crypto.js';
import { scanAndRedactPhi } from '../server/security/privacyGuard.js';
import { runDatabaseMigrations } from '../server/database/migrations.js';
import { createVerifiedDatabaseBackup } from '../server/database/adapter.js';
import {
  extractScientificIdentifiers,
  auditScientificClaim,
} from '../server/validation/verificationEngine.js';

test('Security: AES-256-GCM encryption round-trip and tamper rejection', () => {
  const secret = 'De-identified genomic summary payload #4491';
  const pass = 'unit-test-strong-passphrase-256bit';
  const env = encryptSensitiveText(secret, pass);
  assert.equal(env.algorithm, 'aes-256-gcm');
  assert.equal(decryptSensitiveText(env, pass), secret);

  const tampered = { ...env, ciphertextHex: env.ciphertextHex.slice(0, -2) + 'AA' };
  assert.throws(() => decryptSensitiveText(tampered, pass));
});

test('Security: HIPAA Safe-Harbor PHI/PII egress scanner redacts identifiers', () => {
  const text =
    'Patient Name: John Smith, SSN 123-45-6789, MRN-992817, DOB: 1972-08-14, email john.smith@clinic.org, phone 555-821-4490.';
  const scan = scanAndRedactPhi(text);

  assert.equal(scan.hasSensitiveData, true);
  assert.equal(scan.highRiskDetected, true);
  assert.ok(scan.totalFindings >= 6);
  assert.ok(!scan.redactedText.includes('123-45-6789'));
  assert.ok(!scan.redactedText.includes('MRN-992817'));
  assert.ok(!scan.redactedText.includes('john.smith@clinic.org'));
  assert.ok(scan.redactedText.includes('[REDACTED_SSN]'));
  assert.ok(scan.redactedText.includes('[REDACTED_MRN]'));
});

test('Database: idempotent migrations and verified AES-256-GCM encrypted SQLite backup', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cure-test-db-'));
  try {
    const dbPath = path.join(tmpDir, 'test.db');
    const testDb = new Database(dbPath);
    // Minimal parent tables referenced by FK in migrations
    testDb.exec(`
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS research_projects (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS research_datasets (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS pathology_images (id TEXT PRIMARY KEY);
    `);

    const first = runDatabaseMigrations(testDb);
    const second = runDatabaseMigrations(testDb);
    assert.equal(first.length, 7);
    assert.equal(second.length, 7);
    const tableRow = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pathology_reasoning_reports'")
      .get() as { name?: string } | undefined;
    assert.equal(tableRow?.name, 'pathology_reasoning_reports');
    const benchTableRow = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'benchmark_runs'")
      .get() as { name?: string } | undefined;
    assert.equal(benchTableRow?.name, 'benchmark_runs');
    const esigTableRow = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'electronic_signatures'")
      .get() as { name?: string } | undefined;
    assert.equal(esigTableRow?.name, 'electronic_signatures');
    const caseTableRow = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'clinical_cases'")
      .get() as { name?: string } | undefined;
    assert.equal(caseTableRow?.name, 'clinical_cases');

    const backup = createVerifiedDatabaseBackup({
      database: testDb,
      dbPath,
      encrypt: true,
    });
    assert.equal(backup.encrypted, true);
    assert.equal(backup.sqliteIntegrityOk, true);
    assert.ok(fs.existsSync(backup.filePath));
    assert.equal(sha256File(backup.filePath), backup.sha256);
    assert.equal(sha256Hex('cure').length, 64);

    testDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Verification Engine: extracts PMID/DOI/NCT IDs and flags ungrounded overclaims offline', async () => {
  const ids = extractScientificIdentifiers(
    'See PMID:21376230, DOI 10.1016/j.cell.2011.02.013, and clinical trial NCT02296125.'
  );
  const normSet = new Set(ids.map((i) => i.normalized));
  assert.equal(normSet.size, 3);
  assert.ok(normSet.has('PMID:21376230'));
  assert.ok(normSet.has('DOI:10.1016/j.cell.2011.02.013'));
  assert.ok(normSet.has('NCT02296125'));

  const overclaim = await auditScientificClaim({
    claimText: 'This compound guarantees a 100% effective cure and eliminates all cancer in patients.',
    offlineOnly: true,
  });
  assert.equal(overclaim.assignedEvidenceLevel, 'LEVEL_5');
  assert.equal(overclaim.verificationStatus, 'unverified');
  assert.ok(overclaim.unsupportedStatements.length >= 1);
});
