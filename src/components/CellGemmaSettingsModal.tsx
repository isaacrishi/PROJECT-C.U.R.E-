import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  Laptop,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  clampCellGemmaTimeoutMs,
  DEFAULT_CELLGEMMA_TIMEOUT_MS,
  DEFAULT_CELLGEMMA_URL,
  DEFAULT_RESOLVED_CELLGEMMA_URL,
  HOSTED_CELLGEMMA_CLOUD_URL,
  isHttpsToHttpMixedContent,
  MAX_CELLGEMMA_TIMEOUT_MS,
  MIN_CELLGEMMA_TIMEOUT_MS,
  probeCellGemmaEndpoint,
  validateEndpointUrl,
  type CellGemmaConfig,
  type CellGemmaConnectionStatus,
  type CellGemmaHealthMeta,
} from '../services/cellGemmaService';

interface CellGemmaSettingsModalProps {
  isOpen: boolean;
  config: CellGemmaConfig;
  connectionStatus: CellGemmaConnectionStatus;
  onClose: () => void;
  onSave: (nextConfig: CellGemmaConfig, nextStatus: CellGemmaConnectionStatus) => void;
}

export const CellGemmaSettingsModal: React.FC<CellGemmaSettingsModalProps> = ({
  isOpen,
  config,
  connectionStatus,
  onClose,
  onSave,
}) => {
  const [endpointUrl, setEndpointUrl] = useState(config.endpointUrl);
  const [previewMode, setPreviewMode] = useState(config.previewMode);
  const [timeoutMs, setTimeoutMs] = useState<number>(clampCellGemmaTimeoutMs(config.timeoutMs));
  const [testing, setTesting] = useState(false);
  const [probeMessage, setProbeMessage] = useState('');
  const [probeStatus, setProbeStatus] = useState<CellGemmaConnectionStatus>(connectionStatus);
  const [healthMeta, setHealthMeta] = useState<CellGemmaHealthMeta | null>(null);
  const [urlError, setUrlError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setEndpointUrl(config.endpointUrl);
      setPreviewMode(config.previewMode);
      setTimeoutMs(clampCellGemmaTimeoutMs(config.timeoutMs));
      setProbeStatus(connectionStatus);
      setProbeMessage('');
      setHealthMeta(null);
      setUrlError('');
    }
  }, [isOpen, config.endpointUrl, config.previewMode, config.timeoutMs, connectionStatus]);

  if (!isOpen) return null;

  const mixedContentWarning = !previewMode && isHttpsToHttpMixedContent(endpointUrl);

  const handleTestConnection = async () => {
    setUrlError('');
    if (!previewMode && !validateEndpointUrl(endpointUrl)) {
      setUrlError('Enter a valid http:// or https:// endpoint URL (e.g., http://localhost:8000/predict).');
      return;
    }
    setTesting(true);
    setProbeMessage('');
    setHealthMeta(null);
    try {
      const result = await probeCellGemmaEndpoint({
        endpointUrl: endpointUrl.trim() || DEFAULT_CELLGEMMA_URL,
        previewMode,
        timeoutMs: clampCellGemmaTimeoutMs(timeoutMs),
      });
      setProbeStatus(result.status);
      setHealthMeta(result.healthMeta ?? null);
      setProbeMessage(`${result.detail}${result.latencyMs > 0 ? ` (${result.latencyMs} ms)` : ''}`);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlError('');
    const valid = validateEndpointUrl(endpointUrl);
    if (!valid) {
      setUrlError('Enter a valid http:// or https:// endpoint URL (e.g., http://localhost:8000/predict).');
      return;
    }
    const nextCfg: CellGemmaConfig = {
      endpointUrl: valid,
      previewMode,
      timeoutMs: clampCellGemmaTimeoutMs(timeoutMs),
    };
    setTesting(true);
    try {
      const probed = await probeCellGemmaEndpoint(nextCfg);
      onSave(nextCfg, probed.status);
      onClose();
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="CellGemma Biological Prediction Engine Settings"
    >
      <div className="h-full w-full max-w-md bg-[#0A0F18] border-l border-slate-800 shadow-2xl flex flex-col">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded bg-cyan-950/60 border border-cyan-800/70">
              <Cpu className="w-4 h-4 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">CellGemma Engine Settings</h2>
              <p className="text-[11px] font-mono text-slate-400">google/cellgemma-e4b · Prediction Layer</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close CellGemma settings"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded border border-transparent hover:border-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Current Status Card */}
          <div
            className={`p-3 rounded border font-mono text-[11px] flex items-center justify-between gap-2 ${
              probeStatus === 'local_connected' && !previewMode
                ? 'border-emerald-800/70 bg-emerald-950/25 text-emerald-300'
                : 'border-amber-800/70 bg-amber-950/25 text-amber-300'
            }`}
          >
            <div className="flex items-center gap-2">
              {probeStatus === 'local_connected' && !previewMode ? (
                <Wifi className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {probeStatus === 'local_connected' && !previewMode
                  ? 'CellGemma: Local Connected'
                  : 'CellGemma: Preview Mode'}
              </span>
            </div>
            <span className="text-[10px] opacity-80">POST /predict</span>
          </div>

          {/* Local-First CellGemma-Centric Pipeline Architecture Info */}
          <div className="p-3 bg-[#070B12] border border-slate-800/90 rounded space-y-1.5 text-[11px] text-slate-300 leading-relaxed">
            <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <Activity className="w-3 h-3" /> CellGemma-Centric Local-First Pipeline
            </div>
            <p className="text-slate-400">
              <span className="text-slate-200 font-medium">Stage 1 · Local CellGemma (google/cellgemma-e4b):</span> Executes
              cellular analysis (<span className="font-mono text-cyan-300">/analyze-cellular</span> &amp;{' '}
              <span className="font-mono text-cyan-300">/predict</span>) for morphology, classification, pattern recognition,
              and ranked HGNC gene-expression shifts.
            </p>
            <p className="text-slate-400">
              <span className="text-slate-200 font-medium">Stage 2 · Local Pathology Reasoning Engine &amp; 3D TME:</span>{' '}
              Maps authentic CellGemma shifts into grounded pathology reports, wet-lab panels, and 3D cellular mechanics with
              100% local on-device execution.
            </p>
          </div>

          {/* Endpoint Mode Preset Switcher: Local Workstation First */}
          <div className="space-y-2">
            <div className="text-[11px] font-mono text-slate-300 uppercase tracking-wider">
              Connection Profile Preset
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPreviewMode(false);
                  setEndpointUrl(DEFAULT_CELLGEMMA_URL);
                  setTimeoutMs(DEFAULT_CELLGEMMA_TIMEOUT_MS);
                  setUrlError('');
                }}
                className={`p-2 rounded border text-left transition-colors ${
                  !previewMode && (endpointUrl.includes('localhost') || endpointUrl.includes('127.0.0.1'))
                    ? 'border-emerald-500 bg-emerald-950/35 text-emerald-200'
                    : 'border-slate-800 bg-[#070B12] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1 font-mono text-[10.5px] font-semibold">
                  <Laptop className="w-3.5 h-3.5 text-emerald-400" /> Local GPU
                </div>
                <div className="text-[9.5px] opacity-80 mt-0.5">localhost:8000</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewMode(false);
                  if (HOSTED_CELLGEMMA_CLOUD_URL) {
                    setEndpointUrl(HOSTED_CELLGEMMA_CLOUD_URL);
                  } else if (!endpointUrl.startsWith('https://')) {
                    setEndpointUrl('https://cellgemma-api.your-domain.com/predict');
                  }
                  setTimeoutMs(20000);
                  setUrlError('');
                }}
                className={`p-2 rounded border text-left transition-colors ${
                  !previewMode && endpointUrl.startsWith('https://')
                    ? 'border-cyan-500 bg-cyan-950/35 text-cyan-200'
                    : 'border-slate-800 bg-[#070B12] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1 font-mono text-[10.5px] font-semibold">
                  <Cloud className="w-3.5 h-3.5 text-cyan-400" /> Remote GPU
                </div>
                <div className="text-[9.5px] opacity-80 mt-0.5">
                  {HOSTED_CELLGEMMA_CLOUD_URL ? 'Custom HTTPS' : 'Optional HTTPS'}
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewMode(true);
                  setProbeStatus('preview_mode');
                  setHealthMeta(null);
                  setProbeMessage('Preview Mode enabled (3D simulator visual preview only — pathology reasoning strictly requires live local CellGemma).');
                }}
                className={`p-2 rounded border text-left transition-colors ${
                  previewMode
                    ? 'border-amber-500 bg-amber-950/35 text-amber-200'
                    : 'border-slate-800 bg-[#070B12] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1 font-mono text-[10.5px] font-semibold">
                  <WifiOff className="w-3.5 h-3.5 text-amber-400" /> 3D Preview
                </div>
                <div className="text-[9.5px] opacity-80 mt-0.5">TME demo only</div>
              </button>
            </div>
          </div>

          {/* Endpoint URL */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="cellgemma-url-input" className="text-[11px] font-mono text-slate-300">
                CellGemma Inference API URL (Local or Cloud GPU)
              </label>
              <button
                type="button"
                onClick={() => {
                  setEndpointUrl(DEFAULT_RESOLVED_CELLGEMMA_URL);
                  setTimeoutMs(DEFAULT_CELLGEMMA_TIMEOUT_MS);
                  setUrlError('');
                }}
                className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-400 hover:text-cyan-300"
              >
                <RotateCcw className="w-2.5 h-2.5" /> Reset Defaults
              </button>
            </div>
            <input
              id="cellgemma-url-input"
              type="url"
              value={endpointUrl}
              onChange={(e) => {
                setEndpointUrl(e.target.value);
                setUrlError('');
              }}
              placeholder={DEFAULT_CELLGEMMA_URL}
              className="w-full px-3 py-2 font-mono text-xs bg-[#070B12] border border-slate-800 focus:border-cyan-500 rounded text-slate-100 outline-none"
            />
            {urlError ? (
              <p className="text-[11px] text-rose-400">{urlError}</p>
            ) : (
              <p className="text-[10px] text-slate-500">
                Default: <span className="font-mono text-slate-400">{DEFAULT_CELLGEMMA_URL}</span>. Automatically falls
                back to Preview Mode if unreachable.
              </p>
            )}
          </div>

          {/* HTTPS Mixed-Content / Cloud Preview Tunnel Guidance */}
          {mixedContentWarning && (
            <div className="p-3 bg-amber-950/25 border border-amber-800/60 rounded space-y-1.5 text-[11px] text-amber-200">
              <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-amber-300 uppercase">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> HTTPS Preview Detected
              </div>
              <p className="text-amber-200/90 leading-relaxed">
                Browsers block <span className="font-mono">http://localhost:8000</span> requests from an HTTPS cloud
                preview. To reach your Mac&apos;s live CellGemma server from here, expose it over HTTPS or run Project
                C.U.R.E. locally (<span className="font-mono">http://localhost:3000</span> / desktop app):
              </p>
              <pre className="p-2 bg-[#070B12] border border-amber-900/60 rounded font-mono text-[10px] text-cyan-300 overflow-x-auto">
                {`cloudflared tunnel --url http://localhost:8000\n# Paste https://<tunnel>.trycloudflare.com/predict above`}
              </pre>
            </div>
          )}

          {/* Request Timeout Control (Apple Silicon Forward-Pass Tuning) */}
          <div className="p-3.5 bg-[#070B12] border border-slate-800 rounded space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="cellgemma-timeout-slider" className="text-[11px] font-mono text-slate-200 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                Prediction Timeout Window
              </label>
              <span className="font-mono text-xs text-cyan-300 font-semibold tabular-nums">
                {(timeoutMs / 1000).toFixed(0)}s ({timeoutMs} ms)
              </span>
            </div>
            <input
              id="cellgemma-timeout-slider"
              type="range"
              min={MIN_CELLGEMMA_TIMEOUT_MS}
              max={MAX_CELLGEMMA_TIMEOUT_MS}
              step={1000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(clampCellGemmaTimeoutMs(Number(e.target.value)))}
              className="w-full accent-cyan-500 cursor-pointer"
            />
            <div className="flex items-center justify-between font-mono text-[10px] text-slate-500">
              <span>3s (Fast / Cached)</span>
              <span>15s (Default MPS)</span>
              <span>60s (Cold / CPU)</span>
            </div>
            <p className="text-[10.5px] text-slate-400 leading-relaxed">
              Increase if your local Apple Silicon forward pass takes longer than 15s before LRU caching warms up.
            </p>
          </div>

          {/* Preview Mode Toggle */}
          <div className="p-3.5 bg-[#070B12] border border-slate-800 rounded flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-200">Preview Mode (Mock Fallback)</div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Force deterministic CellGemma preview responses when running inside cloud preview without a local{' '}
                <span className="font-mono text-slate-300">localhost:8000</span> server.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={previewMode}
              onClick={() => {
                const next = !previewMode;
                setPreviewMode(next);
                if (next) {
                  setProbeStatus('preview_mode');
                  setHealthMeta(null);
                  setProbeMessage('Preview Mode enabled — using built-in CellGemma response profiles.');
                }
              }}
              className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border transition-colors ${
                previewMode
                  ? 'bg-amber-500/80 border-amber-400'
                  : 'bg-slate-800 border-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-slate-950 transition-transform mt-[1px] ${
                  previewMode ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* Test Connection + Live /health Telemetry */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="w-full flex items-center justify-center gap-1.5 py-2 border border-slate-700 hover:border-cyan-500 text-slate-200 rounded font-mono text-[11px] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${testing ? 'animate-spin' : ''}`} />
              {testing ? 'Probing Endpoint...' : 'Test CellGemma Connection'}
            </button>
            {probeMessage && (
              <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded font-mono text-[10.5px] text-slate-300 flex items-start gap-2">
                <CheckCircle2
                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                    probeStatus === 'local_connected' && !previewMode ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                />
                <span>{probeMessage}</span>
              </div>
            )}

            {healthMeta && probeStatus === 'local_connected' && !previewMode && (
              <div className="p-3 bg-emerald-950/20 border border-emerald-900/60 rounded space-y-1.5 font-mono text-[10.5px]">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold uppercase text-[10px]">
                  <ShieldCheck className="w-3.5 h-3.5" /> Live Local Server Telemetry (/health)
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-300">
                  <div>
                    Model: <span className="text-emerald-300">{healthMeta.modelVersion || 'google/cellgemma-e4b'}</span>
                  </div>
                  <div>
                    Device: <span className="text-cyan-300">{healthMeta.device || 'auto'}</span>
                  </div>
                  <div>
                    Precision: <span className="text-slate-200">{healthMeta.dtype || 'fp16/bf16'}</span>
                  </div>
                  <div>
                    LRU Cache:{' '}
                    <span className="text-emerald-300">
                      {healthMeta.cacheSize ?? 0}
                      {healthMeta.cacheMaxSize ? `/${healthMeta.cacheMaxSize}` : ''}
                      {typeof healthMeta.cacheHits === 'number' ? ` (${healthMeta.cacheHits} hits)` : ''}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Expected Contract Reference + FastAPI / Cloud GPU Launch Commands */}
          <div className="p-3 bg-[#070B12] border border-slate-800/80 rounded space-y-2 font-mono text-[10px] text-slate-400">
            <div className="text-slate-300 uppercase tracking-wider">Option A · Local Workstation (CUDA / Apple Silicon MPS)</div>
            <pre className="text-[10px] text-emerald-300/90 overflow-x-auto whitespace-pre-wrap">
{`uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000`}
            </pre>
            <div className="text-slate-300 uppercase tracking-wider pt-1 border-t border-slate-800/70">
              Option B · Hosted Cloud GPU (Zero Local Setup for End Users)
            </div>
            <pre className="text-[10px] text-cyan-300/90 overflow-x-auto whitespace-pre-wrap">
{`modal deploy deploy/modal_cellgemma.py
# Or deploy Dockerfile.cellgemma via deploy/cellgemma-cloudrun.yaml
# Bake into installers via VITE_CELLGEMMA_CLOUD_URL=https://.../predict`}
            </pre>
            <div className="text-slate-300 uppercase tracking-wider pt-1 border-t border-slate-800/70">
              Expected JSON Contract
            </div>
            <pre className="text-[10px] text-cyan-300/90 overflow-x-auto whitespace-pre-wrap">
{`POST /predict
{
  "cell_line": "PC-9 (NSCLC · EGFR del19)",
  "perturbation_type": "small_molecule",
  "perturbation_value": "Silmitasertib",
  "dose_or_context": "4.0 uM · continuous"
}`}
            </pre>
          </div>
        </form>

        {/* Drawer Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#070B12] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs border border-slate-700 hover:border-slate-500 text-slate-300 rounded"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={testing}
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" /> Save &amp; Apply
          </button>
        </div>
      </div>
    </div>
  );
};

