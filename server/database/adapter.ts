import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { encryptSensitiveText, sha256File, sha256Hex } from '../security/crypto.js';

/**
 * Storage-agnostic query interface designed so PROJECT C.U.R.E. can migrate
 * from embedded SQLite (local desktop default) to PostgreSQL without rewriting
 * analytical engines or API handlers.
 *
 * Storage encryption model: Active database files and uploaded files are stored
 * as standard filesystem files and rely on OS/disk-level encryption (e.g.,
 * FileVault, BitLocker, LUKS) rather than application-level encryption.
 * Optional application-level AES-256-GCM encryption applies only to exported
 * backup snapshots produced by createVerifiedDatabaseBackup(..., { encrypt: true }).
 */
export interface RelationalDatabaseAdapter {
  readonly dialect: 'sqlite' | 'postgresql';
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  healthCheck(): Promise<{ ok: boolean; dialect: string; latencyMs: number }>;
}

export class SqliteAdapter implements RelationalDatabaseAdapter {
  readonly dialect = 'sqlite' as const;
  private readonly database: Database.Database;

  constructor(database: Database.Database) {
    this.database = database;
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.database.prepare(sql).all(...params) as T[];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.database.prepare(sql).get(...params) as T | undefined;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const info = this.database.prepare(sql).run(...params);
    return { changes: info.changes };
  }

  async healthCheck(): Promise<{ ok: boolean; dialect: string; latencyMs: number }> {
    const started = Date.now();
    this.database.prepare('SELECT 1').get();
    return { ok: true, dialect: this.dialect, latencyMs: Date.now() - started };
  }
}

export interface DatabaseBackupManifest {
  backupId: string;
  createdAt: string;
  encrypted: boolean;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  sqliteIntegrityOk: boolean;
}

export function createVerifiedDatabaseBackup(params: {
  database: Database.Database;
  dbPath: string;
  encrypt?: boolean;
}): DatabaseBackupManifest {
  const backupDir = path.join(path.dirname(path.resolve(params.dbPath)), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `cure_backup_${stamp}`;
  const rawBackupPath = path.join(backupDir, `${backupId}.sqlite`);

  // Ensure WAL is cleanly checkpointed and snapshotted atomically via SQLite VACUUM INTO
  const integrityRow = params.database.pragma('quick_check', { simple: true }) as string;
  const integrityOk = String(integrityRow).toLowerCase() === 'ok';
  const safePathSql = rawBackupPath.replace(/'/g, "''");
  params.database.exec(`VACUUM INTO '${safePathSql}'`);

  if (params.encrypt) {
    const rawBuf = fs.readFileSync(rawBackupPath);
    const encEnvelope = encryptSensitiveText(rawBuf.toString('base64'));
    const encPath = path.join(backupDir, `${backupId}.cure-enc.json`);
    const payload = JSON.stringify(
      {
        format: 'PROJECT-CURE-ENCRYPTED-SQLITE-BACKUP-V1',
        createdAt: new Date().toISOString(),
        originalSha256: sha256Hex(rawBuf),
        envelope: encEnvelope,
      },
      null,
      2
    );
    fs.writeFileSync(encPath, payload, { mode: 0o600, encoding: 'utf8' });
    fs.unlinkSync(rawBackupPath);
    const stat = fs.statSync(encPath);
    return {
      backupId,
      createdAt: new Date().toISOString(),
      encrypted: true,
      filePath: encPath,
      sizeBytes: stat.size,
      sha256: sha256File(encPath),
      sqliteIntegrityOk: integrityOk,
    };
  }

  const stat = fs.statSync(rawBackupPath);
  return {
    backupId,
    createdAt: new Date().toISOString(),
    encrypted: false,
    filePath: rawBackupPath,
    sizeBytes: stat.size,
    sha256: sha256File(rawBackupPath),
    sqliteIntegrityOk: integrityOk,
  };
}
