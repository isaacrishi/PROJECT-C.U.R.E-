import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db, newId } from '../db.js';
import { getOrCreateLocalKey } from '../security/crypto.js';
import { scanAndRedactPhi } from '../security/privacyGuard.js';

const ESIGN_SECRET = getOrCreateLocalKey('.esign_secret', 'CURE_ESIGN_SECRET');

const ALLOWED_SIGN_MEANINGS = new Set(['Authored', 'Reviewed', 'Approved', 'Rejected']);
const ALLOWED_LIMS_PROVIDERS = new Set(['omero', 'dicomweb', 'benchling', 'labkey']);

export interface ElectronicSignatureRecord {
  id: string;
  project_id: string | null;
  entity_type: string;
  entity_id: string;
  entity_title: string;
  signer_user_id: string;
  signer_name: string;
  signer_email: string;
  signer_role: string;
  meaning: 'Authored' | 'Reviewed' | 'Approved' | 'Rejected';
  comment: string;
  payload_sha256: string;
  signature_hmac: string;
  signed_at: string;
}

/**
 * SSRF-safe external URL validator for institutional LIMS / WSI repositories
 * (OMERO, DICOMweb, Benchling, LabKey). Rejects non-HTTP(S) schemes, loopback,
 * RFC1918 private networks, link-local / cloud metadata IPs (169.254.169.254),
 * and embedded credentials.
 */
export function validateExternalLimsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid LIMS / Repository URL format.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// or https:// endpoints are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are prohibited; configure secrets via server environment variables.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('169.254.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80')
  ) {
    throw new Error(
      `Blocked private/loopback/metadata host "${host}" by SSRF policy. Use an institutional HTTPS hostname.`
    );
  }

  return parsed;
}

function canonicalPayloadHash(payload: unknown): string {
  const stableJson = JSON.stringify(payload ?? {});
  return crypto.createHash('sha256').update(stableJson).digest('hex');
}

function computeSignatureHmac(fields: {
  id: string;
  entityType: string;
  entityId: string;
  signerUserId: string;
  signerEmail: string;
  meaning: string;
  payloadSha256: string;
  signedAt: string;
}): string {
  const canonical = [
    fields.id,
    fields.entityType,
    fields.entityId,
    fields.signerUserId,
    fields.signerEmail,
    fields.meaning,
    fields.payloadSha256,
    fields.signedAt,
  ].join('|');
  return crypto.createHmac('sha256', ESIGN_SECRET).update(canonical).digest('hex');
}

/**
 * 21 CFR Part 11-style cryptographic investigator electronic sign-off.
 * Re-verifies the authenticated user's account password via bcrypt before issuing
 * a tamper-evident HMAC-SHA256 attestation over the canonical report/entity digest.
 */
export function createElectronicSignature(params: {
  projectId?: string | null;
  entityType: string;
  entityId: string;
  entityTitle: string;
  signerUserId: string;
  password: string;
  meaning: string;
  comment?: string;
  payloadSnapshot: unknown;
}): ElectronicSignatureRecord {
  if (!ALLOWED_SIGN_MEANINGS.has(params.meaning)) {
    throw new Error('Signature meaning must be one of: Authored, Reviewed, Approved, Rejected.');
  }
  if (!params.password || typeof params.password !== 'string') {
    throw new Error('Password re-authentication is mandatory for 21 CFR Part 11 electronic signatures.');
  }

  const userRow = db
    .prepare('SELECT id, name, email, role, password_hash FROM users WHERE id = ?')
    .get(params.signerUserId) as
    | { id: string; name: string; email: string; role: string; password_hash: string }
    | undefined;

  if (!userRow) {
    throw new Error('Signer account not found.');
  }

  const passwordValid = bcrypt.compareSync(params.password, userRow.password_hash);
  if (!passwordValid) {
    throw new Error('Password re-verification failed. Electronic signature rejected.');
  }

  const id = newId('esig');
  const signedAt = new Date().toISOString();
  const payloadSha256 = canonicalPayloadHash(params.payloadSnapshot);
  const signatureHmac = computeSignatureHmac({
    id,
    entityType: params.entityType,
    entityId: params.entityId,
    signerUserId: userRow.id,
    signerEmail: userRow.email,
    meaning: params.meaning,
    payloadSha256,
    signedAt,
  });

  db.prepare(
    `INSERT INTO electronic_signatures
     (id, project_id, entity_type, entity_id, entity_title, signer_user_id, signer_name, signer_email, signer_role, meaning, comment, payload_sha256, signature_hmac, signed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.projectId || null,
    params.entityType.slice(0, 64),
    params.entityId.slice(0, 128),
    params.entityTitle.slice(0, 200),
    userRow.id,
    userRow.name,
    userRow.email,
    userRow.role,
    params.meaning,
    (params.comment || '').slice(0, 500),
    payloadSha256,
    signatureHmac,
    signedAt
  );

  return db
    .prepare('SELECT * FROM electronic_signatures WHERE id = ?')
    .get(id) as ElectronicSignatureRecord;
}

export function verifyElectronicSignature(signatureId: string): {
  valid: boolean;
  tampered: boolean;
  record: ElectronicSignatureRecord | null;
  checkedAt: string;
} {
  const rec = db
    .prepare('SELECT * FROM electronic_signatures WHERE id = ?')
    .get(signatureId) as ElectronicSignatureRecord | undefined;
  const checkedAt = new Date().toISOString();
  if (!rec) {
    return { valid: false, tampered: false, record: null, checkedAt };
  }

  const expected = computeSignatureHmac({
    id: rec.id,
    entityType: rec.entity_type,
    entityId: rec.entity_id,
    signerUserId: rec.signer_user_id,
    signerEmail: rec.signer_email,
    meaning: rec.meaning,
    payloadSha256: rec.payload_sha256,
    signedAt: rec.signed_at,
  });

  const sigBuf = Buffer.from(rec.signature_hmac, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  const valid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

  return {
    valid,
    tampered: !valid,
    record: rec,
    checkedAt,
  };
}

export function listElectronicSignatures(filters: {
  projectId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  signerUserId?: string | null;
  accessibleProjectIds?: string[] | null;
  isAdmin?: boolean;
}): ElectronicSignatureRecord[] {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters.entityType && filters.entityId) {
    clauses.push('entity_type = ? AND entity_id = ?');
    params.push(filters.entityType, filters.entityId);
  }
  if (filters.projectId) {
    clauses.push('project_id = ?');
    params.push(filters.projectId);
  } else if (!filters.isAdmin && filters.signerUserId) {
    const projIds = filters.accessibleProjectIds ?? [];
    if (projIds.length > 0) {
      const ph = projIds.map(() => '?').join(',');
      clauses.push(`(project_id IN (${ph}) OR (project_id IS NULL AND signer_user_id = ?))`);
      params.push(...projIds, filters.signerUserId);
    } else {
      clauses.push('(project_id IS NULL AND signer_user_id = ?)');
      params.push(filters.signerUserId);
    }
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM electronic_signatures ${where} ORDER BY signed_at DESC LIMIT 50`)
    .all(...params) as ElectronicSignatureRecord[];
}

export function registerLimsConnection(params: {
  projectId?: string | null;
  userId: string;
  provider: string;
  label: string;
  baseUrl: string;
}) {
  if (!ALLOWED_LIMS_PROVIDERS.has(params.provider)) {
    throw new Error('Provider must be one of: omero, dicomweb, benchling, labkey.');
  }
  const validatedUrl = validateExternalLimsUrl(params.baseUrl);
  const id = newId('lims');
  db.prepare(
    `INSERT INTO lims_connections (id, project_id, user_id, provider, label, base_url, status, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, 'configured', '{}')`
  ).run(
    id,
    params.projectId || null,
    params.userId,
    params.provider,
    params.label.trim().slice(0, 120),
    validatedUrl.origin + validatedUrl.pathname.replace(/\/+$/, '')
  );
  return db.prepare('SELECT * FROM lims_connections WHERE id = ?').get(id);
}

/**
 * Pull live slide metadata from an external OMERO JSON API (/api/v0/m/images/)
 * or DICOMweb QIDO-RS (/studies?ModalitiesInStudy=SM) endpoint.
 */
export async function pullSlidesFromRepository(params: {
  provider: 'omero' | 'dicomweb';
  baseUrl: string;
  limit?: number;
}) {
  const validated = validateExternalLimsUrl(params.baseUrl);
  const cleanBase = validated.origin + validated.pathname.replace(/\/+$/, '');
  const limit = Math.min(25, Math.max(1, Number(params.limit) || 10));

  const targetUrl =
    params.provider === 'omero'
      ? `${cleanBase}/api/v0/m/images/?limit=${limit}`
      : `${cleanBase}/studies?ModalitiesInStudy=SM&limit=${limit}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(targetUrl, {
      headers: {
        Accept: params.provider === 'dicomweb' ? 'application/dicom+json, application/json' : 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`Repository responded with HTTP ${resp.status} at ${targetUrl}`);
    }
    const json = (await resp.json()) as any;
    if (params.provider === 'omero') {
      const items = Array.isArray(json?.data) ? json.data : [];
      return {
        provider: 'omero',
        endpointQueried: targetUrl,
        slides: items.map((img: any) => ({
          externalId: String(img['@id'] ?? img.id ?? ''),
          title: String(img.Name || `OMERO Image ${img['@id'] ?? ''}`),
          width: Number(img.Pixels?.SizeX || 0),
          height: Number(img.Pixels?.SizeY || 0),
          format: 'OMERO WSI',
          sourceUrl: `${cleanBase}/webclient/img_detail/${encodeURIComponent(String(img['@id'] ?? ''))}/`,
        })),
      };
    }

    const studies = Array.isArray(json) ? json : [];
    return {
      provider: 'dicomweb',
      endpointQueried: targetUrl,
      slides: studies.map((st: any, idx: number) => {
        const uid = st?.['0020000D']?.Value?.[0] || `study-${idx}`;
        const desc = st?.['00081030']?.Value?.[0] || `DICOMweb Whole-Slide Study ${idx + 1}`;
        const date = st?.['00080020']?.Value?.[0] || '';
        return {
          externalId: String(uid),
          title: String(desc),
          studyDate: String(date),
          format: 'DICOMweb SM',
          sourceUrl: `${cleanBase}/studies/${encodeURIComponent(String(uid))}`,
        };
      }),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates a HIPAA Safe-Harbor PHI-redacted Benchling / ELN experimental protocol
 * bundle (JSON + Markdown) and optionally pushes it to BENCHLING_TENANT_URL when
 * server-side BENCHLING_API_KEY is configured.
 */
export async function buildAndExportBenchlingProtocol(params: {
  title: string;
  objective: string;
  cellModel: string;
  perturbation: string;
  reagents: string[];
  steps: string[];
  pushToBenchling?: boolean;
}) {
  const rawBundle = {
    title: params.title,
    objective: params.objective,
    cellModel: params.cellModel,
    perturbation: params.perturbation,
    reagents: params.reagents,
    steps: params.steps,
  };

  // Run deterministic HIPAA Safe-Harbor PHI/PII redaction before any export
  const scan = scanAndRedactPhi(JSON.stringify(rawBundle));
  const cleanBundle = JSON.parse(scan.redactedText) as typeof rawBundle;
  const protocolSha256 = canonicalPayloadHash(cleanBundle);

  const markdown = [
    `# ELN Protocol: ${cleanBundle.title}`,
    `- **Platform**: PROJECT C.U.R.E. Institutional Export`,
    `- **SHA-256 Digest**: \`${protocolSha256}\``,
    `- **PHI Scan**: ${scan.totalFindings === 0 ? 'CLEAN (0 findings)' : `REDACTED (${scan.totalFindings} findings scrubbed)`}`,
    `- **Cell Model**: ${cleanBundle.cellModel}`,
    `- **Perturbation / Compound**: ${cleanBundle.perturbation}`,
    '',
    '## Objective',
    cleanBundle.objective,
    '',
    '## Reagents & Materials',
    ...(cleanBundle.reagents.length > 0 ? cleanBundle.reagents.map((r) => `- ${r}`) : ['- Standard complete growth medium']),
    '',
    '## Bench Execution Steps',
    ...(cleanBundle.steps.length > 0 ? cleanBundle.steps.map((s, i) => `${i + 1}. ${s}`) : ['1. Culture cells to 60% confluency and dose per assay plan.']),
  ].join('\n');

  let pushResult: { pushed: boolean; status: string; entryId?: string } = {
    pushed: false,
    status: 'Export package generated locally (Benchling live API push not requested).',
  };

  if (params.pushToBenchling) {
    const tenantUrl = (process.env.BENCHLING_TENANT_URL || '').trim();
    const apiKey = (process.env.BENCHLING_API_KEY || '').trim();
    if (!tenantUrl || !apiKey) {
      pushResult = {
        pushed: false,
        status:
          'BENCHLING_TENANT_URL and BENCHLING_API_KEY are not set on the server. Download the PHI-redacted Benchling JSON/Markdown bundle below or configure server secrets.',
      };
    } else {
      const validated = validateExternalLimsUrl(tenantUrl);
      const endpoint = `${validated.origin}/api/v2/entries`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: cleanBundle.title,
            fields: {
              cell_model: { value: cleanBundle.cellModel },
              perturbation: { value: cleanBundle.perturbation },
              cure_sha256: { value: protocolSha256 },
            },
            days: [
              {
                notes: [
                  {
                    type: 'text',
                    text: markdown.slice(0, 8000),
                  },
                ],
              },
            ],
          }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          pushResult = {
            pushed: false,
            status: `Benchling API returned HTTP ${resp.status}; local export bundle remains ready for download.`,
          };
        } else {
          const data = (await resp.json()) as any;
          pushResult = {
            pushed: true,
            status: 'Successfully synced PHI-redacted ELN entry to Benchling.',
            entryId: String(data?.id || ''),
          };
        }
      } catch {
        pushResult = {
          pushed: false,
          status: 'Benchling tenant unreachable; local PHI-redacted export bundle generated.',
        };
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return {
    protocolSha256,
    phiRedaction: {
      findingsScrubbed: scan.totalFindings,
      highRiskDetected: scan.highRiskDetected,
    },
    benchlingJson: {
      schema: 'cure.eln.protocol.v1',
      generatedAt: new Date().toISOString(),
      sha256: protocolSha256,
      protocol: cleanBundle,
    },
    markdown,
    pushResult,
  };
}
