# Project C.U.R.E. — Local CellGemma (`google/cellgemma-e4b`) Operational Guide

Project C.U.R.E. uses a **two-stage biological prediction and narration pipeline**:

1. **Stage 1 — Biological Prediction Engine (`google/cellgemma-e4b`)**: Runs locally (default `http://localhost:8000/predict`) to predict ranked HGNC gene-expression shifts (`raw_ranked_shifts` & `decoded_expression`).
2. **Stage 2A — 3D Tumor Microenvironment Visuals**: Maps CellGemma's apoptosis (`BAX`, `BBC3`, `CASP3`, `BCL2`), stress (`DDIT3`, `ATF4`, `GADD45A`), adaptive resistance (`ABCB1`, `AXL`, `VIM`), and immune-surface markers (`GPNMB`, `HLA-A`, `B2M`, `PDL1`/`CD274`, `CD47`) directly onto the live 3D simulation cells.
3. **Stage 2B — Gemini Plain-English Interpreter**: Passes CellGemma's exact shifts to server-side `gemini-4-hydrogen` (with automatic failover to `gemini-3.1-flash-lite`) and runs a deterministic **Gene-Grounding Audit** to verify every cited gene appears in CellGemma's raw output.

---

## 1. Run the Warm, Contract-Compliant Local Server (`localhost:8000`)

The included FastAPI server (`scripts/cellgemma_server.py`) loads `google/cellgemma-e4b` **once** inside its FastAPI `lifespan` startup hook, enables CORS for `http://localhost:3000`, Electron desktop origins, and HTTPS tunnels, and exposes both `GET /health` and `POST /predict`.

```bash
python3 -m venv .venv-cellgemma
source .venv-cellgemma/bin/activate
pip install -r scripts/cellgemma-requirements.txt

# Authenticate with Hugging Face if google/cellgemma-e4b requires model access
huggingface-cli login

# Launch warm server on Apple Silicon (auto-selects Metal MPS + bf16/fp16)
uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000
```

> **Quick smoke test without downloading weights:**
> `CELLGEMMA_DRY_RUN=1 uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000`

### Endpoint Contract

- `GET /health` → returns `{ "status": "ok", "ready": true, "model_version": "google/cellgemma-e4b", "device": "mps", "dtype": "bfloat16", "cache_size": 0, ... }`
- `POST /predict` → accepts `{ cell_line, perturbation_type, perturbation_value, dose_or_context }` and returns top 10–30 standard HGNC symbols in `raw_ranked_shifts` and `decoded_expression`.
- `POST /cache/clear` → clears the in-memory LRU cache.

---

## 2. Optimize Inference Speed on Apple Silicon

- **Metal (MPS) + Half Precision**: `scripts/cellgemma_server.py` automatically detects Apple Silicon `mps` and selects `bfloat16` (or `float16` via `CELLGEMMA_DTYPE=float16`).
- **In-Memory Thread-Safe LRU Cache**: Identical `(cell_line, perturbation_type, perturbation_value, dose_or_context)` queries are served from RAM in `<10 ms` (`cached: true` shown as `LRU Cache Hit` in Project C.U.R.E.). Tune capacity with `CELLGEMMA_CACHE_SIZE=512`.
- **Configurable Timeout Window**: Open the **CellGemma Settings drawer** (click the header status badge) and adjust **Prediction Timeout Window** (`3s`–`60s`, default `15s`) if an uncached forward pass on your Mac needs extra headroom.

---

## 3. Verify the Live Two-Stage Pipeline Inside Project C.U.R.E.

1. Click the **CellGemma status badge** in the top header to open the Settings drawer.
2. Confirm **Preview Mode** is toggled **OFF**, check the URL (`http://localhost:8000/predict`), and click **Test CellGemma Connection**.
3. Verify the live `/health` telemetry panel displays your `mps` device and LRU cache count, and the header badge turns green: `CellGemma: Local Connected`.
4. Open **3D Bio Simulation**, choose a cell line and perturbation (`Small Mol`, `Cytokine`, or `CRISPR`), and click **Apply Perturbation & Simulate**.
5. Confirm:
   - **CellGemma Raw Output** displays `Local Connected`, your hardware `device`, and `Live Inference` (first run) → `LRU Cache Hit` (second identical run).
   - **3D Viewport** reflects immune-surface halos (`+GPNMB`, `+HLA-A`, `-PDL1`) and apoptosis/stress kinetics.
   - **Gemini Plain-English Biological Interpretation** displays the emerald **Grounded: N cited genes verified in CellGemma output** badge.

---

## 4. Connecting from Cloud HTTPS Preview vs. Local / Desktop Mode

- **Local / macOS Standalone App (`http://localhost:3000` or Electron `.dmg`)**: Talks directly to `http://localhost:8000/predict` with zero extra configuration.
- **HTTPS Cloud Preview**: Browsers block mixed-content `http://localhost:8000` requests from `https://` pages. Either run Project C.U.R.E. locally (`npm run dev`), or expose your local FastAPI server over HTTPS using Cloudflare Tunnel:

```bash
cloudflared tunnel --url http://localhost:8000
```

Then paste `https://<generated-subdomain>.trycloudflare.com/predict` into the **CellGemma Settings drawer**, click **Test CellGemma Connection**, and save.
