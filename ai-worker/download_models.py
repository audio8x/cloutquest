"""
Downloads the commercially permitted open-source AI vocal model weights:
  - Kokoro-82M v1.0 ONNX (Apache 2.0)
  - OpenVoice v2 ToneColorConverter (MIT)
"""

import os
import sys
import urllib.request
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parent / "models"

FILES = [
    (
        MODELS_DIR / "kokoro" / "kokoro-v1.0.onnx",
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx",
        100_000_000,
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


if __name__ == "__main__":
    download_all()
    print("All commercially permitted AI vocal model weights are ready.")
