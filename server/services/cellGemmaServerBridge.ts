import {
  buildPreviewCellGemmaPrediction,
  clampCellGemmaTimeoutMs,
  DEFAULT_CELLGEMMA_URL,
  deriveVisualSignalsFromCellGemma,
  normalizeRemotePrediction,
  validateEndpointUrl,
  type CellGemmaRequestPayload,
  type CellGemmaRunResult,
} from '../../src/services/cellGemmaService.js';

export interface ServerCellGemmaOptions {
  endpointUrl?: string;
  previewMode?: boolean;
  strictLiveOnly?: boolean;
  timeoutMs?: number;
}

/**
 * Server-side local-first CellGemma (`google/cellgemma-e4b`) bridge.
 * Preserves the local endpoint by default (no automatic cloud redirects).
 * When `strictLiveOnly` is true, never fabricates preview predictions if unreachable.
 */
export async function predictCellGemmaOnServer(
  payload: CellGemmaRequestPayload,
  options?: ServerCellGemmaOptions
): Promise<CellGemmaRunResult> {
  const started = Date.now();
  const rawUrl =
    options?.endpointUrl ||
    process.env.CELLGEMMA_ENDPOINT_URL ||
    DEFAULT_CELLGEMMA_URL;
  const validUrl = validateEndpointUrl(rawUrl) || DEFAULT_CELLGEMMA_URL;
  const strictLiveOnly = Boolean(options?.strictLiveOnly);
  const previewMode = !strictLiveOnly && Boolean(options?.previewMode);
  const timeoutMs = clampCellGemmaTimeoutMs(options?.timeoutMs ?? 8000);

  if (previewMode) {
    const mock = buildPreviewCellGemmaPrediction(payload);
    return {
      ...mock,
      mode: 'preview',
      latencyMs: Math.max(5, Date.now() - started),
      endpointUrl: validUrl,
      fallbackReason: 'Preview Mode selected',
      request: payload,
      visualSignals: deriveVisualSignalsFromCellGemma(mock),
      timestamp: new Date().toISOString(),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(validUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cell_line: payload.cell_line,
        perturbation_type: payload.perturbation_type,
        perturbation_value: payload.perturbation_value,
        ...(payload.dose_or_context ? { dose_or_context: payload.dose_or_context } : {}),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(`CellGemma endpoint returned HTTP ${res.status}`);
    }
    const rawJson = (await res.json()) as unknown;
    const normalized = normalizeRemotePrediction(rawJson);
    return {
      raw_ranked_shifts: normalized.raw_ranked_shifts,
      decoded_expression: normalized.decoded_expression,
      model_version: normalized.model_version,
      cached: normalized.cached,
      device: normalized.device,
      mode: 'local',
      latencyMs: Math.max(1, Date.now() - started),
      endpointUrl: validUrl,
      request: payload,
      visualSignals: deriveVisualSignalsFromCellGemma(normalized),
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    clearTimeout(timer);
    const reason =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Timeout (${timeoutMs} ms)`
          : err.message
        : 'Endpoint unreachable';
    if (strictLiveOnly) {
      throw new Error(
        `Local CellGemma inference failed at ${validUrl} (${reason}). Strict live inference is enabled; mock fallback is disabled.`
      );
    }
    const mock = buildPreviewCellGemmaPrediction(payload);
    return {
      ...mock,
      mode: 'preview',
      latencyMs: Math.max(5, Date.now() - started),
      endpointUrl: validUrl,
      fallbackReason: `${reason} — Preview Mode fallback`,
      request: payload,
      visualSignals: deriveVisualSignalsFromCellGemma(mock),
      timestamp: new Date().toISOString(),
    };
  }
}
