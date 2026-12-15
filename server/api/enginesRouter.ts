import { Router } from 'express';
import fs from 'node:fs';
import { db, newId, writeAuditLog } from '../db.js';
import { requireAuth, optionalAuth, hasProjectAccess, canAccessRecord, listAccessibleProjectIds } from '../auth.js';
import {
  analyzeCellularImage,
  generateSyntheticCellularBenchmarkPhantom,
} from '../engines/cellularEngine.js';
import {
  analyzeFasta,
  analyzeFastq,
  alignPairwiseSequences,
} from '../engines/genomicEngine.js';
import {
  computeBiomarkerRoc,
  rankBiomarkerFeatures,
} from '../engines/biomarkerEngine.js';
import { analyzeDrugCompound } from '../engines/drugDiscoveryEngine.js';
import { lookupPharmacologyTargets } from '../services/bioConnectors.js';
import { parseDatasetContent } from '../services/analytics.js';
import { recordAnalysisProvenance } from '../validation/verificationEngine.js';
import { sha256File, sha256Hex } from '../security/crypto.js';

export const enginesRouter = Router();

// =========================================================================
// ENGINE A: CELLULAR IMAGE SEGMENTATION & MORPHOLOGY
// =========================================================================

enginesRouter.get('/engines/cellular/benchmark-phantom', optionalAuth, (req, res) => {
  const width = Math.max(64, Math.min(256, Number(req.query.width) || 160));
  const height = Math.max(64, Math.min(256, Number(req.query.height) || 160));

  const phantom = generateSyntheticCellularBenchmarkPhantom({ width, height });
  res.json({
    isSyntheticBenchmark: true,
    disclaimer:
      'EXPLICITLY LABELLED SYNTHETIC CALIBRATION PHANTOM — generated deterministically for algorithm verification only; not real patient histology.',
    width: phantom.width,
    height: phantom.height,
    groundTruthCount: phantom.groundTruth.length,
    groundTruth: phantom.groundTruth,
    pixels: Array.from(phantom.rgba),
  });
});

enginesRouter.post('/engines/cellular/analyze', requireAuth, (req, res) => {
  try {
    const {
      projectId,
      imageId,
      width,
      height,
      pixels,
      channelMode,
      stainMode,
      micronsPerPixel,
      minCellAreaPx,
      maxCellAreaPx,
      manualThreshold,
      useSyntheticBenchmark,
      benchmarkSeed,
    } = req.body ?? {};

    if (projectId) {
      const access = hasProjectAccess(req.user, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason });
    }

    let analysisWidth = Number(width);
    let analysisHeight = Number(height);
    let pixelArray: number[] | Uint8Array | Uint8ClampedArray;
    let effectiveChannelMode: 'rgba' | 'grayscale' = channelMode === 'grayscale' ? 'grayscale' : 'rgba';
    let groundTruthSummary: { expectedCells: number; isSyntheticBenchmark: boolean } | null = null;

    if (useSyntheticBenchmark) {
      const phantom = generateSyntheticCellularBenchmarkPhantom({
        width: 160,
        height: 160,
      });
      analysisWidth = phantom.width;
      analysisHeight = phantom.height;
      pixelArray = phantom.rgba;
      effectiveChannelMode = 'rgba';
      groundTruthSummary = { expectedCells: phantom.groundTruth.length, isSyntheticBenchmark: true };
    } else {
      if (!Array.isArray(pixels) || !Number.isFinite(analysisWidth) || !Number.isFinite(analysisHeight)) {
        return res.status(400).json({
          error: 'Valid width, height, and pixels array are required for cellular analysis.',
        });
      }
      if (analysisWidth * analysisHeight > 512 * 512) {
        return res.status(400).json({
          error: 'Downsample slide canvas to <= 512x512 pixels before deterministic segmentation.',
        });
      }
      pixelArray = pixels;
    }

    const result = analyzeCellularImage({
      width: analysisWidth,
      height: analysisHeight,
      pixels: pixelArray,
      channelMode: effectiveChannelMode,
      stainMode:
        stainMode === 'grayscale_dark' || stainMode === 'fluorescence_bright'
          ? stainMode
          : 'he_hematoxylin',
      micronsPerPixel: Number(micronsPerPixel) || 0.25,
      minCellAreaPx: minCellAreaPx ? Number(minCellAreaPx) : undefined,
      maxCellAreaPx: maxCellAreaPx ? Number(maxCellAreaPx) : undefined,
      manualThreshold:
        manualThreshold !== undefined && manualThreshold !== null && manualThreshold !== ''
          ? Number(manualThreshold)
          : null,
    });

    const id = newId('cell');
    let validImageId: string | null = null;
    if (imageId) {
      const imgRow = db
        .prepare('SELECT id, project_id, user_id FROM pathology_images WHERE id = ?')
        .get(String(imageId)) as { id: string; project_id: string | null; user_id: string } | undefined;
      if (!imgRow) {
        return res.status(404).json({ error: 'Referenced pathology slide not found.' });
      }
      const imgAccess = canAccessRecord(req.user, imgRow, 'researcher');
      if (!imgAccess.allowed) {
        return res.status(403).json({ error: imgAccess.reason || 'Access denied to referenced pathology slide.' });
      }
      validImageId = imgRow.id;
    }

    db.prepare(
      `INSERT INTO cellular_analyses (
        id, project_id, image_id, user_id, method, microns_per_pixel, cell_count,
        cell_density_per_mm2, mean_cell_area_um2, mean_circularity, nuclear_area_fraction,
        threshold_used, evidence_level, parameters_json, cells_json, summary_json, execution_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      projectId || null,
      validImageId,
      req.user!.id,
      result.method,
      result.micronsPerPixel,
      result.cellCount,
      result.cellDensityPerMm2,
      result.summary.meanAreaUm2,
      result.summary.meanCircularity,
      result.nuclearAreaFractionPct,
      result.thresholdUsed,
      result.evidenceLevel,
      JSON.stringify({
        width: result.width,
        height: result.height,
        stainMode: stainMode || 'he_hematoxylin',
        micronsPerPixel: result.micronsPerPixel,
        useSyntheticBenchmark: Boolean(useSyntheticBenchmark),
      }),
      JSON.stringify(result.cells.slice(0, 600)),
      JSON.stringify(result.summary),
      result.executionMs
    );

    const provenanceId = recordAnalysisProvenance({
      projectId: projectId || null,
      userId: req.user!.id,
      engineName: result.engine,
      analysisType: useSyntheticBenchmark ? 'cellular_segmentation_synthetic_benchmark' : 'cellular_segmentation',
      modelVersion: result.modelVersion,
      evidenceLevel: result.evidenceLevel,
      parameters: {
        width: result.width,
        height: result.height,
        stainMode: stainMode || 'he_hematoxylin',
        micronsPerPixel: result.micronsPerPixel,
        imageId: validImageId,
      },
      outputSummary: {
        analysisId: id,
        cellCount: result.cellCount,
        cellDensityPerMm2: result.cellDensityPerMm2,
        meanAreaUm2: result.summary.meanAreaUm2,
        meanCircularity: result.summary.meanCircularity,
      },
      executionMs: result.executionMs,
    });

    writeAuditLog({
      userId: req.user!.id,
      projectId: projectId || null,
      action: 'cellular_analysis.run',
      entityType: 'cellular_analysis',
      entityId: id,
      details: { cellCount: result.cellCount, method: result.method, provenanceId },
      ipAddress: req.ip,
    });

    res.status(201).json({
      id,
      provenanceId,
      groundTruthSummary,
      analysis: result,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Cellular analysis failed.' });
  }
});

enginesRouter.get('/engines/cellular/history', requireAuth, (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const imageId = typeof req.query.imageId === 'string' ? req.query.imageId : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }
  if (imageId) {
    const imgRow = db
      .prepare('SELECT id, project_id, user_id FROM pathology_images WHERE id = ?')
      .get(imageId) as { id: string; project_id: string | null; user_id: string } | undefined;
    if (!imgRow) return res.status(404).json({ error: 'Pathology slide not found.' });
    const imgAccess = canAccessRecord(req.user, imgRow, 'read_only');
    if (!imgAccess.allowed) return res.status(403).json({ error: imgAccess.reason || 'Access denied.' });
  }

  let rows: unknown[];
  if (imageId) {
    rows = db
      .prepare('SELECT * FROM cellular_analyses WHERE image_id = ? ORDER BY created_at DESC LIMIT 25')
      .all(imageId);
  } else if (projectId) {
    rows = db
      .prepare('SELECT * FROM cellular_analyses WHERE project_id = ? ORDER BY created_at DESC LIMIT 25')
      .all(projectId);
  } else if (req.user!.role === 'administrator') {
    rows = db.prepare('SELECT * FROM cellular_analyses ORDER BY created_at DESC LIMIT 25').all();
  } else {
    const accessibleIds = listAccessibleProjectIds(req.user);
    if (accessibleIds.length > 0) {
      const ph = accessibleIds.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM cellular_analyses
           WHERE project_id IN (${ph}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT 25`
        )
        .all(...accessibleIds, req.user!.id);
    } else {
      rows = db
        .prepare('SELECT * FROM cellular_analyses WHERE project_id IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT 25')
        .all(req.user!.id);
    }
  }

  res.json({
    analyses: (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      parameters: JSON.parse(String(r.parameters_json || '{}')),
      summary: JSON.parse(String(r.summary_json || '{}')),
      cells: JSON.parse(String(r.cells_json || '[]')),
    })),
  });
});

// =========================================================================
// ENGINE B: GENOMIC SEQUENCE ANALYSIS & PAIRWISE ALIGNMENT
// =========================================================================

enginesRouter.post('/engines/genomic/parse', requireAuth, (req, res) => {
  try {
    const { projectId, name, format, content, saveRecord } = req.body ?? {};
    if (projectId) {
      const access = hasProjectAccess(req.user, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason });
    }
    if (typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ error: 'FASTA or FASTQ sequence text is required.' });
    }
    if (content.length > 4_000_000) {
      return res.status(400).json({ error: 'Sequence payload exceeds 4 MB workstation limit.' });
    }

    const trimmed = content.trim();
    const detectedFormat: 'fasta' | 'fastq' =
      format === 'fastq' || (!format && trimmed.startsWith('@')) ? 'fastq' : 'fasta';

    const analysis = detectedFormat === 'fastq' ? analyzeFastq(trimmed) : analyzeFasta(trimmed);
    const checksum = sha256Hex(trimmed);
    let savedId: string | null = null;

    if (saveRecord !== false) {
      savedId = newId('seq');
      const recordCount = detectedFormat === 'fastq' ? (analysis as ReturnType<typeof analyzeFastq>).readCount : (analysis as ReturnType<typeof analyzeFasta>).recordCount;
      const totalBases = detectedFormat === 'fastq' ? (analysis as ReturnType<typeof analyzeFastq>).totalBases : (analysis as ReturnType<typeof analyzeFasta>).totalLength;
      const meanPhred = detectedFormat === 'fastq' ? (analysis as ReturnType<typeof analyzeFastq>).meanPhredScore : null;
      const q30Pct = detectedFormat === 'fastq' ? (analysis as ReturnType<typeof analyzeFastq>).q30BasesPct : null;

      db.prepare(
        `INSERT INTO genomic_sequences (
          id, project_id, user_id, name, format, sha256_checksum, record_count, total_bases,
          gc_content_pct, mean_phred_score, q30_pct, summary_json, content_preview
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        savedId,
        projectId || null,
        req.user!.id,
        (name || `Sequence_${detectedFormat.toUpperCase()}_${new Date().toISOString().slice(0, 10)}`).slice(0, 140),
        detectedFormat,
        checksum,
        recordCount,
        totalBases,
        analysis.overallGcPct,
        meanPhred,
        q30Pct,
        JSON.stringify(analysis),
        trimmed.slice(0, 4000)
      );

      recordAnalysisProvenance({
        projectId: projectId || null,
        userId: req.user!.id,
        engineName: analysis.engine,
        analysisType: `genomic_${detectedFormat}_qc`,
        datasetSha256: checksum,
        modelVersion: 'genomic-bio-v2.0',
        evidenceLevel: analysis.evidenceLevel,
        parameters: { format: detectedFormat, recordCount, totalBases },
        outputSummary: {
          sequenceId: savedId,
          overallGcPct: analysis.overallGcPct,
          meanPhred,
          q30Pct,
        },
        executionMs: analysis.executionMs,
      });

      writeAuditLog({
        userId: req.user!.id,
        projectId: projectId || null,
        action: 'genomic_sequence.analyzed',
        entityType: 'genomic_sequence',
        entityId: savedId,
        details: { format: detectedFormat, recordCount, totalBases, sha256: checksum.slice(0, 16) },
        ipAddress: req.ip,
      });
    }

    res.status(201).json({
      id: savedId,
      sha256: checksum,
      format: detectedFormat,
      analysis,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Genomic parsing failed.' });
  }
});

enginesRouter.post('/engines/genomic/align', requireAuth, (req, res) => {
  try {
    const { projectId, querySeq, targetSeq, algorithm, matchScore, mismatchScore, gapPenalty } = req.body ?? {};
    if (projectId) {
      const access = hasProjectAccess(req.user, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason });
    }
    if (typeof querySeq !== 'string' || typeof targetSeq !== 'string') {
      return res.status(400).json({ error: 'querySeq and targetSeq strings are required.' });
    }

    const result = alignPairwiseSequences({
      query: querySeq,
      target: targetSeq,
      mode: algorithm === 'local' ? 'local' : 'global',
      matchScore: Number.isFinite(Number(matchScore)) ? Number(matchScore) : undefined,
      mismatchPenalty: Number.isFinite(Number(mismatchScore)) ? Number(mismatchScore) : undefined,
      gapPenalty: Number.isFinite(Number(gapPenalty)) ? Number(gapPenalty) : undefined,
    });

    const provenanceId = recordAnalysisProvenance({
      projectId: projectId || null,
      userId: req.user!.id,
      engineName: result.engine,
      analysisType: result.algorithm,
      modelVersion: 'genomic-bio-v2.0',
      evidenceLevel: result.evidenceLevel,
      parameters: {
        algorithm: result.algorithm,
        queryLen: querySeq.length,
        targetLen: targetSeq.length,
        scoring: result.scoring,
      },
      outputSummary: {
        score: result.score,
        identityPct: result.identityPct,
        matches: result.matches,
        mismatches: result.mismatches,
        gaps: result.gaps,
      },
      executionMs: result.executionMs,
    });

    res.json({ provenanceId, alignment: result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Pairwise alignment failed.' });
  }
});

enginesRouter.get('/engines/genomic/sequences', requireAuth, (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }
  let rows: unknown[];
  if (projectId) {
    rows = db
      .prepare('SELECT * FROM genomic_sequences WHERE project_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(projectId);
  } else if (req.user!.role === 'administrator') {
    rows = db.prepare('SELECT * FROM genomic_sequences ORDER BY created_at DESC LIMIT 40').all();
  } else {
    const accessibleIds = listAccessibleProjectIds(req.user);
    if (accessibleIds.length > 0) {
      const ph = accessibleIds.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM genomic_sequences
           WHERE project_id IN (${ph}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT 40`
        )
        .all(...accessibleIds, req.user!.id);
    } else {
      rows = db
        .prepare('SELECT * FROM genomic_sequences WHERE project_id IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT 40')
        .all(req.user!.id);
    }
  }

  res.json({
    sequences: (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      summary: JSON.parse(String(r.summary_json || '{}')),
    })),
  });
});

enginesRouter.delete('/engines/genomic/sequences/:id', requireAuth, (req, res) => {
  const existing = db.prepare('SELECT * FROM genomic_sequences WHERE id = ?').get(req.params.id) as
    | { id: string; project_id: string | null; user_id: string }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Genomic sequence record not found.' });
  if (existing.project_id) {
    const access = hasProjectAccess(req.user, existing.project_id, 'researcher');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  } else if (existing.user_id !== req.user!.id && req.user!.role !== 'administrator') {
    return res.status(403).json({ error: 'Only the owner or administrator may delete this sequence record.' });
  }
  db.prepare('DELETE FROM genomic_sequences WHERE id = ?').run(existing.id);
  writeAuditLog({
    userId: req.user!.id,
    projectId: existing.project_id,
    action: 'genomic_sequence.deleted',
    entityType: 'genomic_sequence',
    entityId: existing.id,
    ipAddress: req.ip,
  });
  res.json({ deleted: true, id: existing.id });
});

// =========================================================================
// ENGINE C: BIOMARKER ROC / AUC & FEATURE RANKING
// =========================================================================

enginesRouter.post('/engines/biomarker/roc', requireAuth, (req, res) => {
  try {
    const { datasetId, featureCol, labelCol, positiveLabel } = req.body ?? {};
    if (!datasetId || !featureCol || !labelCol || positiveLabel === undefined) {
      return res.status(400).json({ error: 'datasetId, featureCol, labelCol, and positiveLabel are required.' });
    }
    const ds = db.prepare('SELECT * FROM research_datasets WHERE id = ?').get(datasetId) as
      | { id: string; project_id: string | null; user_id: string; file_path: string; original_filename: string; format: string; name: string }
      | undefined;
    if (!ds) return res.status(404).json({ error: 'Dataset not found.' });
    const access = canAccessRecord(req.user, ds, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    if (!fs.existsSync(ds.file_path)) {
      return res.status(404).json({ error: 'Dataset file missing on disk.' });
    }

    const parsed = parseDatasetContent(
      fs.readFileSync(ds.file_path, 'utf8'),
      ds.original_filename || ds.file_path
    );
    const result = computeBiomarkerRoc({
      rows: parsed.rows,
      featureCol,
      labelCol,
      positiveLabel: String(positiveLabel),
    });

    const sha = sha256File(ds.file_path);
    const provenanceId = recordAnalysisProvenance({
      projectId: ds.project_id,
      userId: req.user!.id,
      engineName: result.engine,
      analysisType: 'biomarker_roc_auc',
      datasetId: ds.id,
      datasetVersion: 1,
      datasetSha256: sha,
      modelVersion: 'biomarker-roc-v2.0',
      evidenceLevel: result.evidenceLevel,
      parameters: { featureCol, labelCol, positiveLabel },
      outputSummary: {
        auc: result.auc,
        ci95: [result.aucCi95Low, result.aucCi95High],
        optimalThreshold: result.optimalCutoff.threshold,
        sensitivity: result.optimalCutoff.sensitivity,
        specificity: result.optimalCutoff.specificity,
        f1Score: result.optimalCutoff.f1Score,
      },
      executionMs: result.executionMs,
    });

    res.json({ provenanceId, datasetSha256: sha, roc: result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Biomarker ROC analysis failed.' });
  }
});

enginesRouter.post('/engines/biomarker/rank', requireAuth, (req, res) => {
  try {
    const { datasetId, labelCol, positiveLabel, candidateCols } = req.body ?? {};
    if (!datasetId || !labelCol || positiveLabel === undefined) {
      return res.status(400).json({ error: 'datasetId, labelCol, and positiveLabel are required.' });
    }
    const ds = db.prepare('SELECT * FROM research_datasets WHERE id = ?').get(datasetId) as
      | { id: string; project_id: string | null; user_id: string; file_path: string; original_filename: string; format: string }
      | undefined;
    if (!ds) return res.status(404).json({ error: 'Dataset not found.' });
    const access = canAccessRecord(req.user, ds, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });
    if (!fs.existsSync(ds.file_path)) {
      return res.status(404).json({ error: 'Dataset file missing on disk.' });
    }

    const parsed = parseDatasetContent(
      fs.readFileSync(ds.file_path, 'utf8'),
      ds.original_filename || ds.file_path
    );
    const started = Date.now();
    const numericCols = Array.isArray(candidateCols) && candidateCols.length > 0
      ? candidateCols.map(String)
      : parsed.variables.filter((v) => v.dataType === 'numeric').map((v) => v.name);

    const rankOutput = rankBiomarkerFeatures({
      rows: parsed.rows,
      numericCols,
      labelCol,
      positiveLabel: String(positiveLabel),
    });

    const elapsed = Date.now() - started;
    const sha = sha256File(ds.file_path);
    const provenanceId = recordAnalysisProvenance({
      projectId: ds.project_id,
      userId: req.user!.id,
      engineName: 'ENGINE_C_BIOMARKER_RESEARCH',
      analysisType: 'biomarker_multifeature_ranking',
      datasetId: ds.id,
      datasetVersion: 1,
      datasetSha256: sha,
      modelVersion: 'biomarker-roc-v2.0',
      evidenceLevel: 'LEVEL_3',
      parameters: { labelCol, positiveLabel, evaluatedFeatures: numericCols.length },
      outputSummary: {
        topFeature: rankOutput.rankings[0]?.featureName ?? null,
        topAuc: rankOutput.rankings[0]?.auc ?? null,
      },
      executionMs: elapsed,
    });

    res.json({
      provenanceId,
      datasetSha256: sha,
      evidenceLevel: 'LEVEL_3',
      disclaimer: rankOutput.disclaimer,
      rankings: rankOutput.rankings,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Biomarker feature ranking failed.' });
  }
});

// =========================================================================
// ENGINE E: DRUG DISCOVERY SMILES & MOLECULAR DESCRIPTORS
// =========================================================================

enginesRouter.post('/engines/drug/analyze', requireAuth, async (req, res) => {
  try {
    const { projectId, name, smiles, enrichExternal, saveCompound } = req.body ?? {};
    if (projectId) {
      const access = hasProjectAccess(req.user, projectId, 'researcher');
      if (!access.allowed) return res.status(403).json({ error: access.reason });
    }
    if (typeof smiles !== 'string' || !smiles.trim()) {
      return res.status(400).json({ error: 'A valid SMILES string is required.' });
    }

    const descriptors = analyzeDrugCompound({
      name: typeof name === 'string' && name.trim() ? name.trim() : 'Candidate Compound',
      smiles: smiles.trim(),
    });

    let externalBioactivity: Awaited<ReturnType<typeof lookupPharmacologyTargets>> | null = null;
    if (enrichExternal && typeof name === 'string' && name.trim().length >= 3) {
      externalBioactivity = await lookupPharmacologyTargets(name.trim());
    }

    let savedId: string | null = null;
    if (saveCompound !== false) {
      savedId = newId('cmp');
      db.prepare(
        `INSERT INTO drug_compounds (
          id, project_id, user_id, name, smiles, chembl_id, pubchem_cid, molecular_formula,
          molecular_weight, calculated_logp, tpsa, hbd, hba, rotatable_bonds,
          lipinski_violations, veber_compliant, evidence_level, descriptors_json, external_bioactivity_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        savedId,
        projectId || null,
        req.user!.id,
        descriptors.name,
        descriptors.smiles,
        externalBioactivity?.chemblId || '',
        externalBioactivity?.pubchemCid ?? null,
        descriptors.molecularFormula,
        descriptors.molecularWeight,
        descriptors.calculatedLogP,
        descriptors.tpsa,
        descriptors.hbd,
        descriptors.hba,
        descriptors.rotatableBonds,
        descriptors.lipinski.violations,
        descriptors.veber.passed ? 1 : 0,
        descriptors.evidenceLevel,
        JSON.stringify(descriptors),
        JSON.stringify(externalBioactivity ?? {})
      );

      recordAnalysisProvenance({
        projectId: projectId || null,
        userId: req.user!.id,
        engineName: descriptors.engine,
        analysisType: 'smiles_descriptor_profiling',
        modelVersion: descriptors.modelVersion,
        evidenceLevel: descriptors.evidenceLevel,
        parameters: { name: descriptors.name, smiles: descriptors.smiles, enrichExternal: Boolean(enrichExternal) },
        outputSummary: {
          compoundId: savedId,
          formula: descriptors.molecularFormula,
          mw: descriptors.molecularWeight,
          logP: descriptors.calculatedLogP,
          tpsa: descriptors.tpsa,
          lipinskiViolations: descriptors.lipinski.violations,
        },
        references: externalBioactivity?.chemblId ? [`ChEMBL:${externalBioactivity.chemblId}`] : [],
        executionMs: descriptors.executionMs,
      });

      writeAuditLog({
        userId: req.user!.id,
        projectId: projectId || null,
        action: 'drug_compound.analyzed',
        entityType: 'drug_compound',
        entityId: savedId,
        details: { name: descriptors.name, formula: descriptors.molecularFormula, mw: descriptors.molecularWeight },
        ipAddress: req.ip,
      });
    }

    res.status(201).json({
      id: savedId,
      descriptors,
      externalBioactivity,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Compound analysis failed.' });
  }
});

enginesRouter.get('/engines/drug/compounds', requireAuth, (req, res) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  if (projectId) {
    const access = hasProjectAccess(req.user, projectId, 'read_only');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  }
  let rows: unknown[];
  if (projectId) {
    rows = db
      .prepare('SELECT * FROM drug_compounds WHERE project_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(projectId);
  } else if (req.user!.role === 'administrator') {
    rows = db.prepare('SELECT * FROM drug_compounds ORDER BY created_at DESC LIMIT 50').all();
  } else {
    const accessibleIds = listAccessibleProjectIds(req.user);
    if (accessibleIds.length > 0) {
      const ph = accessibleIds.map(() => '?').join(',');
      rows = db
        .prepare(
          `SELECT * FROM drug_compounds
           WHERE project_id IN (${ph}) OR (project_id IS NULL AND user_id = ?)
           ORDER BY created_at DESC LIMIT 50`
        )
        .all(...accessibleIds, req.user!.id);
    } else {
      rows = db
        .prepare('SELECT * FROM drug_compounds WHERE project_id IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT 50')
        .all(req.user!.id);
    }
  }

  res.json({
    compounds: (rows as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      descriptors: JSON.parse(String(r.descriptors_json || '{}')),
      externalBioactivity: JSON.parse(String(r.external_bioactivity_json || '{}')),
    })),
  });
});

enginesRouter.delete('/engines/drug/compounds/:id', requireAuth, (req, res) => {
  const existing = db.prepare('SELECT * FROM drug_compounds WHERE id = ?').get(req.params.id) as
    | { id: string; project_id: string | null; user_id: string }
    | undefined;
  if (!existing) return res.status(404).json({ error: 'Compound record not found.' });
  if (existing.project_id) {
    const access = hasProjectAccess(req.user, existing.project_id, 'researcher');
    if (!access.allowed) return res.status(403).json({ error: access.reason });
  } else if (existing.user_id !== req.user!.id && req.user!.role !== 'administrator') {
    return res.status(403).json({ error: 'Only the owner or administrator may delete this compound.' });
  }
  db.prepare('DELETE FROM drug_compounds WHERE id = ?').run(existing.id);
  writeAuditLog({
    userId: req.user!.id,
    projectId: existing.project_id,
    action: 'drug_compound.deleted',
    entityType: 'drug_compound',
    entityId: existing.id,
    ipAddress: req.ip,
  });
  res.json({ deleted: true, id: existing.id });
});

// =========================================================================
// DATASET IMMUTABLE VERSIONING & SHA-256 INTEGRITY
// =========================================================================

enginesRouter.get('/datasets/:id/versions', requireAuth, (req, res) => {
  const ds = db.prepare('SELECT * FROM research_datasets WHERE id = ?').get(req.params.id) as
    | {
        id: string;
        project_id: string | null;
        file_path: string;
        row_count: number;
        col_count: number;
        user_id: string;
      }
    | undefined;
  if (!ds) return res.status(404).json({ error: 'Dataset not found.' });
  const access = canAccessRecord(req.user, ds, 'read_only');
  if (!access.allowed) return res.status(403).json({ error: access.reason || 'Access denied.' });

  let versions = db
    .prepare('SELECT * FROM dataset_versions WHERE dataset_id = ? ORDER BY version_number DESC')
    .all(ds.id) as Array<Record<string, unknown>>;

  // Backfill v1 checksum transparently for datasets uploaded prior to migration 002
  if (versions.length === 0 && fs.existsSync(ds.file_path)) {
    const sha = sha256File(ds.file_path);
    const verId = newId('dsv');
    db.prepare(
      `INSERT OR IGNORE INTO dataset_versions (id, dataset_id, version_number, sha256_checksum, file_path, row_count, col_count, change_note, created_by)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(verId, ds.id, sha, ds.file_path, ds.row_count, ds.col_count, 'Verified immutable baseline snapshot', ds.user_id);

    versions = db
      .prepare('SELECT * FROM dataset_versions WHERE dataset_id = ? ORDER BY version_number DESC')
      .all(ds.id) as Array<Record<string, unknown>>;
  }

  res.json({ datasetId: ds.id, versions });
});
