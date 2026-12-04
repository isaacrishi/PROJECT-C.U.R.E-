/**
 * Pure-TypeScript DICOM Part 10 (.dcm) Parser & RECIST 1.1 Tumor Response Engine
 *
 * Parses standard Little-Endian Explicit VR & Implicit VR uncompressed DICOM slices,
 * extracts de-identified radiological metadata + calibrated Hounsfield Unit (HU) pixel
 * arrays (safely downsampled to <= 256x256 for interactive Canvas Window/Level rendering),
 * and computes official RECIST 1.1 target-lesion response categories (CR / PR / SD / PD).
 */

export interface ParsedDicomSlice {
  modality: string;
  studyDate: string;
  seriesDescription: string;
  studyInstanceUid: string;
  rows: number;
  columns: number;
  pixelSpacingMm: [number, number];
  sliceThicknessMm: number | null;
  windowCenter: number;
  windowWidth: number;
  rescaleSlope: number;
  rescaleIntercept: number;
  bitsAllocated: number;
  pixelRepresentation: number;
  minValue: number;
  maxValue: number;
  /** Row-major calibrated HU/intensity array of length rows * columns */
  pixels: number[];
  isReferencePhantom: boolean;
  label?: string;
}

export interface RecistAssessment {
  baselineMm: number;
  nadirMm: number;
  currentMm: number;
  pctChangeFromBaseline: number;
  pctChangeFromNadir: number;
  absoluteIncreaseFromNadirMm: number;
  category: 'CR' | 'PR' | 'SD' | 'PD';
  rationale: string;
}

const EXPLICIT_LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UN', 'UR', 'UT']);
const KNOWN_VRS = new Set([
  'AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FL', 'FD', 'IS', 'LO', 'LT',
  'OB', 'OD', 'OF', 'OL', 'OW', 'PN', 'SH', 'SL', 'SQ', 'SS', 'ST', 'TM',
  'UC', 'UI', 'UL', 'UN', 'UR', 'US', 'UT',
]);

function readAscii(buf: Buffer, offset: number, length: number): string {
  return buf.subarray(offset, offset + length).toString('latin1').replace(/\0/g, '').trim();
}

function parseFirstNumber(str: string, fallback: number): number {
  const first = str.split('\\')[0]?.trim();
  const n = Number(first);
  return Number.isFinite(n) ? n : fallback;
}

export function parseDicomBuffer(buffer: Buffer): ParsedDicomSlice {
  if (buffer.length < 132) {
    throw new Error('File is too small to be a valid DICOM Part 10 object.');
  }

  let offset = 0;
  const hasDicmMagic = buffer.subarray(128, 132).toString('ascii') === 'DICM';
  if (hasDicmMagic) {
    offset = 132;
  }

  let modality = 'CT';
  let studyDate = 'Undated';
  let seriesDescription = 'Uploaded DICOM Slice';
  let studyInstanceUid = `2.25.${Date.now()}`;
  let rows = 0;
  let columns = 0;
  let pixelSpacingMm: [number, number] = [0.7, 0.7];
  let sliceThicknessMm: number | null = null;
  let windowCenter = 40;
  let windowWidth = 400;
  let rescaleSlope = 1;
  let rescaleIntercept = 0;
  let bitsAllocated = 16;
  let pixelRepresentation = 0;
  let pixelDataOffset = -1;
  let pixelDataLength = 0;

  let guard = 0;
  while (offset + 8 <= buffer.length && guard < 12000) {
    guard++;
    const group = buffer.readUInt16LE(offset);
    const element = buffer.readUInt16LE(offset + 2);
    offset += 4;

    // Detect Explicit vs Implicit VR
    const vrCandidate = buffer.subarray(offset, offset + 2).toString('ascii');
    const isExplicit = KNOWN_VRS.has(vrCandidate);
    let vr = '';
    let valueLength = 0;

    if (isExplicit) {
      vr = vrCandidate;
      offset += 2;
      if (EXPLICIT_LONG_VRS.has(vr)) {
        offset += 2; // 2 reserved bytes
        if (offset + 4 > buffer.length) break;
        valueLength = buffer.readUInt32LE(offset);
        offset += 4;
      } else {
        if (offset + 2 > buffer.length) break;
        valueLength = buffer.readUInt16LE(offset);
        offset += 2;
      }
    } else {
      if (offset + 4 > buffer.length) break;
      valueLength = buffer.readUInt32LE(offset);
      offset += 4;
    }

    // Handle undefined length sequences/encapsulated data gracefully
    if (valueLength === 0xffffffff) {
      if (group === 0x7fe0 && element === 0x0010) {
        throw new Error(
          'Compressed/encapsulated Transfer Syntax DICOM detected. Please export uncompressed Little-Endian DICOM (.dcm) for direct browser pixel decoding.'
        );
      }
      // Skip until sequence delimitation item (FFFE,E0DD)
      let foundDelim = false;
      while (offset + 8 <= buffer.length) {
        if (buffer.readUInt16LE(offset) === 0xfffe && buffer.readUInt16LE(offset + 2) === 0xe0dd) {
          offset += 8;
          foundDelim = true;
          break;
        }
        offset += 2;
      }
      if (!foundDelim) break;
      continue;
    }

    if (offset + valueLength > buffer.length) {
      if (group === 0x7fe0 && element === 0x0010) {
        pixelDataOffset = offset;
        pixelDataLength = buffer.length - offset;
      }
      break;
    }

    const tag = (group << 16) | element;
    switch (tag) {
      case 0x00080060:
        modality = readAscii(buffer, offset, valueLength) || modality;
        break;
      case 0x00080020:
        studyDate = readAscii(buffer, offset, valueLength) || studyDate;
        break;
      case 0x0008103e:
        seriesDescription = readAscii(buffer, offset, valueLength) || seriesDescription;
        break;
      case 0x0020000d:
        studyInstanceUid = readAscii(buffer, offset, valueLength) || studyInstanceUid;
        break;
      case 0x00280010:
        rows = valueLength >= 2 ? buffer.readUInt16LE(offset) : rows;
        break;
      case 0x00280011:
        columns = valueLength >= 2 ? buffer.readUInt16LE(offset) : columns;
        break;
      case 0x00280030: {
        const sp = readAscii(buffer, offset, valueLength).split('\\').map(Number);
        if (sp.length >= 2 && Number.isFinite(sp[0]) && Number.isFinite(sp[1]) && sp[0] > 0 && sp[1] > 0) {
          pixelSpacingMm = [sp[0], sp[1]];
        }
        break;
      }
      case 0x00180050: {
        const st = parseFirstNumber(readAscii(buffer, offset, valueLength), NaN);
        if (Number.isFinite(st)) sliceThicknessMm = st;
        break;
      }
      case 0x00280100:
        bitsAllocated = valueLength >= 2 ? buffer.readUInt16LE(offset) : bitsAllocated;
        break;
      case 0x00280103:
        pixelRepresentation = valueLength >= 2 ? buffer.readUInt16LE(offset) : pixelRepresentation;
        break;
      case 0x00281050:
        windowCenter = parseFirstNumber(readAscii(buffer, offset, valueLength), windowCenter);
        break;
      case 0x00281051:
        windowWidth = Math.max(1, parseFirstNumber(readAscii(buffer, offset, valueLength), windowWidth));
        break;
      case 0x00281052:
        rescaleIntercept = parseFirstNumber(readAscii(buffer, offset, valueLength), rescaleIntercept);
        break;
      case 0x00281053:
        rescaleSlope = parseFirstNumber(readAscii(buffer, offset, valueLength), rescaleSlope) || 1;
        break;
      case 0x7fe00010:
        pixelDataOffset = offset;
        pixelDataLength = valueLength;
        break;
      default:
        break;
    }

    offset += valueLength;
  }

  if (!rows || !columns || pixelDataOffset < 0) {
    throw new Error(
      'Unable to locate uncompressed PixelData (7FE0,0010) and Rows/Columns tags in this DICOM file.'
    );
  }

  const maxDim = 256;
  const stride = Math.max(1, Math.ceil(Math.max(rows, columns) / maxDim));
  const outRows = Math.ceil(rows / stride);
  const outCols = Math.ceil(columns / stride);
  const bytesPerSample = bitsAllocated <= 8 ? 1 : 2;
  const pixels: number[] = new Array(outRows * outCols);

  let minValue = Infinity;
  let maxValue = -Infinity;

  for (let r = 0; r < outRows; r++) {
    const srcR = Math.min(rows - 1, r * stride);
    for (let c = 0; c < outCols; c++) {
      const srcC = Math.min(columns - 1, c * stride);
      const bytePos = pixelDataOffset + (srcR * columns + srcC) * bytesPerSample;
      let rawVal = 0;
      if (bytePos + bytesPerSample <= pixelDataOffset + pixelDataLength && bytePos + bytesPerSample <= buffer.length) {
        if (bytesPerSample === 1) {
          rawVal = buffer.readUInt8(bytePos);
        } else if (pixelRepresentation === 1) {
          rawVal = buffer.readInt16LE(bytePos);
        } else {
          rawVal = buffer.readUInt16LE(bytePos);
        }
      }
      const hu = Math.round(rawVal * rescaleSlope + rescaleIntercept);
      pixels[r * outCols + c] = hu;
      if (hu < minValue) minValue = hu;
      if (hu > maxValue) maxValue = hu;
    }
  }

  return {
    modality,
    studyDate,
    seriesDescription,
    studyInstanceUid,
    rows: outRows,
    columns: outCols,
    pixelSpacingMm: [
      Number((pixelSpacingMm[0] * stride).toFixed(3)),
      Number((pixelSpacingMm[1] * stride).toFixed(3)),
    ],
    sliceThicknessMm,
    windowCenter,
    windowWidth,
    rescaleSlope,
    rescaleIntercept,
    bitsAllocated,
    pixelRepresentation,
    minValue: Number.isFinite(minValue) ? minValue : -1000,
    maxValue: Number.isFinite(maxValue) ? maxValue : 1000,
    pixels,
    isReferencePhantom: false,
  };
}

export function computeRecist11Response(
  baselineMm: number,
  nadirMm: number,
  currentMm: number
): RecistAssessment {
  const safeBaseline = Math.max(0.1, baselineMm);
  const safeNadir = Math.max(0, Math.min(baselineMm, nadirMm));
  const safeCurrent = Math.max(0, currentMm);

  const pctChangeFromBaseline = Number((((safeCurrent - safeBaseline) / safeBaseline) * 100).toFixed(1));
  const pctChangeFromNadir =
    safeNadir > 0 ? Number((((safeCurrent - safeNadir) / safeNadir) * 100).toFixed(1)) : safeCurrent > 0 ? 100 : 0;
  const absoluteIncreaseFromNadirMm = Number((safeCurrent - safeNadir).toFixed(1));

  let category: RecistAssessment['category'] = 'SD';
  let rationale = 'Neither sufficient shrinkage for PR (≥30% decrease) nor sufficient increase for PD.';

  if (safeCurrent === 0) {
    category = 'CR';
    rationale = 'Complete Response (CR): Complete disappearance of measurable target lesion(s).';
  } else if (pctChangeFromNadir >= 20 && absoluteIncreaseFromNadirMm >= 5) {
    category = 'PD';
    rationale = `Progressive Disease (PD): +${pctChangeFromNadir}% (+${absoluteIncreaseFromNadirMm} mm) increase over nadir (meets ≥20% and ≥5 mm RECIST 1.1 threshold).`;
  } else if (pctChangeFromBaseline <= -30) {
    category = 'PR';
    rationale = `Partial Response (PR): ${pctChangeFromBaseline}% decrease in sum of diameters from baseline (meets ≥30% shrinkage threshold).`;
  }

  return {
    baselineMm: Number(safeBaseline.toFixed(1)),
    nadirMm: Number(safeNadir.toFixed(1)),
    currentMm: Number(safeCurrent.toFixed(1)),
    pctChangeFromBaseline,
    pctChangeFromNadir,
    absoluteIncreaseFromNadirMm,
    category,
    rationale,
  };
}

/**
 * Generates an explicitly labeled, de-identified 5-slice thoracic CT reference phantom
 * (160x160 calibrated HU grid) depicting a measurable right upper lobe adenocarcinoma
 * nodule across 3 longitudinal timepoints (Baseline 34 mm -> Week 8 21 mm -> Week 16 14 mm)
 * so investigators can test Window/Level presets, slice scrolling, mm caliper, and RECIST 1.1
 * without requiring a local clinical DICOM archive.
 */
export function generateReferenceCtStack(): {
  studyLabel: string;
  timepoints: {
    id: string;
    label: string;
    studyDate: string;
    targetLesionMm: number;
    slices: ParsedDicomSlice[];
  }[];
} {
  const size = 144;
  const spacingMm = 2.0; // 144 * 2mm = 288 mm thoracic FOV

  const makeSlice = (
    lesionRadiusMm: number,
    sliceIndex: number,
    studyDate: string,
    tpLabel: string
  ): ParsedDicomSlice => {
    const pixels = new Array<number>(size * size);
    const cx = size / 2;
    const cy = size / 2;
    // Lesion peak radius is at sliceIndex === 2
    const zFactor = Math.max(0.35, 1 - Math.abs(sliceIndex - 2) * 0.25);
    const lesionR = (lesionRadiusMm / spacingMm) * zFactor;
    const lesionX = cx - 26; // Right lung (radiological left on screen)
    const lesionY = cy - 10;

    let minValue = Infinity;
    let maxValue = -Infinity;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x - cx) / 58;
        const ny = (y - cy) / 46;
        const bodyDist = nx * nx + ny * ny;

        let hu = -1000; // Air outside thorax

        if (bodyDist <= 1.0) {
          // Soft tissue chest wall
          hu = 45;

          // Right & left lung fields
          const rLung = ((x - (cx - 24)) / 24) ** 2 + ((y - cy) / 30) ** 2;
          const lLung = ((x - (cx + 24)) / 22) ** 2 + ((y - (cy + 2)) / 29) ** 2;
          if (rLung <= 1.0 || lLung <= 1.0) {
            hu = -820 + Math.round(Math.sin(x * 0.4 + sliceIndex) * 18 + Math.cos(y * 0.35) * 14);
          }

          // Mediastinum / heart
          const heart = ((x - (cx + 4)) / 18) ** 2 + ((y - (cy + 4)) / 20) ** 2;
          if (heart <= 1.0) hu = 55;

          // Descending aorta (contrast enhanced)
          const aorta = (x - (cx + 3)) ** 2 + (y - (cy + 20)) ** 2;
          if (aorta <= 30) hu = 210;

          // Thoracic vertebral body (cortical + trabecular bone)
          const spine = ((x - cx) / 11) ** 2 + ((y - (cy + 30)) / 9) ** 2;
          if (spine <= 1.0) {
            hu = spine > 0.65 ? 780 : 320;
          }

          // Rib arcs
          if (bodyDist > 0.84 && bodyDist < 0.94 && Math.abs(Math.sin((x + sliceIndex * 6) * 0.14)) > 0.72) {
            hu = 640;
          }

          // Spiculated target tumor lesion in right upper lobe
          const dx = x - lesionX;
          const dy = y - lesionY;
          const ang = Math.atan2(dy, dx);
          const spiculation = 1 + 0.14 * Math.sin(ang * 5 + sliceIndex) + 0.08 * Math.cos(ang * 3);
          const dist = Math.hypot(dx, dy);
          if (dist <= lesionR * spiculation) {
            const coreFrac = dist / Math.max(1, lesionR * spiculation);
            hu = Math.round(62 - coreFrac * 38); // Solid soft-tissue attenuation (~25–62 HU)
          }
        }

        pixels[y * size + x] = hu;
        if (hu < minValue) minValue = hu;
        if (hu > maxValue) maxValue = hu;
      }
    }

    return {
      modality: 'CT',
      studyDate,
      seriesDescription: `${tpLabel} · Thoracic CT (Reference Phantom · Slice ${sliceIndex + 1}/5)`,
      studyInstanceUid: `2.25.cure.phantom.${studyDate}`,
      rows: size,
      columns: size,
      pixelSpacingMm: [spacingMm, spacingMm],
      sliceThicknessMm: 2.5,
      windowCenter: -550,
      windowWidth: 1500,
      rescaleSlope: 1,
      rescaleIntercept: 0,
      bitsAllocated: 16,
      pixelRepresentation: 1,
      minValue,
      maxValue,
      pixels,
      isReferencePhantom: true,
      label: `Slice ${sliceIndex + 1}/5 (z=${(sliceIndex * 2.5).toFixed(1)} mm)`,
    };
  };

  const specs = [
    { id: 'tp_baseline', label: 'Baseline (Pre-Osimertinib)', studyDate: '20260110', targetLesionMm: 34.0 },
    { id: 'tp_week8', label: 'Week 8 Restaging CT', studyDate: '20260307', targetLesionMm: 21.2 },
    { id: 'tp_week16', label: 'Week 16 Restaging CT', studyDate: '20260502', targetLesionMm: 14.4 },
  ];

  return {
    studyLabel: 'De-Identified Reference Phantom · Stage IV EGFR+ NSCLC Thoracic CT Series',
    timepoints: specs.map((sp) => ({
      ...sp,
      slices: [0, 1, 2, 3, 4].map((idx) =>
        makeSlice(sp.targetLesionMm / 2, idx, sp.studyDate, sp.label)
      ),
    })),
  };
}
