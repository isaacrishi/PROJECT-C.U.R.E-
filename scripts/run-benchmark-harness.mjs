#!/usr/bin/env node
/**
 * PROJECT C.U.R.E. — CLI Benchmark Harness Runner
 *
 * Usage:
 *   npm run benchmark:run                                    # Deterministic Core Engines (Engines A/B/C/E)
 *   npm run benchmark:run -- --live-cellgemma                # Deterministic + Live Local CellGemma (LINCS/DepMap)
 *   npm run benchmark:run -- --live-cellgemma --csv data.csv # Custom CSV perturbation ground-truth cohort
 *   npm run benchmark:run -- --out reports/benchmark.md      # Write publication-ready Markdown report to disk
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  formatBenchmarkMarkdownReport,
  parseCustomBenchmarkCsv,
  runCellGemmaPerturbationBenchmark,
  runDeterministicEnginesBenchmark,
} from '../server/validation/benchmarkHarness.ts';

function parseArgs(argv) {
  const args = {
    liveCellGemma: false,
    csvPath: null,
    outPath: null,
    endpointUrl: undefined,
    maxCases: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--live-cellgemma') args.liveCellGemma = true;
    else if (a === '--csv' && argv[i + 1]) args.csvPath = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.outPath = argv[++i];
    else if (a === '--endpoint' && argv[i + 1]) args.endpointUrl = argv[++i];
    else if (a === '--max-cases' && argv[i + 1]) args.maxCases = Number(argv[++i]);
  }
  return args;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log('\n==============================================================');
  console.log(' PROJECT C.U.R.E. — Scientific Benchmark Harness');
  console.log('==============================================================\n');

  const deterministic = runDeterministicEnginesBenchmark();
  console.log(
    `[Deterministic Core Engines] ${deterministic.passedCount}/${deterministic.totalCount} PASSED (${deterministic.passRatePct}%) in ${deterministic.executionMs}ms`
  );
  for (const c of deterministic.cases) {
    console.log(`  ${c.passed ? 'PASS' : 'FAIL'}  ${c.caseId} — ${c.observedSummary}`);
  }

  let cellGemma = null;
  if (opts.liveCellGemma) {
    console.log('\n[Live Local CellGemma Perturbation Suite] Invoking authoritative local weights...');
    let cohort;
    let datasetName;
    if (opts.csvPath) {
      const rawCsv = fs.readFileSync(path.resolve(opts.csvPath), 'utf8');
      cohort = parseCustomBenchmarkCsv(rawCsv);
      datasetName = `Custom CSV (${path.basename(opts.csvPath)}, n=${cohort.length})`;
    }
    try {
      cellGemma = await runCellGemmaPerturbationBenchmark({
        cohort,
        datasetName,
        endpointUrl: opts.endpointUrl,
        maxCases: opts.maxCases,
      });
      console.log(
        `[CellGemma Live] ${cellGemma.modelVersion} (${cellGemma.device}) | Concordance: ${cellGemma.meanDirectionalConcordancePct}% | Top-K Recall: ${cellGemma.meanTopKRecallPct}% | Jaccard: ${cellGemma.meanJaccardOverlap} | AUROC: ${cellGemma.sensitivityAuroc ?? 'N/A'}`
      );
    } catch (err) {
      console.error(`\n[CellGemma Live FAILED — No Mock Fabrication]\n  ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 2;
    }
  }

  const report = formatBenchmarkMarkdownReport({
    runId: `cli_${Date.now()}`,
    mode: opts.liveCellGemma && cellGemma ? 'combined' : 'deterministic_engines',
    deterministic,
    cellGemma,
  });

  if (opts.outPath) {
    const resolvedOut = path.resolve(opts.outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, report, 'utf8');
    console.log(`\nReport written to ${resolvedOut}`);
  }

  if (deterministic.passedCount !== deterministic.totalCount) {
    process.exitCode = 1;
  }
}

main();
