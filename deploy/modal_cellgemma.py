"""
PROJECT C.U.R.E. — Serverless Cloud GPU Deployment for CellGemma (`google/cellgemma-e4b`) on Modal
==================================================================================================
Deploys a permanent, auto-scaling HTTPS endpoint on NVIDIA L4 GPUs so every standalone
PROJECT C.U.R.E. (.exe / .dmg) user can run live CellGemma predictions with zero local setup.

Deploy in 3 commands:
  pip install modal
  modal secret create huggingface-secret HF_TOKEN=hf_xxxxxxxxxxxxxxxxx
  modal deploy deploy/modal_cellgemma.py

After deployment, Modal prints your permanent HTTPS URL:
  https://<your-workspace>--project-cure-cellgemma-fastapi-app.modal.run
Set VITE_CELLGEMMA_CLOUD_URL=https://<your-workspace>--project-cure-cellgemma-fastapi-app.modal.run/predict
before building your .exe / .dmg installers, or paste it into CellGemma Engine Settings.
"""

import os
import modal

APP_NAME = "project-cure-cellgemma"
HF_VOLUME_NAME = "project-cure-cellgemma-weights"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "fastapi>=0.115.0",
        "uvicorn[standard]>=0.32.0",
        "pydantic>=2.9.0",
        "torch>=2.4.0",
        "transformers>=4.46.0",
        "accelerate>=1.0.0",
        "huggingface-hub>=0.25.0",
    )
    .add_local_file("scripts/cellgemma_server.py", remote_path="/root/scripts/cellgemma_server.py")
)

hf_cache = modal.Volume.from_name(HF_VOLUME_NAME, create_if_missing=True)
app = modal.App(APP_NAME)


@app.function(
    image=image,
    gpu="L4",
    memory=24576,
    timeout=300,
    scaledown_window=300,
    volumes={"/cache/huggingface": hf_cache},
    secrets=[modal.Secret.from_name("huggingface-secret")],
    env={
        "HF_HOME": "/cache/huggingface",
        "CELLGEMMA_MODEL_ID": "google/cellgemma-e4b",
        "CELLGEMMA_PROMPT_MODE": "cell_sentence",
        "CELLGEMMA_CACHE_SIZE": "1024",
    },
)
@modal.asgi_app()
def fastapi_app():
    import sys

    sys.path.insert(0, "/root")
    os.makedirs("/cache/huggingface", exist_ok=True)
    from scripts.cellgemma_server import app as cellgemma_fastapi_app

    return cellgemma_fastapi_app
