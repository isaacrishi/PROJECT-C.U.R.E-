import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDrugCompound } from '../server/engines/drugDiscoveryEngine.js';

test('Engine E: Aspirin SMILES benchmark (C9H8O4, MW ~180.16, 1 ring, Lipinski compliant)', () => {
  const res = analyzeDrugCompound({
    name: 'Aspirin',
    smiles: 'CC(=O)Oc1ccccc1C(=O)O',
  });

  assert.equal(res.evidenceLevel, 'LEVEL_4');
  assert.equal(res.molecularFormula, 'C9H8O4');
  assert.ok(Math.abs(res.molecularWeight - 180.16) < 0.2, `Unexpected MW: ${res.molecularWeight}`);
  assert.equal(res.ringCount, 1);
  assert.equal(res.hbd, 1);
  assert.equal(res.hba, 4);
  assert.equal(res.lipinski.passed, true);
  assert.equal(res.lipinski.violations, 0);
  assert.equal(res.veber.passed, true);
  assert.equal(res.graph.atoms.length, 13);
  assert.ok(res.graph.atoms.every((a) => Number.isFinite(a.x) && Number.isFinite(a.y)));
});

test('Engine E: Caffeine SMILES benchmark (C8H10N4O2, MW ~194.19, 2 rings)', () => {
  const res = analyzeDrugCompound({
    name: 'Caffeine',
    smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C',
  });

  assert.equal(res.molecularFormula, 'C8H10N4O2');
  assert.ok(Math.abs(res.molecularWeight - 194.19) < 0.3, `Unexpected MW: ${res.molecularWeight}`);
  assert.equal(res.ringCount, 2);
  assert.equal(res.hbd, 0);
  assert.equal(res.lipinski.passed, true);
});

test('Engine E: Erlotinib oncology kinase inhibitor SMILES profiling', () => {
  const res = analyzeDrugCompound({
    name: 'Erlotinib',
    smiles: 'COCCOc1cc2ncnc(Nc3cccc(C#C)c3)c2cc1OCCOC',
  });

  assert.equal(res.molecularFormula, 'C22H23N3O4');
  assert.ok(Math.abs(res.molecularWeight - 393.44) < 0.3, `Unexpected MW: ${res.molecularWeight}`);
  assert.equal(res.ringCount, 3);
  assert.equal(res.lipinski.passed, true);
  assert.equal(res.veber.passed, true);
});

test('Engine E: rejects invalid or unclosed ring SMILES cleanly', () => {
  assert.throws(() => analyzeDrugCompound({ name: 'Broken', smiles: 'CC1CCC' }));
  assert.throws(() => analyzeDrugCompound({ name: 'Empty', smiles: '   ' }));
});
