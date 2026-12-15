import { Router } from 'express';
import { db, DB_PATH, appliedMigrations, newId, writeAuditLog } from '../db.js';
import { requireAuth, optionalAuth } from '../auth.js';
import {
  getActiveAiConfiguration,
  getDailyTokenUsage,
  listAvailableAiProviders,
  probeAiProvider,
  type AiProviderId,
} from '../intelligence/aiOrchestrator.js';
import { getGeminiClient, interpretCellGemmaPrediction } from '../services/gemini.js';
import { interpretCellGemmaWithLocalPathologyEngine } from '../intelligence/pathologyReasoningEngine.js';
import { resolveLocalCellGemmaEndpoints } from '../intelligence/cellGemmaCore.js';
import { scanAndRedactPhi } from '../security/privacyGuard.js';
import { createVerifiedDatabaseBackup } from '../database/adapter.js';

export const aiRouter = Router();

aiRouter.get('/ai/providers', optionalAuth, (_req, res) => {
  const active = getActiveAiConfiguration();
  const providers = listAvailableAiProviders();
  const usage = getDailyTokenUsage();
  const cellGemmaEndpoints = resolveLocalCellGemmaEndpoints();
  res.json({
    centralFoundationModel: {
      id: 'cellgemma_local',
      model: 'google/cellgemma-e4b',
      role: 'authoritative_primary',
      endpoint: cellGemmaEndpoints.origin,
      localFirstEnforced: true,
      geminiApiKeyRequired: false,
    },
    activeProvider: active.provider,
    phiRedactionEnabled: active.phiRedactionEnabled,
    ollamaBaseUrl: active.ollamaBaseUrl,
    ollamaModel: active.ollamaModel,
    geminiModel: active.geminiModel,
    providers,
    usage,
  });
});

aiRouter.post('/ai/probe', requireAuth, async (req, res) => {
  const providerId = req.body?.provider as AiProviderId;
  if (!['gemini', 'ollama_local', 'openai_compatible'].includes(providerId)) {
    return res.status(400).json({ error: 'Invalid provider. Expected gemini, ollama_local, or openai_compatible.' });
  }
  const result = await probeAiProvider(providerId);
  res.json(result);
});

aiRouter.post('/ai/privacy-scan', requireAuth, (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const scan = scanAndRedactPhi(text);
  res.json(scan);
});

aiRouter.post('/ai/interpret-cellgemma', optionalAuth, async (req, res) => {
  const body = req.body ?? {};
  const cellLine = typeof body.cell_line === 'string' ? body.cell_line.trim() : '';
  const perturbationType = typeof body.perturbation_type === 'string' ? body.perturbation_type.trim() : '';
  const perturbationValue = typeof body.perturbation_value === 'string' ? body.perturbation_value.trim() : '';
  const doseOrContext = typeof body.dose_or_context === 'string' ? body.dose_or_context.trim() : undefined;
  const modelVersion =
    typeof body.model_version === 'string' && body.model_version.trim()
      ? body.model_version.trim()
      : 'google/cellgemma-e4b';

  const rawRankedShifts = Array.isArray(body.raw_ranked_shifts)
    ? body.raw_ranked_shifts.map((s: unknown) => String(s).trim()).filter(Boolean).slice(0, 60)
    : [];
  const decodedExpression = Array.isArray(body.decoded_expression)
    ? body.decoded_expression
        .map((item: unknown) => {
          if (!item || typeof item !== 'object') return null;
          const obj = item as Record<string, unknown>;
          const gene = String(obj.gene ?? '').trim();
          const lfc = Number(obj.log_fold_change);
          if (!gene || !Number.isFinite(lfc)) return null;
          return { gene, log_fold_change: Number(lfc.toFixed(3)) };
        })
        .filter((x: { gene: string; log_fold_change: number } | null): x is { gene: string; log_fold_change: number } => x !== null)
        .slice(0, 60)
    : [];

  if (!cellLine || !perturbationValue || (rawRankedShifts.length === 0 && decodedExpression.length === 0)) {
    return res.status(400).json({
      error:
        'CellGemma interpretation requires cell_line, perturbation_value, and non-empty raw_ranked_shifts or decoded_expression.',
    });
  }

  const enhanceWithSecondaryLlm = body.enhanceWithSecondaryLlm === true;
  const activeConfig = getActiveAiConfiguration();
  let safeContext = doseOrContext;
  let phiRedactions = 0;
  if (activeConfig.phiRedactionEnabled && safeContext) {
    const scan = scanAndRedactPhi(safeContext);
    safeContext = scan.redactedText;
    phiRedactions = scan.totalFindings;
  }

  // Local-First Default: Always interpret CellGemma outputs via C.U.R.E.'s local Pathology Reasoning Engine.
  // Never require GEMINI_API_KEY and never trigger automatic cloud requests.
  const canUseOptionalSecondaryLlm = enhanceWithSecondaryLlm && Boolean(getGeminiClient());

  try {
    const result = canUseOptionalSecondaryLlm
      ? await interpretCellGemmaPrediction({
          model: activeConfig.geminiModel || 'gemini-4-hydrogen',
          cell_line: cellLine,
          perturbation_type: perturbationType || 'small_molecule',
          perturbation_value: perturbationValue,
          dose_or_context: safeContext,
          model_version: modelVersion,
          raw_ranked_shifts: rawRankedShifts,
          decoded_expression: decodedExpression,
        })
      : interpretCellGemmaWithLocalPathologyEngine({
          cell_line: cellLine,
          perturbation_type: perturbationType || 'small_molecule',
          perturbation_value: perturbationValue,
          dose_or_context: safeContext,
          model_version: modelVersion,
          raw_ranked_shifts: rawRankedShifts,
          decoded_expression: decodedExpression,
        });

    try {
      db.prepare(
        `INSERT INTO ai_usage_logs (
          id, user_id, provider, model, operation, tokens_used, latency_ms, phi_redactions_count, status, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newId('aiu'),
        req.user?.id ?? null,
        canUseOptionalSecondaryLlm ? 'gemini' : 'cellgemma_pathology_engine',
        result.modelUsed,
        'cellgemma_interpret',
        result.tokensUsed,
        result.latencyMs,
        phiRedactions,
        'ok',
        ''
      );
    } catch {
      // non-fatal usage logging error
    }

    if (req.user) {
      writeAuditLog({
        userId: req.user.id,
        action: canUseOptionalSecondaryLlm
          ? 'cellgemma.secondary_llm_interpreted'
          : 'cellgemma.local_pathology_interpreted',
        entityType: 'cellgemma_prediction',
        entityId: `${perturbationType}:${perturbationValue}`.slice(0, 80),
        details: {
          cellLine,
          modelVersion,
          shiftsCount: rawRankedShifts.length,
          interpreter: result.modelUsed,
          localOnly: !canUseOptionalSecondaryLlm,
        },
        ipAddress: req.ip,
      });
    }

    return res.json(result);
  } catch (err) {
    // If explicit secondary LLM formatting fails transiently, fall back cleanly to local Pathology Reasoning Engine
    const localResult = interpretCellGemmaWithLocalPathologyEngine({
      cell_line: cellLine,
      perturbation_type: perturbationType || 'small_molecule',
      perturbation_value: perturbationValue,
      dose_or_context: safeContext,
      model_version: modelVersion,
      raw_ranked_shifts: rawRankedShifts,
      decoded_expression: decodedExpression,
    });
    return res.json({
      ...localResult,
      failoverTriggered: true,
      failoverNote: `Secondary prose formatter unavailable (${
        err instanceof Error ? err.message : 'error'
      }); completed locally via C.U.R.E. Pathology Reasoning Engine.`,
    });
  }
});

aiRouter.get('/ai/usage', requireAuth, (req, res) => {
  const usage = getDailyTokenUsage();
  const recent =
    req.user!.role === 'administrator'
      ? db
          .prepare(
            `SELECT id, provider, model, operation, tokens_used, latency_ms, phi_redactions_count, status, error_message, created_at
             FROM ai_usage_logs
             ORDER BY created_at DESC
             LIMIT 30`
          )
          .all()
      : db
          .prepare(
            `SELECT id, provider, model, operation, tokens_used, latency_ms, phi_redactions_count, status, error_message, created_at
             FROM ai_usage_logs
             WHERE user_id = ?
             ORDER BY created_at DESC
             LIMIT 30`
          )
          .all(req.user!.id);
  res.json({ usage, recent });
});

aiRouter.get('/system/migrations', optionalAuth, (_req, res) => {
  const rows = db
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all();
  res.json({
    dialect: 'sqlite',
    walMode: true,
    appliedCount: rows.length || appliedMigrations.length,
    migrations: rows,
  });
});

aiRouter.post('/system/backup', requireAuth, (req, res) => {
  if (req.user!.role === 'read_only' || req.user!.role === 'reviewer') {
    return res.status(403).json({
      error: 'Database backup creation requires researcher, principal_investigator, or administrator permissions.',
    });
  }
  try {
    const encrypt = req.body?.encrypt !== false;
    const manifest = createVerifiedDatabaseBackup({
      database: db,
      dbPath: DB_PATH,
      encrypt,
    });
    writeAuditLog({
      userId: req.user!.id,
      action: 'system.database_backup',
      entityType: 'database',
      entityId: manifest.backupId,
      details: {
        encrypted: manifest.encrypted,
        sizeBytes: manifest.sizeBytes,
        sha256: manifest.sha256,
        sqliteIntegrityOk: manifest.sqliteIntegrityOk,
      },
      ipAddress: req.ip,
    });
    res.status(201).json({ manifest });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Database backup failed.' });
  }
});
