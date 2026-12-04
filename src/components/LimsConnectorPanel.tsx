import React, { useEffect, useState } from 'react';
import { Database, Download, ExternalLink, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  mode: 'wsi_repository' | 'benchling_eln';
  defaultProtocolTitle?: string;
  onOpenAuth: () => void;
}

export const LimsConnectorPanel: React.FC<Props> = ({
  user,
  activeProjectId,
  mode,
  defaultProtocolTitle,
  onOpenAuth,
}) => {
  const [provider, setProvider] = useState<'omero' | 'dicomweb'>('omero');
  const [repoLabel, setRepoLabel] = useState('Institutional OMERO WSI Server');
  const [repoUrl, setRepoUrl] = useState('https://idr.openmicroscopy.org');
  const [connections, setConnections] = useState<any[]>([]);
  const [pulledSlides, setPulledSlides] = useState<any[]>([]);
  const [benchlingConfigured, setBenchlingConfigured] = useState(false);

  // Benchling / ELN export state
  const [protoTitle, setProtoTitle] = useState(
    defaultProtocolTitle || 'CellGemma Osimertinib Dose-Response Validation Assay (PC-9 NSCLC)'
  );
  const [protoCellModel, setProtoCellModel] = useState('PC-9 (EGFR del19 Lung Adenocarcinoma)');
  const [protoPerturbation, setProtoPerturbation] = useState('Osimertinib (0.01 – 10 µM, 72h)');
  const [protoObjective, setProtoObjective] = useState(
    'Validate CellGemma-predicted apoptosis induction (+CASP3, +BAX, -MYC) and measure IC50 viability shift via CellTiter-Glo.'
  );
  const [elnBundle, setElnBundle] = useState<any | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadConnections = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const res = await apiFetch<{ connections: any[]; benchlingConfigured: boolean }>(
        `/api/lims/connections${qs}`
      );
      setConnections(res.connections || []);
      setBenchlingConfigured(Boolean(res.benchlingConfigured));
    } catch {
      setConnections([]);
    }
  };

  useEffect(() => {
    loadConnections();
  }, [activeProjectId, user?.id]);

  const handleSaveAndPull = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/lims/connections', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          provider,
          label: repoLabel,
          baseUrl: repoUrl,
        }),
      });
      const pulled = await apiFetch<{ slides: any[] }>('/api/lims/pull-slides', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          baseUrl: repoUrl,
          limit: 8,
          registerToProjectId: activeProjectId,
        }),
      });
      setPulledSlides(pulled.slides || []);
      await loadConnections();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Repository pull failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleBenchlingExport = async (pushToBenchling: boolean) => {
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<any>('/api/lims/export-benchling', {
        method: 'POST',
        body: JSON.stringify({
          title: protoTitle,
          objective: protoObjective,
          cellModel: protoCellModel,
          perturbation: protoPerturbation,
          reagents: [
            'RPMI-1640 + 10% FBS + 1% Pen/Strep',
            'Osimertinib 10 mM DMSO stock (0.1% final DMSO vehicle)',
            'CellTiter-Glo 2.0 Luminescent Viability Reagent',
            'TRIzol / RNeasy Mini Kit for 24h qPCR / RNA-seq confirmation',
          ],
          steps: [
            'Seed 2,500 cells/well in 96-well white opaque plates (triplicate per concentration) and incubate 24h at 37°C, 5% CO2.',
            'Prepare 9-point half-log dilution series of compound alongside matched 0.1% DMSO vehicle control.',
            'Harvest replicate wells at 24h for transcriptomic shift verification (CASP3, MYC, CD274) and read viability at 72h.',
            'Upload resulting CSV count/viability sheet back into C.U.R.E. Data Analytics & Validation Centre.',
          ],
          pushToBenchling,
        }),
      });
      setElnBundle(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ELN protocol export failed.');
    } finally {
      setBusy(false);
    }
  };

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (mode === 'wsi_repository') {
    return (
      <div className="border border-slate-800/90 bg-[#0D131F] rounded-md p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-slate-200 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-cyan-400" /> OMERO / DICOMweb WSI Sync
          </span>
          <span className="font-mono text-[10px] text-slate-500">SSRF-Protected HTTPS</span>
        </div>

        {error && (
          <div className="p-2 rounded border border-rose-800 bg-rose-950/40 text-[11px] text-rose-200 flex items-start gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSaveAndPull} className="space-y-2">
          <select
            value={provider}
            onChange={(e) => {
              const p = e.target.value as 'omero' | 'dicomweb';
              setProvider(p);
              setRepoLabel(p === 'omero' ? 'Institutional OMERO WSI Server' : 'Institutional DICOMweb QIDO-RS');
            }}
            className="w-full px-2 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
          >
            <option value="omero">OMERO JSON API (/api/v0/m/images/)</option>
            <option value="dicomweb">DICOMweb QIDO-RS (/studies?ModalitiesInStudy=SM)</option>
          </select>
          <input
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://omero.institution.edu"
            className="w-full px-2.5 py-1.5 font-mono text-[11px] bg-[#070B12] border border-slate-800 rounded text-slate-100"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 border border-cyan-800/80 hover:border-cyan-500 bg-cyan-950/30 text-cyan-200 rounded font-medium text-[11px] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            {busy ? 'Querying WSI Repository...' : 'Connect & Pull Remote Slides'}
          </button>
        </form>

        {pulledSlides.length > 0 && (
          <div className="pt-2 border-t border-slate-800 space-y-1.5 max-h-40 overflow-y-auto">
            <div className="text-[10px] font-mono text-teal-400">
              PULLED {pulledSlides.length} REMOTE WSI RECORDS
            </div>
            {pulledSlides.map((s) => (
              <a
                key={s.externalId}
                href={s.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="block p-2 rounded bg-[#070B12] border border-slate-800 hover:border-cyan-600 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1 text-slate-200">
                  <span className="truncate font-medium">{s.title}</span>
                  <ExternalLink className="w-3 h-3 shrink-0 text-cyan-400" />
                </div>
                <div className="font-mono text-[10px] text-slate-500">
                  {s.format} · ID {s.externalId}
                </div>
              </a>
            ))}
          </div>
        )}

        {connections.length > 0 && (
          <div className="text-[10px] font-mono text-slate-500">
            Saved connectors: {connections.length}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2 text-xs font-mono text-cyan-300">
          <Database className="w-4 h-4" />
          <span>WET-LAB BENCHLING / ELN PROTOCOL EXPORT (PHI-REDACTED)</span>
        </div>
        <span className="text-[10px] font-mono text-slate-400">
          Server Benchling API: {benchlingConfigured ? 'CONFIGURED' : 'LOCAL EXPORT MODE'}
        </span>
      </div>

      {error && (
        <div className="p-2.5 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
        <input
          value={protoTitle}
          onChange={(e) => setProtoTitle(e.target.value)}
          placeholder="ELN Protocol Title"
          className="px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
        />
        <input
          value={protoCellModel}
          onChange={(e) => setProtoCellModel(e.target.value)}
          placeholder="Cell Model / Organoid"
          className="px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
        />
        <input
          value={protoPerturbation}
          onChange={(e) => setProtoPerturbation(e.target.value)}
          placeholder="Perturbation / Compound"
          className="px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
        />
      </div>

      <textarea
        rows={2}
        value={protoObjective}
        onChange={(e) => setProtoObjective(e.target.value)}
        className="w-full p-2.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => handleBenchlingExport(false)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
        >
          <Download className="w-3.5 h-3.5" /> Generate PHI-Redacted ELN Protocol
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => handleBenchlingExport(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-cyan-700 bg-cyan-950/40 hover:bg-cyan-900/50 text-cyan-200 rounded"
        >
          <Send className="w-3.5 h-3.5" /> Push to Configured Benchling Tenant
        </button>
      </div>

      {elnBundle && (
        <div className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
            <span className="text-teal-300">
              SHA-256: {String(elnBundle.protocolSha256).slice(0, 18)}… · PHI Scrubbed: {elnBundle.phiRedaction?.findingsScrubbed ?? 0}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    JSON.stringify(elnBundle.benchlingJson, null, 2),
                    'cure_benchling_protocol.json',
                    'application/json'
                  )
                }
                className="px-2 py-0.5 border border-slate-700 hover:border-cyan-500 rounded text-cyan-300"
              >
                Download JSON
              </button>
              <button
                type="button"
                onClick={() => downloadFile(elnBundle.markdown, 'cure_eln_protocol.md', 'text/markdown')}
                className="px-2 py-0.5 border border-slate-700 hover:border-cyan-500 rounded text-teal-300"
              >
                Download Markdown
              </button>
            </div>
          </div>
          <div className="text-[11px] text-slate-400">{elnBundle.pushResult?.status}</div>
        </div>
      )}
    </div>
  );
};
