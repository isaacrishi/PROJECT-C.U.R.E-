import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AlertTriangle, Atom, Box, Crosshair, Play, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  activeLigandName: string;
  activeLigandSmiles: string;
  onSelectReferenceCompound?: (name: string, smiles: string) => void;
  onOpenAuth: () => void;
}

const CPK_COLORS: Record<string, number> = {
  C: 0x94a3b8,
  N: 0x38bdf8,
  O: 0xf43f5e,
  S: 0xfacc15,
  F: 0x34d399,
  CL: 0x4ade80,
  BR: 0xfb923c,
  P: 0xc084fc,
};

export const ProteinDockingLab: React.FC<Props> = ({
  user,
  activeProjectId,
  activeLigandName,
  activeLigandSmiles,
  onSelectReferenceCompound,
  onOpenAuth,
}) => {
  const [targets, setTargets] = useState<any[]>([]);
  const [vinaStatus, setVinaStatus] = useState<any | null>(null);
  const [sourceMode, setSourceMode] = useState<'pdb' | 'alphafold'>('pdb');
  const [pdbInput, setPdbInput] = useState('1M17');
  const [uniprotInput, setUniprotInput] = useState('P00533');
  const [structure, setStructure] = useState<any | null>(null);
  const [loadingStruct, setLoadingStruct] = useState(false);
  const [dockingBusy, setDockingBusy] = useState(false);
  const [dockResult, setDockResult] = useState<any | null>(null);
  const [showPocketShell, setShowPocketShell] = useState(true);
  const [error, setError] = useState('');

  const mountRef = useRef<HTMLDivElement | null>(null);
  const pocketMeshRef = useRef<THREE.Mesh | null>(null);
  const focusPocketFnRef = useRef<() => void>(() => {});

  useEffect(() => {
    apiFetch<{ targets: any[]; vinaStatus: any }>('/api/docking/catalog')
      .then((res) => {
        setTargets(res.targets || []);
        setVinaStatus(res.vinaStatus || null);
      })
      .catch(() => {});
  }, []);

  const loadStructure = async (opts?: { mode?: 'pdb' | 'alphafold'; pdbId?: string; uniprotId?: string }) => {
    const mode = opts?.mode ?? sourceMode;
    const pid = (opts?.pdbId ?? pdbInput).trim();
    const uid = (opts?.uniprotId ?? uniprotInput).trim();
    setLoadingStruct(true);
    setError('');
    setDockResult(null);
    try {
      const qs =
        mode === 'pdb'
          ? `pdbId=${encodeURIComponent(pid)}`
          : `uniprotId=${encodeURIComponent(uid)}`;
      const res = await apiFetch<{ structure: any }>(`/api/docking/structure?${qs}`);
      setStructure(res.structure);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch 3D structure.');
    } finally {
      setLoadingStruct(false);
    }
  };

  useEffect(() => {
    loadStructure({ mode: 'pdb', pdbId: '1M17' });
  }, []);

  // Build interactive Three.js 3D Protein Backbone + Co-Crystallized Ligand + Binding Pocket Viewer
  useEffect(() => {
    const container = mountRef.current;
    if (!container || !structure?.backbone?.length) return;

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 400;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const gl = renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : '';
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.replaceChildren();
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050911);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.7;
    roomEnv.dispose();

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 400);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0b1322, 0.85);
    const key = new THREE.DirectionalLight(0xfff7ed, 1.8);
    key.position.set(25, 35, 30);
    const rim = new THREE.DirectionalLight(0x22d3ee, 0.9);
    rim.position.set(-25, -15, -20);
    scene.add(hemi, key, rim);

    // Center coordinates around protein centroid
    const bb: any[] = structure.backbone;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const a of bb) {
      cx += a.x;
      cy += a.y;
      cz += a.z;
    }
    cx /= bb.length;
    cy /= bb.length;
    cz /= bb.length;

    const disposables: Array<{ dispose: () => void }> = [];

    // Group C-alpha atoms by chain & build colored secondary-structure ribbon segments
    const byChain = new Map<string, any[]>();
    for (const a of bb) {
      if (!byChain.has(a.chain)) byChain.set(a.chain, []);
      byChain.get(a.chain)!.push(a);
    }

    const ssColors = {
      helix: 0x06b6d4,
      sheet: 0xa855f7,
      coil: 0x475569,
    };

    for (const chainAtoms of byChain.values()) {
      if (chainAtoms.length < 3) continue;
      // Split into contiguous segments (gap > 5.5A = chain break)
      const segments: any[][] = [];
      let curSeg: any[] = [chainAtoms[0]];
      for (let i = 1; i < chainAtoms.length; i++) {
        const prev = chainAtoms[i - 1];
        const curr = chainAtoms[i];
        const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
        if (dist > 6.0) {
          if (curSeg.length >= 2) segments.push(curSeg);
          curSeg = [curr];
        } else {
          curSeg.push(curr);
        }
      }
      if (curSeg.length >= 2) segments.push(curSeg);

      for (const seg of segments) {
        const pts = seg.map((a) => new THREE.Vector3(a.x - cx, a.y - cy, a.z - cz));
        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeSteps = Math.min(280, Math.max(24, seg.length * 2));
        const tubeGeo = new THREE.TubeGeometry(curve, tubeSteps, 0.36, 7, false);
        // Vertex colors by secondary structure / AlphaFold pLDDT confidence
        const colors = new Float32Array(tubeGeo.attributes.position.count * 3);
        const tmpCol = new THREE.Color();
        const vertsPerRing = 8;
        for (let i = 0; i < tubeGeo.attributes.position.count; i++) {
          const ringIdx = Math.floor(i / vertsPerRing);
          const atomIdx = Math.min(seg.length - 1, Math.floor((ringIdx / Math.max(1, tubeSteps)) * seg.length));
          const atom = seg[atomIdx];
          if (structure.source === 'alphafold_db') {
            tmpCol.setHex(atom.bFactor >= 90 ? 0x06b6d4 : atom.bFactor >= 70 ? 0x38bdf8 : atom.bFactor >= 50 ? 0xfacc15 : 0xf97316);
          } else {
            tmpCol.setHex(ssColors[atom.ss as 'helix' | 'sheet' | 'coil'] || 0x475569);
          }
          colors[i * 3] = tmpCol.r;
          colors[i * 3 + 1] = tmpCol.g;
          colors[i * 3 + 2] = tmpCol.b;
        }
        tubeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const tubeMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.35,
          metalness: 0.12,
        });
        scene.add(new THREE.Mesh(tubeGeo, tubeMat));
        disposables.push(tubeGeo, tubeMat);
      }
    }

    // Active-site binding pocket shell
    const pCenter = new THREE.Vector3(
      structure.pocketCenter[0] - cx,
      structure.pocketCenter[1] - cy,
      structure.pocketCenter[2] - cz
    );
    const pocketGeo = new THREE.SphereGeometry(structure.pocketRadiusA || 7, 24, 18);
    const pocketMat = new THREE.MeshPhysicalMaterial({
      color: 0x14b8a6,
      emissive: 0x0f766e,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.16,
      wireframe: true,
      depthWrite: false,
    });
    const pocketMesh = new THREE.Mesh(pocketGeo, pocketMat);
    pocketMesh.position.copy(pCenter);
    pocketMesh.visible = showPocketShell;
    scene.add(pocketMesh);
    pocketMeshRef.current = pocketMesh;
    disposables.push(pocketGeo, pocketMat);

    // Co-crystallized ligand heavy atoms & covalent sticks
    const ligAtoms: any[] = structure.ligandAtoms || [];
    if (ligAtoms.length > 0) {
      const atomGeo = new THREE.SphereGeometry(0.42, 12, 10);
      const bondGeo = new THREE.CylinderGeometry(0.12, 0.12, 1, 6);
      const bondMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.2 });
      disposables.push(atomGeo, bondGeo, bondMat);

      const ligMatCache = new Map<string, THREE.MeshStandardMaterial>();
      const ligVecs = ligAtoms.map((a) => new THREE.Vector3(a.x - cx, a.y - cy, a.z - cz));
      for (let i = 0; i < ligAtoms.length; i++) {
        const el = ligAtoms[i].element || 'C';
        if (!ligMatCache.has(el)) {
          const m = new THREE.MeshStandardMaterial({
            color: CPK_COLORS[el] || 0xf97316,
            emissive: CPK_COLORS[el] || 0xf97316,
            emissiveIntensity: 0.28,
            roughness: 0.25,
            metalness: 0.2,
          });
          ligMatCache.set(el, m);
          disposables.push(m);
        }
        const sphere = new THREE.Mesh(atomGeo, ligMatCache.get(el)!);
        sphere.position.copy(ligVecs[i]);
        scene.add(sphere);

        for (let j = i + 1; j < ligAtoms.length; j++) {
          const d = ligVecs[i].distanceTo(ligVecs[j]);
          if (d <= 1.85 && d > 0.4) {
            const stick = new THREE.Mesh(bondGeo, bondMat);
            stick.position.copy(ligVecs[i]).add(ligVecs[j]).multiplyScalar(0.5);
            stick.scale.set(1, d, 1);
            stick.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 1, 0),
              ligVecs[j].clone().sub(ligVecs[i]).normalize()
            );
            scene.add(stick);
          }
        }
      }
    }

    // Frame camera cleanly around entire protein
    let maxR = 15;
    for (const a of bb) {
      const d = Math.hypot(a.x - cx, a.y - cy, a.z - cz);
      if (d > maxR) maxR = d;
    }
    camera.position.set(0, maxR * 0.4, maxR * 2.15);
    controls.target.set(0, 0, 0);
    controls.update();

    focusPocketFnRef.current = () => {
      controls.target.copy(pCenter);
      camera.position.copy(pCenter).add(new THREE.Vector3(0, 6, 18));
      controls.update();
    };

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    let disposed = false;
    let rafId = 0;
    const renderLoop = () => {
      if (disposed) return;
      controls.update();
      renderer.render(scene, camera);
      if (isSoftwareGl) {
        setTimeout(renderLoop, 45);
      } else {
        rafId = requestAnimationFrame(renderLoop);
      }
    };
    renderLoop();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      disposables.forEach((d) => d.dispose());
      envTarget.dispose();
      pmrem.dispose();
      controls.dispose();
      renderer.dispose();
    };
  }, [structure]);

  useEffect(() => {
    if (pocketMeshRef.current) {
      pocketMeshRef.current.visible = showPocketShell;
    }
  }, [showPocketShell]);

  const runDocking = async (runLocalVina: boolean) => {
    if (!user) return onOpenAuth();
    setDockingBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ evaluation: any }>('/api/docking/run', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          pdbId: sourceMode === 'pdb' ? pdbInput.trim() : undefined,
          uniprotId: sourceMode === 'alphafold' ? uniprotInput.trim() : undefined,
          ligandName: activeLigandName,
          ligandSmiles: activeLigandSmiles,
          runLocalVina,
        }),
      });
      setDockResult(res.evaluation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Docking evaluation failed.');
    } finally {
      setDockingBusy(false);
    }
  };

  return (
    <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-300">
            <Box className="w-4 h-4" />
            <span>3D PROTEIN STRUCTURE (RCSB PDB / ALPHAFOLD DB) &amp; LOCAL AUTODOCK VINA LAB</span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Fetches live atomic coordinates directly from RCSB PDB or AlphaFold DB, highlights the active-site binding
            pocket &amp; co-crystallized ligand in 3D, and docks your active Engine E SMILES compound via local AutoDock
            Vina for quantitative binding affinity (ΔG, kcal/mol).
          </p>
        </div>
        <span
          className={`px-2 py-1 text-[11px] font-mono rounded border whitespace-nowrap ${
            vinaStatus?.ready
              ? 'border-emerald-700 bg-emerald-950/30 text-emerald-300'
              : 'border-amber-700/70 bg-amber-950/20 text-amber-300'
          }`}
        >
          AutoDock Vina Sidecar: {vinaStatus?.ready ? 'ONLINE (port 8003)' : 'OFFLINE (Level 4 Pocket Screening Active)'}
        </span>
      </div>

      {/* Curated Oncology Target Presets */}
      <div className="flex flex-wrap gap-1.5">
        {targets.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setSourceMode('pdb');
              setPdbInput(t.pdbId);
              setUniprotInput(t.uniprotId);
              onSelectReferenceCompound?.(t.referenceDrug, t.referenceSmiles);
              loadStructure({ mode: 'pdb', pdbId: t.pdbId });
            }}
            className={`px-2.5 py-1 text-[11px] font-mono rounded border ${
              structure?.identifier === t.pdbId
                ? 'border-cyan-500 bg-cyan-950/40 text-cyan-200'
                : 'border-slate-800 bg-[#070B12] text-slate-300 hover:border-slate-600'
            }`}
          >
            {t.gene} ({t.pdbId}) · {t.referenceDrug}
          </button>
        ))}
      </div>

      {/* Fetch Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={sourceMode}
          onChange={(e) => setSourceMode(e.target.value as 'pdb' | 'alphafold')}
          className="px-2.5 py-1.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-200"
        >
          <option value="pdb">RCSB PDB (Experimental)</option>
          <option value="alphafold">AlphaFold DB (UniProt Predicted)</option>
        </select>

        {sourceMode === 'pdb' ? (
          <input
            value={pdbInput}
            onChange={(e) => setPdbInput(e.target.value.toUpperCase())}
            placeholder="PDB ID (e.g. 1M17)"
            className="w-36 px-2.5 py-1.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-100"
          />
        ) : (
          <input
            value={uniprotInput}
            onChange={(e) => setUniprotInput(e.target.value.toUpperCase())}
            placeholder="UniProt (e.g. P00533)"
            className="w-40 px-2.5 py-1.5 text-xs font-mono bg-[#070B12] border border-slate-800 rounded text-slate-100"
          />
        )}

        <button
          type="button"
          onClick={() => loadStructure()}
          disabled={loadingStruct}
          className="px-3 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded flex items-center gap-1.5 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStruct ? 'animate-spin' : ''}`} />
          {loadingStruct ? 'Fetching Structure...' : 'Fetch 3D Structure'}
        </button>

        <button
          type="button"
          onClick={() => focusPocketFnRef.current()}
          className="px-2.5 py-1.5 text-xs font-mono border border-slate-700 hover:border-teal-500 text-teal-300 rounded flex items-center gap-1 whitespace-nowrap"
        >
          <Crosshair className="w-3.5 h-3.5" /> Focus Pocket
        </button>

        <button
          type="button"
          onClick={() => setShowPocketShell((v) => !v)}
          className="px-2.5 py-1.5 text-xs font-mono border border-slate-700 text-slate-300 rounded whitespace-nowrap"
        >
          Pocket Shell: {showPocketShell ? 'ON' : 'OFF'}
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded border border-rose-800 bg-rose-950/35 text-xs text-rose-200">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Three.js 3D Structure Canvas */}
        <div className="lg:col-span-7 relative bg-[#050911] border border-slate-800 rounded-md overflow-hidden h-[390px]">
          <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
          {structure && (
            <div className="absolute top-2.5 left-2.5 bg-[#090E18]/92 border border-slate-800 rounded px-2.5 py-1.5 text-[10.5px] font-mono space-y-0.5 max-w-[300px]">
              <div className="text-cyan-300 font-semibold">
                {structure.identifier} ({structure.source === 'alphafold_db' ? 'AlphaFold DB' : 'RCSB PDB'})
              </div>
              <div className="text-slate-400 truncate" title={structure.title}>
                {structure.title}
              </div>
              <div className="text-slate-300 tabular-nums">
                {structure.residueCount} residues · Chains {structure.chains.join(', ')}
                {structure.ligandCode ? ` · Ligand ${structure.ligandCode}` : ''}
              </div>
            </div>
          )}
        </div>

        {/* Binding Pocket & Docking Execution Panel */}
        <div className="lg:col-span-5 bg-[#070B12] border border-slate-800 rounded-md p-3.5 space-y-3 text-xs">
          <div className="font-mono text-teal-300 flex items-center gap-1.5">
            <Atom className="w-4 h-4" />
            <span>ACTIVE LIGAND &amp; POCKET DOCKING</span>
          </div>

          <div className="p-2.5 bg-[#0A0F18] border border-slate-800 rounded space-y-1 font-mono text-[11px]">
            <div className="text-slate-200 font-sans font-semibold">{activeLigandName || 'Active Compound'}</div>
            <div className="text-cyan-300 break-all">{activeLigandSmiles}</div>
          </div>

          {structure && (
            <div className="space-y-1.5 text-[11px] font-mono">
              <div className="flex justify-between text-slate-400">
                <span>Pocket Center (Å)</span>
                <span className="text-slate-200 tabular-nums">
                  [{structure.pocketCenter.join(', ')}] · r={structure.pocketRadiusA}Å
                </span>
              </div>
              <div className="text-slate-400">
                Lining Residues:{' '}
                <span className="text-slate-300">{structure.pocketResidues.slice(0, 10).join(', ') || 'Auto-centered'}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => runDocking(false)}
              disabled={dockingBusy || !structure}
              className="py-2 px-3 text-xs font-semibold bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-slate-950 rounded"
            >
              {dockingBusy ? 'Screening...' : 'Pocket Steric Screen'}
            </button>
            <button
              type="button"
              onClick={() => runDocking(true)}
              disabled={dockingBusy || !structure}
              className="py-2 px-3 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 rounded flex items-center justify-center gap-1"
            >
              <Play className="w-3.5 h-3.5" /> Run Local Vina (ΔG)
            </button>
          </div>

          {dockResult && (
            <div className="space-y-2.5 pt-2 border-t border-slate-800">
              {dockResult.vinaNotice && (
                <div className="p-2 rounded border border-amber-800/70 bg-amber-950/30 text-[11px] text-amber-200 flex gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{dockResult.vinaNotice}</span>
                </div>
              )}

              {dockResult.vinaExecuted && dockResult.bestAffinityKcalMol !== null && (
                <div className="p-2.5 bg-emerald-950/30 border border-emerald-700/70 rounded font-mono">
                  <div className="text-[10px] text-emerald-300 uppercase">AutoDock Vina Best Binding Affinity</div>
                  <div className="text-lg font-bold text-emerald-200 tabular-nums">
                    {dockResult.bestAffinityKcalMol} kcal/mol
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">Pocket / Ligand Vol</div>
                  <div className="text-slate-200">
                    {dockResult.pocketComplementarity.pocketVolumeApproxA3} /{' '}
                    {dockResult.pocketComplementarity.estimatedLigandVolumeA3} Å³
                  </div>
                </div>
                <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">Steric Fit Ratio</div>
                  <div className="text-cyan-300">
                    {dockResult.pocketComplementarity.stericFitRatio} ({dockResult.pocketComplementarity.stericVerdict.replace(/_/g, ' ')})
                  </div>
                </div>
                <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">H-Bond Capacity</div>
                  <div className="text-slate-200">{dockResult.pocketComplementarity.hBondCapacity} (HBD+HBA)</div>
                </div>
                <div className="p-2 bg-[#0A0F18] border border-slate-800 rounded">
                  <div className="text-[10px] text-slate-500">Lipinski / Veber</div>
                  <div className="text-emerald-300">
                    {dockResult.pocketComplementarity.lipinskiPassed ? 'Ro5 PASS' : 'Ro5 WARN'} ·{' '}
                    {dockResult.pocketComplementarity.veberPassed ? 'Veber OK' : 'Veber WARN'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
