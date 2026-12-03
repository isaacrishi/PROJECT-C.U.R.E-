// Modular Multi-Provider AI Orchestration Layer for PROJECT C.U.R.E.
// Supports Gemini Cloud API, Local Ollama (Apple Silicon / on-device offline inference),
// and OpenAI-compatible endpoints with PHI/PII cloud-egress redaction, timeouts, and token budgets.

import { db, newId } from '../db.js';
import { getGeminiClient, callGeminiWithFailover } from '../services/gemini.js';
import { scanAndRedactPhi, type PrivacyScanResult } from '../security/privacyGuard.js';

export type AiProviderId = 'gemini' | 'ollama_local' | 'openai_compatible';

export interface AiCompletionRequest {
  systemInstruction: string;
  prompt: string;
  operation: string;
  userId?: string | null;
  projectId?: string | null;
  providerOverride?: AiProviderId;
  modelOverride?: string;
  timeoutMs?: number;
  jsonMode?: boolean;
}

export interface AiCompletionResult {
  provider: AiProviderId;
  model: string;
  text: string;
  tokensUsed: number;
  latencyMs: number;
  phiScan: PrivacyScanResult;
  failoverNote?: string;
}

export interface ProviderStatusInfo {
  id: AiProviderId;
  label: string;
  mode: 'cloud' | 'local_offline';
  configured: boolean;
  defaultModel: string;
  endpoint: string;
  privacyNote: string;
}

function getSetting(key: string, fallback: string): string {
  try {
    const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? fallback;
  } catch {
    return fallback;
  }
}

export function getActiveAiConfiguration() {
  const provider = (process.env.AI_PROVIDER || getSetting('ai_provider', 'gemini')) as AiProviderId;
  const geminiModel = getSetting('gemini_model', 'gemini-4-hydrogen');
  const ollamaBaseUrl = (
    process.env.OLLAMA_BASE_URL || getSetting('ai_local_base_url', 'http://127.0.0.1:11434')
  ).replace(/\/+$/, '');
  const ollamaModel = getSetting('ai_local_model', 'llama3.1:8b');
  const customBaseUrl = (process.env.AI_CUSTOM_BASE_URL || '').replace(/\/+$/, '');
  const customApiKey = process.env.AI_CUSTOM_API_KEY || '';
  const dailyTokenLimit = Math.max(1000, Number(getSetting('ai_daily_token_limit', '250000')) || 250000);
  const phiRedactionEnabled = getSetting('ai_phi_redaction_enabled', 'true') !== 'false';

  return {
    provider: (['gemini', 'ollama_local', 'openai_compatible'].includes(provider)
      ? provider
      : 'gemini') as AiProviderId,
    geminiModel,
    ollamaBaseUrl,
    ollamaModel,
    customBaseUrl,
    customApiKeyConfigured: Boolean(customApiKey),
    customApiKey,
    dailyTokenLimit,
    phiRedactionEnabled,
  };
}

export function listAvailableAiProviders(): ProviderStatusInfo[] {
  const cfg = getActiveAiConfiguration();
  const geminiConfigured = Boolean(getGeminiClient());
  return [
    {
      id: 'gemini',
      label: 'Google Gemini API (Cloud)',
      mode: 'cloud',
      configured: geminiConfigured,
      defaultModel: cfg.geminiModel,
      endpoint: 'https://generativelanguage.googleapis.com',
      privacyNote: 'PHI/PII automated redaction applied before external transmission.',
    },
    {
      id: 'ollama_local',
      label: 'Local Ollama Runtime (On-Device / Apple Silicon)',
      mode: 'local_offline',
      configured: Boolean(cfg.ollamaBaseUrl),
      defaultModel: cfg.ollamaModel,
      endpoint: cfg.ollamaBaseUrl,
      privacyNote: 'Zero external cloud egress; executes strictly on local workstation.',
    },
    {
      id: 'openai_compatible',
      label: 'OpenAI-Compatible Research Gateway',
      mode: 'cloud',
      configured: Boolean(cfg.customBaseUrl && cfg.customApiKeyConfigured),
      defaultModel: process.env.AI_CUSTOM_MODEL || 'gpt-4o-mini',
      endpoint: cfg.customBaseUrl || 'Not configured (set AI_CUSTOM_BASE_URL)',
      privacyNote: 'PHI/PII automated redaction applied before external transmission.',
    },
  ];
}

export function getDailyTokenUsage(): { tokensToday: number; dailyLimit: number; remaining: number } {
  const cfg = getActiveAiConfiguration();
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(tokens_used), 0) AS total
       FROM ai_usage_logs
       WHERE date(created_at) = date('now')`
    )
    .get() as { total: number };
  const tokensToday = Number(row?.total ?? 0);
  return {
    tokensToday,
    dailyLimit: cfg.dailyTokenLimit,
    remaining: Math.max(0, cfg.dailyTokenLimit - tokensToday),
  };
}

export function logAiUsage(params: {
  userId?: string | null;
  projectId?: string | null;
  provider: string;
  model: string;
  operation: string;
  tokensUsed: number;
  latencyMs: number;
  phiRedactionsCount: number;
  status: 'success' | 'failed';
  errorMessage?: string;
}) {
  try {
    db.prepare(
      `INSERT INTO ai_usage_logs (
        id, user_id, project_id, provider, model, operation, tokens_used, latency_ms,
        phi_redactions_count, status, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId('aiu'),
      params.userId ?? null,
      params.projectId ?? null,
      params.provider,
      params.model,
      params.operation,
      Math.max(0, Math.round(params.tokensUsed)),
      Math.max(0, Math.round(params.latencyMs)),
      Math.max(0, Math.round(params.phiRedactionsCount)),
      params.status,
      (params.errorMessage ?? '').slice(0, 400)
    );
  } catch (err) {
    console.error('Failed to log AI usage:', err);
  }
}

export async function probeAiProvider(providerId: AiProviderId): Promise<{
  provider: AiProviderId;
  reachable: boolean;
  latencyMs: number;
  modelsDetected: string[];
  message: string;
}> {
  const cfg = getActiveAiConfiguration();
  const started = Date.now();

  if (providerId === 'gemini') {
    const client = getGeminiClient();
    if (!client) {
      return {
        provider: 'gemini',
        reachable: false,
        latencyMs: Date.now() - started,
        modelsDetected: [],
        message: 'GEMINI_API_KEY is not configured in server environment.',
      };
    }
    return {
      provider: 'gemini',
      reachable: true,
      latencyMs: Date.now() - started,
      modelsDetected: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      message: `Gemini API credentials configured. Active model: ${cfg.geminiModel}.`,
    };
  }

  if (providerId === 'ollama_local') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`${cfg.ollamaBaseUrl}/api/tags`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { models?: Array<{ name?: string }> };
      const models = (json.models ?? []).map((m) => m.name || '').filter(Boolean);
      return {
        provider: 'ollama_local',
        reachable: true,
        latencyMs: Date.now() - started,
        modelsDetected: models,
        message:
          models.length > 0
            ? `Local Ollama reachable at ${cfg.ollamaBaseUrl} (${models.length} model(s) installed).`
            : `Local Ollama reachable at ${cfg.ollamaBaseUrl}, but no models pulled yet.`,
      };
    } catch (err) {
      return {
        provider: 'ollama_local',
        reachable: false,
        latencyMs: Date.now() - started,
        modelsDetected: [],
        message: `Local Ollama not reachable at ${cfg.ollamaBaseUrl}: ${
          err instanceof Error ? err.message : 'connection refused'
        }`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (!cfg.customBaseUrl || !cfg.customApiKey) {
    return {
      provider: 'openai_compatible',
      reachable: false,
      latencyMs: Date.now() - started,
      modelsDetected: [],
      message: 'Configure AI_CUSTOM_BASE_URL and AI_CUSTOM_API_KEY in server environment.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${cfg.customBaseUrl}/models`, {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${cfg.customApiKey}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (json.data ?? []).map((m) => m.id || '').filter(Boolean).slice(0, 20);
    return {
      provider: 'openai_compatible',
      reachable: true,
      latencyMs: Date.now() - started,
      modelsDetected: models,
      message: `Custom OpenAI-compatible gateway reachable (${models.length} model(s) listed).`,
    };
  } catch (err) {
    return {
      provider: 'openai_compatible',
      reachable: false,
      latencyMs: Date.now() - started,
      modelsDetected: [],
      message: `Custom gateway probe failed: ${err instanceof Error ? err.message : 'unreachable'}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runModularAiCompletion(req: AiCompletionRequest): Promise<AiCompletionResult> {
  const cfg = getActiveAiConfiguration();
  const provider = req.providerOverride ?? cfg.provider;
  const usage = getDailyTokenUsage();

  if (usage.tokensToday >= usage.dailyLimit) {
    throw new Error(
      `Daily AI token limit reached (${usage.tokensToday.toLocaleString()} / ${usage.dailyLimit.toLocaleString()}). Increase ai_daily_token_limit in Settings or switch to deterministic analysis engines.`
    );
  }

  // Apply PHI/PII redaction before any cloud egress (never bypass on cloud providers when enabled)
  const isCloud = provider !== 'ollama_local';
  const phiScan: PrivacyScanResult =
    isCloud && cfg.phiRedactionEnabled
      ? scanAndRedactPhi(req.prompt)
      : {
          hasSensitiveData: false,
          highRiskDetected: false,
          totalFindings: 0,
          detections: [],
          redactedText: req.prompt,
        };

  const safePrompt = phiScan.redactedText;
  const started = Date.now();
  const timeoutMs = req.timeoutMs ?? 45000;

  try {
    if (provider === 'gemini') {
      const ai = getGeminiClient();
      if (!ai) {
        throw new Error('GEMINI_API_KEY is not configured in server environment.');
      }
      const model = req.modelOverride || cfg.geminiModel;
      const { response, modelUsed, failoverNote } = await callGeminiWithFailover({
        ai,
        primaryModel: model,
        contents: safePrompt,
        config: {
          systemInstruction: req.systemInstruction,
          ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      });
      const latencyMs = Date.now() - started;
      const tokensUsed = response.usageMetadata?.totalTokenCount ?? 0;
      logAiUsage({
        userId: req.userId,
        projectId: req.projectId,
        provider: 'gemini',
        model: modelUsed,
        operation: req.operation,
        tokensUsed,
        latencyMs,
        phiRedactionsCount: phiScan.totalFindings,
        status: 'success',
      });
      return {
        provider: 'gemini',
        model: modelUsed,
        text: response.text ?? '',
        tokensUsed,
        latencyMs,
        phiScan,
        failoverNote,
      };
    }

    if (provider === 'ollama_local') {
      const model = req.modelOverride || cfg.ollamaModel;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`${cfg.ollamaBaseUrl}/api/chat`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream: false,
            ...(req.jsonMode ? { format: 'json' } : {}),
            messages: [
              { role: 'system', content: req.systemInstruction },
              { role: 'user', content: safePrompt },
            ],
          }),
        });
        if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
        const json = (await res.json()) as {
          message?: { content?: string };
          prompt_eval_count?: number;
          eval_count?: number;
        };
        const latencyMs = Date.now() - started;
        const tokensUsed = (json.prompt_eval_count ?? 0) + (json.eval_count ?? 0);
        logAiUsage({
          userId: req.userId,
          projectId: req.projectId,
          provider: 'ollama_local',
          model,
          operation: req.operation,
          tokensUsed,
          latencyMs,
          phiRedactionsCount: 0,
          status: 'success',
        });
        return {
          provider: 'ollama_local',
          model,
          text: json.message?.content ?? '',
          tokensUsed,
          latencyMs,
          phiScan,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    // OpenAI-compatible endpoint
    if (!cfg.customBaseUrl || !cfg.customApiKey) {
      throw new Error('OpenAI-compatible provider is not configured (AI_CUSTOM_BASE_URL / AI_CUSTOM_API_KEY).');
    }
    const model = req.modelOverride || process.env.AI_CUSTOM_MODEL || 'gpt-4o-mini';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${cfg.customBaseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.customApiKey}`,
        },
        body: JSON.stringify({
          model,
          ...(req.jsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: req.systemInstruction },
            { role: 'user', content: safePrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Gateway HTTP ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { total_tokens?: number };
      };
      const latencyMs = Date.now() - started;
      const tokensUsed = json.usage?.total_tokens ?? 0;
      logAiUsage({
        userId: req.userId,
        projectId: req.projectId,
        provider: 'openai_compatible',
        model,
        operation: req.operation,
        tokensUsed,
        latencyMs,
        phiRedactionsCount: phiScan.totalFindings,
        status: 'success',
      });
      return {
        provider: 'openai_compatible',
        model,
        text: json.choices?.[0]?.message?.content ?? '',
        tokensUsed,
        latencyMs,
        phiScan,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    logAiUsage({
      userId: req.userId,
      projectId: req.projectId,
      provider,
      model: req.modelOverride || cfg.geminiModel,
      operation: req.operation,
      tokensUsed: 0,
      latencyMs,
      phiRedactionsCount: phiScan.totalFindings,
      status: 'failed',
      errorMessage: msg,
    });
    throw err;
  }
}
