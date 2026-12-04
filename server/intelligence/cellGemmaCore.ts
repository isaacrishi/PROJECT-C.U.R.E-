import {
  clampCellGemmaTimeoutMs,
  deriveVisualSignalsFromCellGemma,
  normalizeRemotePrediction,
  validateEndpointUrl,
  type CellGemmaVisualSignals,
  type DecodedGeneExpression,
  type PerturbationType,
} from '../../src/services/cellGemmaService.js';

export type CellularOperationType =
  | 'cell_image_interpretation'
  | 'morphology_analysis'
  | 'classification'
  | 'pattern_recognition'
  | 'biological_reasoning'
  | 'pathology_interpretation';

export interface CellularMorphometryInput {
  cellCount?: number;
  cellDensityPerMm2?: number;
  meanAreaUm2?: number;
  medianAreaUm2?: number;
  meanDiameterUm?: number;
  meanCircularity?: number;
  meanEccentricity?: number;
  pleomorphismAreaCvPct?: number;
  nuclearAreaFractionPct?: number;
  hematoxylinIndex?: number;
  eosinIndex?: number;
  darkNucleiPixelPct?: number;
  meanLuminancePct?: number;
}

export interface CellGemmaCellularRequest {
  operation: CellularOperationType;
  cellLine: string;
  tissueOrigin?: string;
  stainType?: string;
  magnification?: string;
  perturbationType?: PerturbationType;
  perturbationContext?: string;
  researchQuestion?: string;
  roiAnnotations?: string[];
  morphometry?: CellularMorphometryInput;
  endpointUrl?: string;
  timeoutMs?: number;
}

export interface CellGemmaCellularInferenceResult {
  verifiedRealInference: true;
  authoritativeEngine: 'CELLGEMMA_LOCAL';
  modelVersion: string;
  operation: CellularOperationType;
  endpointUrl: string;
  endpointUsed: '/analyze-cellular' | '/predict';
  device: string;
  cached: boolean;
  inferenceMs: number;
  latencyMs: number;
  raw_ranked_shifts: string[];
  decoded_expression: DecodedGeneExpression[];
  cellular_classification: string;
  morphology_patterns: string[];
  cell_level_reasoning: string;
  raw_model_output: string;
  cell_line_profile?: string;
  visualSignals: CellGemmaVisualSignals;
  timestamp: string;
}

export type CellGemmaErrorCode =
  | 'CELLGEMMA_OFFLINE'
  | 'CELLGEMMA_NOT_READY'
  | 'CELLGEMMA_WRONG_SERVICE'
  | 'CELLGEMMA_TIMEOUT'
  | 'CELLGEMMA_UNPARSEABLE_OUTPUT'
  | 'CELLGEMMA_DRY_RUN_REJECTED'
  | 'CELLGEMMA_HTTP_ERROR';

export class CellGemmaServiceError extends Error {
  public readonly code: CellGemmaErrorCode;
  public readonly httpStatus: number;
  public readonly endpointUrl: string;
  public readonly remediation: string;

  constructor(params: {
    code: CellGemmaErrorCode;
    message: string;
    httpStatus?: number;
    endpointUrl: string;
    remediation: string;
  }) {
    super(params.message);
    this.name = 'CellGemmaServiceError';
    this.code = params.code;
    this.httpStatus = params.httpStatus ?? 503;
    this.endpointUrl = params.endpointUrl;
    this.remediation = params.remediation;
  }
}

export interface CellGemmaConnectionMonitorState {
  status: 'connected' | 'degraded' | 'wrong_service' | 'offline';
  localFirstEnforced: true;
  cloudAutoFallbackDisabled: true;
  endpointOrigin: string;
  predictUrl: string;
  analyzeCellularUrl: string;
  healthUrl: string;
  ready: boolean;
  modelVersion: string | null;
  device: string | null;
  dtype: string | null;
  capabilities: string[];
  cellLinesLoaded: string[];
  cacheSize: number | null;
  uptimeSeconds: number | null;
  latencyMs: number | null;
  lastCheckedAt: string | null;
  lastVerifiedInferenceAt: string | null;
  totalInferences: number;
  failedInferences: number;
  consecutiveFailures: number;
  lastError: string | null;
  remediation: string | null;
}

export const LOCAL_CELLGEMMA_ORIGIN = 'http://127.0.0.1:8000';
export const LOCAL_CELLGEMMA_START_CMD =
  'uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000';

const monitorMetrics = {
  lastCheckedAt: null as string | null,
  lastVerifiedInferenceAt: null as string | null,
  totalInferences: 0,
  failedInferences: 0,
  consecutiveFailures: 0,
  lastError: null as string | null,
  lastStatus: 'offline' as CellGemmaConnectionMonitorState['status'],
};

/**
 * Resolves the authoritative local-first CellGemma base origin.
 * Never silently redirects to cloud endpoints; preserves local endpoint by default.
 */
export function resolveLocalCellGemmaEndpoints(overrideUrl?: string): {
  origin: string;
  healthUrl: string;
  predictUrl: string;
  analyzeCellularUrl: string;
} {
  const candidate =
    (overrideUrl && overrideUrl.trim()) ||
    (process.env.CELLGEMMA_ENDPOINT_URL && process.env.CELLGEMMA_ENDPOINT_URL.trim()) ||
    LOCAL_CELLGEMMA_ORIGIN;

  const validated = validateEndpointUrl(candidate) || LOCAL_CELLGEMMA_ORIGIN;
  const parsed = new URL(validated);
  const origin = parsed.origin;

  return {
    origin,
    healthUrl: `${origin}/health`,
    predictUrl: `${origin}/predict`,
    analyzeCellularUrl: `${origin}/analyze-cellular`,
  };
}

/**
 * Verifies whether a /health JSON response genuinely belongs to a CellGemma server
 * rather than an unrelated service listening on the same port.
 */
export function isAuthenticCellGemmaHealthPayload(json: unknown): boolean {
  if (!json || typeof json !== 'object') return false;
  const obj = json as Record<string, unknown>;
  if (typeof obj.service === 'string' && /cellgemma/i.test(obj.service)) return true;
  if (typeof obj.model_version === 'string' && obj.model_version.trim().length > 0) return true;
  if (Array.isArray(obj.cell_lines_loaded) && obj.cell_lines_loaded.length > 0) return true;
  if (Array.isArray(obj.capabilities) && obj.capabilities.includes('predict')) return true;
  return false;
}

/**
 * Live local CellGemma connection monitor.
 * Probes /health, validates authentic CellGemma identity, and reports structured telemetry.
 */
export async function checkLocalCellGemmaHealth(
  overrideUrl?: string,
  timeoutMs = 3000
): Promise<CellGemmaConnectionMonitorState> {
  const endpoints = resolveLocalCellGemmaEndpoints(overrideUrl);
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  monitorMetrics.lastCheckedAt = checkedAt;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1200, Math.min(10000, timeoutMs)));

  try {
    const res = await fetch(endpoints.healthUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Math.max(1, Date.now() - started);

    let json: Record<string, unknown> | null = null;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }

    if (!res.ok || !json) {
      const msg = `Endpoint ${endpoints.healthUrl} returned HTTP ${res.status} without a valid CellGemma health payload.`;
      monitorMetrics.lastError = msg;
      monitorMetrics.lastStatus = 'offline';
      return {
        status: 'offline',
        localFirstEnforced: true,
        cloudAutoFallbackDisabled: true,
        endpointOrigin: endpoints.origin,
        predictUrl: endpoints.predictUrl,
        analyzeCellularUrl: endpoints.analyzeCellularUrl,
        healthUrl: endpoints.healthUrl,
        ready: false,
        modelVersion: null,
        device: null,
        dtype: null,
        capabilities: [],
        cellLinesLoaded: [],
        cacheSize: null,
        uptimeSeconds: null,
        latencyMs,
        lastCheckedAt: checkedAt,
        lastVerifiedInferenceAt: monitorMetrics.lastVerifiedInferenceAt,
        totalInferences: monitorMetrics.totalInferences,
        failedInferences: monitorMetrics.failedInferences,
        consecutiveFailures: monitorMetrics.consecutiveFailures,
        lastError: msg,
        remediation: `Start the local CellGemma server with: ${LOCAL_CELLGEMMA_START_CMD}`,
      };
    }

    if (!isAuthenticCellGemmaHealthPayload(json)) {
      const msg = `A non-CellGemma service responded at ${endpoints.healthUrl} (missing model_version/service markers).`;
      monitorMetrics.lastError = msg;
      monitorMetrics.lastStatus = 'wrong_service';
      return {
        status: 'wrong_service',
        localFirstEnforced: true,
        cloudAutoFallbackDisabled: true,
        endpointOrigin: endpoints.origin,
        predictUrl: endpoints.predictUrl,
        analyzeCellularUrl: endpoints.analyzeCellularUrl,
        healthUrl: endpoints.healthUrl,
        ready: false,
        modelVersion: null,
        device: null,
        dtype: null,
        capabilities: [],
        cellLinesLoaded: [],
        cacheSize: null,
        uptimeSeconds: null,
        latencyMs,
        lastCheckedAt: checkedAt,
        lastVerifiedInferenceAt: monitorMetrics.lastVerifiedInferenceAt,
        totalInferences: monitorMetrics.totalInferences,
        failedInferences: monitorMetrics.failedInferences,
        consecutiveFailures: monitorMetrics.consecutiveFailures,
        lastError: msg,
        remediation: `Free port 8000 or set CELLGEMMA_ENDPOINT_URL to your live CellGemma host, then run: ${LOCAL_CELLGEMMA_START_CMD}`,
      };
    }

    const ready = json.ready !== false && json.status !== 'degraded';
    const status: CellGemmaConnectionMonitorState['status'] = ready ? 'connected' : 'degraded';
    monitorMetrics.lastStatus = status;
    monitorMetrics.lastError = typeof json.error === 'string' && json.error ? json.error : null;

    return {
      status,
      localFirstEnforced: true,
      cloudAutoFallbackDisabled: true,
      endpointOrigin: endpoints.origin,
      predictUrl: endpoints.predictUrl,
      analyzeCellularUrl: endpoints.analyzeCellularUrl,
      healthUrl: endpoints.healthUrl,
      ready,
      modelVersion: typeof json.model_version === 'string' ? json.model_version : 'google/cellgemma-e4b',
      device: typeof json.device === 'string' ? json.device : null,
      dtype: typeof json.dtype === 'string' ? json.dtype : null,
      capabilities: Array.isArray(json.capabilities)
        ? json.capabilities.map(String)
        : ['predict'],
      cellLinesLoaded: Array.isArray(json.cell_lines_loaded)
        ? json.cell_lines_loaded.map(String)
        : [],
      cacheSize: typeof json.cache_size === 'number' ? json.cache_size : null,
      uptimeSeconds: typeof json.uptime_seconds === 'number' ? json.uptime_seconds : null,
      latencyMs,
      lastCheckedAt: checkedAt,
      lastVerifiedInferenceAt: monitorMetrics.lastVerifiedInferenceAt,
      totalInferences: monitorMetrics.totalInferences,
      failedInferences: monitorMetrics.failedInferences,
      consecutiveFailures: monitorMetrics.consecutiveFailures,
      lastError: monitorMetrics.lastError,
      remediation: ready
        ? null
        : `CellGemma server is reachable at ${endpoints.origin} but model weights are not ready yet: ${
            monitorMetrics.lastError || 'still loading weights'
          }`,
    };
  } catch (err) {
    clearTimeout(timer);
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Health probe timed out after ${timeoutMs} ms at ${endpoints.healthUrl}`
          : `Local CellGemma unreachable at ${endpoints.healthUrl}: ${err.message}`
        : `Local CellGemma unreachable at ${endpoints.healthUrl}`;
    monitorMetrics.lastError = msg;
    monitorMetrics.lastStatus = 'offline';
    return {
      status: 'offline',
      localFirstEnforced: true,
      cloudAutoFallbackDisabled: true,
      endpointOrigin: endpoints.origin,
      predictUrl: endpoints.predictUrl,
      analyzeCellularUrl: endpoints.analyzeCellularUrl,
      healthUrl: endpoints.healthUrl,
      ready: false,
      modelVersion: null,
      device: null,
      dtype: null,
      capabilities: [],
      cellLinesLoaded: [],
      cacheSize: null,
      uptimeSeconds: null,
      latencyMs: Date.now() - started,
      lastCheckedAt: checkedAt,
      lastVerifiedInferenceAt: monitorMetrics.lastVerifiedInferenceAt,
      totalInferences: monitorMetrics.totalInferences,
      failedInferences: monitorMetrics.failedInferences,
      consecutiveFailures: monitorMetrics.consecutiveFailures,
      lastError: msg,
      remediation: `Start the local CellGemma service on your workstation: ${LOCAL_CELLGEMMA_START_CMD}`,
    };
  }
}

function buildCompactMorphometryContext(req: CellGemmaCellularRequest): string {
  const parts: string[] = [];
  if (req.tissueOrigin) parts.push(`tissue=${req.tissueOrigin}`);
  if (req.stainType) parts.push(`stain=${req.stainType}`);
  if (req.magnification) parts.push(`mag=${req.magnification}`);
  const m = req.morphometry;
  if (m) {
    if (typeof m.cellCount === 'number') parts.push(`cells=${m.cellCount}`);
    if (typeof m.cellDensityPerMm2 === 'number') parts.push(`density=${m.cellDensityPerMm2.toFixed(1)}/mm2`);
    if (typeof m.meanAreaUm2 === 'number') parts.push(`area=${m.meanAreaUm2.toFixed(1)}um2`);
    if (typeof m.pleomorphismAreaCvPct === 'number') parts.push(`pleomorphCV=${m.pleomorphismAreaCvPct.toFixed(1)}%`);
    if (typeof m.meanCircularity === 'number') parts.push(`circ=${m.meanCircularity.toFixed(2)}`);
    if (typeof m.nuclearAreaFractionPct === 'number') parts.push(`nucFrac=${m.nuclearAreaFractionPct.toFixed(1)}%`);
    if (typeof m.hematoxylinIndex === 'number') parts.push(`H=${m.hematoxylinIndex.toFixed(3)}`);
  }
  if (req.perturbationContext) parts.push(req.perturbationContext);
  if (req.researchQuestion) parts.push(req.researchQuestion.slice(0, 140));
  return parts.join(' | ').slice(0, 390) || 'Baseline histopathology cellular assessment';
}

/**
 * Authoritative Local-First CellGemma Cellular Intelligence Invocation.
 *
 * Routes ALL cellular operations (cell image interpretation, morphology analysis,
 * classification, pattern recognition, biological reasoning, pathology interpretation)
 * directly to the local CellGemma service (`POST /analyze-cellular`, with automatic
 * same-server fallback to `POST /predict` if running an earlier CellGemma server).
 *
 * STRICT POLICY:
 * - NEVER substitutes Gemini, Ollama, or any other general LLM for CellGemma.
 * - NEVER silently fabricates mock inference results when CellGemma is offline.
 */
export async function invokeAuthoritativeCellGemma(
  req: CellGemmaCellularRequest
): Promise<CellGemmaCellularInferenceResult> {
  const endpoints = resolveLocalCellGemmaEndpoints(req.endpointUrl);
  const timeoutMs = clampCellGemmaTimeoutMs(req.timeoutMs ?? 25000);
  const started = Date.now();

  const analyzeBody = {
    operation: req.operation,
    cell_line: req.cellLine.trim() || 'PC-9',
    tissue_origin: req.tissueOrigin?.trim() || undefined,
    stain_type: req.stainType?.trim() || 'H&E',
    magnification: req.magnification?.trim() || '20x',
    perturbation_context: req.perturbationContext?.trim() || undefined,
    research_question: req.researchQuestion?.trim() || undefined,
    roi_annotations: (req.roiAnnotations ?? []).slice(0, 12),
    morphometry: req.morphometry
      ? {
          cell_count: req.morphometry.cellCount,
          cell_density_per_mm2: req.morphometry.cellDensityPerMm2,
          mean_area_um2: req.morphometry.meanAreaUm2,
          median_area_um2: req.morphometry.medianAreaUm2,
          mean_diameter_um: req.morphometry.meanDiameterUm,
          mean_circularity: req.morphometry.meanCircularity,
          mean_eccentricity: req.morphometry.meanEccentricity,
          pleomorphism_area_cv_pct: req.morphometry.pleomorphismAreaCvPct,
          nuclear_area_fraction_pct: req.morphometry.nuclearAreaFractionPct,
          hematoxylin_index: req.morphometry.hematoxylinIndex,
          eosin_index: req.morphometry.eosinIndex,
          dark_nuclei_pixel_pct: req.morphometry.darkNucleiPixelPct,
          mean_luminance_pct: req.morphometry.meanLuminancePct,
        }
      : undefined,
  };

  const callJsonPost = async (url: string, body: Record<string, unknown>) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      return response;
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new CellGemmaServiceError({
          code: 'CELLGEMMA_TIMEOUT',
          message: `Local CellGemma timed out after ${(timeoutMs / 1000).toFixed(1)}s at ${url}.`,
          httpStatus: 504,
          endpointUrl: url,
          remediation:
            'Increase the CellGemma timeout window in Settings (up to 60s for cold CPU/MPS forward passes) or verify local GPU load.',
        });
      }
      throw new CellGemmaServiceError({
        code: 'CELLGEMMA_OFFLINE',
        message: `Authoritative local CellGemma server is unreachable at ${url}: ${
          err instanceof Error ? err.message : 'connection failed'
        }. Mock or general-LLM substitution is disabled.`,
        httpStatus: 503,
        endpointUrl: url,
        remediation: `Launch your local CellGemma server (${LOCAL_CELLGEMMA_START_CMD}) and retry.`,
      });
    }
  };

  try {
    let endpointUsed: '/analyze-cellular' | '/predict' = '/analyze-cellular';
    let res = await callJsonPost(endpoints.analyzeCellularUrl, analyzeBody);

    // Backwards-compatible fallback to POST /predict ON THE SAME LOCAL CELLGEMMA SERVER
    if (res.status === 404 || res.status === 405) {
      endpointUsed = '/predict';
      res = await callJsonPost(endpoints.predictUrl, {
        cell_line: req.cellLine.trim() || 'PC-9',
        perturbation_type: req.perturbationType || 'small_molecule',
        perturbation_value:
          req.perturbationContext?.trim() ||
          `${req.operation.replace(/_/g, ' ')} (${req.tissueOrigin || req.stainType || 'histopathology'})`,
        dose_or_context: buildCompactMorphometryContext(req),
      });
    }

    if (res.status === 401 || res.status === 403) {
      throw new CellGemmaServiceError({
        code: 'CELLGEMMA_WRONG_SERVICE',
        message: `Endpoint ${endpoints.origin}${endpointUsed} returned HTTP ${res.status} (unauthorized). Another non-CellGemma service may be occupying this port.`,
        httpStatus: 502,
        endpointUrl: `${endpoints.origin}${endpointUsed}`,
        remediation: `Verify CellGemma is running at ${endpoints.origin} (or configure CELLGEMMA_ENDPOINT_URL) with: ${LOCAL_CELLGEMMA_START_CMD}`,
      });
    }

    if (res.status === 503) {
      const errJson = (await res.json().catch(() => ({}))) as { detail?: string };
      throw new CellGemmaServiceError({
        code: 'CELLGEMMA_NOT_READY',
        message: errJson.detail || `Local CellGemma at ${endpoints.origin} is not ready yet (HTTP 503).`,
        httpStatus: 503,
        endpointUrl: `${endpoints.origin}${endpointUsed}`,
        remediation: 'Wait for google/cellgemma-e4b weights to finish loading into memory, then re-run.',
      });
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new CellGemmaServiceError({
        code: 'CELLGEMMA_HTTP_ERROR',
        message: `Local CellGemma returned HTTP ${res.status} at ${endpoints.origin}${endpointUsed}: ${errBody.slice(0, 220)}`,
        httpStatus: 502,
        endpointUrl: `${endpoints.origin}${endpointUsed}`,
        remediation: `Inspect your local CellGemma terminal logs for errors on ${endpointUsed}.`,
      });
    }

    const rawJson = (await res.json()) as Record<string, unknown>;
    const deviceStr = typeof rawJson.device === 'string' ? rawJson.device : 'local';
    const modelVer =
      typeof rawJson.model_version === 'string' && rawJson.model_version.trim()
        ? rawJson.model_version.trim()
        : 'google/cellgemma-e4b';

    if (/dry[-_ ]?run/i.test(modelVer) || deviceStr === 'dry_run') {
      throw new CellGemmaServiceError({
        code: 'CELLGEMMA_DRY_RUN_REJECTED',
        message:
          'Local CellGemma server is running in CELLGEMMA_DRY_RUN=1 mode. Real CellGemma weights are required for authoritative cellular and pathology analysis.',
        httpStatus: 503,
        endpointUrl: `${endpoints.origin}${endpointUsed}`,
        remediation: `Restart CellGemma with CELLGEMMA_DRY_RUN=0 and real google/cellgemma-e4b weights: ${LOCAL_CELLGEMMA_START_CMD}`,
      });
    }

    let normalized: ReturnType<typeof normalizeRemotePrediction>;
    try {
      normalized = normalizeRemotePrediction(rawJson);
    } catch (parseErr) {
      throw new CellGemmaServiceError({
        code: 'CELLGEMMA_UNPARSEABLE_OUTPUT',
        message:
          parseErr instanceof Error
            ? parseErr.message
            : 'Local CellGemma returned an unparseable response.',
        httpStatus: 502,
        endpointUrl: `${endpoints.origin}${endpointUsed}`,
        remediation: 'Ensure scripts/cellgemma_server.py is up to date and returning valid HGNC shifts.',
      });
    }

    const latencyMs = Math.max(1, Date.now() - started);
    const inferenceMs =
      typeof rawJson.inference_ms === 'number' && Number.isFinite(rawJson.inference_ms)
        ? Math.max(1, Math.round(rawJson.inference_ms))
        : latencyMs;
    const visualSignals = deriveVisualSignalsFromCellGemma(normalized);

    const upGenes = normalized.decoded_expression.filter((d) => d.log_fold_change > 0).map((d) => d.gene).slice(0, 5);
    const downGenes = normalized.decoded_expression.filter((d) => d.log_fold_change < 0).map((d) => d.gene).slice(0, 5);

    const cellularClassification =
      typeof rawJson.cellular_classification === 'string' && rawJson.cellular_classification.trim()
        ? rawJson.cellular_classification.trim()
        : `CellGemma ${req.cellLine} (${req.operation.replace(/_/g, ' ')}) — dominant fate: ${visualSignals.dominantOutcome.replace(/_/g, ' ')} (+${upGenes.join(', +') || 'none'}; -${downGenes.join(', -') || 'none'})`;

    const morphologyPatterns = Array.isArray(rawJson.morphology_patterns)
      ? rawJson.morphology_patterns.map(String).filter(Boolean)
      : [
          ...(upGenes.length ? [`Upregulated CellGemma transcriptomic module: ${upGenes.join(', ')}`] : []),
          ...(downGenes.length ? [`Downregulated CellGemma transcriptomic module: ${downGenes.join(', ')}`] : []),
        ];

    const cellLevelReasoning =
      typeof rawJson.cell_level_reasoning === 'string' && rawJson.cell_level_reasoning.trim()
        ? rawJson.cell_level_reasoning.trim()
        : `Local ${normalized.model_version} (${deviceStr}) decoded ${normalized.decoded_expression.length} HGNC gene shifts for ${req.cellLine}: ${normalized.raw_ranked_shifts.slice(0, 8).join(', ')}.`;

    monitorMetrics.totalInferences += 1;
    monitorMetrics.consecutiveFailures = 0;
    monitorMetrics.lastError = null;
    monitorMetrics.lastStatus = 'connected';
    monitorMetrics.lastVerifiedInferenceAt = new Date().toISOString();

    return {
      verifiedRealInference: true,
      authoritativeEngine: 'CELLGEMMA_LOCAL',
      modelVersion: normalized.model_version,
      operation: req.operation,
      endpointUrl: `${endpoints.origin}${endpointUsed}`,
      endpointUsed,
      device: deviceStr,
      cached: Boolean(normalized.cached),
      inferenceMs,
      latencyMs,
      raw_ranked_shifts: normalized.raw_ranked_shifts,
      decoded_expression: normalized.decoded_expression,
      cellular_classification: cellularClassification,
      morphology_patterns: morphologyPatterns,
      cell_level_reasoning: cellLevelReasoning,
      raw_model_output:
        typeof rawJson.raw_model_output === 'string'
          ? rawJson.raw_model_output
          : normalized.raw_ranked_shifts.join(' '),
      cell_line_profile:
        typeof rawJson.cell_line_profile === 'string' ? rawJson.cell_line_profile : undefined,
      visualSignals,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    monitorMetrics.failedInferences += 1;
    monitorMetrics.consecutiveFailures += 1;
    monitorMetrics.lastError = err instanceof Error ? err.message : String(err);
    throw err;
  }
}
