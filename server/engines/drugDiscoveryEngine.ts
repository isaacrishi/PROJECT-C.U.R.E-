// ENGINE E: DRUG DISCOVERY RESEARCH ENGINE — PROJECT C.U.R.E.
// Deterministic SMILES parser, molecular graph & 2D coordinate layout generator,
// physicochemical descriptor calculator (MW, formula, LogP, TPSA, HBD/HBA, Lipinski Ro5, Veber).
// Strictly LEVEL 4 computational predictions — never claims drug efficacy or clinical safety.

export interface MolAtom {
  id: number;
  element: string;
  aromatic: boolean;
  implicitH: number;
  formalCharge: number;
  x: number;
  y: number;
}

export interface MolBond {
  from: number;
  to: number;
  order: 1 | 2 | 3 | 1.5;
  inRing: boolean;
}

export interface DrugDescriptorResult {
  engine: 'ENGINE_E_DRUG_DISCOVERY';
  modelVersion: 'chemoinformatics-v2.0';
  evidenceLevel: 'LEVEL_4';
  disclaimer: string;
  name: string;
  smiles: string;
  molecularFormula: string;
  molecularWeight: number;
  heavyAtomCount: number;
  atomCountWithH: number;
  bondCount: number;
  ringCount: number;
  aromaticAtomCount: number;
  hbd: number;
  hba: number;
  rotatableBonds: number;
  tpsa: number;
  calculatedLogP: number;
  fractionCsp3: number;
  lipinski: {
    violations: number;
    passed: boolean;
    criteria: {
      mwUnder500: boolean;
      logPUnder5: boolean;
      hbdAtMost5: boolean;
      hbaAtMost10: boolean;
    };
  };
  veber: {
    passed: boolean;
    tpsaAtMost140: boolean;
    rotBondsAtMost10: boolean;
  };
  drugLikenessScore: number;
  graph: {
    atoms: MolAtom[];
    bonds: MolBond[];
  };
  executionMs: number;
}

const ATOMIC_MASS: Record<string, number> = {
  H: 1.00794, B: 10.811, C: 12.0107, N: 14.0067, O: 15.9994, F: 18.9984,
  P: 30.9738, S: 32.065, Cl: 35.453, Br: 79.904, I: 126.9045, Si: 28.0855,
  Na: 22.9898, K: 39.0983, Mg: 24.305, Ca: 40.078, Fe: 55.845, Zn: 65.38, Pt: 195.084,
};

const DEFAULT_VALENCE: Record<string, number> = {
  B: 3, C: 4, N: 3, O: 2, F: 1, P: 3, S: 2, Cl: 1, Br: 1, I: 1, Si: 4,
};

// Fragment LogP contributions (Wildman-Crippen simplified atomic increments)
const ATOM_LOGP: Record<string, number> = {
  C: 0.144, c: 0.158, N: -0.78, n: -0.49, O: -0.35, o: -0.15,
  F: 0.42, Cl: 0.69, Br: 0.85, I: 1.12, S: 0.65, s: 0.62, P: 0.25, H: 0.123,
};

// Ertl TPSA contributions (polar surface area in Angstrom^2)
function atomTpsa(element: string, aromatic: boolean, implicitH: number, bondCount: number, hasDoubleBond: boolean): number {
  if (element === 'O') {
    if (implicitH >= 1) return 20.23; // -OH
    if (hasDoubleBond) return 17.07; // =O
    return aromatic ? 13.14 : 9.23; // -O-
  }
  if (element === 'N') {
    if (aromatic) return implicitH > 0 ? 15.79 : 12.89;
    if (implicitH >= 2) return 26.02; // -NH2
    if (implicitH === 1) return hasDoubleBond ? 23.85 : 12.03;
    if (bondCount <= 1) return 23.79; // #N
    return hasDoubleBond ? 12.36 : 3.24;
  }
  if (element === 'S') {
    return implicitH > 0 ? 38.8 : 25.3;
  }
  return 0;
}

interface RawParsedGraph {
  atoms: Array<{ id: number; element: string; aromatic: boolean; formalCharge: number; explicitH: number | null }>;
  bonds: Array<{ from: number; to: number; order: 1 | 2 | 3 | 1.5 }>;
}

function parseSmilesToGraph(smilesInput: string): RawParsedGraph {
  // Strip salts/counterions by keeping largest fragment if '.' present
  const fragments = smilesInput.trim().split('.').filter(Boolean);
  if (fragments.length === 0) throw new Error('SMILES string is empty.');
  const smiles = fragments.sort((a, b) => b.length - a.length)[0];

  const atoms: RawParsedGraph['atoms'] = [];
  const bonds: RawParsedGraph['bonds'] = [];
  const stack: number[] = [];
  const ringOpens = new Map<string, { atomId: number; order: 1 | 2 | 3 | 1.5 | null }>();

  let prevAtom: number | null = null;
  let pendingOrder: 1 | 2 | 3 | 1.5 | null = null;

  let i = 0;
  while (i < smiles.length) {
    const ch = smiles[i];

    if (ch === '(') {
      if (prevAtom !== null) stack.push(prevAtom);
      i++;
      continue;
    }
    if (ch === ')') {
      prevAtom = stack.pop() ?? prevAtom;
      pendingOrder = null;
      i++;
      continue;
    }
    if (ch === '-') { pendingOrder = 1; i++; continue; }
    if (ch === '=') { pendingOrder = 2; i++; continue; }
    if (ch === '#') { pendingOrder = 3; i++; continue; }
    if (ch === ':') { pendingOrder = 1.5; i++; continue; }
    if (ch === '/' || ch === '\\' || ch === '@') { i++; continue; }

    // Ring closure digit(s)
    if (ch === '%' || (ch >= '0' && ch <= '9')) {
      let ringKey = ch;
      if (ch === '%' && i + 2 < smiles.length) {
        ringKey = smiles.slice(i, i + 3);
        i += 3;
      } else {
        i++;
      }
      if (prevAtom !== null) {
        const opened = ringOpens.get(ringKey);
        if (opened) {
          const a1 = atoms[opened.atomId];
          const a2 = atoms[prevAtom];
          const order: 1 | 2 | 3 | 1.5 =
            pendingOrder ?? opened.order ?? (a1.aromatic && a2.aromatic ? 1.5 : 1);
          bonds.push({ from: opened.atomId, to: prevAtom, order });
          ringOpens.delete(ringKey);
        } else {
          ringOpens.set(ringKey, { atomId: prevAtom, order: pendingOrder });
        }
        pendingOrder = null;
      }
      continue;
    }

    // Bracket atom e.g., [NH2+], [O-], [nH], [Pt]
    let element = '';
    let aromatic = false;
    let formalCharge = 0;
    let explicitH: number | null = null;

    if (ch === '[') {
      const close = smiles.indexOf(']', i);
      if (close === -1) throw new Error('Malformed SMILES: unclosed bracket atom.');
      const inside = smiles.slice(i + 1, close);
      const m = inside.match(/^\d*([A-Z][a-z]?|[cnospb])(?:@+)?(?:H(\d*))?([+-]\d*)?/);
      if (!m) throw new Error(`Unsupported bracket atom [${inside}] in SMILES.`);
      const rawEl = m[1];
      aromatic = rawEl === rawEl.toLowerCase();
      element = aromatic ? rawEl.toUpperCase() : rawEl;
      if (m[2] !== undefined) explicitH = m[2] === '' ? 1 : Number(m[2]);
      else explicitH = 0;
      if (m[3]) {
        const sign = m[3][0] === '-' ? -1 : 1;
        const mag = m[3].length > 1 ? Number(m[3].slice(1)) || 1 : 1;
        formalCharge = sign * mag;
      }
      i = close + 1;
    } else if (smiles.slice(i, i + 2) === 'Cl' || smiles.slice(i, i + 2) === 'Br') {
      element = smiles.slice(i, i + 2);
      i += 2;
    } else if ('BCNOPSFI'.includes(ch)) {
      element = ch;
      i++;
    } else if ('bcnops'.includes(ch)) {
      element = ch.toUpperCase();
      aromatic = true;
      i++;
    } else {
      throw new Error(`Invalid token '${ch}' at position ${i} in SMILES.`);
    }

    const id = atoms.length;
    atoms.push({ id, element, aromatic, formalCharge, explicitH });
    if (prevAtom !== null) {
      const prev = atoms[prevAtom];
      const order: 1 | 2 | 3 | 1.5 = pendingOrder ?? (prev.aromatic && aromatic ? 1.5 : 1);
      bonds.push({ from: prevAtom, to: id, order });
    }
    prevAtom = id;
    pendingOrder = null;
  }

  if (atoms.length === 0) throw new Error('No valid atoms parsed from SMILES.');
  if (ringOpens.size > 0) {
    throw new Error(`Malformed SMILES: unclosed ring closure(s): ${Array.from(ringOpens.keys()).join(', ')}.`);
  }
  if (stack.length > 0) {
    throw new Error('Malformed SMILES: unclosed branch parenthesis.');
  }
  return { atoms, bonds };
}

function detectRingBonds(atomCount: number, bonds: Array<{ from: number; to: number }>): boolean[] {
  // An edge (u, v) is in a ring iff removing it still leaves a path between u and v
  const adj: number[][] = Array.from({ length: atomCount }, () => []);
  bonds.forEach((b, idx) => {
    adj[b.from].push(idx);
    adj[b.to].push(idx);
  });

  return bonds.map((target, skipIdx) => {
    const visited = new Uint8Array(atomCount);
    const q = [target.from];
    visited[target.from] = 1;
    while (q.length > 0) {
      const u = q.shift()!;
      if (u === target.to) return true;
      for (const eIdx of adj[u]) {
        if (eIdx === skipIdx) continue;
        const e = bonds[eIdx];
        const v = e.from === u ? e.to : e.from;
        if (!visited[v]) {
          visited[v] = 1;
          q.push(v);
        }
      }
    }
    return false;
  });
}

function compute2DLayout(atomCount: number, bonds: MolBond[]): Array<{ x: number; y: number }> {
  // Deterministic Kamada-Kawai / spring-embedded 2D coordinate layout seeded on a circle
  const pos = Array.from({ length: atomCount }, (_, i) => {
    const angle = (2 * Math.PI * i) / Math.max(1, atomCount);
    const r = Math.max(1.5, atomCount * 0.25);
    return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
  });

  const targetLen = 1.45;
  const iterations = Math.min(220, 60 + atomCount * 5);

  for (let iter = 0; iter < iterations; iter++) {
    const fx = new Float64Array(atomCount);
    const fy = new Float64Array(atomCount);
    const step = 0.14 * (1 - iter / (iterations + 20));

    // Pairwise repulsion
    for (let i = 0; i < atomCount; i++) {
      for (let j = i + 1; j < atomCount; j++) {
        const dx = pos[i].x - pos[j].x;
        const dy = pos[i].y - pos[j].y;
        const dist2 = dx * dx + dy * dy + 0.04;
        const dist = Math.sqrt(dist2);
        const rep = 0.85 / dist2;
        const ux = (dx / dist) * rep;
        const uy = (dy / dist) * rep;
        fx[i] += ux;
        fy[i] += uy;
        fx[j] -= ux;
        fy[j] -= uy;
      }
    }

    // Bond spring attraction
    for (const b of bonds) {
      const dx = pos[b.to].x - pos[b.from].x;
      const dy = pos[b.to].y - pos[b.from].y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const force = (dist - targetLen) * 1.4;
      const ux = (dx / dist) * force;
      const uy = (dy / dist) * force;
      fx[b.from] += ux;
      fy[b.from] += uy;
      fx[b.to] -= ux;
      fy[b.to] -= uy;
    }

    for (let i = 0; i < atomCount; i++) {
      const mag = Math.sqrt(fx[i] * fx[i] + fy[i] * fy[i]);
      const clampMag = Math.min(mag, 1.5);
      if (mag > 1e-6) {
        pos[i].x += (fx[i] / mag) * clampMag * step;
        pos[i].y += (fy[i] / mag) * clampMag * step;
      }
    }
  }

  // Normalize coordinates into [30, 330] x [30, 210] viewBox
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pos) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = Math.max(0.5, maxX - minX);
  const spanY = Math.max(0.5, maxY - minY);
  const scale = Math.min(280 / spanX, 170 / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  return pos.map((p) => ({
    x: Number((180 + (p.x - midX) * scale).toFixed(1)),
    y: Number((120 + (p.y - midY) * scale).toFixed(1)),
  }));
}

export function analyzeDrugCompound(params: { name?: string; smiles: string }): DrugDescriptorResult {
  const started = Date.now();
  const smiles = String(params.smiles ?? '').trim();
  if (!smiles) throw new Error('A valid SMILES chemical structure string is required.');

  const raw = parseSmilesToGraph(smiles);
  const inRingFlags = detectRingBonds(raw.atoms.length, raw.bonds);
  const bonds: MolBond[] = raw.bonds.map((b, idx) => ({ ...b, inRing: inRingFlags[idx] }));
  const coords = compute2DLayout(raw.atoms.length, bonds);

  // Build adjacency & bond order sums per atom
  const bondOrderSum = new Float64Array(raw.atoms.length);
  const degree = new Uint16Array(raw.atoms.length);
  const hasDouble = new Uint8Array(raw.atoms.length);
  const hasTriple = new Uint8Array(raw.atoms.length);

  for (const b of bonds) {
    bondOrderSum[b.from] += b.order;
    bondOrderSum[b.to] += b.order;
    degree[b.from]++;
    degree[b.to]++;
    if (b.order === 2) {
      hasDouble[b.from] = 1;
      hasDouble[b.to] = 1;
    } else if (b.order === 3) {
      hasTriple[b.from] = 1;
      hasTriple[b.to] = 1;
    }
  }

  const atoms: MolAtom[] = raw.atoms.map((a, idx) => {
    const baseVal = DEFAULT_VALENCE[a.element] ?? 0;
    const implicitH =
      a.explicitH !== null
        ? a.explicitH
        : Math.max(0, Math.round(baseVal - bondOrderSum[idx] + (a.element === 'N' && a.formalCharge > 0 ? a.formalCharge : 0)));
    return {
      id: a.id,
      element: a.element,
      aromatic: a.aromatic,
      implicitH,
      formalCharge: a.formalCharge,
      x: coords[idx].x,
      y: coords[idx].y,
    };
  });

  // Compute molecular formula & exact descriptors
  const elemCounts: Record<string, number> = {};
  let mw = 0;
  let totalH = 0;
  let hbd = 0;
  let hba = 0;
  let tpsa = 0;
  let logP = 0;
  let aromaticAtomCount = 0;
  let totalC = 0;
  let sp3C = 0;

  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    elemCounts[a.element] = (elemCounts[a.element] ?? 0) + 1;
    totalH += a.implicitH;
    mw += (ATOMIC_MASS[a.element] ?? 12.01) + a.implicitH * ATOMIC_MASS.H;

    if (a.aromatic) aromaticAtomCount++;
    if ((a.element === 'N' || a.element === 'O') && a.implicitH > 0) hbd++;
    if (a.element === 'N' || a.element === 'O') hba++;

    tpsa += atomTpsa(a.element, a.aromatic, a.implicitH, degree[i], hasDouble[i] === 1);
    const lpKey = a.aromatic ? a.element.toLowerCase() : a.element;
    logP += (ATOM_LOGP[lpKey] ?? 0) + a.implicitH * ATOM_LOGP.H;

    if (a.element === 'C') {
      totalC++;
      if (!a.aromatic && hasDouble[i] === 0 && bondOrderSum[i] <= 4 && degree[i] + a.implicitH === 4) {
        sp3C++;
      }
    }
  }
  if (totalH > 0) elemCounts['H'] = (elemCounts['H'] ?? 0) + totalH;

  // Hill system formula ordering (C, H, then alphabetical)
  const orderedEls = Object.keys(elemCounts).sort((a, b) => {
    if (a === 'C') return -1;
    if (b === 'C') return 1;
    if (a === 'H') return -1;
    if (b === 'H') return 1;
    return a.localeCompare(b);
  });
  const molecularFormula = orderedEls
    .map((el) => `${el}${elemCounts[el] > 1 ? elemCounts[el] : ''}`)
    .join('');

  // Ring count via Euler's formula R = E - V + C (C = 1 connected largest fragment)
  const ringCount = Math.max(0, bonds.length - atoms.length + 1);

  // Rotatable bonds: single, non-ring, non-terminal heavy-atom bonds (excluding amide C-N and linear sp triple-bonded carbons)
  let rotatableBonds = 0;
  for (const b of bonds) {
    if (b.order === 1 && !b.inRing && degree[b.from] > 1 && degree[b.to] > 1) {
      const a1 = atoms[b.from];
      const a2 = atoms[b.to];
      const isAmide =
        (a1.element === 'C' && hasDouble[b.from] === 1 && a2.element === 'N') ||
        (a2.element === 'C' && hasDouble[b.to] === 1 && a1.element === 'N');
      const isLinearAlkyne = hasTriple[b.from] === 1 || hasTriple[b.to] === 1;
      if (!isAmide && !isLinearAlkyne) rotatableBonds++;
    }
  }

  const mwRounded = Number(mw.toFixed(2));
  const logPRounded = Number(logP.toFixed(2));
  const tpsaRounded = Number(tpsa.toFixed(2));

  const criteria = {
    mwUnder500: mwRounded <= 500,
    logPUnder5: logPRounded <= 5,
    hbdAtMost5: hbd <= 5,
    hbaAtMost10: hba <= 10,
  };
  const violations = Object.values(criteria).filter((ok) => !ok).length;
  const veber = {
    passed: tpsaRounded <= 140 && rotatableBonds <= 10,
    tpsaAtMost140: tpsaRounded <= 140,
    rotBondsAtMost10: rotatableBonds <= 10,
  };

  // Smooth Bickerton-inspired desirability score in [0, 1]
  const dMw = Math.exp(-Math.pow((mwRounded - 330) / 180, 2));
  const dLogP = Math.exp(-Math.pow((logPRounded - 2.4) / 2.2, 2));
  const dTpsa = Math.exp(-Math.pow((tpsaRounded - 65) / 55, 2));
  const dLip = Math.max(0.15, 1 - violations * 0.22);
  const drugLikenessScore = Number(Math.pow(dMw * dLogP * dTpsa * dLip, 0.25).toFixed(3));

  return {
    engine: 'ENGINE_E_DRUG_DISCOVERY',
    modelVersion: 'chemoinformatics-v2.0',
    evidenceLevel: 'LEVEL_4',
    disclaimer:
      'COMPUTATIONAL CHEMOINFORMATICS PREDICTION (LEVEL 4) — Physicochemical descriptors and Rule-of-5 heuristics do not establish in vivo pharmacokinetics, safety, or therapeutic efficacy.',
    name: params.name?.trim() || molecularFormula,
    smiles,
    molecularFormula,
    molecularWeight: mwRounded,
    heavyAtomCount: atoms.length,
    atomCountWithH: atoms.length + totalH,
    bondCount: bonds.length,
    ringCount,
    aromaticAtomCount,
    hbd,
    hba,
    rotatableBonds,
    tpsa: tpsaRounded,
    calculatedLogP: logPRounded,
    fractionCsp3: totalC > 0 ? Number((sp3C / totalC).toFixed(3)) : 0,
    lipinski: {
      violations,
      passed: violations <= 1,
      criteria,
    },
    veber,
    drugLikenessScore,
    graph: { atoms, bonds },
    executionMs: Date.now() - started,
  };
}
