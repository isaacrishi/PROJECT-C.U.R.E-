import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const AES_ALGO = 'aes-256-gcm';

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return sha256Hex(buf);
}

/**
 * Loads or generates a cryptographically strong 256-bit local secret key
 * stored with owner-only (0600) permissions inside the data directory.
 * Avoids deterministic weak secrets derived from directory paths.
 */
export function getOrCreateLocalKey(secretFilename: string, envVarName: string): string {
  const envVal = process.env[envVarName];
  if (
    envVal &&
    envVal.trim().length >= 16 &&
    envVal !== 'CHANGE_ME_IN_PRODUCTION' &&
    envVal !== 'MY_GEMINI_API_KEY'
  ) {
    return envVal.trim();
  }

  const baseDir = process.env.CURE_DB_PATH
    ? path.dirname(path.resolve(process.env.CURE_DB_PATH))
    : path.resolve(process.cwd(), 'data');
  fs.mkdirSync(baseDir, { recursive: true });
  const keyFile = path.join(baseDir, secretFilename);

  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile, 'utf8').trim();
    if (existing.length >= 32) {
      return existing;
    }
  }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(keyFile, generated, { mode: 0o600, encoding: 'utf8' });
  } catch {
    // Fallback if filesystem is read-only; keep in-memory ephemeral strong key
  }
  return generated;
}

function deriveKey32(passphrase: string): Buffer {
  return crypto.createHash('sha256').update(passphrase, 'utf8').digest();
}

export interface EncryptedEnvelope {
  algorithm: 'aes-256-gcm';
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
}

export function encryptSensitiveText(plaintext: string, passphrase?: string): EncryptedEnvelope {
  const secret = passphrase || getOrCreateLocalKey('.storage_key', 'CURE_STORAGE_KEY');
  const key = deriveKey32(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(AES_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    algorithm: AES_ALGO,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextHex: encrypted.toString('hex'),
  };
}

export function decryptSensitiveText(envelope: EncryptedEnvelope, passphrase?: string): string {
  const secret = passphrase || getOrCreateLocalKey('.storage_key', 'CURE_STORAGE_KEY');
  const key = deriveKey32(secret);
  const iv = Buffer.from(envelope.ivHex, 'hex');
  const authTag = Buffer.from(envelope.authTagHex, 'hex');
  const ciphertext = Buffer.from(envelope.ciphertextHex, 'hex');
  const decipher = crypto.createDecipheriv(AES_ALGO, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
