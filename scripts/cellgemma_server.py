"""
PROJECT C.U.R.E. — Cross-Platform CellGemma (`google/cellgemma-e4b`) Prediction Server
======================================================================================
I.R.A.I. Corp · Biomedical Intelligence & Computational Research Platform

Runs locally on Apple Silicon (Metal MPS), Windows/Linux NVIDIA GPUs (CUDA), CPU,
or deployed to a hosted Cloud GPU (GCP Cloud Run L4 / Modal / RunPod) for all
standalone PROJECT C.U.R.E. (.exe / .dmg) end users.

Features:
  1. Loads `google/cellgemma-e4b` ONCE at startup via FastAPI lifespan hook (zero per-request cold load).
  2. Native Cell-Sentence perturbation prompting using curated CCLE/DepMap-consistent baseline
     gene-expression rank sentences for all 7 PROJECT C.U.R.E. oncology cell lines
     (PC-9, A549, U87-MG, MDA-MB-231, SK-MEL-28, HCT116, K562).
  3. Three-tier response decoder:
       (a) Structured JSON (`decoded_expression` / `raw_ranked_shifts`),
       (b) Post-perturbation predicted cell-sentence rank-shift -> log2FC differential decoder,
       (c) Explicit `+/-GENE` or `GENE: LFC` token lists.
  4. Hardware auto-detection: Apple Silicon Metal (`mps` bf16/fp16) -> NVIDIA `cuda` (bf16 or 4-bit) -> `cpu`.
  5. Thread-safe in-memory LRU cache keyed by (cell_line, perturbation_type, perturbation_value, dose_or_context)
     for <10 ms repeat 3D simulation sweeps.
  6. Full CORS + Chromium Private Network Access compliance:
       - GET  /            -> cloud load-balancer probe & contract overview
       - GET  /health      -> { status, ready, model_version, device, dtype, cache_size, ... }
       - GET  /cell-lines  -> baseline cell-sentence profiles loaded in memory
       - POST /predict     -> { model_version, raw_ranked_shifts, decoded_expression, cached, device, inference_ms }
       - POST /cache/clear -> clears LRU prediction cache

Usage:
  pip install -r scripts/cellgemma-requirements.txt
  huggingface-cli login
  uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import json
import math
import os
import re
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Literal, Optional, Tuple

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

MODEL_ID = os.environ.get("CELLGEMMA_MODEL_ID", "google/cellgemma-e4b")
CACHE_MAX_ENTRIES = int(os.environ.get("CELLGEMMA_CACHE_SIZE", "512"))
TOP_K_GENES = max(10, min(30, int(os.environ.get("CELLGEMMA_TOP_K", "20"))))
LOAD_IN_4BIT = os.environ.get("CELLGEMMA_LOAD_IN_4BIT", "0") == "1"
TRUST_REMOTE_CODE = os.environ.get("CELLGEMMA_TRUST_REMOTE_CODE", "1") == "1"
PROMPT_MODE = os.environ.get("CELLGEMMA_PROMPT_MODE", "cell_sentence").strip().lower()
MAX_NEW_TOKENS = int(os.environ.get("CELLGEMMA_MAX_NEW_TOKENS", "384"))
DRY_RUN_MODE = os.environ.get("CELLGEMMA_DRY_RUN", "0") == "1"
HF_TOKEN = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")

ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "CELLGEMMA_ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,null",
    ).split(",")
    if o.strip()
]

HGNC_TOKEN_RE = re.compile(r"([+-])\s*([A-Za-z][A-Za-z0-9-]{1,14})")
PAIR_LFC_RE = re.compile(r"([A-Za-z][A-Za-z0-9-]{1,14})\s*[:=]\s*([+-]?\d+(?:\.\d+)?)")
PLAIN_GENE_RE = re.compile(r"\b([A-Z][A-Z0-9-]{1,11})\b")

NON_GENE_STOPWORDS = {
    "TASK", "CELL", "LINE", "GENE", "GENES", "JSON", "RNA", "DNA", "SHIFT", "SHIFTS",
    "RANK", "RANKED", "TOP", "UP", "DOWN", "LOG", "FOLD", "CHANGE", "PERTURBATION",
    "SMALL", "MOLECULE", "CYTOKINE", "CRISPR", "DOSE", "CONTEXT", "OUTPUT", "INPUT",
    "STATE", "BASELINE", "PREDICTED", "SENTENCE", "NSCLC", "TNBC", "CML", "EGFR",
    "KRAS", "BRAF", "NULL", "TRUE", "FALSE", "NONE", "HUMAN", "TUMOR", "CANCER",
}

# Curated CCLE/DepMap-consistent baseline cell-sentence gene expression rank profiles
# (top expressed transcripts ordered highest -> lowest expression rank for each cell line).
BASELINE_CELL_SENTENCES: Dict[str, List[str]] = {
    "PC-9": [
        "MALAT1", "EEF1A1", "ACTB", "GAPDH", "TPT1", "EGFR", "KRT19", "KRT8", "KRT18", "EPCAM",
        "MYC", "CCND1", "BCL2", "MCL1", "BIRC5", "MKI67", "VEGFA", "HIF1A", "MET", "ERBB3",
        "PDL1", "CD274", "CD47", "HLA-A", "B2M", "TAP1", "GPNMB", "AXL", "VIM", "FN1",
        "HSPA5", "DDIT3", "ATF4", "ATF3", "CDKN1A", "GADD45A", "TP53", "BAX", "BBC3", "PMAIP1",
        "CASP3", "CASP8", "BCL2L11", "STAT1", "IRF1", "CXCL10", "ICAM1", "ABCB1", "NQO1", "HMOX1",
    ],
    "A549": [
        "MALAT1", "EEF1A1", "GAPDH", "ACTB", "FTH1", "FTL", "NQO1", "HMOX1", "NFE2L2", "KRT8",
        "KRT18", "SLC7A11", "GCLC", "ABCG2", "ABCB1", "AXL", "VIM", "FN1", "VEGFA", "MYC",
        "CCND1", "MKI67", "BCL2L1", "MCL1", "BCL2", "BIRC5", "PDL1", "CD274", "CD47", "HLA-A",
        "B2M", "TAP1", "GPNMB", "ICAM1", "CXCL10", "STAT1", "IRF1", "CDKN1A", "TP53", "BAX",
        "BBC3", "CASP3", "DDIT3", "ATF4", "GADD45A", "HSPA5", "HIF1A", "TGFB1", "ZEB1", "SNAI1",
    ],
    "U87-MG": [
        "MALAT1", "VIM", "FN1", "COL1A1", "ACTB", "GAPDH", "EEF1A1", "VEGFA", "HIF1A", "TGFB1",
        "CD44", "AXL", "GPNMB", "AKT1", "PIK3CA", "MCL1", "BCL2", "BIRC5", "MKI67", "MYC",
        "CD47", "PDL1", "CD274", "HLA-A", "B2M", "STAT1", "ICAM1", "CXCL10", "TAP1", "IRF1",
        "HSPA5", "DDIT3", "ATF4", "CDKN1A", "TP53", "BAX", "BBC3", "CASP3", "GADD45A", "ZEB1",
        "SNAI1", "ABCB1", "ABCG2", "NQO1", "HMOX1", "CALR", "ULBP1", "MICA", "CASP8", "BCL2L11",
    ],
    "MDA-MB-231": [
        "MALAT1", "VIM", "FN1", "ACTB", "GAPDH", "EEF1A1", "CD44", "AXL", "ZEB1", "SNAI1",
        "PDL1", "CD274", "VEGFA", "HIF1A", "TGFB1", "MYC", "MKI67", "BIRC5", "MCL1", "BCL2",
        "ABCB1", "ABCG2", "GPNMB", "CD47", "ICAM1", "HLA-A", "B2M", "TAP1", "CXCL10", "STAT1",
        "IRF1", "HSPA5", "DDIT3", "ATF4", "GADD45A", "CDKN1A", "BAX", "BBC3", "CASP3", "CASP8",
        "TP53", "BCL2L11", "CALR", "ULBP1", "MICA", "NQO1", "HMOX1", "AKT1", "MET", "ERBB3",
    ],
    "SK-MEL-28": [
        "MALAT1", "PMEL", "TYRP1", "MITF", "GPNMB", "ACTB", "GAPDH", "EEF1A1", "SOX10", "VIM",
        "BCL2", "MCL1", "MYC", "CCND1", "MKI67", "BIRC5", "AXL", "VEGFA", "PDL1", "CD274",
        "CD47", "HLA-A", "B2M", "TAP1", "STAT1", "IRF1", "CXCL10", "ICAM1", "HSPA5", "DDIT3",
        "ATF4", "GADD45A", "CDKN1A", "BAX", "BBC3", "PMAIP1", "CASP3", "BCL2L11", "TP53", "HIF1A",
        "TGFB1", "FN1", "ZEB1", "ABCB1", "NQO1", "HMOX1", "CALR", "ULBP1", "MICA", "CASP8",
    ],
    "HCT116": [
        "MALAT1", "EPCAM", "KRT8", "KRT18", "KRT19", "ACTB", "GAPDH", "EEF1A1", "MYC", "CCND1",
        "MKI67", "BIRC5", "BCL2L1", "MCL1", "BCL2", "VEGFA", "HIF1A", "CDKN1A", "TP53", "BAX",
        "BBC3", "PMAIP1", "CASP3", "HLA-A", "B2M", "TAP1", "CXCL10", "STAT1", "IRF1", "ICAM1",
        "PDL1", "CD274", "CD47", "GPNMB", "HSPA5", "DDIT3", "ATF4", "GADD45A", "AXL", "VIM",
        "FN1", "ABCB1", "ABCG2", "NQO1", "HMOX1", "CALR", "ULBP1", "MICA", "CASP8", "BCL2L11",
    ],
    "K562": [
        "MALAT1", "HBG1", "HBG2", "EEF1A1", "ACTB", "GAPDH", "MYC", "BCR", "ABL1", "BCL2L1",
        "MCL1", "BCL2", "BIRC5", "MKI67", "CCND1", "STAT5A", "GATA1", "CD47", "PDL1", "CD274",
        "HLA-A", "B2M", "TAP1", "GPNMB", "ICAM1", "STAT1", "IRF1", "CXCL10", "HSPA5", "DDIT3",
        "ATF4", "GADD45A", "CDKN1A", "BAX", "BBC3", "PMAIP1", "CASP3", "CASP8", "BCL2L11", "ABCB1",
        "ABCG2", "NQO1", "HMOX1", "VEGFA", "HIF1A", "CALR", "ULBP1", "MICA", "VIM", "AXL",
    ],
}

DEFAULT_BASELINE_SENTENCE = BASELINE_CELL_SENTENCES["PC-9"]


def resolve_baseline_cell_sentence(cell_line: str) -> Tuple[str, List[str]]:
    upper = cell_line.upper()
    for key, genes in BASELINE_CELL_SENTENCES.items():
        if key in upper:
            return key, genes
    return "GENERIC-SOLID-TUMOR", DEFAULT_BASELINE_SENTENCE


class PredictRequest(BaseModel):
    cell_line: str = Field(..., min_length=1, max_length=200)
    perturbation_type: Literal["small_molecule", "cytokine", "crispr"]
    perturbation_value: str = Field(..., min_length=1, max_length=500)
    dose_or_context: Optional[str] = Field(default=None, max_length=400)


class DecodedGeneExpression(BaseModel):
    gene: str
    log_fold_change: float


class PredictResponse(BaseModel):
    model_version: str
    raw_ranked_shifts: List[str]
    decoded_expression: List[DecodedGeneExpression]
    cached: bool = False
    device: str = "unknown"
    inference_ms: int = 0
    cell_line_profile: Optional[str] = None
    prompt_mode: str = PROMPT_MODE


CellularOperationType = Literal[
    "cell_image_interpretation",
    "morphology_analysis",
    "classification",
    "pattern_recognition",
    "biological_reasoning",
    "pathology_interpretation",
]


class MorphometryFeatures(BaseModel):
    cell_count: Optional[int] = None
    cell_density_per_mm2: Optional[float] = None
    mean_area_um2: Optional[float] = None
    median_area_um2: Optional[float] = None
    mean_diameter_um: Optional[float] = None
    mean_circularity: Optional[float] = None
    mean_eccentricity: Optional[float] = None
    pleomorphism_area_cv_pct: Optional[float] = None
    nuclear_area_fraction_pct: Optional[float] = None
    hematoxylin_index: Optional[float] = None
    eosin_index: Optional[float] = None
    dark_nuclei_pixel_pct: Optional[float] = None
    mean_luminance_pct: Optional[float] = None


class AnalyzeCellularRequest(BaseModel):
    operation: CellularOperationType = "pathology_interpretation"
    cell_line: str = Field(default="PC-9", min_length=1, max_length=200)
    tissue_origin: Optional[str] = Field(default=None, max_length=200)
    stain_type: Optional[str] = Field(default="H&E", max_length=80)
    magnification: Optional[str] = Field(default="20x", max_length=40)
    perturbation_context: Optional[str] = Field(default=None, max_length=400)
    research_question: Optional[str] = Field(default=None, max_length=600)
    roi_annotations: List[str] = Field(default_factory=list)
    morphometry: Optional[MorphometryFeatures] = None


class AnalyzeCellularResponse(BaseModel):
    model_version: str
    operation: CellularOperationType
    raw_ranked_shifts: List[str]
    decoded_expression: List[DecodedGeneExpression]
    cellular_classification: str
    morphology_patterns: List[str]
    cell_level_reasoning: str
    raw_model_output: str
    cached: bool = False
    device: str = "unknown"
    inference_ms: int = 0
    cell_line_profile: Optional[str] = None
    prompt_mode: str = PROMPT_MODE


class ThreadSafeLRUCache:
    def __init__(self, maxsize: int = 512) -> None:
        self._maxsize = max(16, maxsize)
        self._store: "OrderedDict[Tuple[str, str, str, str], Dict[str, Any]]" = OrderedDict()
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0

    def get(self, key: Tuple[str, str, str, str]) -> Optional[Dict[str, Any]]:
        with self._lock:
            val = self._store.get(key)
            if val is None:
                self.misses += 1
                return None
            self._store.move_to_end(key)
            self.hits += 1
            return val

    def set(self, key: Tuple[str, str, str, str], value: Dict[str, Any]) -> None:
        with self._lock:
            self._store[key] = value
            self._store.move_to_end(key)
            while len(self._store) > self._maxsize:
                self._store.popitem(last=False)

    def clear(self) -> int:
        with self._lock:
            count = len(self._store)
            self._store.clear()
            return count

    def __len__(self) -> int:
        with self._lock:
            return len(self._store)


class CellGemmaRuntime:
    def __init__(self) -> None:
        self.model: Any = None
        self.tokenizer: Any = None
        self.device: str = "uninitialized"
        self.dtype: str = "unknown"
        self.ready: bool = False
        self.started_at: float = time.time()
        self.cache = ThreadSafeLRUCache(maxsize=CACHE_MAX_ENTRIES)
        self.load_error: Optional[str] = None
        self._infer_lock = threading.Lock()

    def load(self) -> None:
        if DRY_RUN_MODE:
            self.device = "dry_run"
            self.dtype = "none"
            self.ready = True
            return

        try:
            import torch
            from transformers import AutoModelForCausalLM, AutoTokenizer

            if torch.backends.mps.is_available():
                self.device = "mps"
                requested_dtype = os.environ.get("CELLGEMMA_DTYPE", "bfloat16").lower()
                torch_dtype = torch.float16 if requested_dtype == "float16" else (
                    torch.bfloat16 if hasattr(torch, "bfloat16") else torch.float16
                )
            elif torch.cuda.is_available():
                self.device = "cuda"
                torch_dtype = torch.bfloat16
            else:
                self.device = "cpu"
                torch_dtype = torch.float32

            self.dtype = str(torch_dtype).replace("torch.", "")
            print(f"[CellGemma] Loading {MODEL_ID} on {self.device} ({self.dtype})...")

            auth_kwargs: Dict[str, Any] = {"trust_remote_code": TRUST_REMOTE_CODE}
            if HF_TOKEN:
                auth_kwargs["token"] = HF_TOKEN

            self.tokenizer = AutoTokenizer.from_pretrained(MODEL_ID, **auth_kwargs)
            model_kwargs: Dict[str, Any] = {
                **auth_kwargs,
                "torch_dtype": torch_dtype,
                "low_cpu_mem_usage": True,
            }
            if LOAD_IN_4BIT and self.device == "cuda":
                model_kwargs["load_in_4bit"] = True
                model_kwargs["device_map"] = "auto"

            self.model = AutoModelForCausalLM.from_pretrained(MODEL_ID, **model_kwargs)
            if "device_map" not in model_kwargs:
                self.model = self.model.to(self.device)
            self.model.eval()

            # Warmup pass so the first real UI request does not pay Metal/CUDA kernel compilation latency
            with torch.inference_mode():
                warm_ids = self.tokenizer("Cell sentence: MALAT1 ACTB GAPDH", return_tensors="pt").to(self.device)
                _ = self.model.generate(**warm_ids, max_new_tokens=2, do_sample=False)

            self.ready = True
            print(f"[CellGemma] Model {MODEL_ID} warm & ready on {self.device}.")
        except Exception as exc:
            self.load_error = str(exc)
            self.ready = False
            print(f"[CellGemma] Startup load failed: {exc}")

    def build_prompt(self, req: PredictRequest) -> Tuple[str, str, List[str]]:
        profile_name, baseline_genes = resolve_baseline_cell_sentence(req.cell_line)
        baseline_sentence = " ".join(baseline_genes)
        dose_text = req.dose_or_context or "standard assay exposure"

        if PROMPT_MODE == "json":
            prompt = (
                "Task: Predict single-cell transcriptomic perturbation shifts for a human cancer cell line.\n"
                f"Organism: Homo sapiens\n"
                f"Cell Line: {req.cell_line} (profile: {profile_name})\n"
                f"Baseline Cell Sentence (top expressed genes, ranked high to low): {baseline_sentence}\n"
                f"Perturbation Type: {req.perturbation_type}\n"
                f"Perturbation: {req.perturbation_value}\n"
                f"Dose / Context: {dose_text}\n"
                f"Return ONLY valid JSON with keys `raw_ranked_shifts` (top {TOP_K_GENES} HGNC symbols prefixed with + or -) "
                "and `decoded_expression` (array of {\"gene\": HGNC_SYMBOL, \"log_fold_change\": float}).\n"
                "JSON:"
            )
            return prompt, profile_name, baseline_genes

        # Native Cell-Sentence perturbation format aligned with CellGemma / C2S-Scale single-cell language models
        prompt = (
            "The following is a list of genes ordered by descending expression level (a cell sentence) "
            f"for a baseline human cancer cell ({req.cell_line}).\n"
            f"Baseline cell sentence: {baseline_sentence}.\n"
            f"Perturbation ({req.perturbation_type}): {req.perturbation_value} ({dose_text}).\n"
            "Predict the post-perturbation cell sentence (space-separated HGNC gene symbols ordered from "
            "highest to lowest expression) or ranked +/-HGNC expression shifts:\n"
            "Post-perturbation cell sentence:"
        )
        return prompt, profile_name, baseline_genes

    def decode_cell_sentence_rank_shift(
        self, raw_text: str, baseline_genes: List[str]
    ) -> List[DecodedGeneExpression]:
        """
        Decodes a post-perturbation predicted cell sentence by comparing each gene's
        predicted expression rank against its baseline rank in the unperturbed cell sentence.
        Upward rank movement yields positive log2FC; downward rank movement yields negative log2FC.
        """
        tokens = [
            t for t in PLAIN_GENE_RE.findall(raw_text.upper()) if t not in NON_GENE_STOPWORDS
        ]
        # Deduplicate while preserving predicted rank order
        predicted_ranked: List[str] = []
        seen = set()
        for t in tokens:
            if t not in seen:
                seen.add(t)
                predicted_ranked.append(t)

        if len(predicted_ranked) < 5:
            return []

        baseline_rank = {g: idx for idx, g in enumerate(baseline_genes)}
        n_base = max(1, len(baseline_genes))
        n_pred = max(1, len(predicted_ranked))
        decoded_map: Dict[str, float] = {}

        for pred_idx, gene in enumerate(predicted_ranked):
            base_idx = baseline_rank.get(gene, int(n_base * 0.72))
            # Positive delta_norm means gene moved closer to rank 0 (upregulated)
            delta_norm = (base_idx / n_base) - (pred_idx / n_pred)
            # Smooth log2FC mapping bounded to realistic [-3.8, +3.8] transcriptomic shifts
            lfc = round(max(-3.8, min(3.8, delta_norm * 4.4)), 3)
            if abs(lfc) >= 0.18:
                decoded_map[gene] = lfc

        # Detect baseline genes strongly dropped from the predicted top sentence
        pred_set = set(predicted_ranked)
        for base_idx, gene in enumerate(baseline_genes[:30]):
            if gene not in pred_set and gene not in {"MALAT1", "EEF1A1", "ACTB", "GAPDH", "TPT1"}:
                drop_mag = max(0.35, 2.2 * (1.0 - base_idx / 32.0))
                decoded_map[gene] = round(-drop_mag, 3)

        decoded = [
            DecodedGeneExpression(gene=g, log_fold_change=v)
            for g, v in sorted(decoded_map.items(), key=lambda kv: abs(kv[1]), reverse=True)[:TOP_K_GENES]
        ]
        return decoded

    def parse_model_output(
        self, raw_text: str, baseline_genes: List[str]
    ) -> Tuple[List[str], List[DecodedGeneExpression]]:
        # 1. Structured JSON extraction (highest precision when emitted)
        first = raw_text.find("{")
        last = raw_text.rfind("}")
        if first != -1 and last > first:
            try:
                parsed = json.loads(raw_text[first : last + 1])
                decoded: List[DecodedGeneExpression] = []
                seen = set()
                for row in parsed.get("decoded_expression", []):
                    gene = str(row.get("gene", "")).strip().lstrip("+-").upper()
                    lfc = float(row.get("log_fold_change", 0.0))
                    if gene and gene not in seen and math.isfinite(lfc):
                        seen.add(gene)
                        decoded.append(DecodedGeneExpression(gene=gene, log_fold_change=round(lfc, 3)))
                decoded.sort(key=lambda d: abs(d.log_fold_change), reverse=True)
                decoded = decoded[:TOP_K_GENES]
                if decoded:
                    shifts = [f"{'+' if d.log_fold_change >= 0 else '-'}{d.gene}" for d in decoded]
                    return shifts, decoded
            except Exception:
                pass

        # 2. Explicit GENE: LFC pairs or +/-GENE shift tokens
        decoded_map: Dict[str, float] = {}
        for m in PAIR_LFC_RE.finditer(raw_text):
            gene = m.group(1).upper()
            lfc = float(m.group(2))
            if gene not in NON_GENE_STOPWORDS and gene not in decoded_map:
                decoded_map[gene] = round(lfc, 3)

        if not decoded_map:
            rank = 0
            for m in HGNC_TOKEN_RE.finditer(raw_text):
                sign = 1.0 if m.group(1) == "+" else -1.0
                gene = m.group(2).upper()
                if gene not in NON_GENE_STOPWORDS and gene not in decoded_map:
                    est_lfc = round(sign * max(0.35, 2.4 - rank * 0.11), 2)
                    decoded_map[gene] = est_lfc
                    rank += 1
                if rank >= TOP_K_GENES:
                    break

        if decoded_map:
            decoded = [
                DecodedGeneExpression(gene=g, log_fold_change=v)
                for g, v in sorted(decoded_map.items(), key=lambda kv: abs(kv[1]), reverse=True)[:TOP_K_GENES]
            ]
            shifts = [f"{'+' if d.log_fold_change >= 0 else '-'}{d.gene}" for d in decoded]
            return shifts, decoded

        # 3. Native post-perturbation Cell-Sentence rank-shift decoder
        sentence_decoded = self.decode_cell_sentence_rank_shift(raw_text, baseline_genes)
        shifts = [f"{'+' if d.log_fold_change >= 0 else '-'}{d.gene}" for d in sentence_decoded]
        return shifts, sentence_decoded

    def predict(self, req: PredictRequest) -> PredictResponse:
        cache_key = (
            req.cell_line.strip().lower(),
            req.perturbation_type.strip().lower(),
            req.perturbation_value.strip().lower(),
            (req.dose_or_context or "").strip().lower(),
        )
        t0 = time.perf_counter()
        hit = self.cache.get(cache_key)
        if hit is not None:
            return PredictResponse(
                model_version=MODEL_ID,
                raw_ranked_shifts=hit["raw_ranked_shifts"],
                decoded_expression=[DecodedGeneExpression(**d) for d in hit["decoded_expression"]],
                cached=True,
                device=self.device,
                inference_ms=max(1, int((time.perf_counter() - t0) * 1000)),
                cell_line_profile=hit.get("cell_line_profile"),
                prompt_mode=PROMPT_MODE,
            )

        prompt, profile_name, baseline_genes = self.build_prompt(req)

        if DRY_RUN_MODE:
            sample = [
                DecodedGeneExpression(gene="GPNMB", log_fold_change=2.24),
                DecodedGeneExpression(gene="HLA-A", log_fold_change=2.12),
                DecodedGeneExpression(gene="BAX", log_fold_change=1.78),
                DecodedGeneExpression(gene="DDIT3", log_fold_change=1.46),
                DecodedGeneExpression(gene="BCL2", log_fold_change=-1.68),
                DecodedGeneExpression(gene="PDL1", log_fold_change=-1.52),
            ]
            shifts = [f"{'+' if d.log_fold_change >= 0 else '-'}{d.gene}" for d in sample]
            self.cache.set(
                cache_key,
                {
                    "raw_ranked_shifts": shifts,
                    "decoded_expression": [d.model_dump() for d in sample],
                    "cell_line_profile": profile_name,
                },
            )
            return PredictResponse(
                model_version=f"{MODEL_ID} (dry-run)",
                raw_ranked_shifts=shifts,
                decoded_expression=sample,
                cached=False,
                device=self.device,
                inference_ms=max(1, int((time.perf_counter() - t0) * 1000)),
                cell_line_profile=profile_name,
                prompt_mode=PROMPT_MODE,
            )

        if not self.ready or self.model is None or self.tokenizer is None:
            raise HTTPException(
                status_code=503,
                detail=f"CellGemma model {MODEL_ID} is not loaded: {self.load_error or 'initializing'}",
            )

        import torch

        with self._infer_lock, torch.inference_mode():
            inputs = self.tokenizer(prompt, return_tensors="pt").to(self.device)
            output_ids = self.model.generate(
                **inputs,
                max_new_tokens=MAX_NEW_TOKENS,
                do_sample=False,
                use_cache=True,
                pad_token_id=self.tokenizer.eos_token_id,
            )
            generated_tokens = output_ids[0][inputs["input_ids"].shape[-1] :]
            decoded_text = self.tokenizer.decode(generated_tokens, skip_special_tokens=True)

        shifts, decoded = self.parse_model_output(decoded_text, baseline_genes)
        if not decoded:
            raise HTTPException(
                status_code=502,
                detail="CellGemma produced an unparseable response with zero HGNC gene shifts.",
            )

        self.cache.set(
            cache_key,
            {
                "raw_ranked_shifts": shifts,
                "decoded_expression": [d.model_dump() for d in decoded],
                "cell_line_profile": profile_name,
            },
        )

        return PredictResponse(
            model_version=MODEL_ID,
            raw_ranked_shifts=shifts,
            decoded_expression=decoded,
            cached=False,
            device=self.device,
            inference_ms=max(1, int((time.perf_counter() - t0) * 1000)),
            cell_line_profile=profile_name,
            prompt_mode=PROMPT_MODE,
        )

    def build_cellular_analysis_prompt(self, req: AnalyzeCellularRequest) -> Tuple[str, str, List[str]]:
        profile_name, baseline_genes = resolve_baseline_cell_sentence(
            f"{req.cell_line} {req.tissue_origin or ''}".strip()
        )
        baseline_sentence = " ".join(baseline_genes)

        morph_lines: List[str] = []
        if req.morphometry is not None:
            m = req.morphometry
            if m.cell_count is not None:
                morph_lines.append(f"Detected cells: {m.cell_count}")
            if m.cell_density_per_mm2 is not None:
                morph_lines.append(f"Cellular density: {m.cell_density_per_mm2:.1f} cells/mm^2")
            if m.mean_area_um2 is not None:
                morph_lines.append(f"Mean nuclear/cell area: {m.mean_area_um2:.2f} um^2")
            if m.mean_circularity is not None:
                morph_lines.append(f"Mean circularity: {m.mean_circularity:.3f}")
            if m.mean_eccentricity is not None:
                morph_lines.append(f"Mean eccentricity: {m.mean_eccentricity:.3f}")
            if m.pleomorphism_area_cv_pct is not None:
                morph_lines.append(f"Nuclear area pleomorphism CV: {m.pleomorphism_area_cv_pct:.1f}%")
            if m.nuclear_area_fraction_pct is not None:
                morph_lines.append(f"Nuclear area fraction: {m.nuclear_area_fraction_pct:.1f}%")
            if m.hematoxylin_index is not None:
                morph_lines.append(f"Hematoxylin optical density index: {m.hematoxylin_index:.3f}")
            if m.eosin_index is not None:
                morph_lines.append(f"Eosin optical density index: {m.eosin_index:.3f}")
            if m.dark_nuclei_pixel_pct is not None:
                morph_lines.append(f"Dark chromatin pixel fraction: {m.dark_nuclei_pixel_pct:.1f}%")

        morph_summary = "; ".join(morph_lines) if morph_lines else "No quantitative slide morphometry supplied."
        roi_text = "; ".join(req.roi_annotations[:8]) if req.roi_annotations else "None"

        prompt = (
            f"Task: Authoritative CellGemma {req.operation.replace('_', ' ')} for human oncology cellular research.\n"
            f"Organism: Homo sapiens\n"
            f"Cell Line / Cellular Model: {req.cell_line} (profile: {profile_name})\n"
            f"Tissue Origin: {req.tissue_origin or 'Unspecified'} | Stain: {req.stain_type or 'H&E'} | Magnification: {req.magnification or '20x'}\n"
            f"Baseline Cell Sentence (ordered high to low expression): {baseline_sentence}.\n"
            f"Quantitative Cellular Morphometry: {morph_summary}\n"
            f"Pathologist / ROI Observations: {roi_text}\n"
            f"Perturbation / Context: {req.perturbation_context or 'Baseline unperturbed cellular state'}\n"
            f"Research Question: {req.research_question or 'Characterize cellular phenotype, morphology patterns, and transcriptomic state.'}\n"
            "Predict the resulting cell sentence or ranked +/-HGNC gene shifts associated with this cellular and "
            "morphological state, plus concise cellular classification and morphology reasoning:\n"
            "Post-perturbation cell sentence and cellular state:"
        )
        return prompt, profile_name, baseline_genes

    def analyze_cellular(self, req: AnalyzeCellularRequest) -> AnalyzeCellularResponse:
        morph_sig = json.dumps(req.morphometry.model_dump() if req.morphometry else {}, sort_keys=True)
        cache_key = (
            f"cell:{req.operation}:{req.cell_line.strip().lower()}",
            (req.tissue_origin or "").strip().lower(),
            (req.perturbation_context or req.research_question or "").strip().lower()[:180],
            f"{morph_sig}|{';'.join(req.roi_annotations[:5]).lower()}",
        )
        t0 = time.perf_counter()
        hit = self.cache.get(cache_key)
        if hit is not None:
            return AnalyzeCellularResponse(
                model_version=MODEL_ID,
                operation=req.operation,
                raw_ranked_shifts=hit["raw_ranked_shifts"],
                decoded_expression=[DecodedGeneExpression(**d) for d in hit["decoded_expression"]],
                cellular_classification=hit["cellular_classification"],
                morphology_patterns=hit["morphology_patterns"],
                cell_level_reasoning=hit["cell_level_reasoning"],
                raw_model_output=hit["raw_model_output"],
                cached=True,
                device=self.device,
                inference_ms=max(1, int((time.perf_counter() - t0) * 1000)),
                cell_line_profile=hit.get("cell_line_profile"),
                prompt_mode=PROMPT_MODE,
            )

        prompt, profile_name, baseline_genes = self.build_cellular_analysis_prompt(req)

        if not self.ready or self.model is None or self.tokenizer is None:
            raise HTTPException(
                status_code=503,
                detail=(
                    f"CellGemma model {MODEL_ID} is not loaded for live cellular analysis: "
                    f"{self.load_error or 'initializing'}. Mock substitution is disabled."
                ),
            )

        import torch

        with self._infer_lock, torch.inference_mode():
            inputs = self.tokenizer(prompt, return_tensors="pt").to(self.device)
            output_ids = self.model.generate(
                **inputs,
                max_new_tokens=MAX_NEW_TOKENS,
                do_sample=False,
                use_cache=True,
                pad_token_id=self.tokenizer.eos_token_id,
            )
            generated_tokens = output_ids[0][inputs["input_ids"].shape[-1] :]
            decoded_text = self.tokenizer.decode(generated_tokens, skip_special_tokens=True).strip()

        shifts, decoded = self.parse_model_output(decoded_text, baseline_genes)
        if not decoded:
            raise HTTPException(
                status_code=502,
                detail="CellGemma cellular analysis returned an unparseable response with zero HGNC gene shifts.",
            )

        up_genes = [d.gene for d in decoded if d.log_fold_change > 0][:5]
        down_genes = [d.gene for d in decoded if d.log_fold_change < 0][:5]
        classification = (
            f"CellGemma {profile_name} ({req.operation.replace('_', ' ')}) — "
            f"upregulated signature [{', '.join(up_genes) or 'none'}]; "
            f"downregulated signature [{', '.join(down_genes) or 'none'}]"
        )

        patterns: List[str] = []
        if up_genes:
            patterns.append(f"Elevated transcriptomic rank module: {', '.join(up_genes)}")
        if down_genes:
            patterns.append(f"Suppressed transcriptomic rank module: {', '.join(down_genes)}")
        if req.morphometry and req.morphometry.pleomorphism_area_cv_pct is not None:
            patterns.append(
                f"Quantitative nuclear area pleomorphism CV {req.morphometry.pleomorphism_area_cv_pct:.1f}% "
                f"paired with CellGemma {profile_name} state"
            )

        reasoning = (
            f"Direct local {MODEL_ID} inference on {self.device} evaluated {req.cell_line} "
            f"({req.tissue_origin or profile_name}, {req.stain_type or 'H&E'} {req.magnification or '20x'}) "
            f"and decoded {len(decoded)} HGNC rank shifts ({', '.join(shifts[:8])})."
        )

        self.cache.set(
            cache_key,
            {
                "raw_ranked_shifts": shifts,
                "decoded_expression": [d.model_dump() for d in decoded],
                "cellular_classification": classification,
                "morphology_patterns": patterns,
                "cell_level_reasoning": reasoning,
                "raw_model_output": decoded_text[:2000],
                "cell_line_profile": profile_name,
            },
        )

        return AnalyzeCellularResponse(
            model_version=MODEL_ID,
            operation=req.operation,
            raw_ranked_shifts=shifts,
            decoded_expression=decoded,
            cellular_classification=classification,
            morphology_patterns=patterns,
            cell_level_reasoning=reasoning,
            raw_model_output=decoded_text[:2000],
            cached=False,
            device=self.device,
            inference_ms=max(1, int((time.perf_counter() - t0) * 1000)),
            cell_line_profile=profile_name,
            prompt_mode=PROMPT_MODE,
        )


runtime = CellGemmaRuntime()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    runtime.load()
    yield


app = FastAPI(
    title="PROJECT C.U.R.E. — CellGemma Prediction Server",
    description="Warm Cell-Sentence inference server for google/cellgemma-e4b (Apple Silicon MPS · CUDA · Cloud GPU)",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=r"^https://.*(\.run\.app|\.trycloudflare\.com|\.ngrok-free\.app|\.modal\.run)$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_private_network_header(request, call_next):
    response = await call_next(request)
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


@app.get("/")
def root() -> Dict[str, Any]:
    return {
        "service": "PROJECT C.U.R.E. CellGemma Inference Server",
        "model_version": MODEL_ID,
        "prompt_mode": PROMPT_MODE,
        "ready": runtime.ready,
        "capabilities": ["predict", "analyze_cellular", "cell_sentence_inference"],
        "endpoints": {
            "health": "GET /health",
            "cell_lines": "GET /cell-lines",
            "predict": "POST /predict",
            "analyze_cellular": "POST /analyze-cellular",
        },
    }


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "service": "PROJECT C.U.R.E. CellGemma Inference Server",
        "status": "ok" if runtime.ready else "degraded",
        "ready": runtime.ready,
        "model_version": MODEL_ID,
        "capabilities": ["predict", "analyze_cellular", "cell_sentence_inference"],
        "prompt_mode": PROMPT_MODE,
        "device": runtime.device,
        "dtype": runtime.dtype,
        "cache_size": len(runtime.cache),
        "cache_max_size": CACHE_MAX_ENTRIES,
        "cache_hits": runtime.cache.hits,
        "cache_misses": runtime.cache.misses,
        "cell_lines_loaded": list(BASELINE_CELL_SENTENCES.keys()),
        "uptime_seconds": round(time.time() - runtime.started_at, 1),
        "error": runtime.load_error,
    }


@app.get("/cell-lines")
def list_cell_lines() -> Dict[str, Any]:
    return {
        "prompt_mode": PROMPT_MODE,
        "cell_lines": {
            name: {"gene_count": len(genes), "top_10_baseline": genes[:10]}
            for name, genes in BASELINE_CELL_SENTENCES.items()
        },
    }


@app.post("/predict", response_model=PredictResponse)
def predict(req: PredictRequest) -> PredictResponse:
    return runtime.predict(req)


@app.post("/analyze-cellular", response_model=AnalyzeCellularResponse)
def analyze_cellular(req: AnalyzeCellularRequest) -> AnalyzeCellularResponse:
    return runtime.analyze_cellular(req)


@app.post("/cache/clear")
def clear_cache() -> Dict[str, Any]:
    cleared = runtime.cache.clear()
    return {"cleared": cleared}
