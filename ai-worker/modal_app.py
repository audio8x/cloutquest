"""
Clout City Records — Serverless AI Vocal Worker for Modal (Starter Plan: $0/mo + $30/mo Free Credits)
====================================================================================================
Deploy from iPhone via GitHub Actions (.github/workflows/deploy-ai-worker-modal.yml)
or locally with:
    modal deploy ai-worker/modal_app.py

Resource profile:
  - 2 physical CPU cores (4 vCPU) + 4 GiB RAM (measured peak RAM: ~2.02 GB)
  - Optional NVIDIA T4 GPU when MODAL_GPU=T4 is set during deploy
  - Scales down to 0 containers ($0.00/hr idle) after 90 seconds of inactivity
  - max_containers=1 guarantees /v2/jobs polling & lossless FLAC stem downloads hit the same container
  - At Modal Starter rates, $30/mo included free compute covers ~15,000-20,000 3-song generations/month
"""

from __future__ import annotations

import os
from pathlib import Path

import modal

APP_NAME = "clout-ai-vocal-worker"
WORKER_DIR = Path(__file__).resolve().parent
MODAL_GPU = (os.environ.get("MODAL_GPU") or "").strip() or None  # e.g. "T4", "L4", or None (CPU)
CONTAINER_MEMORY_MIB = 8192 if MODAL_GPU else 4096

app = modal.App(APP_NAME)

worker_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("libsndfile1", "ffmpeg", "build-essential", "curl")
    .pip_install(
        "torch>=2.3.0",
        "torchaudio>=2.3.0",
        index_url="https://download.pytorch.org/whl/cpu" if not MODAL_GPU else None,
    )
    .pip_install(
        "kokoro-onnx>=0.4.9",
        "soundfile>=0.12.1",
        "pyworld>=0.3.4",
        "scipy>=1.13.0",
        "librosa>=0.10.2",
        "numpy>=1.26.0",
        "faster-whisper>=1.1.0",
        "fastapi>=0.115.0",
        "uvicorn>=0.32.0",
        "python-multipart>=0.0.12",
        "requests>=2.32.0",
    )
    .add_local_dir(
        str(WORKER_DIR),
        remote_path="/app",
        copy=True,
        ignore=[".venv", ".venv/**", "models", "models/**", "__pycache__", "**/__pycache__", "*.pyc"],
    )
    .run_commands("python /app/download_models.py")
)

_optional_secrets: list[modal.Secret] = []
if os.environ.get("CLOUT_AI_WORKER_TOKEN_SECRET_NAME"):
    _optional_secrets.append(modal.Secret.from_name(os.environ["CLOUT_AI_WORKER_TOKEN_SECRET_NAME"]))
elif os.environ.get("CLOUT_AI_WORKER_TOKEN"):
    _optional_secrets.append(
        modal.Secret.from_dict({"CLOUT_AI_WORKER_TOKEN": os.environ["CLOUT_AI_WORKER_TOKEN"]})
    )


@app.function(
    image=worker_image,
    cpu=4.0,
    memory=CONTAINER_MEMORY_MIB,
    gpu=MODAL_GPU,
    timeout=600,
    scaledown_window=300,
    max_containers=1,
    secrets=_optional_secrets,
)
@modal.concurrent(max_inputs=16)
@modal.asgi_app(label="clout-ai-vocal-worker")
def fastapi_app():
    import sys

    if "/app" not in sys.path:
        sys.path.insert(0, "/app")
    os.environ.setdefault("CLOUT_AI_MODELS_DIR", "/app/models")
    os.environ.setdefault("OMP_NUM_THREADS", "4")
    os.environ.setdefault("MKL_NUM_THREADS", "4")
    os.environ.setdefault("ORT_INTRA_OP_NUM_THREADS", "4")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

    import server as worker_server

    worker_server.get_engine()
    return worker_server.app
