import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {
  analyzeSingleCellMatrix,
  buildNsclcSpatialReferenceAtlas,
  parse10xMatrixMarket,
  parseSingleCellCsv,
} from '../server/engines/singleCellEngine.js';
import {
  ONCOLOGY_TARGET_CATALOG,
  parsePdbStructure,
} from '../server/services/proteinDockingService.js';
import {
  SAMPLE_NSCLC_VCF,
  annotateSomaticVariants,
  parseVcfVariants,
} from '../server/services/variantActionabilityService.js';
import {
  computeRecist11Response,
  generateReferenceCtStack,
  parseDicomBuffer,
} from '../server/services/dicomParser.js';
import {
  buildAndExportBenchlingProtocol,
  createElectronicSignature,
  validateExternalLimsUrl,
  verifyElectronicSignature,
} from '../server/services/limsAndSignoffService.js';
import { db, initDatabase, newId } from '../server/db.js';

initDatabase();

test('Single-Cell & Spatial Engine: parses CSV, 10x MTX, and clusters NSCLC Spatial TME reference atlas', () => {
  const atlas = buildNsclcSpatialReferenceAtlas();
  assert.ok(atlas.barcodes.length >= 120);
  assert.ok(atlas.genes.includes('EGFR'));
  assert.ok(atlas.genes.includes('CD8A'));

  const analysis = analyzeSingleCellMatrix(atlas);
  assert.equal(analysis.clusters.length, 6);
  assert.equal(analysis.hasSpatial, true);
  assert.ok(analysis.heatmapGenes.length > 0);
  assert.ok(analysis.spatialAdjacency.length > 0);

  // CSV parser check
  const csv = `cell_id,spatial_x,spatial_y,EGFR,CD8A,EPCAM,MKI67\nC1,10,20,12,0,9,4\nC2,15,22,10,0,8,3\nC3,50,60,0,14,0,1\nC4,52,61,0,16,0,0`;
  const parsedCsv = parseSingleCellCsv(csv);
  assert.equal(parsedCsv.barcodes.length, 4);
  assert.equal(parsedCsv.genes.length, 4);
  assert.equal(parsedCsv.spatialCoords?.[0]?.[0], 10);

  // 10x MatrixMarket (.mtx) parser check (3 genes x 3 cells)
  const mtx = `%%MatrixMarket matrix coordinate integer general\n3 3 5\n1 1 8\n2 1 5\n2 2 1\n3 2 11\n1 3 4`;
  const parsedMtx = parse10xMatrixMarket({
    mtxText: mtx,
    featuresText: 'EGFR\nEPCAM\nCD8A',
    barcodesText: 'BARCODE_1\nBARCODE_2\nBARCODE_3',
  });
  assert.equal(parsedMtx.barcodes.length, 3);
  assert.equal(parsedMtx.genes.length, 3);
  assert.equal(parsedMtx.matrix[0][0], 8);
  assert.equal(parsedMtx.matrix[1][2], 11);
  assert.equal(parsedMtx.matrix[2][0], 4);
});

test('3D Protein Structure Parser: extracts C-alpha backbone, HETATM ligand, and binding pocket centroid', () => {
  assert.ok(ONCOLOGY_TARGET_CATALOG.some((t) => t.pdbId === '1M17'));
  assert.ok(ONCOLOGY_TARGET_CATALOG.some((t) => t.pdbId === '6OIM'));

  const miniPdb = [
    'HEADER    TRANSFERASE                             01-JAN-26   1TST',
    'TITLE     SYNTHETIC KINASE TEST DOMAIN',
    'HELIX    1   1 ALA A    1  ALA A    4  1',
    'ATOM      1  CA  ALA A   1      10.000  10.000  10.000  1.00 20.00           C',
    'ATOM      2  CA  GLY A   2      13.800  10.200  10.500  1.00 22.00           C',
    'ATOM      3  CA  LEU A   3      17.400  11.000  11.200  1.00 18.00           C',
    'HETATM   10  C1  AQ4 A 999      13.000  11.000  10.800  1.00 15.00           C',
    'HETATM   11  C2  AQ4 A 999      14.000  11.000  10.800  1.00 15.00           C',
    'HETATM   12  C3  AQ4 A 999      15.000  12.000  10.800  1.00 15.00           C',
    'HETATM   13  N1  AQ4 A 999      14.000  13.000  10.800  1.00 15.00           N',
    'HETATM   14  C4  AQ4 A 999      13.000  12.000  10.800  1.00 15.00           C',
    'HETATM   15  O1  AQ4 A 999      15.000  11.000  10.800  1.00 15.00           O',
    'HETATM   16  C5  AQ4 A 999      14.000  12.000  10.800  1.00 15.00           C',
    'END',
  ].join('\n');

  const parsed = parsePdbStructure(miniPdb, { source: 'rcsb_pdb', identifier: '1TST' });
  assert.equal(parsed.backbone.length, 3);
  assert.equal(parsed.ligandAtoms.length, 7);
  assert.equal(parsed.ligandCode, 'AQ4');
  assert.ok(Math.abs(parsed.pocketCenter[0] - 14.0) < 0.05);
});

test('Somatic Variant Actionability: parses VCF v4.2 and flags EGFR T790M resistance + KRAS G12C sensitivity', async () => {
  const parsed = parseVcfVariants(SAMPLE_NSCLC_VCF);
  assert.equal(parsed.length, 5);
  assert.equal(parsed[1].gene, 'EGFR');
  assert.equal(parsed[1].hgvsP, 'p.T790M');
  assert.equal(parsed[1].vafPct, 22);

  const summary = await annotateSomaticVariants({
    vcfOrVariantText: SAMPLE_NSCLC_VCF,
    cancerType: 'Non-Small Cell Lung Cancer',
    queryLiveDatabases: false,
  });

  assert.equal(summary.totalVariantsParsed, 5);
  assert.ok(summary.tier1Count >= 4);
  assert.ok(summary.resistanceFlags.some((f) => f.includes('T790M')));
  const kras = summary.variants.find((v) => v.variant.gene === 'KRAS');
  assert.ok(kras?.sensitiveTherapies.some((t) => /Sotorasib|Adagrasib/i.test(t.drug)));
});

test('DICOM Part 10 Binary Parser & RECIST 1.1 Response Assessment', () => {
  // Build a minimal valid Explicit VR Little Endian DICOM Part 10 buffer (4x4 16-bit CT)
  const parts: Buffer[] = [];
  parts.push(Buffer.alloc(128, 0));
  parts.push(Buffer.from('DICM', 'ascii'));

  const addTagShort = (group: number, el: number, vr: string, valBuf: Buffer) => {
    const hdr = Buffer.alloc(8);
    hdr.writeUInt16LE(group, 0);
    hdr.writeUInt16LE(el, 2);
    hdr.write(vr, 4, 2, 'ascii');
    hdr.writeUInt16LE(valBuf.length, 6);
    parts.push(hdr, valBuf);
  };

  addTagShort(0x0008, 0x0060, 'CS', Buffer.from('CT', 'ascii'));
  addTagShort(0x0008, 0x0020, 'DA', Buffer.from('20260401', 'ascii'));
  const rowsBuf = Buffer.alloc(2);
  rowsBuf.writeUInt16LE(4, 0);
  addTagShort(0x0028, 0x0010, 'US', rowsBuf);
  const colsBuf = Buffer.alloc(2);
  colsBuf.writeUInt16LE(4, 0);
  addTagShort(0x0028, 0x0011, 'US', colsBuf);
  const bitsBuf = Buffer.alloc(2);
  bitsBuf.writeUInt16LE(16, 0);
  addTagShort(0x0028, 0x0100, 'US', bitsBuf);
  addTagShort(0x0028, 0x1052, 'DS', Buffer.from('-1024 ', 'ascii'));
  addTagShort(0x0028, 0x1053, 'DS', Buffer.from('1 ', 'ascii'));

  // OW PixelData tag (long explicit VR format: 2 reserved + 4 byte length)
  const pxData = Buffer.alloc(16 * 2);
  for (let i = 0; i < 16; i++) pxData.writeUInt16LE(1024 + i * 10, i * 2);
  const pxHdr = Buffer.alloc(12);
  pxHdr.writeUInt16LE(0x7fe0, 0);
  pxHdr.writeUInt16LE(0x0010, 2);
  pxHdr.write('OW', 4, 2, 'ascii');
  pxHdr.writeUInt16LE(0, 6);
  pxHdr.writeUInt32LE(pxData.length, 8);
  parts.push(pxHdr, pxData);

  const dcm = parseDicomBuffer(Buffer.concat(parts));
  assert.equal(dcm.modality, 'CT');
  assert.equal(dcm.rows, 4);
  assert.equal(dcm.columns, 4);
  assert.equal(dcm.pixels[0], 0); // 1024 * 1 - 1024 = 0 HU
  assert.equal(dcm.pixels[15], 150);

  // RECIST 1.1 checks
  assert.equal(computeRecist11Response(34, 34, 21.2).category, 'PR');
  assert.equal(computeRecist11Response(34, 20, 26.0).category, 'PD');
  assert.equal(computeRecist11Response(34, 34, 0).category, 'CR');
  assert.equal(computeRecist11Response(34, 34, 30).category, 'SD');

  // Reference phantom CT stack check
  const refStack = generateReferenceCtStack();
  assert.equal(refStack.timepoints.length, 3);
  assert.equal(refStack.timepoints[0].slices.length, 5);
  assert.equal(refStack.timepoints[0].slices[0].isReferencePhantom, true);
});

test('LIMS SSRF Policy, Benchling PHI-Redacted Export, and 21 CFR Part 11 Cryptographic E-Sign-Off', async () => {
  // SSRF blocking checks
  assert.throws(() => validateExternalLimsUrl('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validateExternalLimsUrl('http://127.0.0.1:8080/internal'));
  assert.throws(() => validateExternalLimsUrl('http://10.0.0.5/omero'));
  assert.throws(() => validateExternalLimsUrl('file:///etc/passwd'));
  assert.doesNotThrow(() => validateExternalLimsUrl('https://idr.openmicroscopy.org'));

  // Benchling PHI-redacted ELN protocol export
  const eln = await buildAndExportBenchlingProtocol({
    title: 'Validation Assay for Patient Name: Jane Doe (SSN 123-45-6789)',
    objective: 'Contact jane.doe@hospital.org regarding MRN-881234 response.',
    cellModel: 'PC-9',
    perturbation: 'Osimertinib 1 uM',
    reagents: ['RPMI-1640'],
    steps: ['Seed 2500 cells'],
    pushToBenchling: false,
  });
  assert.ok(eln.phiRedaction.findingsScrubbed >= 3);
  assert.ok(!eln.markdown.includes('123-45-6789'));
  assert.ok(!eln.markdown.includes('jane.doe@hospital.org'));

  // 21 CFR Part 11 E-Sign-Off + Password Verification + Tamper Detection
  const testUserId = newId('usr');
  const testPass = 'CurePart11Test!2026';
  const hash = bcrypt.hashSync(testPass, 6);
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, title, institution)
     VALUES (?, ?, 'Dr. Signoff Tester', ?, 'principal_investigator', 'PI', 'Test Institute')`
  ).run(testUserId, `signoff_${testUserId}@example.org`, hash);

  try {
    // Reject wrong password
    assert.throws(() =>
      createElectronicSignature({
        entityType: 'pathology_report',
        entityId: 'slide_99',
        entityTitle: 'Slide 99',
        signerUserId: testUserId,
        password: 'WrongPassword!',
        meaning: 'Approved',
        payloadSnapshot: { cellCount: 412 },
      })
    );

    const sig = createElectronicSignature({
      entityType: 'pathology_report',
      entityId: 'slide_99',
      entityTitle: 'Slide 99',
      signerUserId: testUserId,
      password: testPass,
      meaning: 'Approved',
      comment: 'Verified H&E concordance',
      payloadSnapshot: { cellCount: 412 },
    });

    const verifiedOk = verifyElectronicSignature(sig.id);
    assert.equal(verifiedOk.valid, true);
    assert.equal(verifiedOk.tampered, false);

    // Simulate database tampering of the signed meaning and confirm HMAC catches it
    db.prepare('UPDATE electronic_signatures SET meaning = ? WHERE id = ?').run('Rejected', sig.id);
    const verifiedTampered = verifyElectronicSignature(sig.id);
    assert.equal(verifiedTampered.valid, false);
    assert.equal(verifiedTampered.tampered, true);

    db.prepare('DELETE FROM electronic_signatures WHERE id = ?').run(sig.id);
  } finally {
    db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
  }
});
