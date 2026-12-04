// PROJECT C.U.R.E. — 3D PROTEIN STRUCTURE (RCSB PDB / ALPHAFOLD DB) & AUTODOCK VINA SERVICE
// Fetches real experimental PDB coordinates from files.rcsb.org and predicted structures from
// alphafold.ebi.ac.uk (strict host allowlist + ID regex validation), parses C-alpha backbone
// traces, secondary structure helices/sheets, HETATM ligands, and binding pocket geometry,
// and connects to local AutoDock Vina sidecar (port 8003) for quantitative delta-G scoring.

import { analyzeDrugCompound, type DrugDescriptorResult } from '../engines/drugDiscoveryEngine.js';

export interface OncologyTargetRef {
  id: string;
  name: string;
  gene: string;
  mutationContext: string;
  pdbId: string;
  uniprotId: string;
  coCrystalLigand: string;
  referenceDrug: string;
  referenceSmiles: string;
  pocketDescription: string;
}

export interface ParsedBackboneAtom {
  chain: string;
  resSeq: number;
  resName: string;
  x: number;
  y: number;
  z: number;
  bFactor: number;
  ss: 'helix' | 'sheet' | 'coil';
}

export interface ParsedLigandAtom {
  resName: string;
  atomName: string;
  element: string;
  x: number;
  y: number;
  z: number;
}

export interface ParsedProteinStructure {
  source: 'rcsb_pdb' | 'alphafold_db';
  identifier: string;
  title: string;
  chains: string[];
  residueCount: number;
  backbone: ParsedBackboneAtom[];
  ligandCode: string | null;
  ligandAtoms: ParsedLigandAtom[];
  pocketCenter: [number, number, number];
  pocketRadiusA: number;
  pocketResidues: string[];
  rawPdbLength: number;
}

export const ONCOLOGY_TARGET_CATALOG: OncologyTargetRef[] = [
  {
    id: 'egfr_erlotinib',
    name: 'EGFR Tyrosine Kinase Domain (WT / del19 ref)',
    gene: 'EGFR',
    mutationContext: 'NSCLC (PC-9 EGFR exon 19 del target)',
    pdbId: '1M17',
    uniprotId: 'P00533',
    coCrystalLigand: 'AQ4',
    referenceDrug: 'Erlotinib',
    referenceSmiles: 'COCCOc1cc2ncnc(Nc3cccc(C#C)c3)c2cc1OCCOC',
    pocketDescription: 'ATP-binding hinge cleft (Met769, Thr766 gatekeeper, Lys721 salt bridge)',
  },
  {
    id: 'egfr_t790m',
    name: 'EGFR T790M/L858R Gatekeeper Mutant',
    gene: 'EGFR',
    mutationContext: 'Osimertinib covalent Cys797 pocket',
    pdbId: '5EDP',
    uniprotId: 'P00533',
    coCrystalLigand: '5N3',
    referenceDrug: 'Osimertinib',
    referenceSmiles: 'COc1cc(N(C)CCN(C)C)c(NC(=O)C=C)cc1Nc2nccc(n2)c3cn(C)c4ccccc34',
    pocketDescription: 'Mutant Met790 gatekeeper + covalent Cys797 Michael-acceptor site',
  },
  {
    id: 'braf_v600e',
    name: 'BRAF V600E Serine/Threonine Kinase',
    gene: 'BRAF',
    mutationContext: 'Melanoma (SK-MEL-28 BRAF V600E)',
    pdbId: '3OG7',
    uniprotId: 'P15056',
    coCrystalLigand: '032',
    referenceDrug: 'Vemurafenib',
    referenceSmiles: 'CCCS(=O)(=O)Nc1ccc(F)c(C(=O)c2c[nH]c3ncc(-c4ccc(Cl)cc4)cc23)c1F',
    pocketDescription: 'DFG-in / alphaC-out sulfonamide selectivity pocket',
  },
  {
    id: 'bcr_abl1',
    name: 'ABL1 Kinase Domain (BCR-ABL1)',
    gene: 'ABL1',
    mutationContext: 'Chronic Myeloid Leukemia (K562)',
    pdbId: '1IEP',
    uniprotId: 'P00519',
    coCrystalLigand: 'STI',
    referenceDrug: 'Imatinib',
    referenceSmiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc4nccc(n4)c5cccnc5',
    pocketDescription: 'DFG-out inactive conformation allosteric back pocket (Thr315)',
  },
  {
    id: 'kras_g12c',
    name: 'KRAS G12C Switch-II Pocket',
    gene: 'KRAS',
    mutationContext: 'NSCLC / CRC KRAS G12C covalent pocket',
    pdbId: '6OIM',
    uniprotId: 'P01116',
    coCrystalLigand: 'MOV',
    referenceDrug: 'Sotorasib',
    referenceSmiles: 'C=CC(=O)N1CCN(c2nc(=O)n(-c3c(C)ccnc3C(C)C)c3nc(-c4c(O)cccc4F)c(F)cc23)[C@H](C)C1',
    pocketDescription: 'Cryptic Switch-II pocket adjacent to mutant Cys12',
  },
  {
    id: 'bcl2_bh3',
    name: 'BCL-2 Anti-Apoptotic BH3 Groove',
    gene: 'BCL2',
    mutationContext: 'BH3-mimetic apoptotic sensitization',
    pdbId: '4MAN',
    uniprotId: 'P10415',
    coCrystalLigand: '1XJ',
    referenceDrug: 'Venetoclax',
    referenceSmiles: 'CC1(C)CCC(c2ccc(Cl)cc2)=C(CN2CCN(c3ccc(C(=O)NS(=O)(=O)c4ccc(NCC5CCOCC5)c([N+](=O)[O-])c4)c(Oc4cnc5[nH]ccc5c4)c3)CC2)C1',
    pocketDescription: 'Hydrophobic P2/P4 BH3-binding groove',
  },
];

const WATER_OR_ION_RES = new Set([
  'HOH', 'WAT', 'DOD', 'NA', 'CL', 'MG', 'ZN', 'CA', 'K', 'SO4', 'PO4', 'GOL', 'EDO', 'DMS', 'ACT', 'PEG', 'MES',
]);

export function validatePdbId(raw: string): string {
  const clean = String(raw || '').trim().toUpperCase();
  if (!/^[0-9][A-Z0-9]{3}$/.test(clean)) {
    throw new Error('Invalid RCSB PDB ID. Must be 4 alphanumeric characters starting with a digit (e.g., 1M17, 3OG7).');
  }
  return clean;
}

export function validateUniProtId(raw: string): string {
  const clean = String(raw || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6,10}$/.test(clean)) {
    throw new Error('Invalid UniProt Accession (e.g., P00533 for EGFR, P15056 for BRAF).');
  }
  return clean;
}

export function parsePdbStructure(
  pdbText: string,
  meta: { source: 'rcsb_pdb' | 'alphafold_db'; identifier: string }
): ParsedProteinStructure {
  const lines = pdbText.split(/\r?\n/);
  let title = '';
  const helixRanges: Array<{ chain: string; start: number; end: number }> = [];
  const sheetRanges: Array<{ chain: string; start: number; end: number }> = [];
  const backbone: ParsedBackboneAtom[] = [];
  const ligandBuckets = new Map<string, ParsedLigandAtom[]>();
  const chainSet = new Set<string>();

  for (const line of lines) {
    if (line.startsWith('TITLE')) {
      title += (title ? ' ' : '') + line.slice(10).trim();
    } else if (line.startsWith('HELIX ')) {
      const chain = line.slice(19, 20).trim() || 'A';
      const start = parseInt(line.slice(21, 25).trim(), 10);
      const end = parseInt(line.slice(33, 37).trim(), 10);
      if (Number.isFinite(start) && Number.isFinite(end)) helixRanges.push({ chain, start, end });
    } else if (line.startsWith('SHEET ')) {
      const chain = line.slice(21, 22).trim() || 'A';
      const start = parseInt(line.slice(22, 26).trim(), 10);
      const end = parseInt(line.slice(33, 37).trim(), 10);
      if (Number.isFinite(start) && Number.isFinite(end)) sheetRanges.push({ chain, start, end });
    } else if (line.startsWith('ATOM  ')) {
      const atomName = line.slice(12, 16).trim();
      if (atomName !== 'CA') continue;
      const altLoc = line.slice(16, 17).trim();
      if (altLoc && altLoc !== 'A') continue;
      const resName = line.slice(17, 20).trim();
      const chain = line.slice(21, 22).trim() || 'A';
      const resSeq = parseInt(line.slice(22, 26).trim(), 10);
      const x = parseFloat(line.slice(30, 38));
      const y = parseFloat(line.slice(38, 46));
      const z = parseFloat(line.slice(46, 54));
      const bFactor = parseFloat(line.slice(60, 66)) || 0;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      chainSet.add(chain);
      backbone.push({
        chain,
        resSeq: Number.isFinite(resSeq) ? resSeq : backbone.length + 1,
        resName,
        x: Number(x.toFixed(3)),
        y: Number(y.toFixed(3)),
        z: Number(z.toFixed(3)),
        bFactor: Number(bFactor.toFixed(2)),
        ss: 'coil',
      });
    } else if (line.startsWith('HETATM')) {
      const resName = line.slice(17, 20).trim().toUpperCase();
      if (!resName || WATER_OR_ION_RES.has(resName)) continue;
      const atomName = line.slice(12, 16).trim();
      const element = (line.slice(76, 78).trim() || atomName.replace(/[0-9]/g, '').slice(0, 1)).toUpperCase();
      if (element === 'H') continue;
      const x = parseFloat(line.slice(30, 38));
      const y = parseFloat(line.slice(38, 46));
      const z = parseFloat(line.slice(46, 54));
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (!ligandBuckets.has(resName)) ligandBuckets.set(resName, []);
      ligandBuckets.get(resName)!.push({
        resName,
        atomName,
        element,
        x: Number(x.toFixed(3)),
        y: Number(y.toFixed(3)),
        z: Number(z.toFixed(3)),
      });
    }
  }

  if (backbone.length === 0) {
    throw new Error(`No C-alpha backbone ATOM records found in structure ${meta.identifier}.`);
  }

  // Assign secondary structure labels
  for (const atom of backbone) {
    if (helixRanges.some((r) => r.chain === atom.chain && atom.resSeq >= r.start && atom.resSeq <= r.end)) {
      atom.ss = 'helix';
    } else if (sheetRanges.some((r) => r.chain === atom.chain && atom.resSeq >= r.start && atom.resSeq <= r.end)) {
      atom.ss = 'sheet';
    }
  }

  // Pick largest drug-like organic HETATM cluster (7..120 heavy atoms) as co-crystallized ligand
  let ligandCode: string | null = null;
  let ligandAtoms: ParsedLigandAtom[] = [];
  for (const [code, atoms] of ligandBuckets.entries()) {
    if (atoms.length >= 7 && atoms.length > ligandAtoms.length && atoms.length <= 160) {
      ligandCode = code;
      ligandAtoms = atoms;
    }
  }

  // Compute pocket centroid & radius (centered on co-crystallized ligand or protein geometric center)
  let cx = 0;
  let cy = 0;
  let cz = 0;
  if (ligandAtoms.length > 0) {
    for (const a of ligandAtoms) {
      cx += a.x;
      cy += a.y;
      cz += a.z;
    }
    cx /= ligandAtoms.length;
    cy /= ligandAtoms.length;
    cz /= ligandAtoms.length;
  } else {
    for (const a of backbone) {
      cx += a.x;
      cy += a.y;
      cz += a.z;
    }
    cx /= backbone.length;
    cy /= backbone.length;
    cz /= backbone.length;
  }

  let maxLigDist = 6.5;
  for (const a of ligandAtoms) {
    const d = Math.hypot(a.x - cx, a.y - cy, a.z - cz);
    if (d + 2.5 > maxLigDist) maxLigDist = d + 2.5;
  }
  const pocketRadiusA = Number(Math.min(14, maxLigDist).toFixed(2));

  // Identify pocket lining residues within (pocketRadiusA + 2.2) Angstroms
  const pocketResidues = backbone
    .filter((a) => Math.hypot(a.x - cx, a.y - cy, a.z - cz) <= pocketRadiusA + 2.5)
    .slice(0, 18)
    .map((a) => `${a.resName}${a.resSeq}:${a.chain}`);

  return {
    source: meta.source,
    identifier: meta.identifier,
    title: title || `${meta.source === 'alphafold_db' ? 'AlphaFold Predicted Structure' : 'RCSB PDB'} ${meta.identifier}`,
    chains: Array.from(chainSet),
    residueCount: backbone.length,
    // Keep up to 900 C-alpha points cleanly (covers full kinase domains at 1:1)
    backbone: backbone.length > 900 ? backbone.filter((_, i) => i % Math.ceil(backbone.length / 900) === 0) : backbone,
    ligandCode,
    ligandAtoms,
    pocketCenter: [Number(cx.toFixed(3)), Number(cy.toFixed(3)), Number(cz.toFixed(3))],
    pocketRadiusA,
    pocketResidues,
    rawPdbLength: pdbText.length,
  };
}

const structureCache = new Map<string, { parsed: ParsedProteinStructure; rawPdb: string }>();

export async function fetchProteinStructure(params: {
  pdbId?: string;
  uniprotId?: string;
}): Promise<{ parsed: ParsedProteinStructure; rawPdb: string }> {
  let url = '';
  let source: 'rcsb_pdb' | 'alphafold_db' = 'rcsb_pdb';
  let identifier = '';

  if (params.pdbId) {
    identifier = validatePdbId(params.pdbId);
    url = `https://files.rcsb.org/download/${identifier}.pdb`;
    source = 'rcsb_pdb';
  } else if (params.uniprotId) {
    identifier = validateUniProtId(params.uniprotId);
    url = `https://alphafold.ebi.ac.uk/files/AF-${identifier}-F1-model_v4.pdb`;
    source = 'alphafold_db';
  } else {
    throw new Error('Either pdbId or uniprotId must be supplied.');
  }

  const cacheKey = `${source}:${identifier}`;
  const cached = structureCache.get(cacheKey);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  let resp;
  try {
    resp = await fetch(url, { signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    throw new Error(`Failed to fetch structure ${identifier} from ${source}: ${err instanceof Error ? err.message : 'network error'}`);
  }
  clearTimeout(timer);

  if (!resp.ok) {
    throw new Error(`Structure ${identifier} was not found at ${source} (HTTP ${resp.status}).`);
  }

  const rawPdb = await resp.text();
  const parsed = parsePdbStructure(rawPdb, { source, identifier });
  const entry = { parsed, rawPdb };
  if (structureCache.size > 24) {
    const firstKey = structureCache.keys().next().value;
    if (firstKey) structureCache.delete(firstKey);
  }
  structureCache.set(cacheKey, entry);
  return entry;
}

export function getVinaServerUrl(): string {
  return (process.env.VINA_DOCKING_URL || 'http://127.0.0.1:8003').trim().replace(/\/+$/, '');
}

export async function probeVinaServer(): Promise<{
  online: boolean;
  ready: boolean;
  vinaAvailable: boolean;
  rdkitAvailable: boolean;
  url: string;
  launchCommand: string;
}> {
  const url = getVinaServerUrl();
  const launchCommand = 'uvicorn scripts.vina_docking_server:app --host 127.0.0.1 --port 8003';
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 1600);
    const resp = await fetch(`${url}/vina/health`, { signal: controller.signal });
    clearTimeout(t);
    if (!resp.ok) {
      return { online: false, ready: false, vinaAvailable: false, rdkitAvailable: false, url, launchCommand };
    }
    const json = (await resp.json()) as {
      ready?: boolean;
      vina_available?: boolean;
      rdkit_available?: boolean;
    };
    return {
      online: true,
      ready: Boolean(json.ready),
      vinaAvailable: Boolean(json.vina_available),
      rdkitAvailable: Boolean(json.rdkit_available),
      url,
      launchCommand,
    };
  } catch {
    return { online: false, ready: false, vinaAvailable: false, rdkitAvailable: false, url, launchCommand };
  }
}

export interface DockingEvaluationResult {
  engineUsed: 'autodock_vina_local' | 'descriptor_pocket_screening';
  vinaExecuted: boolean;
  vinaNotice: string | null;
  bestAffinityKcalMol: number | null;
  vinaModes: Array<{ mode: number; affinityKcalMol: number; rmsdLb: number; rmsdUb: number }>;
  ligandDescriptors: DrugDescriptorResult;
  pocketComplementarity: {
    pocketVolumeApproxA3: number;
    estimatedLigandVolumeA3: number;
    stericFitRatio: number;
    stericVerdict: 'optimal_fit' | 'compact_fragment' | 'sterically_crowded';
    hBondCapacity: number;
    lipinskiPassed: boolean;
    veberPassed: boolean;
  };
}

/**
 * Evaluates a SMILES ligand against a parsed 3D protein binding pocket.
 * - Always runs deterministic Engine E physicochemical & steric pocket complementarity.
 * - When `runLocalVina` is true, invokes local AutoDock Vina sidecar (port 8003) for genuine
 *   binding affinity (kcal/mol). NEVER fabricates Vina kcal/mol scores if Vina is offline.
 */
export async function evaluateLigandDocking(params: {
  ligandName: string;
  ligandSmiles: string;
  structure: ParsedProteinStructure;
  rawPdb: string;
  runLocalVina?: boolean;
  exhaustiveness?: number;
}): Promise<DockingEvaluationResult> {
  const descriptors = analyzeDrugCompound({ name: params.ligandName, smiles: params.ligandSmiles });
  const r = Math.max(4.5, params.structure.pocketRadiusA);
  const pocketVol = (4 / 3) * Math.PI * r * r * r * 0.42; // effective solvent-accessible pocket fraction
  const ligVol = descriptors.heavyAtomCount * 15.8; // standard ~15.8 A^3 per heavy atom
  const ratio = ligVol / Math.max(1, pocketVol);
  const stericVerdict: DockingEvaluationResult['pocketComplementarity']['stericVerdict'] =
    ratio < 0.25 ? 'compact_fragment' : ratio <= 0.88 ? 'optimal_fit' : 'sterically_crowded';

  const pocketComplementarity = {
    pocketVolumeApproxA3: Number(pocketVol.toFixed(1)),
    estimatedLigandVolumeA3: Number(ligVol.toFixed(1)),
    stericFitRatio: Number(ratio.toFixed(3)),
    stericVerdict,
    hBondCapacity: descriptors.hbd + descriptors.hba,
    lipinskiPassed: descriptors.lipinski.passed,
    veberPassed: descriptors.veber.passed,
  };

  if (params.runLocalVina) {
    const vinaUrl = getVinaServerUrl();
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 30000);
      const resp = await fetch(`${vinaUrl}/vina/dock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receptor_pdb: params.rawPdb,
          ligand_smiles: params.ligandSmiles,
          center: params.structure.pocketCenter,
          box_size: [22, 22, 22],
          exhaustiveness: Math.max(1, Math.min(16, params.exhaustiveness ?? 8)),
          n_poses: 5,
        }),
        signal: controller.signal,
      });
      clearTimeout(t);
      if (resp.ok) {
        const json = (await resp.json()) as {
          bestAffinityKcalMol: number | null;
          modes: Array<{ mode: number; affinityKcalMol: number; rmsdLb: number; rmsdUb: number }>;
        };
        return {
          engineUsed: 'autodock_vina_local',
          vinaExecuted: true,
          vinaNotice: null,
          bestAffinityKcalMol: json.bestAffinityKcalMol,
          vinaModes: json.modes || [],
          ligandDescriptors: descriptors,
          pocketComplementarity,
        };
      }
      const errTxt = await resp.text().catch(() => '');
      return {
        engineUsed: 'descriptor_pocket_screening',
        vinaExecuted: false,
        vinaNotice: `Local AutoDock Vina returned HTTP ${resp.status}: ${errTxt.slice(0, 180)}. No synthetic delta-G was fabricated.`,
        bestAffinityKcalMol: null,
        vinaModes: [],
        ligandDescriptors: descriptors,
        pocketComplementarity,
      };
    } catch {
      return {
        engineUsed: 'descriptor_pocket_screening',
        vinaExecuted: false,
        vinaNotice: `Local AutoDock Vina sidecar is offline at ${vinaUrl}. Launch via: uvicorn scripts.vina_docking_server:app --host 127.0.0.1 --port 8003. Returned deterministic Level 4 steric & Lipinski pocket screening only (no fabricated kcal/mol).`,
        bestAffinityKcalMol: null,
        vinaModes: [],
        ligandDescriptors: descriptors,
        pocketComplementarity,
      };
    }
  }

  return {
    engineUsed: 'descriptor_pocket_screening',
    vinaExecuted: false,
    vinaNotice: null,
    bestAffinityKcalMol: null,
    vinaModes: [],
    ligandDescriptors: descriptors,
    pocketComplementarity,
  };
}
