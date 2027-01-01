"""
Clout City Records — Hugging Face Spaces Entrypoint (Gradio SDK + ZeroGPU / CPU Basic)
======================================================================================
Enables hosting the Clout City Records AI Vocal Worker on a FREE Hugging Face Gradio
ZeroGPU Space (eligible personal accounts >30 days old, $0/month, no credit card)
OR on a Hugging Face PRO CPU Basic / GPU Space.

How it works:
  - Imports `spaces` BEFORE `torch` as required by Hugging Face ZeroGPU.
  - Pre-downloads Kokoro-82M v1.0 ONNX (Apache 2.0) and OpenVoice v2 (MIT) on first boot.
  - Runs the background FastAPI /v2/jobs pipeline safely on the Space's 16 GB RAM CPU so
    Cloud Run generations never burn ZeroGPU daily quota or hit CUDA main-process errors.
  - Registers a lightweight @spaces.GPU health check handler on the Gradio Blocks UI so
    ZeroGPU startup verification succeeds cleanly.
  - Prepends our FastAPI API routes (/health, /v2/jobs, /v2/jobs/{id}, stems) ahead of
    Gradio's SPA catch-all routes on port 7860.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# Hugging Face ZeroGPU requires importing `spaces` before torch/CUDA.
try:
    import spaces  # type: ignore
except ImportError:
    spaces = None

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

os.environ.setdefault("CLOUT_AI_MODELS_DIR", str(WORKER_DIR / "models"))
os.environ.setdefault("CLOUT_AI_FORCE_CPU", "1")

# Ensure open-source model weights are downloaded before initializing FastAPI engine
from download_models import download_all, prewarm_base_speaker_embeddings

download_all()
prewarm_base_speaker_embeddings()

import gradio as gr
import server as worker_server

worker_server.get_engine()


def _gpu_ready_probe(text: str) -> str:
    health = worker_server._build_health_payload()
    return (
        f"Clout City Records AI Vocal Worker Ready: {health['ready']} | "
        f"Device: {health['device']} | Echo: {(text or 'OK')[:60]}"
    )


if spaces is not None:
    _gpu_ready_probe = spaces.GPU(duration=15)(_gpu_ready_probe)


with gr.Blocks(title="Clout City Records — AI Vocal Worker") as demo:
    gr.Markdown(
        "## Clout City Records — AI Vocal Generation Worker\n"
        "Powered by **Kokoro-82M v1.0 ONNX (Apache 2.0)** + **OpenVoice v2 (MIT)** + **PyWORLD (MIT)**.\n\n"
        "Connect your Cloud Run studio by setting `CLOUT_AI_WORKER_URL` to this Space's direct "
        "`https://<user>-<space>.hf.space` URL."
    )
    status_box = gr.Textbox(
        label="Worker Status",
        value=f"Ready ({worker_server.DEVICE}) — Remote Async API active at /health and /v2/jobs",
        interactive=False,
    )
    probe_btn = gr.Button("Verify Worker Health")
    probe_btn.click(fn=_gpu_ready_probe, inputs=[status_box], outputs=[status_box])


def _attach_worker_routes(target_app) -> None:
    """
    Prepend our FastAPI remote worker API routes BEFORE Gradio's SPA catch-all routes
    so GET /health, POST /v2/jobs, GET /v2/jobs/{id}, and stem downloads resolve directly.
    """
    api_prefixes = ("/health", "/v2/jobs", "/generate-vocals", "/verify-lyrics")
    routes_to_add = [
        r for r in worker_server.app.routes
        if getattr(r, "path", None) and any(r.path.startswith(p) for p in api_prefixes)
    ]
    for route in reversed(routes_to_add):
        target_app.router.routes.insert(0, route)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "7860"))
    gradio_app, _local_url, _share_url = demo.launch(
        server_name="0.0.0.0",
        server_port=port,
        prevent_thread_lock=True,
    )
    _attach_worker_routes(gradio_app)
    print(f"[clout-ai-worker] Hugging Face Spaces Gradio + Remote API listening on 0.0.0.0:{port}")
    demo.block_thread()
