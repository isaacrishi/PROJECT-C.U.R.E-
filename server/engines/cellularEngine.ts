// ENGINE A: CELLULAR ANALYSIS ENGINE — PROJECT C.U.R.E.
// Deterministic computer vision pipeline for microscopy image segmentation,
// cell detection, counting, and quantitative morphological feature extraction.
// Strictly LEVEL 4 computational observation — never claims unvalidated clinical diagnosis.

export interface CellularAnalysisInput {
  width: number;
  height: number;
  /** Flat RGBA Uint8 array (length = width * height * 4) or grayscale intensity array (length = width * height) */
  pixels: number[] | Uint8Array | Uint8ClampedArray;
  channelMode?: 'rgba' | 'grayscale';
  stainMode?: 'he_hematoxylin' | 'grayscale_dark' | 'fluorescence_bright';
  micronsPerPixel?: number;
  minCellAreaPx?: number;
  maxCellAreaPx?: number;
  manualThreshold?: number | null;
}

export interface DetectedCellMorphology {
  id: number;
  centroidX: number;
  centroidY: number;
  bbox: { x: number; y: number; w: number; h: number };
  areaPx: number;
  areaUm2: number;
  perimeterPx: number;
  equivalentDiameterUm: number;
  circularity: number;
  eccentricity: number;
  aspectRatio: number;
  meanIntensity: number;
  integratedOpticalDensity: number;
}

export interface CellularAnalysisOutput {
  engine: 'ENGINE_A_CELLULAR_ANALYSIS';
  modelVersion: 'cellular-cv-v2.0';
  evidenceLevel: 'LEVEL_4';
  method: string;
  disclaimer: string;
  width: number;
  height: number;
  micronsPerPixel: number;
  fieldAreaMm2: number;
  thresholdUsed: number;
  thresholdMethod: 'otsu_global' | 'manual_override';
  cellCount: number;
  cellDensityPerMm2: number;
  nuclearAreaFractionPct: number;
  summary: {
    meanAreaUm2: number;
    medianAreaUm2: number;
    sdAreaUm2: number;
    meanDiameterUm: number;
    meanCircularity: number;
    meanEccentricity: number;
    pleomorphismAreaCvPct: number;
  };
  cells: DetectedCellMorphology[];
  executionMs: number;
}

// Ruifrok & Johnston (2001) normalized H&E stain matrix inverse row for Hematoxylin optical density
const HEMATOXYLIN_VEC = [0.650, 0.704, 0.286];
const EOSIN_VEC = [0.072, 0.990, 0.105];
const RESIDUAL_VEC = [0.268, 0.570, 0.776];

function invert3x3(m: number[][]): number[][] {
  const [a, b, c] = m[0];
  const [d, e, f] = m[1];
  const [g, h, i] = m[2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const invDet = Math.abs(det) > 1e-10 ? 1 / det : 1;
  return [
    [(e * i - f * h) * invDet, (c * h - b * i) * invDet, (b * f - c * e) * invDet],
    [(f * g - d * i) * invDet, (a * i - c * g) * invDet, (c * d - a * f) * invDet],
    [(d * h - e * g) * invDet, (b * g - a * h) * invDet, (a * e - b * d) * invDet],
  ];
}

const HE_DECONV_INV = invert3x3([HEMATOXYLIN_VEC, EOSIN_VEC, RESIDUAL_VEC]);

function computeOtsuThreshold(signal: Float32Array): number {
  const bins = 256;
  const hist = new Uint32Array(bins);
  const total = signal.length;
  for (let i = 0; i < total; i++) {
    const b = Math.max(0, Math.min(255, Math.round(signal[i] * 255)));
    hist[b]++;
  }
  let sumTotal = 0;
  for (let i = 0; i < bins; i++) sumTotal += i * hist[i];

  let sumBg = 0;
  let wBg = 0;
  let maxVar = -1;
  let bestBin = 128;

  for (let t = 0; t < bins; t++) {
    wBg += hist[t];
    if (wBg === 0) continue;
    const wFg = total - wBg;
    if (wFg === 0) break;
    sumBg += t * hist[t];
    const mBg = sumBg / wBg;
    const mFg = (sumTotal - sumBg) / wFg;
    const betweenVar = wBg * wFg * (mBg - mFg) * (mBg - mFg);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      bestBin = t;
    }
  }
  return bestBin / 255;
}

function morphErode3x3(src: Uint8Array, w: number, h: number): Uint8Array {
  const dst = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (
        src[idx] &&
        src[idx - 1] &&
        src[idx + 1] &&
        src[idx - w] &&
        src[idx + w]
      ) {
        dst[idx] = 1;
      }
    }
  }
  return dst;
}

function morphDilate3x3(src: Uint8Array, w: number, h: number): Uint8Array {
  const dst = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (
        src[idx] ||
        src[idx - 1] ||
        src[idx + 1] ||
        src[idx - w] ||
        src[idx + w]
      ) {
        dst[idx] = 1;
      }
    }
  }
  return dst;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function stdDev(arr: number[]): number {
  if (arr.length < 2) return 0;
  const mu = mean(arr);
  const v = arr.reduce((acc, x) => acc + (x - mu) * (x - mu), 0) / (arr.length - 1);
  return Math.sqrt(v);
}

export function analyzeCellularImage(input: CellularAnalysisInput): CellularAnalysisOutput {
  const started = Date.now();
  const width = Math.floor(Number(input.width));
  const height = Math.floor(Number(input.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 8 || height < 8 || width > 2048 || height > 2048) {
    throw new Error('Image dimensions must be between 8x8 and 2048x2048 pixels for deterministic cellular analysis.');
  }

  const pixelCount = width * height;
  const mode = input.channelMode || (input.pixels.length === pixelCount * 4 ? 'rgba' : 'grayscale');
  const expectedLen = mode === 'rgba' ? pixelCount * 4 : pixelCount;
  if (!input.pixels || input.pixels.length < expectedLen) {
    throw new Error(`Invalid pixel buffer length: expected at least ${expectedLen} values for ${mode} ${width}x${height}.`);
  }

  const stainMode = input.stainMode || 'he_hematoxylin';
  const umPerPx = Math.max(0.05, Math.min(20, Number(input.micronsPerPixel ?? 0.25)));
  const minAreaPx = Math.max(4, Math.floor(Number(input.minCellAreaPx ?? 12)));
  const maxAreaPx = Math.max(minAreaPx + 10, Math.floor(Number(input.maxCellAreaPx ?? Math.round(pixelCount * 0.15))));

  // 1. Channel extraction & optical density deconvolution
  const rawSignal = new Float32Array(pixelCount);
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let i = 0; i < pixelCount; i++) {
    let val = 0;
    if (mode === 'rgba') {
      const p = i * 4;
      const r = Number(input.pixels[p]);
      const g = Number(input.pixels[p + 1]);
      const b = Number(input.pixels[p + 2]);
      if (stainMode === 'he_hematoxylin') {
        const odR = -Math.log10(Math.max(1, r) / 255);
        const odG = -Math.log10(Math.max(1, g) / 255);
        const odB = -Math.log10(Math.max(1, b) / 255);
        val = Math.max(0, HE_DECONV_INV[0][0] * odR + HE_DECONV_INV[0][1] * odG + HE_DECONV_INV[0][2] * odB);
      } else if (stainMode === 'fluorescence_bright') {
        val = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      } else {
        val = 1 - (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      }
    } else {
      const g = Number(input.pixels[i]) / 255;
      val = stainMode === 'fluorescence_bright' ? g : 1 - g;
    }
    rawSignal[i] = val;
    if (val < minVal) minVal = val;
    if (val > maxVal) maxVal = val;
  }

  // 2. Contrast normalization to [0, 1]
  const normSignal = new Float32Array(pixelCount);
  const span = maxVal - minVal;
  if (span > 1e-5) {
    for (let i = 0; i < pixelCount; i++) {
      normSignal[i] = (rawSignal[i] - minVal) / span;
    }
  }

  // 3. Otsu global thresholding or manual override
  const hasManual = typeof input.manualThreshold === 'number' && Number.isFinite(input.manualThreshold);
  const threshold = hasManual
    ? Math.max(0.05, Math.min(0.95, Number(input.manualThreshold)))
    : Math.max(0.18, computeOtsuThreshold(normSignal));

  const binary = new Uint8Array(pixelCount);
  let fgTotal = 0;
  for (let i = 0; i < pixelCount; i++) {
    if (normSignal[i] >= threshold) {
      binary[i] = 1;
      fgTotal++;
    }
  }

  // 4. Morphological opening (erode -> dilate) to remove isolated pixel speckle
  const cleaned = morphDilate3x3(morphErode3x3(binary, width, height), width, height);

  // 5. 8-connected-component labeling & morphological feature computation
  const visited = new Uint8Array(pixelCount);
  const queue = new Int32Array(pixelCount);
  const cells: DetectedCellMorphology[] = [];
  let nextCellId = 1;

  const dx8 = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy8 = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let startIdx = 0; startIdx < pixelCount; startIdx++) {
    if (!cleaned[startIdx] || visited[startIdx]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    visited[startIdx] = 1;

    const compPixels: number[] = [];
    let sumX = 0;
    let sumY = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let boundaryPx = 0;
    let sumSignal = 0;
    let sumRawOd = 0;

    while (head < tail) {
      const idx = queue[head++];
      compPixels.push(idx);
      const x = idx % width;
      const y = (idx - x) / width;

      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumSignal += normSignal[idx];
      sumRawOd += rawSignal[idx];

      let isBorder = false;
      for (let d = 0; d < 8; d++) {
        const nx = x + dx8[d];
        const ny = y + dy8[d];
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
          isBorder = true;
          continue;
        }
        const nIdx = ny * width + nx;
        if (!cleaned[nIdx]) {
          isBorder = true;
        } else if (!visited[nIdx]) {
          visited[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }
      if (isBorder) boundaryPx++;
    }

    const areaPx = compPixels.length;
    if (areaPx < minAreaPx || areaPx > maxAreaPx) continue;

    const cx = sumX / areaPx;
    const cy = sumY / areaPx;

    // Second-order central moments for eccentricity & principal axis aspect ratio
    let mu20 = 0;
    let mu02 = 0;
    let mu11 = 0;
    for (let k = 0; k < areaPx; k++) {
      const pIdx = compPixels[k];
      const px = (pIdx % width) - cx;
      const py = (pIdx - (pIdx % width)) / width - cy;
      mu20 += px * px;
      mu02 += py * py;
      mu11 += px * py;
    }
    mu20 /= areaPx;
    mu02 /= areaPx;
    mu11 /= areaPx;

    const common = Math.sqrt(Math.max(0, (mu20 - mu02) * (mu20 - mu02) + 4 * mu11 * mu11));
    const lambda1 = Math.max(1e-6, (mu20 + mu02 + common) / 2);
    const lambda2 = Math.max(1e-6, (mu20 + mu02 - common) / 2);
    const eccentricity = Math.sqrt(Math.max(0, 1 - lambda2 / lambda1));
    const aspectRatio = Math.sqrt(lambda1 / lambda2);

    // Freeman-corrected perimeter estimate
    const perimeterPx = Math.max(1, boundaryPx * 1.08);
    const circularity = Math.min(1, (4 * Math.PI * areaPx) / (perimeterPx * perimeterPx));
    const areaUm2 = areaPx * umPerPx * umPerPx;
    const equivalentDiameterUm = 2 * Math.sqrt(areaUm2 / Math.PI);

    cells.push({
      id: nextCellId++,
      centroidX: Number(cx.toFixed(2)),
      centroidY: Number(cy.toFixed(2)),
      bbox: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
      areaPx,
      areaUm2: Number(areaUm2.toFixed(2)),
      perimeterPx: Number(perimeterPx.toFixed(2)),
      equivalentDiameterUm: Number(equivalentDiameterUm.toFixed(2)),
      circularity: Number(circularity.toFixed(3)),
      eccentricity: Number(eccentricity.toFixed(3)),
      aspectRatio: Number(aspectRatio.toFixed(2)),
      meanIntensity: Number((sumSignal / areaPx).toFixed(3)),
      integratedOpticalDensity: Number(sumRawOd.toFixed(2)),
    });
  }

  const areas = cells.map((c) => c.areaUm2);
  const diameters = cells.map((c) => c.equivalentDiameterUm);
  const circularities = cells.map((c) => c.circularity);
  const eccentricities = cells.map((c) => c.eccentricity);
  const meanArea = mean(areas);
  const sdArea = stdDev(areas);

  const fieldAreaMm2 = (width * umPerPx * height * umPerPx) / 1_000_000;
  const densityPerMm2 = fieldAreaMm2 > 0 ? cells.length / fieldAreaMm2 : 0;

  return {
    engine: 'ENGINE_A_CELLULAR_ANALYSIS',
    modelVersion: 'cellular-cv-v2.0',
    evidenceLevel: 'LEVEL_4',
    method: `Ruifrok-Johnston (${stainMode}) + Otsu thresholding + 3x3 morphological opening + 8-connected morphological feature extraction`,
    disclaimer:
      'COMPUTATIONAL MICROSCOPY OBSERVATION (LEVEL 4) — Automated segmentation and cell morphology measurements are for research quantification only and do not constitute validated clinical pathology or cancer diagnosis.',
    width,
    height,
    micronsPerPixel: umPerPx,
    fieldAreaMm2: Number(fieldAreaMm2.toFixed(5)),
    thresholdUsed: Number(threshold.toFixed(4)),
    thresholdMethod: hasManual ? 'manual_override' : 'otsu_global',
    cellCount: cells.length,
    cellDensityPerMm2: Number(densityPerMm2.toFixed(1)),
    nuclearAreaFractionPct: Number(((fgTotal / pixelCount) * 100).toFixed(2)),
    summary: {
      meanAreaUm2: Number(meanArea.toFixed(2)),
      medianAreaUm2: Number(median(areas).toFixed(2)),
      sdAreaUm2: Number(sdArea.toFixed(2)),
      meanDiameterUm: Number(mean(diameters).toFixed(2)),
      meanCircularity: Number(mean(circularities).toFixed(3)),
      meanEccentricity: Number(mean(eccentricities).toFixed(3)),
      pleomorphismAreaCvPct: meanArea > 0 ? Number(((sdArea / meanArea) * 100).toFixed(1)) : 0,
    },
    cells: cells.slice(0, 1500),
    executionMs: Date.now() - started,
  };
}

/**
 * Generates an explicitly labelled SYNTHETIC microscopy phantom with known ground-truth
 * cell coordinates and radii for deterministic benchmark validation (Precision/Recall/F1).
 */
export function generateSyntheticCellularBenchmarkPhantom(params?: {
  width?: number;
  height?: number;
  cellSpecs?: Array<{ cx: number; cy: number; rx: number; ry: number }>;
}): {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  groundTruth: Array<{ cx: number; cy: number; rx: number; ry: number }>;
  isSyntheticBenchmark: true;
} {
  const width = params?.width ?? 160;
  const height = params?.height ?? 160;
  const specs = params?.cellSpecs ?? [
    { cx: 28, cy: 30, rx: 7, ry: 6 },
    { cx: 65, cy: 26, rx: 8, ry: 7 },
    { cx: 112, cy: 34, rx: 6, ry: 6 },
    { cx: 36, cy: 78, rx: 9, ry: 7 },
    { cx: 84, cy: 82, rx: 7, ry: 8 },
    { cx: 130, cy: 80, rx: 7, ry: 6 },
    { cx: 32, cy: 128, rx: 8, ry: 6 },
    { cx: 78, cy: 132, rx: 6, ry: 6 },
    { cx: 124, cy: 126, rx: 8, ry: 7 },
  ];

  // Light eosin pink background (H&E stroma)
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    rgba[p] = 238;
    rgba[p + 1] = 208;
    rgba[p + 2] = 222;
    rgba[p + 3] = 255;
  }

  // Dark purple hematoxylin nuclei
  for (const c of specs) {
    const x0 = Math.max(0, Math.floor(c.cx - c.rx - 1));
    const x1 = Math.min(width - 1, Math.ceil(c.cx + c.rx + 1));
    const y0 = Math.max(0, Math.floor(c.cy - c.ry - 1));
    const y1 = Math.min(height - 1, Math.ceil(c.cy + c.ry + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = ((x - c.cx) * (x - c.cx)) / (c.rx * c.rx) + ((y - c.cy) * (y - c.cy)) / (c.ry * c.ry);
        if (d <= 1.0) {
          const p = (y * width + x) * 4;
          const intensity = 0.72 + 0.25 * (1 - d);
          rgba[p] = Math.round(78 * (1 - 0.35 * intensity));
          rgba[p + 1] = Math.round(54 * (1 - 0.35 * intensity));
          rgba[p + 2] = Math.round(138 * (1 - 0.2 * intensity));
        }
      }
    }
  }

  return { width, height, rgba, groundTruth: specs, isSyntheticBenchmark: true };
}
