import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  Cpu,
  Dna,
  FileUp,
  FolderPlus,
  Microscope,
  Plus,
  Ruler,
  ScanLine,
  ShieldAlert,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  onOpenAuth: () => void;
}

interface DicomSlice {
  modality: string;
  studyDate: string;
  seriesDescription: string;
  rows: number;
  columns: number;
  pixelSpacingMm: [number, number];
  windowCenter: number;
  windowWidth: number;
  pixels: number[];
  isReferencePhantom: boolean;
  label?: string;
}

const WINDOW_PRESETS = [
  { id: 'lung', label: 'Lung (-550 / 1500)', wc: -550, ww: 1500 },
  { id: 'soft', label: 'Soft Tissue (40 / 400)', wc: 40, ww: 400 },
  { id: 'bone', label: 'Bone (300 / 1500)', wc: 300, ww: 1500 },
  { id: 'brain', label: 'Brain (40 / 80)', wc: 40, ww: 80 },
];

function computeRecistLocal(baselineMm: number, nadirMm: number, currentMm: number) {
  const b = Math.max(0.1, baselineMm);
  const n = Math.max(0, Math.min(b, nadirMm));
  const c = Math.max(0, currentMm);
  const pctBase = Number((((c - b) / b) * 100).toFixed(1));
  const pctNadir = n > 0 ? Number((((c - n) / n) * 100).toFixed(1)) : c > 0 ? 100 : 0;
  const incMm = Number((c - n).toFixed(1));
  if (c === 0) return { category: 'CR', pctBase, pctNadir, incMm };
  if (pctNadir >= 20 && incMm >= 5) return { category: 'PD', pctBase, pctNadir, incMm };
  if (pctBase <= -30) return { category: 'PR', pctBase, pctNadir, incMm };
  return { category: 'SD', pctBase, pctNadir, incMm };
}

export const ClinicalCaseDossier: React.FC<Props> = ({
  user,
  activeProjectId,
  onOpenAuth,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // DICOM state
  const [referenceStudy, setReferenceStudy] = useState<any | null>(null);
  const [activeTpIdx, setActiveTpIdx] = useState(0);
  const [activeSliceIdx, setActiveSliceIdx] = useState(2);
  const [uploadedSlice, setUploadedSlice] = useState<DicomSlice | null>(null);
  const [wc, setWc] = useState(-550);
  const [ww, setWw] = useState(1500);
  const [caliperStart, setCaliperStart] = useState<{ x: number; y: number } | null>(null);
  const [caliperEnd, setCaliperEnd] = useState<{ x: number; y: number } | null>(null);
  const [draggingCaliper, setDraggingCaliper] = useState(false);

  // Case dossiers & timeline state
  const [cases, setCases] = useState<any[]>([]);
  const [linkedContext, setLinkedContext] = useState<any>({
    pathologySlides: [],
    variantPanels: [],
    simulations: [],
  });
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [newCaseCode, setNewCaseCode] = useState('CURE-NSCLC-042');
  const [newCancerType, setNewCancerType] = useState('Non-Small Cell Lung Cancer');
  const [newDriver, setNewDriver] = useState('EGFR p.L858R + p.T790M');

  // Add timeline event state
  const [evDate, setEvDate] = useState(new Date().toISOString().slice(0, 10));
  const [evModality, setEvModality] = useState('radiology_ct');
  const [evTitle, setEvTitle] = useState('');
  const [evDiameterMm, setEvDiameterMm] = useState('');
  const [evNotes, setEvNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const activeSlice: DicomSlice | null = useMemo(() => {
    if (uploadedSlice) return uploadedSlice;
    const tp = referenceStudy?.timepoints?.[activeTpIdx];
    return tp?.slices?.[activeSliceIdx] || null;
  }, [uploadedSlice, referenceStudy, activeTpIdx, activeSliceIdx]);

  const loadCasesAndRef = async () => {
    try {
      const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
      const [refData, casesData] = await Promise.all([
        apiFetch<any>('/api/cases/reference-dicom'),
        apiFetch<any>(`/api/cases${qs}`),
      ]);
      setReferenceStudy(refData);
      setCases(casesData.cases || []);
      setLinkedContext(casesData.linkedContext || { pathologySlides: [], variantPanels: [], simulations: [] });
      if (!selectedCaseId && casesData.cases?.length > 0) {
        setSelectedCaseId(casesData.cases[0].id);
      }
    } catch {
      // ignore initial error
    }
  };

  useEffect(() => {
    loadCasesAndRef();
  }, [activeProjectId]);

  // Caliper measurement in mm
  const caliperMm = useMemo(() => {
    if (!activeSlice || !caliperStart || !caliperEnd) return null;
    const dxMm = (caliperEnd.x - caliperStart.x) * activeSlice.pixelSpacingMm[1];
    const dyMm = (caliperEnd.y - caliperStart.y) * activeSlice.pixelSpacingMm[0];
    return Number(Math.hypot(dxMm, dyMm).toFixed(1));
  }, [activeSlice, caliperStart, caliperEnd]);

  // Render DICOM slice with Window/Level HU transform onto Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeSlice) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { rows, columns, pixels } = activeSlice;
    canvas.width = columns;
    canvas.height = rows;

    const img = ctx.createImageData(columns, rows);
    const low = wc - ww / 2;
    const invW = 255 / Math.max(1, ww);

    for (let i = 0; i < pixels.length; i++) {
      const v = Math.max(0, Math.min(255, Math.round((pixels[i] - low) * invW)));
      const p = i * 4;
      img.data[p] = v;
      img.data[p + 1] = v;
      img.data[p + 2] = v;
      img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    // Draw interactive caliper overlay
    if (caliperStart && caliperEnd) {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(caliperStart.x, caliperStart.y);
      ctx.lineTo(caliperEnd.x, caliperEnd.y);
      ctx.stroke();

      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(caliperStart.x, caliperStart.y, 2.2, 0, Math.PI * 2);
      ctx.arc(caliperEnd.x, caliperEnd.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [activeSlice, wc, ww, caliperStart, caliperEnd]);

  const toCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !activeSlice) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * activeSlice.columns;
    const y = ((e.clientY - rect.top) / rect.height) * activeSlice.rows;
    return { x, y };
  };

  const handleDicomUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (selectedCaseId) fd.append('caseId', selectedCaseId);
      if (activeProjectId) fd.append('projectId', activeProjectId);
      const res = await apiFetch<{ dicom: DicomSlice }>('/api/cases/dicom/parse', {
        method: 'POST',
        body: fd,
      });
      setUploadedSlice(res.dicom);
      setWc(res.dicom.windowCenter);
      setWw(res.dicom.windowWidth);
      setCaliperStart(null);
      setCaliperEnd(null);
      await loadCasesAndRef();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to decode DICOM file.');
    } finally {
      setBusy(false);
    }
  };

  const createCaseDossier = async (seedDemoTimeline: boolean) => {
    if (!user) return onOpenAuth();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ id: string }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          caseCode: newCaseCode,
          cancerType: newCancerType,
          stage: 'Stage IV',
          primaryDriver: newDriver,
          seedDemoTimeline,
        }),
      });
      setSelectedCaseId(res.id);
      await loadCasesAndRef();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create case dossier.');
    } finally {
      setBusy(false);
    }
  };

  const addTimelineEvent = async () => {
    if (!user) return onOpenAuth();
    if (!selectedCaseId) return setError('Create or select a case dossier first.');
    if (!evTitle.trim()) return setError('Enter an event description.');
    setBusy(true);
    setError('');
    try {
      const diam = evDiameterMm ? Number(evDiameterMm) : null;
      await apiFetch(`/api/cases/${selectedCaseId}/events`, {
        method: 'POST',
        body: JSON.stringify({
          eventDate: evDate,
          modality: evModality,
          title: evTitle,
          recistDiameterMm: diam,
          notes: evNotes,
        }),
      });
      setEvTitle('');
      setEvDiameterMm('');
      setEvNotes('');
      await loadCasesAndRef();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to append timeline event.');
    } finally {
      setBusy(false);
    }
  };

  const activeCase = cases.find((c) => c.id === selectedCaseId) || cases[0] || null;

  // Compute longitudinal RECIST 1.1 summary from case's radiology measurements
  const recistPoints = useMemo(() => {
    if (!activeCase?.events) return [];
    return activeCase.events
      .filter((e: any) => typeof e.recist_diameter_mm === 'number')
      .map((e: any) => ({
        date: e.event_date,
        mm: e.recist_diameter_mm as number,
        title: e.title,
      }));
  }, [activeCase]);

  const latestRecist = useMemo(() => {
    if (recistPoints.length < 2) return null;
    const baseline = recistPoints[0].mm;
    const nadir = Math.min(...recistPoints.slice(0, -1).map((p: any) => p.mm));
    const current = recistPoints[recistPoints.length - 1].mm;
    return computeRecistLocal(baseline, nadir, current);
  }, [recistPoints]);

  return (
    <div className="space-y-5">
      <div className="border-b border-slate-800 pb-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <ScanLine className="w-4 h-4" />
            <span>MULTI-MODAL CASE TIMELINE & DICOM RADIOLOGY VIEWER</span>
            <span className="px-2 py-0.5 text-[10px] border border-amber-700/60 bg-amber-950/30 text-amber-300 rounded">
              DE-IDENTIFIED RESEARCH DOSSIER
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-100 mt-1">
            Longitudinal CT/MRI DICOM Viewer, RECIST 1.1 Tracking & Multi-Modal Case Dossier
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Inspect uncompressed DICOM Part 10 (.dcm) CT/MRI slices with calibrated Hounsfield Unit Window/Level controls and
            millimeter RECIST 1.1 calipers, unified chronologically with WSI pathology, somatic VCF mutations, and CellGemma perturbation runs.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: DICOM Radiology Viewer */}
        <div className="lg:col-span-6 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <ScanLine className="w-4 h-4 text-cyan-400" />
              DICOM Radiology Viewport & mm Caliper
            </h2>
            <div className="flex items-center gap-2">
              {uploadedSlice && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadedSlice(null);
                    setWc(-550);
                    setWw(1500);
                  }}
                  className="px-2 py-1 text-[10px] font-mono border border-slate-700 hover:border-cyan-500 rounded text-slate-300"
                >
                  Return to Ref CT Stack
                </button>
              )}
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono bg-cyan-950/60 hover:bg-cyan-900/60 border border-cyan-700 text-cyan-200 rounded cursor-pointer">
                <FileUp className="w-3.5 h-3.5" />
                <span>Load .dcm File</span>
                <input type="file" accept=".dcm,.dicom" onChange={handleDicomUpload} className="hidden" />
              </label>
            </div>
          </div>

          {/* Reference longitudinal timepoint switcher */}
          {!uploadedSlice && referenceStudy?.timepoints && (
            <div className="flex flex-wrap gap-1.5">
              {referenceStudy.timepoints.map((tp: any, idx: number) => (
                <button
                  key={tp.id}
                  type="button"
                  onClick={() => {
                    setActiveTpIdx(idx);
                    setCaliperStart(null);
                    setCaliperEnd(null);
                  }}
                  className={`px-2.5 py-1 text-[10.5px] font-mono rounded border ${
                    activeTpIdx === idx
                      ? 'border-cyan-500 bg-cyan-950/60 text-cyan-200'
                      : 'border-slate-800 bg-[#070B12] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tp.label} ({tp.targetLesionMm} mm)
                </button>
              ))}
            </div>
          )}

          {/* Canvas viewport */}
          <div className="relative bg-black border border-slate-800 rounded overflow-hidden flex items-center justify-center p-2">
            <canvas
              ref={canvasRef}
              onMouseDown={(e) => {
                const pt = toCanvasCoords(e);
                if (pt) {
                  setCaliperStart(pt);
                  setCaliperEnd(pt);
                  setDraggingCaliper(true);
                }
              }}
              onMouseMove={(e) => {
                if (!draggingCaliper) return;
                const pt = toCanvasCoords(e);
                if (pt) setCaliperEnd(pt);
              }}
              onMouseUp={() => setDraggingCaliper(false)}
              onMouseLeave={() => setDraggingCaliper(false)}
              className="w-full max-w-[360px] aspect-square cursor-crosshair select-none rounded"
              style={{ imageRendering: 'pixelated' }}
            />
            {activeSlice && (
              <>
                <div className="absolute top-2 left-2.5 text-[10px] font-mono text-cyan-300/90 pointer-events-none">
                  <div>{activeSlice.modality} · {activeSlice.studyDate}</div>
                  <div>{activeSlice.rows}×{activeSlice.columns} · {activeSlice.pixelSpacingMm[0]} mm/px</div>
                </div>
                <div className="absolute bottom-2 left-2.5 text-[10px] font-mono text-slate-300 pointer-events-none">
                  WL: {wc} / WW: {ww} HU
                </div>
                {caliperMm !== null && (
                  <div className="absolute top-2 right-2.5 px-2 py-0.5 rounded bg-cyan-950/90 border border-cyan-500 text-[11px] font-mono text-cyan-200 flex items-center gap-1">
                    <Ruler className="w-3 h-3" /> {caliperMm} mm
                  </div>
                )}
              </>
            )}
          </div>

          <div className="text-[11px] text-slate-400 flex items-center justify-between">
            <span>Click and drag across a lesion to measure RECIST longest diameter in mm.</span>
            {caliperMm !== null && (
              <button
                type="button"
                onClick={() => {
                  setEvModality('radiology_ct');
                  setEvDiameterMm(String(caliperMm));
                  setEvTitle(`CT Caliper Target Lesion Measurement (${caliperMm} mm)`);
                }}
                className="text-cyan-400 hover:text-cyan-300 font-mono text-[10.5px] underline"
              >
                Log {caliperMm} mm to Timeline →
              </button>
            )}
          </div>

          {/* Slice scrubber (reference stack) */}
          {!uploadedSlice && referenceStudy?.timepoints?.[activeTpIdx]?.slices && (
            <div className="space-y-1">
              <div className="flex justify-between text-[10.5px] font-mono text-slate-400">
                <span>AXIAL SLICE POSITION</span>
                <span>{activeSlice?.label}</span>
              </div>
              <input
                type="range"
                min={0}
                max={referenceStudy.timepoints[activeTpIdx].slices.length - 1}
                value={activeSliceIdx}
                onChange={(e) => setActiveSliceIdx(Number(e.target.value))}
                className="w-full accent-cyan-500"
              />
            </div>
          )}

          {/* Window/Level presets + fine sliders */}
          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="flex flex-wrap gap-1.5">
              {WINDOW_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setWc(p.wc);
                    setWw(p.ww);
                  }}
                  className="px-2 py-1 text-[10px] font-mono bg-[#070B12] border border-slate-800 hover:border-cyan-500 rounded text-slate-300"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 text-[10.5px] font-mono text-slate-400">
              <label className="space-y-1">
                <span>Window Level (Center): {wc} HU</span>
                <input
                  type="range"
                  min={-900}
                  max={600}
                  value={wc}
                  onChange={(e) => setWc(Number(e.target.value))}
                  className="w-full accent-cyan-500"
                />
              </label>
              <label className="space-y-1">
                <span>Window Width: {ww} HU</span>
                <input
                  type="range"
                  min={50}
                  max={2500}
                  value={ww}
                  onChange={(e) => setWw(Number(e.target.value))}
                  className="w-full accent-cyan-500"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Right: Multi-Modal Case Dossier & RECIST 1.1 Longitudinal Timeline */}
        <div className="lg:col-span-6 bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-mono uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-cyan-400" />
              De-Identified Multi-Modal Case Dossiers ({cases.length})
            </h2>
            {latestRecist && (
              <span
                className={`px-2 py-0.5 text-[10.5px] font-mono rounded border ${
                  latestRecist.category === 'PR' || latestRecist.category === 'CR'
                    ? 'border-teal-600 bg-teal-950/50 text-teal-300'
                    : latestRecist.category === 'PD'
                      ? 'border-rose-600 bg-rose-950/50 text-rose-300'
                      : 'border-amber-600 bg-amber-950/40 text-amber-300'
                }`}
              >
                RECIST 1.1: {latestRecist.category} ({latestRecist.pctBase > 0 ? '+' : ''}
                {latestRecist.pctBase}% vs baseline)
              </span>
            )}
          </div>

          {/* Create new case dossier */}
          <div className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                value={newCaseCode}
                onChange={(e) => setNewCaseCode(e.target.value)}
                placeholder="Case Code (e.g. CURE-042)"
                className="px-2.5 py-1.5 text-xs bg-[#0A0F18] border border-slate-800 rounded text-slate-200 font-mono"
              />
              <input
                value={newCancerType}
                onChange={(e) => setNewCancerType(e.target.value)}
                placeholder="Histology"
                className="px-2.5 py-1.5 text-xs bg-[#0A0F18] border border-slate-800 rounded text-slate-200"
              />
              <input
                value={newDriver}
                onChange={(e) => setNewDriver(e.target.value)}
                placeholder="Driver Genotype"
                className="px-2.5 py-1.5 text-xs bg-[#0A0F18] border border-slate-800 rounded text-slate-200"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => createCaseDossier(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Create Dossier with Longitudinal NSCLC Timeline
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => createCaseDossier(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 hover:border-cyan-500 text-slate-300 rounded"
              >
                Create Empty Dossier
              </button>
            </div>
          </div>

          {/* Case selector */}
          {cases.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {cases.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCaseId(c.id)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded border ${
                    activeCase?.id === c.id
                      ? 'border-cyan-500 bg-cyan-950/60 text-cyan-200'
                      : 'border-slate-800 bg-[#070B12] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {c.case_code} · {c.primary_driver}
                </button>
              ))}
            </div>
          )}

          {/* RECIST 1.1 Tumor Trajectory Chart */}
          {recistPoints.length >= 2 && (
            <div className="p-3 bg-[#070B12] border border-slate-800 rounded space-y-1.5">
              <div className="flex justify-between text-[10.5px] font-mono text-slate-400">
                <span>RECIST 1.1 TARGET LESION DIAMETER TRAJECTORY (mm)</span>
                <span className="text-teal-300">
                  Baseline {recistPoints[0].mm} mm → Latest {recistPoints[recistPoints.length - 1].mm} mm
                </span>
              </div>
              <svg viewBox="0 0 460 110" className="w-full h-28">
                <line x1="36" y1="14" x2="36" y2="90" stroke="#334155" strokeWidth="1" />
                <line x1="36" y1="90" x2="444" y2="90" stroke="#334155" strokeWidth="1" />
                {(() => {
                  const maxMm = Math.max(40, ...recistPoints.map((p: any) => p.mm * 1.15));
                  const prY = 90 - ((recistPoints[0].mm * 0.7) / maxMm) * 72;
                  const pts = recistPoints.map((p: any, idx: number) => {
                    const x = 48 + (idx / Math.max(1, recistPoints.length - 1)) * 384;
                    const y = 90 - (p.mm / maxMm) * 72;
                    return { x, y, ...p };
                  });
                  return (
                    <>
                      <line x1="36" y1={prY} x2="444" y2={prY} stroke="#14b8a6" strokeDasharray="4 3" strokeWidth="1" />
                      <text x="4" y={prY + 3} fill="#14b8a6" fontSize="8">PR -30%</text>
                      <polyline
                        fill="none"
                        stroke="#22d3ee"
                        strokeWidth="2.2"
                        points={pts.map((p: any) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                      />
                      {pts.map((p: any, idx: number) => (
                        <g key={idx}>
                          <circle cx={p.x} cy={p.y} r="4" fill="#0A0F18" stroke="#22d3ee" strokeWidth="2" />
                          <text x={p.x} y={p.y - 7} textAnchor="middle" fill="#e2e8f0" fontSize="9" fontFamily="monospace">
                            {p.mm}mm
                          </text>
                          <text x={p.x} y="103" textAnchor="middle" fill="#64748b" fontSize="8" fontFamily="monospace">
                            {p.date}
                          </text>
                        </g>
                      ))}
                    </>
                  );
                })()}
              </svg>
            </div>
          )}

          {/* Chronological Multi-Modal Timeline */}
          {activeCase ? (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {(activeCase.events || []).length === 0 ? (
                <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-800 rounded text-center">
                  No timeline events recorded yet. Add a CT/MRI measurement, WSI biopsy, VCF panel, or CellGemma run below.
                </div>
              ) : (
                activeCase.events.map((ev: any) => (
                  <div
                    key={ev.id}
                    className="p-2.5 bg-[#070B12] border border-slate-800 rounded flex items-start gap-2.5 text-xs"
                  >
                    <div className="mt-0.5 text-cyan-400 shrink-0">
                      {ev.modality === 'pathology_wsi' ? (
                        <Microscope className="w-3.5 h-3.5" />
                      ) : ev.modality === 'genomics_vcf' ? (
                        <Dna className="w-3.5 h-3.5 text-teal-400" />
                      ) : ev.modality === 'cellgemma_screen' ? (
                        <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-amber-400" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[10.5px] text-slate-400">
                          {ev.event_date} · {String(ev.modality).toUpperCase().replace(/_/g, ' ')}
                        </span>
                        {ev.recist_diameter_mm !== null && (
                          <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800 text-cyan-300">
                            {ev.recist_diameter_mm} mm {ev.recist_category ? `(${ev.recist_category})` : ''}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-200 mt-0.5">{ev.title}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-500 p-6 border border-dashed border-slate-800 rounded text-center">
              Create a de-identified case dossier above to unify radiology RECIST 1.1 measurements with pathology WSI slides, somatic VCF panels, and CellGemma perturbation runs.
            </div>
          )}

          {/* Append Event Form */}
          {activeCase && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="text-[11px] font-mono text-slate-400 uppercase">Append Multi-Modal Event</div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  value={evDate}
                  onChange={(e) => setEvDate(e.target.value)}
                  className="px-2 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200 font-mono"
                />
                <select
                  value={evModality}
                  onChange={(e) => setEvModality(e.target.value)}
                  className="px-2 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
                >
                  <option value="radiology_ct">Radiology CT</option>
                  <option value="radiology_mri">Radiology MRI</option>
                  <option value="pathology_wsi">Pathology WSI</option>
                  <option value="genomics_vcf">Genomics VCF</option>
                  <option value="cellgemma_screen">CellGemma Screen</option>
                  <option value="therapy">Therapy Regimen</option>
                </select>
                <input
                  type="number"
                  step="0.1"
                  value={evDiameterMm}
                  onChange={(e) => setEvDiameterMm(e.target.value)}
                  placeholder="Lesion mm (opt)"
                  className="px-2 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200 font-mono"
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  placeholder="Event summary (e.g., Week 24 CT restaging or Osimertinib switch)"
                  className="flex-1 px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-200"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={addTimelineEvent}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>
          )}

          {/* Auto-linked project records summary */}
          <div className="pt-2 border-t border-slate-800 grid grid-cols-3 gap-2 text-[10.5px] font-mono">
            <div className="p-2 bg-[#070B12] border border-slate-800 rounded">
              <div className="text-slate-500">LINKED WSI SLIDES</div>
              <div className="text-cyan-300">{linkedContext.pathologySlides?.length || 0} in scope</div>
            </div>
            <div className="p-2 bg-[#070B12] border border-slate-800 rounded">
              <div className="text-slate-500">LINKED VCF PANELS</div>
              <div className="text-teal-300">{linkedContext.variantPanels?.length || 0} in scope</div>
            </div>
            <div className="p-2 bg-[#070B12] border border-slate-800 rounded">
              <div className="text-slate-500">CELLGEMMA / SIM RUNS</div>
              <div className="text-emerald-300">{linkedContext.simulations?.length || 0} in scope</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
