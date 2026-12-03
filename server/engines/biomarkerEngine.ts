// ENGINE C: BIOMARKER RESEARCH ENGINE — PROJECT C.U.R.E.
// Deterministic ROC / AUC discrimination curve analysis, Youden optimal cutoff metrics,
// and multi-feature biomarker ranking with strict correlation-vs-causation distinction.

export interface RocPoint {
  threshold: number;
  fpr: number;
  tpr: number;
  specificity: number;
  youdenJ: number;
}

export interface BiomarkerRocResult {
  engine: 'ENGINE_C_BIOMARKER_RESEARCH';
  evidenceLevel: 'LEVEL_3';
  methodology: string;
  disclaimer: string;
  featureName: string;
  positiveLabel: string;
  negativeLabel: string;
  direction: 'higher_is_positive' | 'lower_is_positive';
  nPositive: number;
  nNegative: number;
  auc: number;
  aucStandardError: number;
  aucCi95Low: number;
  aucCi95High: number;
  optimalCutoff: {
    threshold: number;
    youdenJ: number;
    sensitivity: number;
    specificity: number;
    precision: number;
    npv: number;
    f1Score: number;
    accuracy: number;
    confusionMatrix: { tp: number; fp: number; tn: number; fn: number };
  };
  points: RocPoint[];
  executionMs: number;
}

export interface BiomarkerRankingEntry {
  featureName: string;
  auc: number;
  direction: 'higher_is_positive' | 'lower_is_positive';
  optimalThreshold: number;
  sensitivity: number;
  specificity: number;
  f1Score: number;
  meanPositive: number;
  meanNegative: number;
  foldChange: number;
}

function hanleyMcNeilSe(auc: number, nPos: number, nNeg: number): number {
  if (nPos <= 0 || nNeg <= 0) return 0;
  const q1 = auc / (2 - auc);
  const q2 = (2 * auc * auc) / (1 + auc);
  const variance = (auc * (1 - auc) + (nPos - 1) * (q1 - auc * auc) + (nNeg - 1) * (q2 - auc * auc)) / (nPos * nNeg);
  return Math.sqrt(Math.max(0, variance));
}

export function computeBiomarkerRoc(params: {
  rows: Array<Record<string, string | number | null>>;
  featureCol: string;
  labelCol: string;
  positiveLabel: string;
}): BiomarkerRocResult {
  const started = Date.now();
  const obs: Array<{ val: number; pos: boolean }> = [];
  const negLabels = new Set<string>();

  for (const r of params.rows) {
    const rawVal = r[params.featureCol];
    const rawLbl = r[params.labelCol];
    if (rawVal === null || rawVal === undefined || rawVal === '' || rawLbl === null || rawLbl === undefined) continue;
    const val = Number(rawVal);
    if (!Number.isFinite(val)) continue;
    const lbl = String(rawLbl).trim();
    const isPos = lbl === params.positiveLabel;
    if (!isPos) negLabels.add(lbl);
    obs.push({ val, pos: isPos });
  }

  const posObs = obs.filter((o) => o.pos);
  const negObs = obs.filter((o) => !o.pos);
  if (posObs.length < 2 || negObs.length < 2) {
    throw new Error(
      `ROC analysis requires at least 2 positive ('${params.positiveLabel}') and 2 negative observations for '${params.featureCol}'.`
    );
  }

  const meanPos = posObs.reduce((a, b) => a + b.val, 0) / posObs.length;
  const meanNeg = negObs.reduce((a, b) => a + b.val, 0) / negObs.length;
  const higherIsPositive = meanPos >= meanNeg;

  const uniqueVals = Array.from(new Set(obs.map((o) => o.val))).sort((a, b) =>
    higherIsPositive ? b - a : a - b
  );

  const thresholds = [
    higherIsPositive ? uniqueVals[0] + 1e-6 : uniqueVals[0] - 1e-6,
    ...uniqueVals,
    higherIsPositive ? uniqueVals[uniqueVals.length - 1] - 1e-6 : uniqueVals[uniqueVals.length - 1] + 1e-6,
  ];

  const points: RocPoint[] = [];
  let bestCut = {
    threshold: thresholds[0],
    youdenJ: -Infinity,
    tp: 0,
    fp: 0,
    tn: negObs.length,
    fn: posObs.length,
  };

  for (const t of thresholds) {
    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;
    for (const o of obs) {
      const predPos = higherIsPositive ? o.val >= t : o.val <= t;
      if (predPos && o.pos) tp++;
      else if (predPos && !o.pos) fp++;
      else if (!predPos && !o.pos) tn++;
      else fn++;
    }
    const tpr = tp / posObs.length;
    const fpr = fp / negObs.length;
    const spec = 1 - fpr;
    const youdenJ = tpr + spec - 1;
    points.push({
      threshold: Number(t.toFixed(4)),
      fpr: Number(fpr.toFixed(4)),
      tpr: Number(tpr.toFixed(4)),
      specificity: Number(spec.toFixed(4)),
      youdenJ: Number(youdenJ.toFixed(4)),
    });
    if (youdenJ > bestCut.youdenJ) {
      bestCut = { threshold: t, youdenJ, tp, fp, tn, fn };
    }
  }

  // Trapezoidal AUC integration sorted by ascending FPR
  const sortedPts = [...points].sort((a, b) => a.fpr - b.fpr || a.tpr - b.tpr);
  let auc = 0;
  for (let i = 1; i < sortedPts.length; i++) {
    const dx = sortedPts[i].fpr - sortedPts[i - 1].fpr;
    const avgY = (sortedPts[i].tpr + sortedPts[i - 1].tpr) / 2;
    auc += dx * avgY;
  }
  auc = Math.max(0, Math.min(1, auc));

  const se = hanleyMcNeilSe(auc, posObs.length, negObs.length);
  const sens = bestCut.tp / Math.max(1, bestCut.tp + bestCut.fn);
  const spec = bestCut.tn / Math.max(1, bestCut.tn + bestCut.fp);
  const prec = bestCut.tp / Math.max(1, bestCut.tp + bestCut.fp);
  const npv = bestCut.tn / Math.max(1, bestCut.tn + bestCut.fn);
  const f1 = prec + sens > 0 ? (2 * prec * sens) / (prec + sens) : 0;
  const acc = (bestCut.tp + bestCut.tn) / obs.length;

  return {
    engine: 'ENGINE_C_BIOMARKER_RESEARCH',
    evidenceLevel: 'LEVEL_3',
    methodology: 'Empirical Receiver Operating Characteristic (trapezoidal AUC) with Hanley-McNeil 95% CI and Youden J optimal operating point',
    disclaimer:
      'EXPLORATORY BIOMARKER ASSOCIATION (LEVEL 3) — Statistical discrimination in a sample cohort reflects correlation, not causal mechanism or validated clinical diagnostic utility.',
    featureName: params.featureCol,
    positiveLabel: params.positiveLabel,
    negativeLabel: Array.from(negLabels).slice(0, 3).join(', ') || 'Other',
    direction: higherIsPositive ? 'higher_is_positive' : 'lower_is_positive',
    nPositive: posObs.length,
    nNegative: negObs.length,
    auc: Number(auc.toFixed(4)),
    aucStandardError: Number(se.toFixed(4)),
    aucCi95Low: Number(Math.max(0, auc - 1.96 * se).toFixed(4)),
    aucCi95High: Number(Math.min(1, auc + 1.96 * se).toFixed(4)),
    optimalCutoff: {
      threshold: Number(bestCut.threshold.toFixed(4)),
      youdenJ: Number(bestCut.youdenJ.toFixed(4)),
      sensitivity: Number(sens.toFixed(4)),
      specificity: Number(spec.toFixed(4)),
      precision: Number(prec.toFixed(4)),
      npv: Number(npv.toFixed(4)),
      f1Score: Number(f1.toFixed(4)),
      accuracy: Number(acc.toFixed(4)),
      confusionMatrix: { tp: bestCut.tp, fp: bestCut.fp, tn: bestCut.tn, fn: bestCut.fn },
    },
    points: sortedPts,
    executionMs: Date.now() - started,
  };
}

export function rankBiomarkerFeatures(params: {
  rows: Array<Record<string, string | number | null>>;
  numericCols: string[];
  labelCol: string;
  positiveLabel: string;
}): {
  engine: 'ENGINE_C_BIOMARKER_RESEARCH';
  evidenceLevel: 'LEVEL_3';
  disclaimer: string;
  rankings: BiomarkerRankingEntry[];
} {
  const rankings: BiomarkerRankingEntry[] = [];
  for (const col of params.numericCols) {
    if (col === params.labelCol) continue;
    try {
      const roc = computeBiomarkerRoc({
        rows: params.rows,
        featureCol: col,
        labelCol: params.labelCol,
        positiveLabel: params.positiveLabel,
      });
      const posVals = params.rows
        .filter((r) => String(r[params.labelCol] ?? '').trim() === params.positiveLabel)
        .map((r) => Number(r[col]))
        .filter(Number.isFinite);
      const negVals = params.rows
        .filter((r) => r[params.labelCol] !== null && String(r[params.labelCol] ?? '').trim() !== params.positiveLabel)
        .map((r) => Number(r[col]))
        .filter(Number.isFinite);
      const mPos = posVals.reduce((a, b) => a + b, 0) / Math.max(1, posVals.length);
      const mNeg = negVals.reduce((a, b) => a + b, 0) / Math.max(1, negVals.length);
      rankings.push({
        featureName: col,
        auc: roc.auc,
        direction: roc.direction,
        optimalThreshold: roc.optimalCutoff.threshold,
        sensitivity: roc.optimalCutoff.sensitivity,
        specificity: roc.optimalCutoff.specificity,
        f1Score: roc.optimalCutoff.f1Score,
        meanPositive: Number(mPos.toFixed(3)),
        meanNegative: Number(mNeg.toFixed(3)),
        foldChange: Number((mPos / (Math.abs(mNeg) > 1e-6 ? mNeg : 1)).toFixed(3)),
      });
    } catch {
      // skip features with insufficient observations
    }
  }
  rankings.sort((a, b) => b.auc - a.auc);
  return {
    engine: 'ENGINE_C_BIOMARKER_RESEARCH',
    evidenceLevel: 'LEVEL_3',
    disclaimer:
      'Ranked solely by empirical ROC AUC within the supplied dataset. External validation cohort and biological mechanistic verification are mandatory.',
    rankings,
  };
}
