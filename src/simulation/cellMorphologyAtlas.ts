// PROJECT C.U.R.E. — A–Z CELLULAR MORPHOLOGY & ULTRASTRUCTURAL ATLAS
// Peer-reviewed morphological, cytological, and ultrastructural specifications
// for every cancer cell line supported in C.U.R.E. plus Normal Stromal Fibroblasts.
//
// Used by ThreeBioViewport to sculpt anatomically faithful 3D cell membranes,
// nuclear contours (N:C ratios), nucleolar hypertrophy, surface-anchored receptors,
// and lineage-specific hallmark organelles.

import * as THREE from 'three';

export type CellLineKey =
  | 'PC-9'
  | 'A549'
  | 'U87-MG'
  | 'MDA-MB-231'
  | 'SK-MEL-28'
  | 'HCT116'
  | 'K562'
  | 'HEALTHY_STROMA';

export type MembraneSculptClass =
  | 'polygonal_epithelial'
  | 'cuboidal_alveolar'
  | 'stellate_glial'
  | 'fusiform_mesenchymal'
  | 'dendritic_melanoma'
  | 'columnar_intestinal'
  | 'spherical_hematologic'
  | 'smooth_fibroblast';

export type NucleusContourClass =
  | 'pleomorphic_lobulated'
  | 'ovoid_epithelial'
  | 'elongated_spindle'
  | 'reniform_indented'
  | 'smooth_ovoid';

export type HallmarkOrganelleType =
  | 'egfr_microvilli_tufts'
  | 'surfactant_lamellar_bodies'
  | 'astrocytic_processes'
  | 'invadopodia_filopodia'
  | 'melanosomes_dendrites'
  | 'mucin_vacuoles_brush_border'
  | 'leukemia_blast_granules'
  | 'stromal_collagen_fibers';

export interface CellMorphologyProfile {
  key: CellLineKey;
  displayName: string;
  tissueOrigin: string;
  growthMode: 'adherent_epithelial' | 'adherent_mesenchymal' | 'adherent_glial' | 'suspension_blast' | 'stromal_adherent';
  morphologyClass: MembraneSculptClass;
  morphologyLabel: string;
  typicalDiameterUm: string;
  ncRatio: number; // Real cytological nuclear-to-cytoplasmic diameter ratio (0.28–0.68)
  nucleusContour: NucleusContourClass;
  nucleusOffsetY: number; // Basal shift for polarized columnar epithelia (e.g., HCT116)
  nucleolusScale: number; // 1.0 baseline; 1.55+ for melanoma macronucleolus
  aspectScale: [number, number, number]; // Anisotropic [x, y, z] membrane proportions
  membraneRoughness: number;
  membraneTintHex: number;
  hallmarkType: HallmarkOrganelleType;
  hallmarkLabel: string;
  hallmarkAccentHex: number;
  receptorSignature: string;
  ultrastructureSummary: string;
  referenceNote: string;
}

export const CELL_MORPHOLOGY_ATLAS: Record<CellLineKey, CellMorphologyProfile> = {
  'PC-9': {
    key: 'PC-9',
    displayName: 'PC-9 (NSCLC · EGFR del19)',
    tissueOrigin: 'Lung Adenocarcinoma (Epithelial)',
    growthMode: 'adherent_epithelial',
    morphologyClass: 'polygonal_epithelial',
    morphologyLabel: 'Polygonal Epithelial Sheet with Apical Microvilli',
    typicalDiameterUm: '16–22 µm',
    ncRatio: 0.5,
    nucleusContour: 'pleomorphic_lobulated',
    nucleusOffsetY: 0.0,
    nucleolusScale: 1.25,
    aspectScale: [1.08, 0.86, 1.04],
    membraneRoughness: 0.34,
    membraneTintHex: 0xf97316,
    hallmarkType: 'egfr_microvilli_tufts',
    hallmarkLabel: 'Dense Apical Microvilli & Clustered EGFR/ErbB1 Dimers',
    hallmarkAccentHex: 0xfb923c,
    receptorSignature: 'EGFR (delE746-A750), MET, EpCAM',
    ultrastructureSummary:
      'Polygonal adenocarcinoma body with dense apical microvillar folds, prominent centrally placed pleomorphic nucleus (N:C ~0.50), and high-density EGFR transmembrane stalks.',
    referenceNote: 'ECACC 90071810 / ATCC NSCLC adenocarcinoma ultrastructure',
  },
  A549: {
    key: 'A549',
    displayName: 'A549 (NSCLC · KRAS G12S)',
    tissueOrigin: 'Type-II Alveolar Pneumocyte Adenocarcinoma',
    growthMode: 'adherent_epithelial',
    morphologyClass: 'cuboidal_alveolar',
    morphologyLabel: 'Squamous-Cuboidal Cobblestone Epithelium',
    typicalDiameterUm: '15–20 µm',
    ncRatio: 0.44,
    nucleusContour: 'ovoid_epithelial',
    nucleusOffsetY: -0.02,
    nucleolusScale: 1.12,
    aspectScale: [1.14, 0.78, 1.12],
    membraneRoughness: 0.3,
    membraneTintHex: 0xf59e0b,
    hallmarkType: 'surfactant_lamellar_bodies',
    hallmarkLabel: 'Osmiophilic Multilamellar Surfactant Bodies (Type-II Pneumocyte)',
    hallmarkAccentHex: 0xfde047,
    receptorSignature: 'KRAS G12S downstream, EGFR WT, Integrin α3β1',
    ultrastructureSummary:
      'Flattened cuboidal cobblestone Type-II alveolar pneumocyte containing concentric multilamellar surfactant-secreting phospholipid bodies and moderate ovoid nucleus (N:C ~0.44).',
    referenceNote: 'ATCC CCL-185 / Lieber et al. Int J Cancer 1976 (PMID:175022)',
  },
  'U87-MG': {
    key: 'U87-MG',
    displayName: 'U87-MG (Glioblastoma)',
    tissueOrigin: 'Astrocytic Glioblastoma Multiforme (PTEN-null)',
    growthMode: 'adherent_glial',
    morphologyClass: 'stellate_glial',
    morphologyLabel: 'Stellate Multipolar Glial Soma with Branching Processes',
    typicalDiameterUm: '22–38 µm (incl. processes)',
    ncRatio: 0.54,
    nucleusContour: 'pleomorphic_lobulated',
    nucleusOffsetY: 0.0,
    nucleolusScale: 1.3,
    aspectScale: [1.16, 0.88, 1.12],
    membraneRoughness: 0.4,
    membraneTintHex: 0xea580c,
    hallmarkType: 'astrocytic_processes',
    hallmarkLabel: 'Tapering GFAP+ Astrocytic Processes & Invasive Filopodia',
    hallmarkAccentHex: 0xfdba74,
    receptorSignature: 'PDGFRα, Integrin αvβ3, CD44, PTEN-null PI3K',
    ultrastructureSummary:
      'Multipolar stellate glioblastoma soma extending long branching glial/astrocytic processes into the collagen stroma, housing an irregular hyperchromatic lobulated nucleus (N:C ~0.54).',
    referenceNote: 'ATCC HTB-14 / Ponten & Macintyre 1968',
  },
  'MDA-MB-231': {
    key: 'MDA-MB-231',
    displayName: 'MDA-MB-231 (TNBC)',
    tissueOrigin: 'Triple-Negative Basal-Like / Mesenchymal Breast Carcinoma',
    growthMode: 'adherent_mesenchymal',
    morphologyClass: 'fusiform_mesenchymal',
    morphologyLabel: 'Elongated Fusiform Spindle (EMT / Mesenchymal)',
    typicalDiameterUm: '24–42 µm length × 9–13 µm width',
    ncRatio: 0.46,
    nucleusContour: 'elongated_spindle',
    nucleusOffsetY: 0.0,
    nucleolusScale: 1.2,
    aspectScale: [1.68, 0.62, 0.76],
    membraneRoughness: 0.36,
    membraneTintHex: 0xf97316,
    hallmarkType: 'invadopodia_filopodia',
    hallmarkLabel: 'Ventral ECM-Degrading Invadopodia & Longitudinal F-Actin Bundles',
    hallmarkAccentHex: 0xfb7185,
    receptorSignature: 'CD44high/CD24low, Vimentin+, EGFR+, ER-/PR-/HER2-',
    ultrastructureSummary:
      'Highly elongated spindle-shaped EMT breast carcinoma cell with tapered bipolar tips, prominent ventral MMP-rich invadopodia, aligned actin stress fibers, and elongated ovoid nucleus.',
    referenceNote: 'ATCC HTB-26 / Cailleau et al. JNCI 1974',
  },
  'SK-MEL-28': {
    key: 'SK-MEL-28',
    displayName: 'SK-MEL-28 (Melanoma · BRAF V600E)',
    tissueOrigin: 'Cutaneous Malignant Melanoma (Neural Crest)',
    growthMode: 'adherent_glial',
    morphologyClass: 'dendritic_melanoma',
    morphologyLabel: 'Polygonal-Dendritic Melanoma with Melanosome Granules',
    typicalDiameterUm: '20–32 µm',
    ncRatio: 0.52,
    nucleusContour: 'pleomorphic_lobulated',
    nucleusOffsetY: 0.0,
    nucleolusScale: 1.58,
    aspectScale: [1.22, 0.82, 1.08],
    membraneRoughness: 0.38,
    membraneTintHex: 0xd97706,
    hallmarkType: 'melanosomes_dendrites',
    hallmarkLabel: 'Stage III–IV Melanosome Pigment Granules & Hypertrophic Macronucleolus',
    hallmarkAccentHex: 0x3b2314,
    receptorSignature: 'BRAF V600E, MITF, GPNMB, PMEL/gp100, MC1R',
    ultrastructureSummary:
      'Polygonal-to-dendritic melanoma cell with arborizing cytoplasmic extensions, electron-dense Stage III–IV melanin melanosomes, and a markedly enlarged macronucleolus.',
    referenceNote: 'ATCC HTB-72 / Carey et al. PNAS 1976',
  },
  HCT116: {
    key: 'HCT116',
    displayName: 'HCT116 (Colorectal · KRAS G13D)',
    tissueOrigin: 'Colorectal Adenocarcinoma (MSI-H, TP53 WT)',
    growthMode: 'adherent_epithelial',
    morphologyClass: 'columnar_intestinal',
    morphologyLabel: 'Polarized Columnar Intestinal Epithelium with Brush Border',
    typicalDiameterUm: '14–19 µm',
    ncRatio: 0.48,
    nucleusContour: 'ovoid_epithelial',
    nucleusOffsetY: -0.14,
    nucleolusScale: 1.18,
    aspectScale: [0.88, 1.28, 0.88],
    membraneRoughness: 0.32,
    membraneTintHex: 0xea580c,
    hallmarkType: 'mucin_vacuoles_brush_border',
    hallmarkLabel: 'Apical Microvillar Brush Border & Cytoplasmic Mucin Vacuoles',
    hallmarkAccentHex: 0xfef08a,
    receptorSignature: 'EpCAM, CEA (CEACAM5), E-cadherin, KRAS G13D',
    ultrastructureSummary:
      'Tall apico-basally polarized colorectal carcinoma cell featuring an apical brush-border microvilli crown, translucent supranuclear mucin droplets, and basally displaced ovoid nucleus.',
    referenceNote: 'ATCC CCL-247 / Brattain et al. Cancer Res 1981',
  },
  K562: {
    key: 'K562',
    displayName: 'K562 (CML · BCR-ABL1)',
    tissueOrigin: 'Chronic Myeloid Leukemia Erythroleukemia Blast',
    growthMode: 'suspension_blast',
    morphologyClass: 'spherical_hematologic',
    morphologyLabel: 'Non-Adherent Spherical Lymphoblast / Myeloblast (High N:C)',
    typicalDiameterUm: '12–16 µm',
    ncRatio: 0.66,
    nucleusContour: 'reniform_indented',
    nucleusOffsetY: 0.02,
    nucleolusScale: 1.32,
    aspectScale: [0.98, 0.98, 0.98],
    membraneRoughness: 0.24,
    membraneTintHex: 0xfb923c,
    hallmarkType: 'leukemia_blast_granules',
    hallmarkLabel: 'Reniform Indented Blast Nucleus (0.66 N:C) & Scant Rim Cytoplasm',
    hallmarkAccentHex: 0xf43f5e,
    receptorSignature: 'BCR-ABL1 (p210), CD71 (TfR1), Glycophorin A (CD235a)',
    ultrastructureSummary:
      'Smooth, non-adherent spherical suspension leukemia blast with minimal pseudopodia, exceptionally high N:C ratio (~0.66), eccentric kidney-shaped reniform nucleus, and narrow cytoplasmic rim.',
    referenceNote: 'ATCC CCL-243 / Lozzio & Lozzio Blood 1975',
  },
  HEALTHY_STROMA: {
    key: 'HEALTHY_STROMA',
    displayName: 'Normal Stromal Fibroblast',
    tissueOrigin: 'Healthy Peritumoral Connective Tissue Stroma',
    growthMode: 'stromal_adherent',
    morphologyClass: 'smooth_fibroblast',
    morphologyLabel: 'Smooth Bipolar Stromal Fibroblast (Low N:C)',
    typicalDiameterUm: '18–26 µm',
    ncRatio: 0.3,
    nucleusContour: 'smooth_ovoid',
    nucleusOffsetY: 0.0,
    nucleolusScale: 0.78,
    aspectScale: [1.44, 0.66, 0.84],
    membraneRoughness: 0.24,
    membraneTintHex: 0x14b8a6,
    hallmarkType: 'stromal_collagen_fibers',
    hallmarkLabel: 'Smooth Euchromatic Ovoid Nucleus & Polarized Stromal Actin',
    hallmarkAccentHex: 0x5eead4,
    receptorSignature: 'PDGFRβ, Vimentin, Fibronectin Integrins',
    ultrastructureSummary:
      'Physiologically smooth, low-pleomorphism stromal fibroblast with regular bipolar contour, low N:C ratio (~0.30), intact nuclear lamina, and small quiescent nucleolus.',
    referenceNote: 'Standard physiological fibroblast histology',
  },
};

export const CANCER_CELL_LINE_KEYS: CellLineKey[] = [
  'PC-9',
  'A549',
  'U87-MG',
  'MDA-MB-231',
  'SK-MEL-28',
  'HCT116',
  'K562',
];

export function resolveCellMorphologyKey(cellLineInput?: string | null): CellLineKey {
  const s = String(cellLineInput || '').toUpperCase();
  if (s.includes('A549')) return 'A549';
  if (s.includes('U87')) return 'U87-MG';
  if (s.includes('MDA-MB-231') || s.includes('MDA')) return 'MDA-MB-231';
  if (s.includes('SK-MEL') || s.includes('MELANOMA')) return 'SK-MEL-28';
  if (s.includes('HCT116') || s.includes('HCT')) return 'HCT116';
  if (s.includes('K562') || s.includes('LEUKEMIA')) return 'K562';
  if (s.includes('HEALTHY') || s.includes('STROMA') || s.includes('FIBROBLAST')) return 'HEALTHY_STROMA';
  return 'PC-9';
}

export function getCellMorphologyProfile(cellLineInput?: string | null): CellMorphologyProfile {
  return CELL_MORPHOLOGY_ATLAS[resolveCellMorphologyKey(cellLineInput)];
}

/**
 * Sculpts anatomically faithful plasma membrane BufferGeometry for each stated cell line,
 * computing clean vertex normals and tangent vectors for 10,000x PBR normal-map relief.
 */
export function buildLineageMembraneGeo(
  sculptClass: MembraneSculptClass | 'apoptotic',
  detailSegments = 44
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, detailSegments, Math.round(detailSegments * 0.75));
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    let nx = x;
    let ny = y;
    let nz = z;

    if (sculptClass === 'apoptotic') {
      // Zeiosis apoptotic membrane blebbing (deep lobulated herniations)
      const blebA = Math.max(0, Math.sin(x * 4.6 + y * 3.9) * Math.cos(z * 4.3));
      const blebB = Math.max(0, Math.cos(x * 6.2 - z * 5.1) * Math.sin(y * 5.5));
      const disp = 0.82 + blebA * 0.36 + blebB * 0.24;
      nx = x * disp;
      ny = y * disp;
      nz = z * disp;
    } else if (sculptClass === 'smooth_fibroblast') {
      // Healthy stromal fibroblast: smooth bipolar spindle tapering at ±X ends
      const taper = 1.0 - 0.28 * Math.pow(Math.abs(x), 1.8);
      const subtleWave = 1.0 + Math.sin(x * 3.0 + y * 2.5) * 0.018;
      nx = x * subtleWave;
      ny = y * taper * subtleWave;
      nz = z * taper * subtleWave;
    } else if (sculptClass === 'polygonal_epithelial') {
      // PC-9 NSCLC: faceted polygonal body + dense apical (y > 0) microvilli ridges
      const facet = 1.0 + (Math.cos(x * 4.2) * Math.cos(z * 4.2)) * 0.065;
      const apicalFactor = Math.max(0, y + 0.15);
      const microvilli = Math.sin(x * 16 + z * 14) * Math.cos(z * 15 - x * 12) * 0.055 * apicalFactor;
      const disp = facet + microvilli;
      nx = x * disp;
      ny = y * disp;
      nz = z * disp;
    } else if (sculptClass === 'cuboidal_alveolar') {
      // A549 Type-II pneumocyte: flattened cobblestone cuboidal cushion with subtle lipid domes
      const dome = 1.0 + Math.sin(x * 7.5 + z * 6.5) * 0.04;
      const squash = 1.0 - 0.08 * Math.pow(Math.abs(y), 2.0);
      nx = x * dome;
      ny = y * squash * dome;
      nz = z * dome;
    } else if (sculptClass === 'stellate_glial') {
      // U87-MG Glioblastoma: star-like angular soma with broad bases for glial processes
      const starA = Math.pow(Math.max(0, Math.sin(x * 3.4 + z * 2.1) * Math.cos(y * 2.6 - z * 3.1)), 2.0);
      const starB = Math.pow(Math.max(0, Math.cos(x * 2.8 - y * 3.3) * Math.sin(z * 3.5)), 2.0);
      const disp = 0.92 + starA * 0.34 + starB * 0.28;
      nx = x * disp;
      ny = y * disp;
      nz = z * disp;
    } else if (sculptClass === 'fusiform_mesenchymal') {
      // MDA-MB-231 TNBC: sharply tapered elongated spindle + ruffled leading edge at +X
      const taper = Math.max(0.32, 1.0 - 0.56 * Math.pow(Math.abs(x), 1.6));
      const leadingRuffle = x > 0.35 ? Math.sin(y * 12 + z * 10) * 0.07 * (x - 0.35) : 0;
      const disp = 1.0 + leadingRuffle;
      nx = x * disp;
      ny = y * taper * disp;
      nz = z * taper * disp;
    } else if (sculptClass === 'dendritic_melanoma') {
      // SK-MEL-28 Melanoma: polygonal-dendritic ridges with irregular pleomorphic contours
      const ridge = Math.pow(Math.abs(Math.sin(x * 3.8 + z * 2.9) * Math.cos(z * 3.4 - y * 2.7)), 1.4) * 0.22;
      const micro = Math.sin(x * 11 - z * 9) * 0.035;
      const disp = 0.95 + ridge + micro;
      nx = x * disp;
      ny = y * disp;
      nz = z * disp;
    } else if (sculptClass === 'columnar_intestinal') {
      // HCT116 Colorectal: tall polarized barrel/column with flat basal pole and tufted apical cap
      const barrel = 1.0 + (1.0 - Math.abs(y) * 0.6) * 0.08;
      const brushBorder = y > 0.55 ? Math.abs(Math.sin(x * 18) * Math.cos(z * 18)) * 0.095 * (y - 0.55) : 0;
      const basalFlatten = y < -0.5 ? 0.88 : 1.0;
      nx = x * barrel;
      ny = y * basalFlatten + brushBorder;
      nz = z * barrel;
    } else {
      // K562 Leukemia blast: smooth, near-perfect spherical suspension cell with tiny micro-ruffles
      const microBleb = Math.sin(x * 13 + y * 11) * Math.cos(z * 12) * 0.018;
      const disp = 1.0 + microBleb;
      nx = x * disp;
      ny = y * disp;
      nz = z * disp;
    }

    pos.setXYZ(i, nx, ny, nz);
  }

  geo.computeVertexNormals();
  if (geo.attributes.uv && geo.index) {
    geo.computeTangents();
  }
  return geo;
}

/**
 * Sculpts lineage-accurate nuclear envelopes (base radius 1.0, scaled by profile.ncRatio):
 * - smooth_ovoid: regular physiological euchromatic fibroblast nucleus
 * - ovoid_epithelial: plump slightly indented epithelial nucleus
 * - pleomorphic_lobulated: malignant notched/lobulated nuclear membrane
 * - elongated_spindle: cigar-shaped mesenchymal spindle nucleus
 * - reniform_indented: classic kidney-bean indented blast nucleus (K562)
 */
export function buildLineageNucleusGeo(contour: NucleusContourClass): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 24, 18);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    let nx = x;
    let ny = y;
    let nz = z;

    if (contour === 'smooth_ovoid') {
      nx = x * 1.18;
      ny = y * 0.86;
      nz = z * 0.92;
    } else if (contour === 'ovoid_epithelial') {
      const ripple = 1.0 + Math.sin(x * 4.0 + y * 3.5) * 0.04;
      nx = x * 1.04 * ripple;
      ny = y * 0.96 * ripple;
      nz = z * 1.02 * ripple;
    } else if (contour === 'pleomorphic_lobulated') {
      // Malignant nuclear atypia: clefts & lobulations
      const lobule = 1.0 + Math.sin(x * 3.6 + z * 2.8) * 0.11 + Math.cos(y * 4.2 - x * 2.5) * 0.08;
      const notch = x > 0.25 && Math.abs(y) < 0.35 ? -0.14 * (x - 0.25) : 0;
      const disp = lobule + notch;
      nx = x * disp;
      ny = y * disp;
      nz = z * disp;
    } else if (contour === 'elongated_spindle') {
      nx = x * 1.46;
      ny = y * 0.72;
      nz = z * 0.78;
    } else if (contour === 'reniform_indented') {
      // K562 kidney-shaped / reniform leukemia blast nucleus with prominent hilar cleft
      const cleft = Math.exp(-((x - 0.65) * (x - 0.65) * 6 + y * y * 5)) * 0.44;
      const disp = 1.0 - cleft + Math.sin(y * 3.2) * 0.05;
      nx = x * disp;
      ny = y * 1.08 * disp;
      nz = z * 0.96 * disp;
    }

    pos.setXYZ(i, nx, ny, nz);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Computes an accurate surface-anchored receptor position on an anisotropic cell body
 * so transmembrane stalks sit flush on spindle, columnar, stellate, and spherical cells alike.
 */
export function computeSurfaceAnchorPoint(
  dir: THREE.Vector3,
  aspectScale: [number, number, number],
  surfaceInset = 0.96
): THREE.Vector3 {
  return new THREE.Vector3(
    dir.x * aspectScale[0] * surfaceInset,
    dir.y * aspectScale[1] * surfaceInset,
    dir.z * aspectScale[2] * surfaceInset
  );
}

/**
 * Shared reusable BufferGeometries for lineage-specific hallmark organelles,
 * disposed once when ThreeBioViewport unmounts.
 */
export interface SharedHallmarkGeometries {
  processConeGeo: THREE.BufferGeometry;
  branchTipGeo: THREE.BufferGeometry;
  granuleGeo: THREE.BufferGeometry;
  lamellarRingGeo: THREE.BufferGeometry;
  vacuoleGeo: THREE.BufferGeometry;
  microvillusGeo: THREE.BufferGeometry;
}

export function createSharedHallmarkGeometries(): SharedHallmarkGeometries {
  return {
    processConeGeo: new THREE.CylinderGeometry(0.022, 0.095, 0.95, 8),
    branchTipGeo: new THREE.CylinderGeometry(0.01, 0.032, 0.48, 6),
    granuleGeo: new THREE.SphereGeometry(0.052, 10, 8),
    lamellarRingGeo: new THREE.TorusGeometry(0.068, 0.014, 6, 14),
    vacuoleGeo: new THREE.SphereGeometry(0.095, 12, 10),
    microvillusGeo: new THREE.CapsuleGeometry(0.018, 0.14, 4, 6),
  };
}

export function disposeSharedHallmarkGeometries(g: SharedHallmarkGeometries): void {
  g.processConeGeo.dispose();
  g.branchTipGeo.dispose();
  g.granuleGeo.dispose();
  g.lamellarRingGeo.dispose();
  g.vacuoleGeo.dispose();
  g.microvillusGeo.dispose();
}

/**
 * Populates a cell's `hallmarkGroup` with anatomically specific ultrastructural features
 * matching the stated cell line (rebuilt only when the user switches cell line).
 */
export function populateCellHallmarkOrganelles(params: {
  group: THREE.Group;
  profile: CellMorphologyProfile;
  geos: SharedHallmarkGeometries;
  primaryMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  phaseOffset: number;
}): void {
  const { group, profile, geos, primaryMat, accentMat, phaseOffset } = params;
  // Remove previous child meshes cleanly (materials & geometries are shared and disposed externally)
  while (group.children.length > 0) {
    group.remove(group.children[0]);
  }

  const [ax, ay, az] = profile.aspectScale;
  const up = new THREE.Vector3(0, 1, 0);

  if (profile.hallmarkType === 'astrocytic_processes') {
    // U87-MG: 6 tapering multipolar astrocytic glial processes with bifurcating tips
    const dirs = [
      new THREE.Vector3(1, 0.25, 0.35),
      new THREE.Vector3(-0.95, 0.4, -0.25),
      new THREE.Vector3(0.3, 0.85, -0.55),
      new THREE.Vector3(-0.4, -0.75, 0.6),
      new THREE.Vector3(0.45, -0.35, -0.88),
      new THREE.Vector3(-0.55, 0.15, 0.85),
    ];
    dirs.forEach((d, idx) => {
      const dir = d.clone().normalize();
      const proc = new THREE.Mesh(geos.processConeGeo, primaryMat);
      proc.position.set(dir.x * ax * 1.24, dir.y * ay * 1.24, dir.z * az * 1.24);
      proc.quaternion.setFromUnitVectors(up, dir);
      proc.scale.set(1, 0.92 + (idx % 3) * 0.2, 1);
      group.add(proc);

      const branchDir = dir.clone().add(new THREE.Vector3(0.35, 0.25, -0.3)).normalize();
      const branch = new THREE.Mesh(geos.branchTipGeo, accentMat);
      branch.position.set(dir.x * ax * 1.68, dir.y * ay * 1.68, dir.z * az * 1.68);
      branch.quaternion.setFromUnitVectors(up, branchDir);
      group.add(branch);
    });
  } else if (profile.hallmarkType === 'invadopodia_filopodia') {
    // MDA-MB-231: Bipolar tapered mesenchymal tails + ventral ECM-degrading invadopodia
    for (const sign of [-1, 1]) {
      const tipDir = new THREE.Vector3(sign, 0.04 * sign, 0).normalize();
      const tail = new THREE.Mesh(geos.processConeGeo, primaryMat);
      tail.position.set(sign * ax * 1.12, 0, 0);
      tail.quaternion.setFromUnitVectors(up, tipDir);
      tail.scale.set(0.85, 0.95, 0.85);
      group.add(tail);
    }
    // 5 ventral invadopodia probing downward into collagen stroma
    for (let v = 0; v < 5; v++) {
      const xOff = -0.65 + (v / 4) * 1.3;
      const zOff = Math.sin(v * 2.1 + phaseOffset) * 0.25;
      const inv = new THREE.Mesh(geos.branchTipGeo, accentMat);
      inv.position.set(xOff * ax * 0.6, -ay * 1.06, zOff * az);
      inv.rotation.set(Math.PI, 0, Math.sin(v) * 0.2);
      inv.scale.set(0.95, 0.72, 0.95);
      group.add(inv);
    }
  } else if (profile.hallmarkType === 'melanosomes_dendrites') {
    // SK-MEL-28: 4 dendritic arborizations + 10 dark Stage III–IV melanin melanosome granules
    const dendDirs = [
      new THREE.Vector3(1, 0.15, 0.4),
      new THREE.Vector3(-0.9, 0.3, 0.45),
      new THREE.Vector3(0.25, -0.25, -0.95),
      new THREE.Vector3(-0.35, 0.6, -0.7),
    ];
    dendDirs.forEach((d) => {
      const dir = d.clone().normalize();
      const arm = new THREE.Mesh(geos.processConeGeo, primaryMat);
      arm.position.set(dir.x * ax * 1.18, dir.y * ay * 1.18, dir.z * az * 1.18);
      arm.quaternion.setFromUnitVectors(up, dir);
      arm.scale.set(0.85, 0.86, 0.85);
      group.add(arm);
    });
    for (let m = 0; m < 10; m++) {
      const ang = (m / 10) * Math.PI * 2 + phaseOffset;
      const r = 0.56 + (m % 3) * 0.11;
      const mel = new THREE.Mesh(geos.granuleGeo, accentMat);
      mel.position.set(
        Math.cos(ang) * r * ax,
        Math.sin(ang * 1.9) * 0.36 * ay,
        Math.sin(ang) * r * az
      );
      mel.scale.set(1.15, 0.75, 0.75);
      mel.rotation.set(ang, m * 0.6, 0.3);
      group.add(mel);
    }
  } else if (profile.hallmarkType === 'surfactant_lamellar_bodies') {
    // A549 Type-II pneumocyte: 5 concentric multilamellar surfactant bodies in cytoplasm
    for (let b = 0; b < 5; b++) {
      const ang = (b / 5) * Math.PI * 2 + phaseOffset;
      const bodyGrp = new THREE.Group();
      bodyGrp.position.set(
        Math.cos(ang) * 0.62 * ax,
        Math.sin(ang * 1.5) * 0.26 * ay,
        Math.sin(ang) * 0.62 * az
      );
      const core = new THREE.Mesh(geos.granuleGeo, accentMat);
      core.scale.setScalar(1.2);
      const ring1 = new THREE.Mesh(geos.lamellarRingGeo, primaryMat);
      const ring2 = new THREE.Mesh(geos.lamellarRingGeo, accentMat);
      ring2.rotation.x = Math.PI / 2;
      ring2.scale.setScalar(1.25);
      bodyGrp.add(core, ring1, ring2);
      group.add(bodyGrp);
    }
  } else if (profile.hallmarkType === 'mucin_vacuoles_brush_border') {
    // HCT116 Colorectal: Apical brush-border microvilli crown (+Y pole) + supranuclear mucin droplets
    for (let mv = 0; mv < 9; mv++) {
      const ang = (mv / 9) * Math.PI * 2;
      const rad = mv === 0 ? 0.04 : 0.34;
      const villus = new THREE.Mesh(geos.microvillusGeo, primaryMat);
      villus.position.set(Math.cos(ang) * rad * ax, ay * 1.05, Math.sin(ang) * rad * az);
      group.add(villus);
    }
    for (let v = 0; v < 4; v++) {
      const ang = (v / 4) * Math.PI * 2 + phaseOffset;
      const vac = new THREE.Mesh(geos.vacuoleGeo, accentMat);
      vac.position.set(Math.cos(ang) * 0.32 * ax, ay * 0.42 + (v % 2) * 0.12, Math.sin(ang) * 0.32 * az);
      group.add(vac);
    }
  } else if (profile.hallmarkType === 'egfr_microvilli_tufts') {
    // PC-9 NSCLC: Dense apical epithelial microvilli ridges
    for (let mv = 0; mv < 8; mv++) {
      const ang = (mv / 8) * Math.PI * 2 + phaseOffset;
      const dir = new THREE.Vector3(Math.cos(ang) * 0.65, 0.76, Math.sin(ang) * 0.65).normalize();
      const tuft = new THREE.Mesh(geos.microvillusGeo, accentMat);
      tuft.position.set(dir.x * ax * 1.01, dir.y * ay * 1.01, dir.z * az * 1.01);
      tuft.quaternion.setFromUnitVectors(up, dir);
      group.add(tuft);
    }
  } else if (profile.hallmarkType === 'leukemia_blast_granules') {
    // K562 Suspension Blast: Scant peripheral cytoplasmic granules hugging the high-N:C rim
    for (let g = 0; g < 6; g++) {
      const ang = (g / 6) * Math.PI * 2 + phaseOffset;
      const gr = new THREE.Mesh(geos.granuleGeo, accentMat);
      gr.position.set(Math.cos(ang) * 0.78, Math.sin(ang * 1.3) * 0.32, Math.sin(ang) * 0.78);
      gr.scale.setScalar(0.62);
      group.add(gr);
    }
  } else {
    // Healthy Stromal Fibroblast: Tapered smooth stromal focal adhesion tips at ±X
    for (const sign of [-1, 1]) {
      const tipDir = new THREE.Vector3(sign, 0, 0);
      const tip = new THREE.Mesh(geos.branchTipGeo, primaryMat);
      tip.position.set(sign * ax * 1.02, 0, 0);
      tip.quaternion.setFromUnitVectors(up, tipDir);
      tip.scale.set(1.2, 0.75, 1.2);
      group.add(tip);
    }
  }
}
