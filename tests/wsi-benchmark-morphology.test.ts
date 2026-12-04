import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  isGigapixelWsiFilename,
  WSI_NATIVE_EXTENSIONS,
} from '../server/api/wsiRouter.js';
import {
  CellGemmaServiceError,
  computeSpearmanRho,
  formatBenchmarkCsvReport,
  formatBenchmarkMarkdownReport,
  LINCS_DEPMAP_REFERENCE_COHORT,
  parseCustomBenchmarkCsv,
  runCellGemmaPerturbationBenchmark,
  runDeterministicEnginesBenchmark,
} from '../server/validation/benchmarkHarness.js';
import {
  buildLineageMembraneGeo,
  buildLineageNucleusGeo,
  CANCER_CELL_LINE_KEYS,
  CELL_MORPHOLOGY_ATLAS,
  computeSurfaceAnchorPoint,
  createSharedHallmarkGeometries,
  disposeSharedHallmarkGeometries,
  getCellMorphologyProfile,
  populateCellHallmarkOrganelles,
  resolveCellMorphologyKey,
} from '../src/simulation/cellMorphologyAtlas.js';

test('WSI Router: classifies native gigapixel whole-slide formats accurately', () => {
  for (const ext of ['.svs', '.ndpi', '.mrxs', '.scn', '.bif', '.tif', '.tiff']) {
    assert.ok(WSI_NATIVE_EXTENSIONS.has(ext), `Expected ${ext} in WSI_NATIVE_EXTENSIONS`);
    assert.equal(isGigapixelWsiFilename(`biopsy_40x${ext}`), true);
    assert.equal(isGigapixelWsiFilename(`biopsy_40x${ext.toUpperCase()}`), true);
  }
  assert.equal(isGigapixelWsiFilename('microscopy_field.png'), false);
  assert.equal(isGigapixelWsiFilename('microscopy_field.jpg'), false);
});

test('Benchmark Harness: deterministic Engines A/B/C/E calibration suite passes 100%', () => {
  const result = runDeterministicEnginesBenchmark();
  assert.equal(result.totalCount, 4);
  assert.equal(result.passedCount, 4, `Expected 4/4 deterministic benchmarks to pass: ${JSON.stringify(result.cases)}`);
  assert.equal(result.passRatePct, 100);
  assert.ok(result.engineAF1 >= 0.95, `Engine A F1 should be >= 0.95, got ${result.engineAF1}`);
  assert.ok(result.engineAIoU >= 0.65, `Engine A IoU should be >= 0.65, got ${result.engineAIoU}`);
  assert.ok(result.engineCAucError < 0.002, `Engine C ROC AUC error should be < 0.002, got ${result.engineCAucError}`);
  assert.equal(result.engineELipinskiAccuracyPct, 100);

  const md = formatBenchmarkMarkdownReport({
    runId: 'bench_test_01',
    mode: 'deterministic_engines',
    deterministic: result,
  });
  assert.ok(md.includes('bench_test_01'));
  assert.ok(md.includes('DET-ENGINE-A-HE-PHANTOM'));
  assert.ok(md.includes('DET-ENGINE-E-CHEMOINFORMATICS'));

  const csv = formatBenchmarkCsvReport({
    id: 'bench_test_01',
    project_id: null,
    user_id: null,
    suite_name: result.suiteName,
    mode: 'deterministic_engines',
    dataset_name: 'test',
    dataset_sha256: 'abc',
    cellgemma_model: '',
    cellgemma_endpoint: '',
    summary: {},
    cases: result.cases,
    markdown_report: md,
    execution_ms: result.executionMs,
    created_at: new Date().toISOString(),
  });
  assert.ok(csv.includes('DET-ENGINE-A-HE-PHANTOM'));
  assert.ok(csv.split('\n').length === 5);
});

test('Benchmark Harness: curated LINCS/DepMap cohort, custom CSV parser, Spearman rho, and strict offline CellGemma refusal', async () => {
  assert.equal(LINCS_DEPMAP_REFERENCE_COHORT.length, 8);
  assert.ok(LINCS_DEPMAP_REFERENCE_COHORT.every((c) => c.citationPmid.startsWith('PMID:')));

  const parsed = parseCustomBenchmarkCsv(
    [
      'cell_line,perturbation_name,dose_or_context,expected_up,expected_down,expected_sensitivity,citation_pmid',
      'PC-9,Osimertinib,0.1 uM 24h,BCL2L11;CDKN1B,MYC;DUSP6,sensitive,PMID:25134679',
      'U87-MG,Erlotinib,1.0 uM 24h,CDKN1A,EGR1,resistant,PMID:16282176',
    ].join('\n')
  );
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0].expectedUpregulated, ['BCL2L11', 'CDKN1B']);
  assert.deepEqual(parsed[0].expectedDownregulated, ['MYC', 'DUSP6']);
  assert.equal(parsed[1].expectedSensitivity, 'resistant');

  // Monotonic positive rank correlation
  const rho = computeSpearmanRho([-1, -1, 1, 1], [-2.1, -0.8, 1.2, 2.5]);
  assert.ok(rho !== null && rho > 0.85, `Expected strong positive Spearman rho, got ${rho}`);

  // Strict non-fabrication check: unreachable local CellGemma endpoint must throw CellGemmaServiceError
  await assert.rejects(
    async () => {
      await runCellGemmaPerturbationBenchmark({
        cohort: parsed.slice(0, 1),
        endpointUrl: 'http://127.0.0.1:19999',
        timeoutMs: 3000,
      });
    },
    (err: unknown) => err instanceof CellGemmaServiceError && err.code === 'CELLGEMMA_OFFLINE'
  );
});

test('3D Cell Morphology Atlas: A–Z distinct anatomical profiles & valid procedural geometries across all 7 cancer lineages + healthy stroma', () => {
  const allKeys = [...CANCER_CELL_LINE_KEYS, 'HEALTHY_STROMA' as const];
  assert.equal(CANCER_CELL_LINE_KEYS.length, 7);

  // Every lineage must have its own distinct membrane sculpt class and hallmark organelle type
  const membraneClasses = new Set<string>();
  const hallmarkTypes = new Set<string>();
  const sharedHallmarkGeos = createSharedHallmarkGeometries();

  try {
    for (const key of allKeys) {
      const profile = CELL_MORPHOLOGY_ATLAS[key];
      assert.ok(profile, `Missing atlas profile for ${key}`);
      assert.equal(resolveCellMorphologyKey(profile.displayName), key);
      membraneClasses.add(profile.morphologyClass);
      hallmarkTypes.add(profile.hallmarkType);

      assert.ok(profile.ncRatio >= 0.25 && profile.ncRatio <= 0.72, `Invalid N:C ratio for ${key}`);
      assert.ok(profile.ultrastructureSummary.length > 30);
      assert.ok(profile.receptorSignature.length > 5);

      const memGeo = buildLineageMembraneGeo(profile.morphologyClass, 16);
      assert.ok(memGeo.attributes.position.count > 100);
      assert.ok(memGeo.attributes.normal, `Normals missing for ${key}`);
      assert.ok(memGeo.attributes.tangent, `Tangents missing for ${key}`);
      memGeo.dispose();

      const nucGeo = buildLineageNucleusGeo(profile.nucleusContour);
      assert.ok(nucGeo.attributes.position.count > 100);
      assert.ok(nucGeo.attributes.normal);
      nucGeo.dispose();

      const grp = new THREE.Group();
      const matA = new THREE.MeshStandardMaterial();
      const matB = new THREE.MeshStandardMaterial();
      populateCellHallmarkOrganelles({
        group: grp,
        profile,
        geos: sharedHallmarkGeos,
        primaryMat: matA,
        accentMat: matB,
        phaseOffset: 0.5,
      });
      assert.ok(grp.children.length > 0, `Hallmark organelles should populate for ${key}`);
      matA.dispose();
      matB.dispose();
    }

    assert.equal(membraneClasses.size, allKeys.length, 'Every cell lineage must have a unique 3D membrane morphology');
    assert.equal(hallmarkTypes.size, allKeys.length, 'Every cell lineage must have unique hallmark organelles');

    // Verify key cytological contrasts
    assert.ok(
      CELL_MORPHOLOGY_ATLAS.K562.ncRatio >= 0.64 &&
        CELL_MORPHOLOGY_ATLAS.K562.nucleusContour === 'reniform_indented',
      'K562 must exhibit high N:C (>=0.64) reniform leukemia blast nucleus'
    );
    assert.ok(
      CELL_MORPHOLOGY_ATLAS['SK-MEL-28'].nucleolusScale >= 1.5,
      'SK-MEL-28 melanoma must exhibit hypertrophic macronucleolus'
    );
    assert.ok(
      CELL_MORPHOLOGY_ATLAS['MDA-MB-231'].aspectScale[0] >= 1.6,
      'MDA-MB-231 TNBC must exhibit elongated mesenchymal spindle aspect ratio'
    );
    assert.ok(
      CELL_MORPHOLOGY_ATLAS.HCT116.aspectScale[1] >= 1.2 && CELL_MORPHOLOGY_ATLAS.HCT116.nucleusOffsetY < 0,
      'HCT116 must exhibit tall columnar aspect with basally displaced nucleus'
    );
    assert.ok(
      CELL_MORPHOLOGY_ATLAS.HEALTHY_STROMA.ncRatio <= 0.32,
      'Healthy stromal fibroblasts must have low physiological N:C ratio'
    );

    // Verify dynamic surface anchor adapts to spindle cell anisotropy
    const spindleAnchor = computeSurfaceAnchorPoint(
      new THREE.Vector3(1, 0, 0),
      getCellMorphologyProfile('MDA-MB-231 (TNBC)').aspectScale,
      0.96
    );
    assert.ok(spindleAnchor.x > 1.5, `Expected spindle +X anchor > 1.5, got ${spindleAnchor.x}`);
  } finally {
    disposeSharedHallmarkGeometries(sharedHallmarkGeos);
  }
});
