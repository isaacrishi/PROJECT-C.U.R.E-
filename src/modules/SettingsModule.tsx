import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FolderOpen,
  HardDriveDownload,
  Laptop,
  RefreshCw,
  RotateCw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { CureDesktopInfo, CureDesktopUpdateStatus, User } from '../types';
import {
  probeCellGemmaEndpoint,
  type CellGemmaConfig,
  type CellGemmaConnectionStatus,
} from '../services/cellGemmaService';

interface AuditRow {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_name: string | null;
  created_at: string;
}

interface SettingsModuleProps {
  user: User | null;
  onOpenAuth: () => void;
  cellGemmaConfig?: CellGemmaConfig;
  cellGemmaStatus?: CellGemmaConnectionStatus;
  onUpdateCellGemmaStatus?: (status: CellGemmaConnectionStatus) => void;
  onOpenCellGemmaSettings?: () => void;
  desktopUpdateStatus?: CureDesktopUpdateStatus;
  onCheckForUpdates?: () => Promise<void>;
  onOpenDesktopWizard?: () => void;
}

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  user,
  onOpenAuth,
  cellGemmaConfig,
  cellGemmaStatus,
  onUpdateCellGemmaStatus,
  onOpenCellGemmaSettings,
  desktopUpdateStatus,
  onCheckForUpdates,
  onOpenDesktopWizard,
}) => {
  const [model, setModel] = useState('gemini-4-hydrogen');
  const [aiProvider, setAiProvider] = useState<'gemini' | 'ollama_local' | 'openai_compatible'>('gemini');
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434');
  const [ollamaModel, setOllamaModel] = useState('llama3.1:8b');
  const [dailyTokenLimit, setDailyTokenLimit] = useState('250000');
  const [phiRedactionEnabled, setPhiRedactionEnabled] = useState(true);
  const [retentionDays, setRetentionDays] = useState('365');
  const [allowExternalGrounding, setAllowExternalGrounding] = useState(true);
  const [maxIterationsCap, setMaxIterationsCap] = useState('6');
  const [confidenceThreshold, setConfidenceThreshold] = useState('0.95');
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [providerInfo, setProviderInfo] = useState<any | null>(null);
  const [probeResult, setProbeResult] = useState<any | null>(null);
  const [migrationsInfo, setMigrationsInfo] = useState<any | null>(null);
  const [backupManifest, setBackupManifest] = useState<any | null>(null);
  const [phiTestInput, setPhiTestInput] = useState(
    'Patient Name: Jane Doe, MRN-948271, DOB: 1978-04-12, contact jane.doe@hospital.org regarding EGFR exon 19 deletion.'
  );
  const [phiTestResult, setPhiTestResult] = useState<any | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [desktopInfo, setDesktopInfo] = useState<CureDesktopInfo | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [testingCellGemma, setTestingCellGemma] = useState(false);
  const [cgQuickDetail, setCgQuickDetail] = useState('');

  const isDesktop = Boolean(window.cureDesktop?.isDesktop);

  useEffect(() => {
    if (!window.cureDesktop?.getDesktopInfo) return;
    window.cureDesktop
      .getDesktopInfo()
      .then((info) => setDesktopInfo(info))
      .catch(() => setDesktopInfo(null));
  }, []);

  const handleDesktopUpdateCheck = async () => {
    if (!onCheckForUpdates) return;
    setCheckingUpdates(true);
    try {
      await onCheckForUpdates();
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleQuickCellGemmaProbe = async () => {
    if (!cellGemmaConfig) return;
    setTestingCellGemma(true);
    setCgQuickDetail('');
    try {
      const res = await probeCellGemmaEndpoint(cellGemmaConfig);
      onUpdateCellGemmaStatus?.(res.status);
      setCgQuickDetail(`${res.detail}${res.latencyMs > 0 ? ` (${res.latencyMs} ms)` : ''}`);
    } finally {
      setTestingCellGemma(false);
    }
  };

  const loadSettings = async () => {
    try {
      const [provRes, migRes] = await Promise.all([
        apiFetch<any>('/api/ai/providers'),
        apiFetch<any>('/api/system/migrations'),
      ]);
      setProviderInfo(provRes);
      setMigrationsInfo(migRes);
    } catch {
      // ignore if offline
    }

    if (!user) {
      setAuditLogs([]);
      return;
    }
    try {
      const res = await apiFetch<{ settings: Array<{ key: string; value: string }>; auditLogs: AuditRow[] }>('/api/settings');
      for (const s of res.settings) {
        if (s.key === 'gemini_model') setModel(s.value);
        if (s.key === 'ai_provider' && ['gemini', 'ollama_local', 'openai_compatible'].includes(s.value)) {
          setAiProvider(s.value as typeof aiProvider);
        }
        if (s.key === 'ai_local_base_url') setOllamaUrl(s.value);
        if (s.key === 'ai_local_model') setOllamaModel(s.value);
        if (s.key === 'ai_daily_token_limit') setDailyTokenLimit(s.value);
        if (s.key === 'ai_phi_redaction_enabled') setPhiRedactionEnabled(s.value !== 'false');
        if (s.key === 'data_retention_days') setRetentionDays(s.value);
        if (s.key === 'allow_external_literature_grounding') setAllowExternalGrounding(s.value === 'true');
        if (s.key === 'autonomous_max_iterations_cap') setMaxIterationsCap(s.value);
        if (s.key === 'physician_review_confidence_threshold') setConfidenceThreshold(s.value);
      }
      setAuditLogs(res.auditLogs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workstation configuration');
    }
  };

  useEffect(() => {
    loadSettings();
  }, [user?.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return onOpenAuth();
    setStatus('');
    setError('');
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          gemini_model: model,
          ai_provider: aiProvider,
          ai_local_base_url: ollamaUrl,
          ai_local_model: ollamaModel,
          ai_daily_token_limit: Number(dailyTokenLimit) || 250000,
          ai_phi_redaction_enabled: phiRedactionEnabled,
          data_retention_days: Number(retentionDays) || 365,
          allow_external_literature_grounding: allowExternalGrounding,
          autonomous_max_iterations_cap: Math.max(1, Math.min(10, Number(maxIterationsCap) || 6)),
          physician_review_confidence_threshold: Math.max(
            0.9,
            Math.min(0.99, Number(confidenceThreshold) || 0.95),
          ),
        }),
      });
      setStatus('Workstation configuration saved.');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings');
    }
  };

  const handleProbeProvider = async () => {
    if (!user) return onOpenAuth();
    setError('');
    try {
      const res = await apiFetch<any>('/api/ai/probe', {
        method: 'POST',
        body: JSON.stringify({ provider: aiProvider }),
      });
      setProbeResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Provider probe failed');
    }
  };

  const handlePrivacyScan = async () => {
    if (!user) return onOpenAuth();
    setError('');
    try {
      const res = await apiFetch<any>('/api/ai/privacy-scan', {
        method: 'POST',
        body: JSON.stringify({ text: phiTestInput }),
      });
      setPhiTestResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Privacy scan failed');
    }
  };

  const handleEncryptedBackup = async () => {
    if (!user) return onOpenAuth();
    setError('');
    setStatus('');
    try {
      const res = await apiFetch<{ manifest: any }>('/api/system/backup', {
        method: 'POST',
        body: JSON.stringify({ encrypt: true }),
      });
      setBackupManifest(res.manifest);
      setStatus(`Encrypted AES-256-GCM database backup created (${res.manifest.backupId}).`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Database backup failed');
    }
  };

  const handleExportUserData = async () => {
    if (!user) return onOpenAuth();
    try {
      const res = await apiFetch('/api/settings/export-user-data');
      const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CURE_User_Data_${user.email}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-xl font-semibold text-slate-100">Settings & Research Governance</h1>
        <p className="text-xs text-slate-400 mt-1">
          Model selection, data retention policy, privacy documentation, personal data export, and security audit trail
        </p>
      </div>

      {error && (
        <div className="p-3 border border-rose-800/60 bg-rose-950/30 rounded text-xs text-rose-300">{error}</div>
      )}
      {status && (
        <div className="p-3 border border-emerald-800/60 bg-emerald-950/30 rounded text-xs text-emerald-300">{status}</div>
      )}

      {/* Live Desktop Auto-Update Banner & Standalone Workstation Setup Card */}
      <div className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-semibold text-slate-100">
              <Laptop className="w-4 h-4 text-cyan-400" />
              <span>Standalone Desktop Workstation &amp; Live Updates</span>
              <span
                className={`px-2 py-0.5 rounded border font-mono text-[10px] ${
                  isDesktop
                    ? 'border-cyan-800 bg-cyan-950/40 text-cyan-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {isDesktop
                  ? `Desktop v${desktopInfo?.version || '2.0.0'} · ${window.cureDesktop?.platform} (${window.cureDesktop?.arch})`
                  : 'Web Browser Session'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {isDesktop
                ? 'Manage local cure.env environment configuration, inspect encrypted SQLite data files, and verify signed GitHub Release updates.'
                : 'Standalone Windows (.exe) and macOS (.dmg) desktop builds include one-click cure.env access and automatic electron-updater releases.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenDesktopWizard && (
              <button
                type="button"
                onClick={onOpenDesktopWizard}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-cyan-800/80 bg-cyan-950/35 hover:bg-cyan-900/45 text-cyan-200 rounded font-medium text-[11px]"
              >
                <Sparkles className="w-3.5 h-3.5" /> Launch Setup Wizard
              </button>
            )}
            <button
              type="button"
              onClick={handleDesktopUpdateCheck}
              disabled={!isDesktop || checkingUpdates}
              title={isDesktop ? 'Check GitHub Releases for a newer signed desktop build' : 'Available in packaged desktop (.exe / .dmg) builds'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-700 hover:border-cyan-500 text-slate-200 rounded text-[11px] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${checkingUpdates ? 'animate-spin' : ''}`} />
              {checkingUpdates ? 'Checking Updates...' : 'Check for Updates'}
            </button>
          </div>
        </div>

        {/* Live Update Status Banner */}
        {desktopUpdateStatus && desktopUpdateStatus.status !== 'idle' && (
          <div
            className={`p-3 rounded border flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] ${
              desktopUpdateStatus.status === 'update_downloaded'
                ? 'border-emerald-700 bg-emerald-950/35 text-emerald-200'
                : desktopUpdateStatus.status === 'update_available'
                  ? 'border-cyan-700 bg-cyan-950/35 text-cyan-200'
                  : desktopUpdateStatus.status === 'error'
                    ? 'border-amber-800 bg-amber-950/30 text-amber-200'
                    : 'border-slate-800 bg-[#070B12] text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {desktopUpdateStatus.status === 'checking' && 'Checking GitHub Releases for signed updates...'}
                {desktopUpdateStatus.status === 'up_to_date' &&
                  `PROJECT C.U.R.E. v${desktopUpdateStatus.currentVersion || '2.0.0'} is up to date.`}
                {desktopUpdateStatus.status === 'update_available' &&
                  `New version v${desktopUpdateStatus.latestVersion} found — downloading in background...`}
                {desktopUpdateStatus.status === 'update_downloaded' &&
                  `PROJECT C.U.R.E. v${desktopUpdateStatus.latestVersion} is ready to install.`}
                {desktopUpdateStatus.status === 'dev_mode' &&
                  `Development build (v${desktopUpdateStatus.currentVersion || '2.0.0'}) — auto-updates activate in packaged .exe / .dmg releases.`}
                {desktopUpdateStatus.status === 'unavailable' && 'Auto-updater unavailable in this build.'}
                {desktopUpdateStatus.status === 'error' &&
                  `Update check notice: ${desktopUpdateStatus.error || 'Unable to reach GitHub Releases.'}`}
              </span>
            </div>
            {desktopUpdateStatus.status === 'update_downloaded' && window.cureDesktop?.installUpdate && (
              <button
                type="button"
                onClick={() => void window.cureDesktop?.installUpdate?.()}
                className="px-3 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold rounded text-[11px]"
              >
                Restart &amp; Install Now
              </button>
            )}
          </div>
        )}

        {/* Desktop Local Config & Folder Shortcuts */}
        {isDesktop && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="font-mono text-[10.5px] text-slate-400 space-y-0.5">
              <div>
                Local Config (<span className="text-slate-200">cure.env</span>):{' '}
                <span className={desktopInfo?.geminiConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                  {desktopInfo?.geminiConfigured ? 'AI Environment Configured' : 'Using Default / Optional AI Key Not Set'}
                </span>
              </div>
              {desktopInfo?.userEnvPath && (
                <div className="text-[10px] text-slate-500 break-all">{desktopInfo.userEnvPath}</div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void window.cureDesktop?.openConfigFile?.()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-cyan-500 text-slate-200 rounded"
              >
                <Settings className="w-3.5 h-3.5 text-cyan-400" /> Open cure.env
              </button>
              <button
                type="button"
                onClick={() => void window.cureDesktop?.openDataFolder?.()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-cyan-500 text-slate-200 rounded"
              >
                <FolderOpen className="w-3.5 h-3.5 text-slate-400" /> Open Data Folder
              </button>
              <button
                type="button"
                onClick={() => void window.cureDesktop?.restartApp?.()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-amber-500 text-slate-300 rounded"
              >
                <RotateCw className="w-3.5 h-3.5 text-amber-400" /> Restart App
              </button>
            </div>
          </div>
        )}
      </div>

      {cellGemmaConfig && onOpenCellGemmaSettings && (
        <div className="p-4 border border-cyan-900/60 bg-[#0D131F] rounded-md space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-semibold text-slate-100">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <span>CellGemma Biological Prediction Engine (google/cellgemma-e4b)</span>
                <span
                  className={`px-2 py-0.5 rounded border font-mono text-[10px] ${
                    cellGemmaStatus === 'local_connected' && !cellGemmaConfig.previewMode
                      ? 'border-emerald-800/80 bg-emerald-950/40 text-emerald-300'
                      : 'border-amber-800/80 bg-amber-950/35 text-amber-300'
                  }`}
                >
                  {cellGemmaStatus === 'local_connected' && !cellGemmaConfig.previewMode
                    ? 'CellGemma: Local Connected'
                    : 'CellGemma: Preview Mode'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-400">
                Endpoint: <span className="text-cyan-300">{cellGemmaConfig.endpointUrl}</span> · Preview Mode:{' '}
                <span className="text-slate-200">{cellGemmaConfig.previewMode ? 'ON' : 'Auto-Fallback'}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleQuickCellGemmaProbe}
                disabled={testingCellGemma}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-emerald-800/80 hover:border-emerald-400 bg-emerald-950/35 text-emerald-200 rounded font-medium disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingCellGemma ? 'animate-spin' : ''}`} />
                {testingCellGemma ? 'Testing...' : 'Test Cloud / Local'}
              </button>
              <button
                type="button"
                onClick={onOpenCellGemmaSettings}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-cyan-700/80 hover:border-cyan-400 bg-cyan-950/40 text-cyan-200 rounded font-medium"
              >
                <Settings className="w-3.5 h-3.5" /> Configure CellGemma
              </button>
            </div>
          </div>
          {cgQuickDetail && (
            <div className="px-2.5 py-1.5 rounded bg-[#070B12] border border-slate-800 font-mono text-[10.5px] text-slate-300">
              {cgQuickDetail}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSave} className="border border-slate-800/90 bg-[#0D131F] rounded-md p-5 space-y-4 text-xs">
          <h2 className="font-semibold text-slate-200 uppercase tracking-wider border-b border-slate-800 pb-2">
            AI Engine & Data Retention Configuration
          </h2>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Gemini Model Selection (Server-Side)</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
            >
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (Default Balanced Research Model)</option>
              <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Low-Latency Summarisation)</option>
              <option value="gemini-4-argon">gemini-4-argon (Complex STEM Reasoning — Requires Paid Key)</option>
              <option value="gemini-4-carbon">gemini-4-carbon (Deep Scientific Synthesis — Requires Paid Key)</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              API keys are managed strictly on the server via Secrets / environment variables and are never exposed in browser code.
            </p>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Data Retention Period (Days)</label>
            <input
              type="number"
              min={30}
              max={3650}
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              className="w-full px-3 py-2 font-mono bg-[#070B12] border border-slate-800 rounded text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Autonomous Max Iterations Cap (1–10)</label>
              <input
                type="number"
                min={1}
                max={10}
                step={1}
                value={maxIterationsCap}
                onChange={(e) => setMaxIterationsCap(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Physician Validation Threshold (0.90–0.99)
              </label>
              <input
                type="number"
                min={0.9}
                max={0.99}
                step={0.01}
                value={confidenceThreshold}
                onChange={(e) => setConfidenceThreshold(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Immutable safety floor enforced at ≥ 90% on server.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Active AI Provider Architecture</label>
              <select
                value={aiProvider}
                onChange={(e) => setAiProvider(e.target.value as typeof aiProvider)}
                className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-slate-100"
              >
                <option value="gemini">Google Gemini Cloud API</option>
                <option value="ollama_local">Local Ollama (Apple Silicon / Offline)</option>
                <option value="openai_compatible">OpenAI-Compatible Research Gateway</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Daily AI Token Budget Cap</label>
              <input
                type="number"
                min={1000}
                max={10000000}
                value={dailyTokenLimit}
                onChange={(e) => setDailyTokenLimit(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-[#070B12] border border-slate-800 rounded text-slate-100"
              />
            </div>
          </div>

          {aiProvider === 'ollama_local' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#070B12] border border-slate-800 rounded">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Local Ollama Base URL</label>
                <input
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono bg-[#0A0F18] border border-slate-800 rounded text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Local Model Tag</label>
                <input
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono bg-[#0A0F18] border border-slate-800 rounded text-slate-100"
                />
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={phiRedactionEnabled}
              onChange={(e) => setPhiRedactionEnabled(e.target.checked)}
              className="accent-cyan-500"
            />
            Enforce automatic HIPAA Safe-Harbor PHI/PII redaction before any cloud AI egress
          </label>

          <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={allowExternalGrounding}
              onChange={(e) => setAllowExternalGrounding(e.target.checked)}
              className="accent-cyan-500"
            />
            Allow automated queries to public PubMed / Europe PMC endpoints during AI investigations
          </label>

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="submit"
              className="flex items-center gap-1.5 px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-semibold rounded"
            >
              <Save className="w-3.5 h-3.5" /> Save Configuration
            </button>
            <button
              type="button"
              onClick={handleProbeProvider}
              className="flex items-center gap-1.5 px-3.5 py-2 border border-slate-700 hover:border-cyan-500 text-slate-200 rounded"
            >
              <Cpu className="w-3.5 h-3.5 text-cyan-400" /> Probe Active Provider
            </button>
            <button
              type="button"
              onClick={handleExportUserData}
              className="flex items-center gap-1.5 px-3.5 py-2 border border-slate-700 hover:border-cyan-500 text-slate-200 rounded"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" /> Export My Data
            </button>
          </div>

          {probeResult && (
            <div className="p-2.5 rounded border border-slate-800 bg-[#070B12] font-mono text-[11px] text-slate-300">
              <span className={probeResult.reachable ? 'text-teal-400' : 'text-amber-400'}>
                [{probeResult.reachable ? 'REACHABLE' : 'UNAVAILABLE'}]
              </span>{' '}
              {probeResult.message} ({probeResult.latencyMs} ms)
            </div>
          )}
        </form>

        {/* Privacy, Security, Encrypted Backup & Schema Integrity */}
        <section className="border border-slate-800/90 bg-[#0D131F] rounded-md p-5 space-y-4 text-xs">
          <h2 className="font-semibold text-slate-200 uppercase tracking-wider border-b border-slate-800 pb-2">
            Database Integrity, Encrypted Backups & PHI Egress Guard
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[11px]">
            <div className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-1">
              <div className="text-slate-400 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-cyan-400" /> Schema Migrations
              </div>
              <div className="text-teal-300">
                {migrationsInfo ? `${migrationsInfo.appliedCount} applied (SQLite WAL)` : 'Checking...'}
              </div>
            </div>
            <div className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-1">
              <div className="text-slate-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-400" /> Daily AI Tokens Used
              </div>
              <div className="text-cyan-300">
                {providerInfo?.usage
                  ? `${providerInfo.usage.tokensToday.toLocaleString()} / ${providerInfo.usage.dailyLimit.toLocaleString()}`
                  : '0'}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={handleEncryptedBackup}
              className="flex items-center gap-2 px-3.5 py-2 border border-teal-700 bg-teal-950/30 hover:bg-teal-950/60 text-teal-200 rounded font-medium"
            >
              <HardDriveDownload className="w-4 h-4 text-teal-400" /> Create AES-256-GCM Encrypted Database Backup
            </button>
            {backupManifest && (
              <div className="p-2.5 bg-[#070B12] border border-teal-900 rounded font-mono text-[10px] text-teal-300 break-all">
                Backup: {backupManifest.backupId} · {(backupManifest.sizeBytes / 1024).toFixed(1)} KB · SHA-256:{' '}
                {backupManifest.sha256.slice(0, 20)}... · Integrity: {backupManifest.sqliteIntegrityOk ? 'OK' : 'WARN'}
              </div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="font-mono text-[11px] text-slate-300">PHI / PII Cloud Egress Redaction Test</div>
            <textarea
              rows={2}
              value={phiTestInput}
              onChange={(e) => setPhiTestInput(e.target.value)}
              className="w-full p-2 text-[11px] font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
            />
            <button
              type="button"
              onClick={handlePrivacyScan}
              className="px-3 py-1.5 border border-slate-700 hover:border-cyan-500 rounded text-slate-200 text-[11px]"
            >
              Test PHI Scanner
            </button>
            {phiTestResult && (
              <div className="p-2.5 bg-[#070B12] border border-slate-800 rounded font-mono text-[11px] space-y-1">
                <div className={phiTestResult.hasSensitiveData ? 'text-amber-300' : 'text-teal-300'}>
                  Findings: {phiTestResult.totalFindings} ({phiTestResult.detections?.map((d: any) => d.category).join(', ') || 'clean'})
                </div>
                <div className="text-slate-300">{phiTestResult.redactedText}</div>
              </div>
            )}
          </div>

          <ul className="space-y-1.5 text-slate-400 list-disc list-inside leading-relaxed pt-2 border-t border-slate-800 text-[11px]">
            <li>Uploaded datasets are NOT used to train external AI models.</li>
            <li>Authentication, RBAC, encryption, and audit logs do NOT constitute HIPAA, GDPR, or FDA certification.</li>
            <li>Project C.U.R.E. is strictly a research intelligence workstation, not a medical device.</li>
          </ul>
        </section>
      </div>

      {/* Audit Log Viewer */}
      {user && (
        <section className="border border-slate-800/90 bg-[#0D131F] rounded-md p-5 space-y-3 text-xs">
          <h2 className="font-semibold text-slate-200 uppercase tracking-wider border-b border-slate-800 pb-2">
            Security & Access Audit Log
          </h2>
          <div className="overflow-x-auto max-h-64">
            <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-1.5">Timestamp (UTC)</th>
                  <th className="py-1.5">Actor</th>
                  <th className="py-1.5">Action</th>
                  <th className="py-1.5">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="py-1.5 text-slate-400">{a.created_at}</td>
                    <td className="py-1.5 text-slate-200">{a.actor_name || 'System'}</td>
                    <td className="py-1.5 text-cyan-300">{a.action}</td>
                    <td className="py-1.5 text-slate-400">
                      {a.entity_type} {a.entity_id}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
