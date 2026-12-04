import type Database from 'better-sqlite3';

export interface MigrationRecord {
  version: number;
  name: string;
  applied_at: string;
}

interface MigrationDef {
  version: number;
  name: string;
  sql?: string;
  run?: (database: Database.Database) => void;
}

const MIGRATIONS: MigrationDef[] = [
  {
    version: 1,
    name: '001_baseline_schema_tracking',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `,
  },
  {
    version: 2,
    name: '002_dataset_versions_and_analysis_provenance',
    sql: `
      CREATE TABLE IF NOT EXISTS dataset_versions (
        id TEXT PRIMARY KEY,
        dataset_id TEXT NOT NULL REFERENCES research_datasets(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        sha256_checksum TEXT NOT NULL,
        file_path TEXT NOT NULL,
        row_count INTEGER NOT NULL DEFAULT 0,
        col_count INTEGER NOT NULL DEFAULT 0,
        change_note TEXT NOT NULL DEFAULT 'Initial immutable ingestion',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(dataset_id, version_number)
      );

      CREATE TABLE IF NOT EXISTS analysis_provenance (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        engine_name TEXT NOT NULL,
        analysis_type TEXT NOT NULL,
        dataset_id TEXT REFERENCES research_datasets(id) ON DELETE SET NULL,
        dataset_version INTEGER,
        dataset_sha256 TEXT DEFAULT '',
        model_version TEXT NOT NULL DEFAULT 'deterministic-v2.0',
        evidence_level TEXT NOT NULL DEFAULT 'LEVEL_4' CHECK(evidence_level IN ('LEVEL_1','LEVEL_2','LEVEL_3','LEVEL_4','LEVEL_5')),
        parameters_json TEXT NOT NULL DEFAULT '{}',
        output_summary_json TEXT NOT NULL DEFAULT '{}',
        references_json TEXT NOT NULL DEFAULT '[]',
        execution_ms INTEGER NOT NULL DEFAULT 0,
        executed_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_ds_versions_dataset ON dataset_versions(dataset_id, version_number DESC);
      CREATE INDEX IF NOT EXISTS idx_provenance_project ON analysis_provenance(project_id, executed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_provenance_engine ON analysis_provenance(engine_name, executed_at DESC);
    `,
  },
  {
    version: 3,
    name: '003_biomedical_engines_verification_and_ai_telemetry',
    sql: `
      CREATE TABLE IF NOT EXISTS cellular_analyses (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        image_id TEXT REFERENCES pathology_images(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        method TEXT NOT NULL DEFAULT 'ruifrok_otsu_connected_components',
        microns_per_pixel REAL NOT NULL DEFAULT 0.25,
        cell_count INTEGER NOT NULL DEFAULT 0,
        cell_density_per_mm2 REAL NOT NULL DEFAULT 0,
        mean_cell_area_um2 REAL NOT NULL DEFAULT 0,
        mean_circularity REAL NOT NULL DEFAULT 0,
        nuclear_area_fraction REAL NOT NULL DEFAULT 0,
        threshold_used REAL NOT NULL DEFAULT 0,
        evidence_level TEXT NOT NULL DEFAULT 'LEVEL_4',
        parameters_json TEXT NOT NULL DEFAULT '{}',
        cells_json TEXT NOT NULL DEFAULT '[]',
        summary_json TEXT NOT NULL DEFAULT '{}',
        execution_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS genomic_sequences (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        format TEXT NOT NULL CHECK(format IN ('fasta','fastq','vcf')),
        sha256_checksum TEXT NOT NULL,
        record_count INTEGER NOT NULL DEFAULT 0,
        total_bases INTEGER NOT NULL DEFAULT 0,
        gc_content_pct REAL NOT NULL DEFAULT 0,
        mean_phred_score REAL,
        q30_pct REAL,
        summary_json TEXT NOT NULL DEFAULT '{}',
        content_preview TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS drug_compounds (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        smiles TEXT NOT NULL,
        chembl_id TEXT DEFAULT '',
        pubchem_cid INTEGER,
        molecular_formula TEXT NOT NULL DEFAULT '',
        molecular_weight REAL NOT NULL DEFAULT 0,
        calculated_logp REAL NOT NULL DEFAULT 0,
        tpsa REAL NOT NULL DEFAULT 0,
        hbd INTEGER NOT NULL DEFAULT 0,
        hba INTEGER NOT NULL DEFAULT 0,
        rotatable_bonds INTEGER NOT NULL DEFAULT 0,
        lipinski_violations INTEGER NOT NULL DEFAULT 0,
        veber_compliant INTEGER NOT NULL DEFAULT 1,
        evidence_level TEXT NOT NULL DEFAULT 'LEVEL_4',
        descriptors_json TEXT NOT NULL DEFAULT '{}',
        external_bioactivity_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS verification_audits (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        audit_target_type TEXT NOT NULL,
        claim_text TEXT NOT NULL,
        assigned_evidence_level TEXT NOT NULL CHECK(assigned_evidence_level IN ('LEVEL_1','LEVEL_2','LEVEL_3','LEVEL_4','LEVEL_5')),
        verified_identifiers_json TEXT NOT NULL DEFAULT '[]',
        unverified_identifiers_json TEXT NOT NULL DEFAULT '[]',
        retraction_flags_json TEXT NOT NULL DEFAULT '[]',
        outdated_flags_json TEXT NOT NULL DEFAULT '[]',
        unsupported_statements_json TEXT NOT NULL DEFAULT '[]',
        verification_status TEXT NOT NULL CHECK(verification_status IN ('verified_traceable','partially_verified','unverified','retraction_alert')),
        provenance_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS ai_usage_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        operation TEXT NOT NULL,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        phi_redactions_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'success',
        error_message TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_cellular_image ON cellular_analyses(image_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_genomic_project ON genomic_sequences(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_drug_project ON drug_compounds(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_verif_project ON verification_audits(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_logs(created_at DESC);
    `,
  },
  {
    version: 4,
    name: '004_cellgemma_simulation_persistence',
    run: (database) => {
      const hasSimTable = Boolean(
        database
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'simulation_runs'")
          .get()
      );
      if (!hasSimTable) return;
      const cols = (
        database.prepare('PRAGMA table_info(simulation_runs)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      if (!cols.includes('cellgemma_payload_json')) {
        database.exec("ALTER TABLE simulation_runs ADD COLUMN cellgemma_payload_json TEXT NOT NULL DEFAULT '{}'");
      }
      if (!cols.includes('cellgemma_interpretation_json')) {
        database.exec("ALTER TABLE simulation_runs ADD COLUMN cellgemma_interpretation_json TEXT NOT NULL DEFAULT '{}'");
      }
    },
  },
  {
    version: 5,
    name: '005_cellgemma_pathology_reports',
    sql: `
      CREATE TABLE IF NOT EXISTS pathology_reasoning_reports (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        image_id TEXT REFERENCES pathology_images(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        operation TEXT NOT NULL DEFAULT 'pathology_interpretation',
        cell_line TEXT NOT NULL DEFAULT 'PC-9',
        model_version TEXT NOT NULL DEFAULT 'google/cellgemma-e4b',
        device TEXT NOT NULL DEFAULT 'local',
        endpoint_url TEXT NOT NULL DEFAULT 'http://127.0.0.1:8000',
        dominant_phenotype TEXT NOT NULL DEFAULT 'mixed',
        concordance_status TEXT NOT NULL DEFAULT 'transcriptome_only',
        sha256_provenance TEXT NOT NULL DEFAULT '',
        report_json TEXT NOT NULL DEFAULT '{}',
        execution_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_path_reports_project ON pathology_reasoning_reports(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_path_reports_image ON pathology_reasoning_reports(image_id, created_at DESC);
    `,
  },
  {
    version: 6,
    name: '006_benchmark_runs',
    sql: `
      CREATE TABLE IF NOT EXISTS benchmark_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        suite_name TEXT NOT NULL,
        mode TEXT NOT NULL CHECK(mode IN ('deterministic_engines','cellgemma_perturbation','combined')),
        dataset_name TEXT NOT NULL,
        dataset_sha256 TEXT NOT NULL DEFAULT '',
        cellgemma_model TEXT NOT NULL DEFAULT '',
        cellgemma_endpoint TEXT NOT NULL DEFAULT '',
        summary_json TEXT NOT NULL DEFAULT '{}',
        cases_json TEXT NOT NULL DEFAULT '[]',
        markdown_report TEXT NOT NULL DEFAULT '',
        execution_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_benchmark_runs_created ON benchmark_runs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_benchmark_runs_project ON benchmark_runs(project_id, created_at DESC);
    `,
  },
  {
    version: 7,
    name: '007_institutional_clinical_omics_signoff',
    sql: `
      CREATE TABLE IF NOT EXISTS single_cell_datasets (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        source_format TEXT NOT NULL DEFAULT 'csv',
        cell_count INTEGER NOT NULL DEFAULT 0,
        gene_count INTEGER NOT NULL DEFAULT 0,
        cluster_count INTEGER NOT NULL DEFAULT 0,
        has_spatial INTEGER NOT NULL DEFAULT 0,
        sha256_checksum TEXT NOT NULL DEFAULT '',
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS docking_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        target_name TEXT NOT NULL,
        pdb_id TEXT NOT NULL DEFAULT '',
        uniprot_id TEXT NOT NULL DEFAULT '',
        ligand_name TEXT NOT NULL,
        ligand_smiles TEXT NOT NULL,
        engine_used TEXT NOT NULL DEFAULT 'descriptor_pocket_screening',
        best_affinity_kcal_mol REAL,
        result_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS variant_analyses (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        sample_name TEXT NOT NULL,
        variant_count INTEGER NOT NULL DEFAULT 0,
        actionable_count INTEGER NOT NULL DEFAULT 0,
        sha256_checksum TEXT NOT NULL DEFAULT '',
        result_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS clinical_cases (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        case_code TEXT NOT NULL,
        cancer_diagnosis TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT '',
        biomarker_summary TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS case_timeline_events (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES clinical_cases(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        event_date TEXT NOT NULL,
        modality TEXT NOT NULL CHECK(modality IN ('radiology_dicom','pathology_wsi','genomics_vcf','cellgemma_prediction','treatment','clinical_note')),
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        recist_sum_mm REAL,
        recist_category TEXT DEFAULT '',
        linked_entity_id TEXT DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS dicom_studies (
        id TEXT PRIMARY KEY,
        case_id TEXT REFERENCES clinical_cases(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        study_label TEXT NOT NULL,
        modality TEXT NOT NULL DEFAULT 'CT',
        study_date TEXT NOT NULL DEFAULT '',
        rows INTEGER NOT NULL DEFAULT 128,
        cols INTEGER NOT NULL DEFAULT 128,
        pixel_spacing_mm REAL NOT NULL DEFAULT 0.75,
        window_center REAL NOT NULL DEFAULT 40,
        window_width REAL NOT NULL DEFAULT 400,
        lesion_diameters_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS electronic_signatures (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        entity_title TEXT NOT NULL DEFAULT '',
        signer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        signer_name TEXT NOT NULL,
        signer_email TEXT NOT NULL,
        signer_role TEXT NOT NULL,
        meaning TEXT NOT NULL CHECK(meaning IN ('Authored','Reviewed','Approved','Rejected')),
        comment TEXT NOT NULL DEFAULT '',
        payload_sha256 TEXT NOT NULL,
        signature_hmac TEXT NOT NULL,
        signed_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS lims_connections (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        provider TEXT NOT NULL CHECK(provider IN ('omero','dicomweb','benchling','labkey')),
        label TEXT NOT NULL,
        base_url TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'configured',
        last_sync_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_sc_datasets_project ON single_cell_datasets(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_docking_runs_project ON docking_runs(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_variant_analyses_project ON variant_analyses(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_clinical_cases_project ON clinical_cases(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_case_events_case ON case_timeline_events(case_id, event_date ASC);
      CREATE INDEX IF NOT EXISTS idx_esig_entity ON electronic_signatures(entity_type, entity_id, signed_at DESC);
    `,
  },
];

export function runDatabaseMigrations(database: Database.Database): MigrationRecord[] {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedSet = new Set(
    (database.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  for (const mig of MIGRATIONS) {
    if (appliedSet.has(mig.version)) continue;
    const tx = database.transaction(() => {
      if (mig.sql) database.exec(mig.sql);
      if (mig.run) mig.run(database);
      database
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (?, ?)')
        .run(mig.version, mig.name);
    });
    tx();
  }

  return database
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all() as MigrationRecord[];
}
