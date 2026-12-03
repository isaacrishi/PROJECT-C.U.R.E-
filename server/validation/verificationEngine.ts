// Independent Scientific Verification Engine & Analysis Provenance Ledger for PROJECT C.U.R.E.
// Strictly deterministic identifier verification against NCBI PubMed E-utilities and Crossref REST APIs.
// Never validates claims based on AI consensus alone; distinguishes all 5 Evidence Levels transparently.

import { db, newId } from '../db.js';

export type EvidenceLevel = 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3' | 'LEVEL_4' | 'LEVEL_5';

export interface EvidenceLevelDefinition {
  level: EvidenceLevel;
  label: string;
  shortLabel: string;
  description: string;
  clinicalDecisionSafe: boolean;
}

export const EVIDENCE_LEVEL_TAXONOMY: Record<EvidenceLevel, EvidenceLevelDefinition> = {
  LEVEL_1: {
    level: 'LEVEL_1',
    label: 'Level 1 — Established Textbook & Consensus Scientific Knowledge',
    shortLabel: 'Established Knowledge',
    description:
      'Broadly replicated foundational biomedical principles corroborated across independent cohorts and reference standards.',
    clinicalDecisionSafe: false,
  },
  LEVEL_2: {
    level: 'LEVEL_2',
    label: 'Level 2 — Peer-Reviewed Published Research Findings',
    shortLabel: 'Peer-Reviewed Literature',
    description:
      'Findings verified against traceable peer-reviewed PMID/DOI literature entries with no retraction notices.',
    clinicalDecisionSafe: false,
  },
  LEVEL_3: {
    level: 'LEVEL_3',
    label: 'Level 3 — Observational & Exploratory Dataset Findings',
    shortLabel: 'Observational / Exploratory',
    description:
      'Empirical associations or biomarker separations computed directly from uploaded cohort datasets. Correlation does not imply causation.',
    clinicalDecisionSafe: false,
  },
  LEVEL_4: {
    level: 'LEVEL_4',
    label: 'Level 4 — Computational Inference, Segmentation & Simulation Predictions',
    shortLabel: 'Computational Prediction',
    description:
      'Deterministic in-silico model outputs (3D cellular dynamics, cell segmentation, SMILES descriptors, sequence alignment) requiring wet-lab verification.',
    clinicalDecisionSafe: false,
  },
  LEVEL_5: {
    level: 'LEVEL_5',
    label: 'Level 5 — AI-Generated Research Hypothesis (Unverified)',
    shortLabel: 'AI Hypothesis',
    description:
      'Exploratory mechanistic hypothesis synthesized by a language model. Must never be represented as an established scientific fact.',
    clinicalDecisionSafe: false,
  },
};

export interface VerifiedIdentifierRecord {
  raw: string;
  normalized: string;
  kind: 'PMID' | 'DOI' | 'NCT' | 'PMCID';
  exists: boolean | null; // null if upstream unreachable
  sourceChecked: string;
  title: string;
  journal: string;
  pubYear: number | null;
  retracted: boolean;
  retractionDetails: string;
  outdatedWarning: boolean;
  url: string;
  error?: string;
}

export interface ClaimAuditResult {
  auditId?: string;
  claimText: string;
  assignedEvidenceLevel: EvidenceLevel;
  verificationStatus: 'verified_traceable' | 'partially_verified' | 'unverified' | 'retraction_alert';
  verifiedIdentifiers: VerifiedIdentifierRecord[];
  unverifiedIdentifiers: VerifiedIdentifierRecord[];
  retractionFlags: Array<{ identifier: string; details: string }>;
  outdatedFlags: Array<{ identifier: string; pubYear: number; ageYears: number }>;
  unsupportedStatements: string[];
  libraryMatches: Array<{ identifier: string; title: string; sourceDb: string }>;
  deterministicNotes: string[];
  auditedAt: string;
}

const FETCH_TIMEOUT_MS = 8500;
const USER_AGENT = 'ProjectCURE-VerificationEngine/2.0 (mailto:research@irai.local)';
const OUTDATED_YEARS_THRESHOLD = 10;

async function fetchJsonSafe<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function extractScientificIdentifiers(text: string): Array<{
  raw: string;
  normalized: string;
  kind: 'PMID' | 'DOI' | 'NCT' | 'PMCID';
}> {
  const seen = new Set<string>();
  const out: Array<{ raw: string; normalized: string; kind: 'PMID' | 'DOI' | 'NCT' | 'PMCID' }> = [];

  const push = (raw: string, normalized: string, kind: 'PMID' | 'DOI' | 'NCT' | 'PMCID') => {
    if (seen.has(normalized)) return;
    seen.add(normalized);
    out.push({ raw, normalized, kind });
  };

  for (const m of text.matchAll(/\bPMID[:\s#-]*(\d{6,9})\b/gi)) {
    push(m[0], `PMID:${m[1]}`, 'PMID');
  }
  for (const m of text.matchAll(/\b(PMC\d{5,9})\b/gi)) {
    push(m[0], m[1].toUpperCase(), 'PMCID');
  }
  for (const m of text.matchAll(/\b(NCT\d{8})\b/gi)) {
    push(m[0], m[1].toUpperCase(), 'NCT');
  }
  for (const m of text.matchAll(/\b(10\.\d{4,9}\/[^\s,;)\]"'<>]+)/gi)) {
    const cleaned = m[1].replace(/[.,;]+$/, '');
    push(m[0], `DOI:${cleaned.toLowerCase()}`, 'DOI');
  }
  return out;
}

async function verifySinglePmid(pmidDigits: string, raw: string): Promise<VerifiedIdentifierRecord> {
  const normalized = `PMID:${pmidDigits}`;
  const url = `https://pubmed.ncbi.nlm.nih.gov/${pmidDigits}/`;
  try {
    const data = await fetchJsonSafe<{
      result?: Record<
        string,
        {
          uid?: string;
          title?: string;
          fulljournalname?: string;
          source?: string;
          pubdate?: string;
          pubtype?: string[];
          attributes?: string[];
          error?: string;
        }
      >;
    }>(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(pmidDigits)}&retmode=json`);

    const entry = data.result?.[pmidDigits];
    if (!entry || entry.error || !entry.title) {
      return {
        raw,
        normalized,
        kind: 'PMID',
        exists: false,
        sourceChecked: 'NCBI PubMed E-summary',
        title: '',
        journal: '',
        pubYear: null,
        retracted: false,
        retractionDetails: '',
        outdatedWarning: false,
        url,
      };
    }

    const yearMatch = (entry.pubdate || '').match(/\b(19|20)\d{2}\b/);
    const pubYear = yearMatch ? Number(yearMatch[0]) : null;
    const currentYear = new Date().getFullYear();
    const pubTypes = (entry.pubtype ?? []).map((p) => p.toLowerCase());
    const retracted =
      pubTypes.some((p) => p.includes('retracted') || p.includes('retraction')) ||
      /retracted/i.test(entry.title);

    return {
      raw,
      normalized,
      kind: 'PMID',
      exists: true,
      sourceChecked: 'NCBI PubMed E-summary',
      title: entry.title,
      journal: entry.fulljournalname || entry.source || '',
      pubYear,
      retracted,
      retractionDetails: retracted ? `PubMed flags publication type/title as retracted (${pubTypes.join(', ')})` : '',
      outdatedWarning: pubYear !== null && currentYear - pubYear > OUTDATED_YEARS_THRESHOLD,
      url,
    };
  } catch (err) {
    return {
      raw,
      normalized,
      kind: 'PMID',
      exists: null,
      sourceChecked: 'NCBI PubMed E-summary',
      title: '',
      journal: '',
      pubYear: null,
      retracted: false,
      retractionDetails: '',
      outdatedWarning: false,
      url,
      error: err instanceof Error ? err.message : 'PubMed lookup failed',
    };
  }
}

async function verifySingleDoi(doiClean: string, raw: string): Promise<VerifiedIdentifierRecord> {
  const normalized = `DOI:${doiClean.toLowerCase()}`;
  const url = `https://doi.org/${doiClean}`;
  try {
    const data = await fetchJsonSafe<{
      message?: {
        title?: string[];
        'container-title'?: string[];
        issued?: { 'date-parts'?: number[][] };
        'update-to'?: Array<{ type?: string; label?: string }>;
        relation?: Record<string, unknown>;
        type?: string;
      };
    }>(`https://api.crossref.org/works/${encodeURIComponent(doiClean)}`);

    const msg = data.message;
    if (!msg) {
      return {
        raw,
        normalized,
        kind: 'DOI',
        exists: false,
        sourceChecked: 'Crossref REST API',
        title: '',
        journal: '',
        pubYear: null,
        retracted: false,
        retractionDetails: '',
        outdatedWarning: false,
        url,
      };
    }

    const title = msg.title?.[0] || '';
    const journal = msg['container-title']?.[0] || '';
    const pubYear = msg.issued?.['date-parts']?.[0]?.[0] ?? null;
    const currentYear = new Date().getFullYear();
    const updates = msg['update-to'] ?? [];
    const retractionUpdate = updates.find((u) => /retract/i.test(`${u.type ?? ''} ${u.label ?? ''}`));
    const retracted = Boolean(retractionUpdate) || /retract(ed|ion)/i.test(title);

    return {
      raw,
      normalized,
      kind: 'DOI',
      exists: true,
      sourceChecked: 'Crossref REST API',
      title,
      journal,
      pubYear: typeof pubYear === 'number' ? pubYear : null,
      retracted,
      retractionDetails: retracted
        ? `Crossref metadata indicates retraction (${retractionUpdate?.label || retractionUpdate?.type || 'title flag'}).`
        : '',
      outdatedWarning: typeof pubYear === 'number' && currentYear - pubYear > OUTDATED_YEARS_THRESHOLD,
      url,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Crossref lookup failed';
    const isNotFound = msg.includes('404');
    return {
      raw,
      normalized,
      kind: 'DOI',
      exists: isNotFound ? false : null,
      sourceChecked: 'Crossref REST API',
      title: '',
      journal: '',
      pubYear: null,
      retracted: false,
      retractionDetails: '',
      outdatedWarning: false,
      url,
      error: isNotFound ? undefined : msg,
    };
  }
}

async function verifySingleNct(nctId: string, raw: string): Promise<VerifiedIdentifierRecord> {
  const normalized = nctId.toUpperCase();
  const url = `https://clinicaltrials.gov/study/${normalized}`;
  try {
    const data = await fetchJsonSafe<{
      protocolSection?: {
        identificationModule?: { briefTitle?: string; officialTitle?: string };
        statusModule?: { overallStatus?: string; startDateStruct?: { date?: string } };
      };
    }>(`https://clinicaltrials.gov/api/v2/studies/${encodeURIComponent(normalized)}`);

    const idMod = data.protocolSection?.identificationModule;
    const statusMod = data.protocolSection?.statusModule;
    const title = idMod?.briefTitle || idMod?.officialTitle || '';
    const yearMatch = (statusMod?.startDateStruct?.date || '').match(/\b(19|20)\d{2}\b/);
    const pubYear = yearMatch ? Number(yearMatch[0]) : null;
    const currentYear = new Date().getFullYear();
    const withdrawn = /withdrawn|terminated/i.test(statusMod?.overallStatus || '');

    return {
      raw,
      normalized,
      kind: 'NCT',
      exists: Boolean(title),
      sourceChecked: 'ClinicalTrials.gov API v2',
      title,
      journal: `ClinicalTrials.gov (${statusMod?.overallStatus || 'Unknown Status'})`,
      pubYear,
      retracted: withdrawn,
      retractionDetails: withdrawn ? `Trial status: ${statusMod?.overallStatus}` : '',
      outdatedWarning: pubYear !== null && currentYear - pubYear > OUTDATED_YEARS_THRESHOLD,
      url,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ClinicalTrials.gov lookup failed';
    const isNotFound = msg.includes('404');
    return {
      raw,
      normalized,
      kind: 'NCT',
      exists: isNotFound ? false : null,
      sourceChecked: 'ClinicalTrials.gov API v2',
      title: '',
      journal: '',
      pubYear: null,
      retracted: false,
      retractionDetails: '',
      outdatedWarning: false,
      url,
      error: isNotFound ? undefined : msg,
    };
  }
}

export async function verifyScientificIdentifiers(
  identifiersInput: string[],
  options?: { offlineOnly?: boolean }
): Promise<VerifiedIdentifierRecord[]> {
  const extracted = extractScientificIdentifiers(identifiersInput.join(' '));
  // Also allow raw bare PMIDs (6-9 digits) if passed explicitly in array
  for (const item of identifiersInput) {
    const trimmed = item.trim();
    if (/^\d{6,9}$/.test(trimmed) && !extracted.some((e) => e.normalized === `PMID:${trimmed}`)) {
      extracted.push({ raw: trimmed, normalized: `PMID:${trimmed}`, kind: 'PMID' });
    }
  }

  if (options?.offlineOnly) {
    return extracted.map((item) => ({
      raw: item.raw,
      normalized: item.normalized,
      kind: item.kind,
      exists: null,
      sourceChecked: 'Offline Mode (Live Registry Check Skipped)',
      title: '',
      journal: '',
      pubYear: null,
      retracted: false,
      retractionDetails: '',
      outdatedWarning: false,
      url:
        item.kind === 'PMID'
          ? `https://pubmed.ncbi.nlm.nih.gov/${item.normalized.replace(/^PMID:/, '')}/`
          : item.kind === 'DOI'
            ? `https://doi.org/${item.normalized.replace(/^DOI:/, '')}`
            : item.kind === 'NCT'
              ? `https://clinicaltrials.gov/study/${item.normalized}`
              : `https://pmc.ncbi.nlm.nih.gov/articles/${item.normalized}/`,
    }));
  }

  const results = await Promise.all(
    extracted.slice(0, 15).map(async (item) => {
      if (item.kind === 'PMID') {
        return verifySinglePmid(item.normalized.replace(/^PMID:/, ''), item.raw);
      }
      if (item.kind === 'DOI') {
        return verifySingleDoi(item.normalized.replace(/^DOI:/, ''), item.raw);
      }
      if (item.kind === 'NCT') {
        return verifySingleNct(item.normalized, item.raw);
      }
      // PMCID check via Europe PMC
      const url = `https://pmc.ncbi.nlm.nih.gov/articles/${item.normalized}/`;
      try {
        const data = await fetchJsonSafe<{
          resultList?: { result?: Array<{ title?: string; journalTitle?: string; pubYear?: string }> };
        }>(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=PMCID:${encodeURIComponent(item.normalized)}&format=json&pageSize=1`);
        const hit = data.resultList?.result?.[0];
        const yr = hit?.pubYear ? Number(hit.pubYear) : null;
        return {
          raw: item.raw,
          normalized: item.normalized,
          kind: 'PMCID' as const,
          exists: Boolean(hit),
          sourceChecked: 'Europe PMC REST API',
          title: hit?.title || '',
          journal: hit?.journalTitle || '',
          pubYear: Number.isFinite(yr) ? yr : null,
          retracted: Boolean(hit?.title && /retract/i.test(hit.title)),
          retractionDetails: hit?.title && /retract/i.test(hit.title) ? 'Title indicates retraction.' : '',
          outdatedWarning: yr !== null && new Date().getFullYear() - yr > OUTDATED_YEARS_THRESHOLD,
          url,
        };
      } catch (err) {
        return {
          raw: item.raw,
          normalized: item.normalized,
          kind: 'PMCID' as const,
          exists: null,
          sourceChecked: 'Europe PMC REST API',
          title: '',
          journal: '',
          pubYear: null,
          retracted: false,
          retractionDetails: '',
          outdatedWarning: false,
          url,
          error: err instanceof Error ? err.message : 'Europe PMC check failed',
        };
      }
    })
  );

  return results;
}

const OVERCLAIM_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /\b(cures?|proves? definitively|100%\s+effective|guaranteed\s+cure|eliminates?\s+all\s+cancer)\b/i,
    reason: 'Absolute efficacy or cure language detected without controlled clinical proof.',
  },
  {
    regex: /\b(prescribe|recommended\s+patient\s+dosage|diagnos(e|is)\s+the\s+patient|clinical\s+treatment\s+order)\b/i,
    reason: 'Clinical diagnostic or prescribing directive detected — PROJECT C.U.R.E. is strictly non-clinical research software.',
  },
  {
    regex: /\b(causes?|proves?\s+causation)\b/i,
    reason: 'Causal claim language detected — verify whether supporting evidence is randomized/interventional rather than observational correlation.',
  },
];

export async function auditScientificClaim(params: {
  claimText: string;
  projectId?: string | null;
  claimedEvidenceLevel?: EvidenceLevel;
  offlineOnly?: boolean;
}): Promise<ClaimAuditResult> {
  const claimText = params.claimText.trim();
  const extracted = extractScientificIdentifiers(claimText);

  // Cross-reference against local project literature library
  const libraryRows = params.projectId
    ? (db
        .prepare(
          'SELECT source_db, external_id, pmid, pmcid, doi, nct_id, title FROM literature_sources WHERE project_id = ?'
        )
        .all(params.projectId) as Array<{
        source_db: string;
        external_id: string;
        pmid: string | null;
        pmcid: string | null;
        doi: string | null;
        nct_id: string | null;
        title: string;
      }>)
    : [];

  const libraryMatches: Array<{ identifier: string; title: string; sourceDb: string }> = [];
  for (const id of extracted) {
    for (const row of libraryRows) {
      const rowIds = [
        row.pmid ? `PMID:${row.pmid}` : '',
        row.doi ? `DOI:${row.doi.toLowerCase()}` : '',
        row.pmcid ? row.pmcid.toUpperCase() : '',
        row.nct_id ? row.nct_id.toUpperCase() : '',
      ];
      if (rowIds.includes(id.normalized)) {
        libraryMatches.push({
          identifier: id.normalized,
          title: row.title,
          sourceDb: row.source_db,
        });
      }
    }
  }

  const checkedRecords =
    extracted.length > 0
      ? await verifyScientificIdentifiers(
          extracted.map((e) => e.raw),
          { offlineOnly: params.offlineOnly }
        )
      : [];

  const verifiedIdentifiers = checkedRecords.filter((r) => r.exists === true);
  const unverifiedIdentifiers = checkedRecords.filter((r) => r.exists !== true);

  const retractionFlags = verifiedIdentifiers
    .filter((r) => r.retracted)
    .map((r) => ({ identifier: r.normalized, details: r.retractionDetails }));

  const currentYear = new Date().getFullYear();
  const outdatedFlags = verifiedIdentifiers
    .filter((r) => r.outdatedWarning && r.pubYear !== null)
    .map((r) => ({
      identifier: r.normalized,
      pubYear: r.pubYear!,
      ageYears: currentYear - r.pubYear!,
    }));

  const unsupportedStatements: string[] = [];
  const sentences = claimText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12);

  for (const sentence of sentences) {
    for (const rule of OVERCLAIM_PATTERNS) {
      if (rule.regex.test(sentence)) {
        unsupportedStatements.push(`"${sentence.slice(0, 140)}" — ${rule.reason}`);
      }
    }
    // Quantitative claim without any citation identifier anywhere in the claim
    if (
      /\b\d+(\.\d+)?\s*(%|fold|uM|nM|mg\/kg|p\s*[<≤]\s*0\.\d+)\b/i.test(sentence) &&
      extracted.length === 0
    ) {
      unsupportedStatements.push(
        `"${sentence.slice(0, 140)}" — Quantitative claim lacks an attached PMID, DOI, NCT ID, or dataset provenance reference.`
      );
    }
  }

  const deterministicNotes: string[] = [];
  let assignedEvidenceLevel: EvidenceLevel = params.claimedEvidenceLevel || 'LEVEL_5';
  let verificationStatus: ClaimAuditResult['verificationStatus'] = 'unverified';

  if (retractionFlags.length > 0) {
    verificationStatus = 'retraction_alert';
    assignedEvidenceLevel = 'LEVEL_5';
    deterministicNotes.push(
      `Retraction/withdrawal alert triggered on ${retractionFlags.length} cited identifier(s). Claim downgraded to LEVEL_5 pending human PI review.`
    );
  } else if (verifiedIdentifiers.length > 0 && unverifiedIdentifiers.length === 0 && unsupportedStatements.length === 0) {
    verificationStatus = 'verified_traceable';
    assignedEvidenceLevel = params.claimedEvidenceLevel === 'LEVEL_1' ? 'LEVEL_1' : 'LEVEL_2';
    deterministicNotes.push(
      `All ${verifiedIdentifiers.length} cited identifier(s) resolved deterministically against authoritative registries with zero retraction notices.`
    );
  } else if (verifiedIdentifiers.length > 0) {
    verificationStatus = 'partially_verified';
    assignedEvidenceLevel =
      params.claimedEvidenceLevel === 'LEVEL_3' || params.claimedEvidenceLevel === 'LEVEL_4'
        ? params.claimedEvidenceLevel
        : 'LEVEL_4';
    deterministicNotes.push(
      `${verifiedIdentifiers.length} identifier(s) verified; ${unverifiedIdentifiers.length} unverified identifier(s) and ${unsupportedStatements.length} flagged statement(s) require manual resolution.`
    );
  } else {
    verificationStatus = 'unverified';
    if (params.claimedEvidenceLevel === 'LEVEL_3' || params.claimedEvidenceLevel === 'LEVEL_4') {
      assignedEvidenceLevel = params.claimedEvidenceLevel;
    } else {
      assignedEvidenceLevel = 'LEVEL_5';
    }
    deterministicNotes.push(
      'No verified external PMID/DOI/NCT references were attached. Treated as unverified hypothesis or computational inference — never established scientific fact.'
    );
  }

  if (outdatedFlags.length > 0) {
    deterministicNotes.push(
      `${outdatedFlags.length} cited reference(s) exceed ${OUTDATED_YEARS_THRESHOLD} years old; check for newer replication studies.`
    );
  }

  return {
    claimText,
    assignedEvidenceLevel,
    verificationStatus,
    verifiedIdentifiers,
    unverifiedIdentifiers,
    retractionFlags,
    outdatedFlags,
    unsupportedStatements,
    libraryMatches,
    deterministicNotes,
    auditedAt: new Date().toISOString(),
  };
}

export function recordAnalysisProvenance(params: {
  projectId?: string | null;
  userId?: string | null;
  engineName: string;
  analysisType: string;
  datasetId?: string | null;
  datasetVersion?: number | null;
  datasetSha256?: string;
  modelVersion?: string;
  evidenceLevel?: EvidenceLevel;
  parameters: Record<string, unknown>;
  outputSummary: Record<string, unknown>;
  references?: string[];
  executionMs: number;
}): string {
  const id = newId('prov');
  try {
    db.prepare(
      `INSERT INTO analysis_provenance (
        id, project_id, user_id, engine_name, analysis_type, dataset_id, dataset_version,
        dataset_sha256, model_version, evidence_level, parameters_json, output_summary_json,
        references_json, execution_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.projectId ?? null,
      params.userId ?? null,
      params.engineName,
      params.analysisType,
      params.datasetId ?? null,
      params.datasetVersion ?? null,
      params.datasetSha256 ?? '',
      params.modelVersion ?? 'deterministic-v2.0',
      params.evidenceLevel ?? 'LEVEL_4',
      JSON.stringify(params.parameters),
      JSON.stringify(params.outputSummary),
      JSON.stringify(params.references ?? []),
      Math.max(0, Math.round(params.executionMs))
    );
  } catch (err) {
    console.error('Failed to persist analysis provenance:', err);
  }
  return id;
}
