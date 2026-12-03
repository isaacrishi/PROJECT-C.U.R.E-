import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeCellularImage,
  generateSyntheticCellularBenchmarkPhantom,
} from '../server/engines/cellularEngine.js';

test('Engine A: deterministic segmentation reproduces identical results across repeated runs', () => {
  const phantom = generateSyntheticCellularBenchmarkPhantom({
    width: 160,
    height: 160,
  });

  const run1 = analyzeCellularImage({
    width: phantom.width,
    height: phantom.height,
    pixels: phantom.rgba,
    channelMode: 'rgba',
    stainMode: 'he_hematoxylin',
    micronsPerPixel: 0.25,
  });

  const run2 = analyzeCellularImage({
    width: phantom.width,
    height: phantom.height,
    pixels: phantom.rgba,
    channelMode: 'rgba',
    stainMode: 'he_hematoxylin',
    micronsPerPixel: 0.25,
  });

  assert.equal(run1.evidenceLevel, 'LEVEL_4');
  assert.equal(run1.cellCount, run2.cellCount);
  assert.equal(run1.thresholdUsed, run2.thresholdUsed);
  assert.equal(run1.summary.meanAreaUm2, run2.summary.meanAreaUm2);
  assert.equal(run1.summary.meanCircularity, run2.summary.meanCircularity);
});

test('Engine A: quantitative synthetic cellular phantom benchmark (Precision, Recall, F1)', () => {
  const phantom = generateSyntheticCellularBenchmarkPhantom({
    width: 180,
    height: 180,
  });

  const output = analyzeCellularImage({
    width: phantom.width,
    height: phantom.height,
    pixels: phantom.rgba,
    channelMode: 'rgba',
    stainMode: 'he_hematoxylin',
    micronsPerPixel: 0.25,
  });

  // Match detected cell centroids to ground-truth phantom nuclei within radius + 4px
  const matchedGt = new Set<number>();
  let tp = 0;
  for (const det of output.cells) {
    let bestIdx = -1;
    let bestDist = Infinity;
    phantom.groundTruth.forEach((gt, idx) => {
      if (matchedGt.has(idx)) return;
      const d = Math.hypot(det.centroidX - gt.cx, det.centroidY - gt.cy);
      const maxR = Math.max(gt.rx, gt.ry);
      if (d <= maxR + 4 && d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    if (bestIdx >= 0) {
      matchedGt.add(bestIdx);
      tp++;
    }
  }

  const fp = output.cells.length - tp;
  const fn = phantom.groundTruth.length - tp;
  const precision = output.cells.length > 0 ? tp / output.cells.length : 0;
  const recall = phantom.groundTruth.length > 0 ? tp / phantom.groundTruth.length : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  console.log(
    `[BENCHMARK Engine A] GT=${phantom.groundTruth.length} Detected=${output.cells.length} TP=${tp} FP=${fp} FN=${fn} | Precision=${(
      precision * 100
    ).toFixed(1)}% Recall=${(recall * 100).toFixed(1)}% F1=${(f1 * 100).toFixed(1)}% | Time=${output.executionMs}ms`
  );

  assert.ok(precision >= 0.85, `Expected Precision >= 0.85, got ${precision}`);
  assert.ok(recall >= 0.85, `Expected Recall >= 0.85, got ${recall}`);
  assert.ok(f1 >= 0.85, `Expected F1 >= 0.85, got ${f1}`);
  assert.ok(output.summary.meanCircularity > 0.5 && output.summary.meanCircularity <= 1.05);
});
