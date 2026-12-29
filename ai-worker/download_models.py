"""
Downloads the commercially permitted open-source AI vocal model weights:
  - Kokoro-82M v1.0 INT8 Quantized ONNX (Apache 2.0, 88 MB — 3.5x smaller & 2-3x faster on CPU!)
  - OpenVoice v2 ToneColorConverter (MIT)
Also pre-computes base voice speaker embeddings into models/openvoice_v2/base_se_cache.pt
so cold starts save ~3s on Line 1 of every song.
"""

import os
import sys
import urllib.request
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parent / "models"

FILES = [
    (
        MODELS_DIR / "kokoro" / "kokoro-v1.0.int8.onnx",
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx",
        40_000_000,
    ),
    (
        MODELS_DIR / "kokoro" / "voices-v1.0.bin",
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin",
        10_000_000,
    ),
    (
        MODELS_DIR / "openvoice_v2" / "config.json",
        "https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/main/converter/config.json",
        200,
    ),
    (
        MODELS_DIR / "openvoice_v2" / "checkpoint.pth",
        "https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/main/converter/checkpoint.pth",
        50_000_000,
    ),
]


def download_all():
    for dest, url, min_bytes in FILES:
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and dest.stat().st_size >= min_bytes:
            print(f"[ok] {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
            continue
        print(f"[downloading] {dest.name} from {url} ...")
        tmp = dest.with_suffix(dest.suffix + ".part")
        urllib.request.urlretrieve(url, tmp)
        if tmp.stat().st_size < min_bytes:
            tmp.unlink(missing_ok=True)
            raise RuntimeError(f"Download for {dest.name} was incomplete.")
        os.replace(tmp, dest)
        print(f"[saved] {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")


def prewarm_base_speaker_embeddings():
    """Pre-compute OpenVoice v2 speaker embeddings for the primary Kokoro base voices at image build time."""
    cache_path = MODELS_DIR / "openvoice_v2" / "base_se_cache.pt"
    if cache_path.exists() and cache_path.stat().st_size > 1000:
        print(f"[ok] {cache_path.name} already precomputed")
        return
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import torch
        from vocal_composer import (
            CloutAiVocalEngine,
            VOICE_POOL_DEEP_MALE,
            VOICE_POOL_MID_MALE,
            VOICE_POOL_BRIGHT_MALE,
            VOICE_POOL_ALTO_FEMALE,
            VOICE_POOL_SOPRANO_FEMALE,
        )

        engine = CloutAiVocalEngine(MODELS_DIR, device="cpu")
        voices = list(
            dict.fromkeys(
                VOICE_POOL_DEEP_MALE
                + VOICE_POOL_MID_MALE
                + VOICE_POOL_BRIGHT_MALE
                + VOICE_POOL_ALTO_FEMALE
                + VOICE_POOL_SOPRANO_FEMALE
            )
        )
        cache_dict = {}
        for v in voices:
            if v in engine.available_voices:
                se = engine._get_base_speaker_se(v)
                cache_dict[v] = se.cpu()
        torch.save(cache_dict, str(cache_path))
        print(f"[saved] Pre-warmed {len(cache_dict)} base voice speaker embeddings -> {cache_path.name}")
    except Exception as exc:
        print(f"[warn] Base voice pre-warm skipped (will compute lazily at runtime): {exc}")


if __name__ == "__main__":
    download_all()
    prewarm_base_speaker_embeddings()
    print("All commercially permitted AI vocal model weights are ready.")
