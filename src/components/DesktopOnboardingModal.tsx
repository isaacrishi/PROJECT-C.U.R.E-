import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  FolderOpen,
  Laptop,
  RefreshCw,
  RotateCw,
  Settings,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  probeCellGemmaEndpoint,
  type CellGemmaConfig,
  type CellGemmaConnectionStatus,
} from '../services/cellGemmaService';
import type { CureDesktopInfo, CureDesktopUpdateStatus, ModuleId } from '../types';

export const DESKTOP_ONBOARDING_KEY = 'cure_desktop_onboarding_done';

interface DesktopOnboardingModalProps {
  isOpen: boolean;
  cellGemmaConfig: CellGemmaConfig;
  cellGemmaStatus: CellGemmaConnectionStatus;
  updateStatus: CureDesktopUpdateStatus;
  onUpdateCellGemmaStatus: (status: CellGemmaConnectionStatus) => void;
  onOpenCellGemmaSettings: () => void;
  onCheckForUpdates: () => Promise<void>;
  onNavigate: (mod: ModuleId) => void;
  onClose: (markCompleted?: boolean) => void;
}

export const DesktopOnboardingModal: React.FC<DesktopOnboardingModalProps> = ({
  isOpen,
  cellGemmaConfig,
  cellGemmaStatus,
  updateStatus,
  onUpdateCellGemmaStatus,
  onOpenCellGemmaSettings,
  onCheckForUpdates,
  onNavigate,
  onClose,
}) => {
  const [desktopInfo, setDesktopInfo] = useState<CureDesktopInfo | null>(null);
  const [probingCg, setProbingCg] = useState(false);
  const [cgProbeDetail, setCgProbeDetail] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const isDesktop = Boolean(window.cureDesktop?.isDesktop);

  useEffect(() => {
    if (!isOpen) return;
    setCgProbeDetail('');
    if (window.cureDesktop?.getDesktopInfo) {
      window.cureDesktop
        .getDesktopInfo()
        .then((info) => setDesktopInfo(info))
        .catch(() => setDesktopInfo(null));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleTestCellGemma = async () => {
    setProbingCg(true);
    setCgProbeDetail('');
    try {
      const res = await probeCellGemmaEndpoint(cellGemmaConfig);
      onUpdateCellGemmaStatus(res.status);
      setCgProbeDetail(`${res.detail}${res.latencyMs > 0 ? ` (${res.latencyMs} ms)` : ''}`);
    } finally {
      setProbingCg(false);
    }
  };

  const handleUpdateClick = async () => {
    setCheckingUpdate(true);
    try {
      await onCheckForUpdates();
    } finally {
      setCheckingUpdate(false);
    }
  };

  const finishAndLaunch = (target?: ModuleId) => {
    localStorage.setItem(DESKTOP_ONBOARDING_KEY, '1');
    onClose(true);
    if (target) onNavigate(target);
  };

  const cgConnected = cellGemmaStatus === 'local_connected' && !cellGemmaConfig.previewMode;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Project C.U.R.E. Desktop First-Run Setup Wizard"
    >
      <div className="w-full max-w-2xl bg-[#0A0F18] border border-slate-800 rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-3 bg-[#0D131F]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded bg-cyan-950/60 border border-cyan-800/70">
              <Laptop className="w-4 h-4 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                PROJECT C.U.R.E. — Desktop Workstation Setup Guide
              </h2>
              <p className="text-[11px] font-mono text-slate-400">
                {isDesktop
                  ? `Standalone Desktop v${desktopInfo?.version || '2.0.0'} · ${window.cureDesktop?.platform} (${window.cureDesktop?.arch})`
                  : 'Standalone Workstation Readiness Preview · I.R.A.I. Corp'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label="Close setup guide"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded border border-transparent hover:border-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs">
          {/* Step 1: Local cure.env & SQLite Workspace */}
          <div className="p-4 rounded border border-slate-800 bg-[#070B12] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-slate-100">
                <span className="w-5 h-5 rounded-full bg-cyan-950 border border-cyan-700 text-cyan-300 font-mono text-[10px] inline-flex items-center justify-center">
                  1
                </span>
                <span>Local Workspace &amp; Optional Environment Config (cure.env)</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                  desktopInfo?.geminiConfigured
                    ? 'border-emerald-800 bg-emerald-950/35 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {desktopInfo?.geminiConfigured ? 'cure.env AI Active' : 'Local SQLite Ready'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Your encrypted SQLite database, uploaded datasets, and optional <span className="font-mono text-slate-200">cure.env</span> file live privately on your machine. Open <span className="font-mono text-slate-200">cure.env</span> in your system editor if you want to customize server environment variables, then restart the desktop app.
            </p>
            {desktopInfo?.userEnvPath && (
              <div className="px-2.5 py-1.5 rounded bg-[#0A0F18] border border-slate-800/80 font-mono text-[10px] text-slate-400 break-all">
                Config path: <span className="text-cyan-300">{desktopInfo.userEnvPath}</span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {isDesktop ? (
                <>
                  <button
                    type="button"
                    onClick={() => void window.cureDesktop?.openConfigFile?.()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-cyan-800/80 bg-cyan-950/30 hover:bg-cyan-900/40 text-cyan-200 rounded font-medium"
                  >
                    <Settings className="w-3.5 h-3.5" /> Open cure.env
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.cureDesktop?.openDataFolder?.()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-slate-500 text-slate-200 rounded"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-slate-400" /> Open Local Data Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.cureDesktop?.restartApp?.()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-amber-500 text-slate-300 rounded"
                  >
                    <RotateCw className="w-3.5 h-3.5 text-amber-400" /> Restart App
                  </button>
                </>
              ) : (
                <div className="text-[11px] font-mono text-slate-500">
                  Desktop file shortcuts activate automatically inside the installed Windows (.exe) and macOS (.dmg) apps.
                </div>
              )}
            </div>
          </div>

          {/* Step 2: CellGemma Connection Check */}
          <div className="p-4 rounded border border-slate-800 bg-[#070B12] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-slate-100">
                <span className="w-5 h-5 rounded-full bg-cyan-950 border border-cyan-700 text-cyan-300 font-mono text-[10px] inline-flex items-center justify-center">
                  2
                </span>
                <span>CellGemma Biological Engine (Cloud GPU · Local GPU · Preview)</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] border inline-flex items-center gap-1 ${
                  cgConnected
                    ? 'border-emerald-800 bg-emerald-950/35 text-emerald-300'
                    : 'border-amber-800 bg-amber-950/35 text-amber-300'
                }`}
              >
                {cgConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                {cgConnected ? 'Connected' : 'Preview Mode'}
              </span>
            </div>
            <div className="font-mono text-[10.5px] text-slate-400">
              Active endpoint: <span className="text-cyan-300">{cellGemmaConfig.endpointUrl}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestCellGemma}
                disabled={probingCg}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-emerald-700/80 bg-emerald-950/30 hover:bg-emerald-900/40 text-emerald-200 rounded font-medium disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${probingCg ? 'animate-spin' : ''}`} />
                {probingCg ? 'Testing Connection...' : 'Test CellGemma Connection'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenCellGemmaSettings();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-cyan-500 text-slate-200 rounded"
              >
                <Cpu className="w-3.5 h-3.5 text-cyan-400" /> Switch Cloud / Local / Preview
              </button>
            </div>
            {cgProbeDetail && (
              <div className="px-2.5 py-1.5 rounded bg-[#0A0F18] border border-slate-800 font-mono text-[10.5px] text-slate-300 flex items-center gap-1.5">
                <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${cgConnected ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span>{cgProbeDetail}</span>
              </div>
            )}
          </div>

          {/* Step 3: Automatic Updates */}
          <div className="p-4 rounded border border-slate-800 bg-[#070B12] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-slate-100">
                <span className="w-5 h-5 rounded-full bg-cyan-950 border border-cyan-700 text-cyan-300 font-mono text-[10px] inline-flex items-center justify-center">
                  3
                </span>
                <span>Signed Releases &amp; Automatic Updates</span>
              </div>
              <span className="font-mono text-[10px] text-slate-400 uppercase">
                {updateStatus.status === 'update_downloaded'
                  ? `Ready: v${updateStatus.latestVersion}`
                  : updateStatus.status === 'update_available'
                    ? `Downloading v${updateStatus.latestVersion}`
                    : updateStatus.status === 'up_to_date'
                      ? `Up to date (v${updateStatus.currentVersion || desktopInfo?.version || '2.0.0'})`
                      : 'GitHub Releases Feed'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Packaged Windows (.exe) and macOS (.dmg) releases automatically check GitHub Releases for signed updates and install them seamlessly on restart.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleUpdateClick}
                disabled={checkingUpdate || !isDesktop}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] border border-slate-700 hover:border-cyan-500 text-slate-200 rounded disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${checkingUpdate ? 'animate-spin' : ''}`} />
                {checkingUpdate ? 'Checking GitHub Releases...' : 'Check for Updates'}
              </button>
              {updateStatus.status === 'update_downloaded' && window.cureDesktop?.installUpdate && (
                <button
                  type="button"
                  onClick={() => void window.cureDesktop?.installUpdate?.()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-semibold rounded"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Restart &amp; Install Update
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-800 bg-[#0D131F] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => finishAndLaunch()}
            className="px-3.5 py-1.5 text-xs border border-slate-700 hover:border-slate-500 text-slate-300 rounded"
          >
            Dismiss &amp; Continue
          </button>
          <button
            type="button"
            onClick={() => finishAndLaunch('biological_simulation')}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
          >
            Open 3D Bio Simulation <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
