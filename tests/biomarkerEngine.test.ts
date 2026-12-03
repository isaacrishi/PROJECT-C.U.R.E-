import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBiomarkerRoc,
  rankBiomarkerFeatures,
} from '../server/engines/biomarkerEngine.js';

test('Engine C: ROC/AUC achieves exact 1.000 on perfectly separable biomarker cohort', () => {
  const rows = [
    { group: 'Responder', marker_a: 9.2, marker_b: 5.0 },
    { group: 'Responder', marker_a: 8.7, marker_b: 4.8 },
    { group: 'Responder', marker_a: 8.1, marker_b: 5.1 },
    { group: 'Responder', marker_a: 7.5, marker_b: 4.9 },
    { group: 'NonResponder', marker_a: 2.1, marker_b: 5.2 },
    { group: 'NonResponder', marker_a: 1.8, marker_b: 4.7 },
    { group: 'NonResponder', marker_a: 2.6, marker_b: 5.0 },
    { group: 'NonResponder', marker_a: 1.4, marker_b: 4.9 },
  ];

  const roc = computeBiomarkerRoc({
    rows,
    featureCol: 'marker_a',
    labelCol: 'group',
    positiveLabel: 'Responder',
  });

  assert.equal(roc.evidenceLevel, 'LEVEL_3');
  assert.equal(roc.auc, 1);
  assert.equal(roc.optimalCutoff.sensitivity, 1);
  assert.equal(roc.optimalCutoff.specificity, 1);
  assert.equal(roc.optimalCutoff.f1Score, 1);
  assert.deepEqual(roc.optimalCutoff.confusionMatrix, { tp: 4, fp: 0, tn: 4, fn: 0 });

  const ranked = rankBiomarkerFeatures({
    rows,
    numericCols: ['marker_a', 'marker_b'],
    labelCol: 'group',
    positiveLabel: 'Responder',
  });
  assert.equal(ranked.rankings[0].featureName, 'marker_a');
  assert.equal(ranked.rankings[0].auc, 1);
  assert.ok(ranked.rankings[0].auc > ranked.rankings[1].auc);
});

test('Engine C: handles inverted direction (lower values positive) accurately', () => {
  const rows = [
    { arm: 'Sensitive', ic50: 0.2 },
    { arm: 'Sensitive', ic50: 0.4 },
    { arm: 'Sensitive', ic50: 0.6 },
    { arm: 'Resistant', ic50: 4.5 },
    { arm: 'Resistant', ic50: 6.2 },
    { arm: 'Resistant', ic50: 8.1 },
  ];

  const roc = computeBiomarkerRoc({
    rows,
    featureCol: 'ic50',
    labelCol: 'arm',
    positiveLabel: 'Sensitive',
  });

  assert.equal(roc.direction, 'lower_is_positive');
  assert.equal(roc.auc, 1);
  assert.equal(roc.optimalCutoff.sensitivity, 1);
  assert.equal(roc.optimalCutoff.specificity, 1);
});
