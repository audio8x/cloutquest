# Clout City Records — Portable AI Vocal Generation Worker (CPU / ONNX + PyTorch)
# Compatible with Hugging Face Docker Spaces (PORT=7860), Oracle Always Free, VPS, or Cloud Run.
# Strictly commercially-permitted open-source models:
#   - Kokoro-82M v1.0 ONNX (Apache 2.0)
#   - OpenVoice v2 ToneColorConverter (MIT)
#   - PyWORLD 48 kHz Singing Vocoder (MIT)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    OMP_NUM_THREADS=2 \
    MKL_NUM_THREADS=2 \
    HF_HOME=/tmp/hf_cache

RUN apt-get update && apt-get install -y --no-install-recommends \
    libsndfile1 ffmpeg build-essential curl \
    && rm -rf /var/lib/apt/lists/*

# Hugging Face Spaces runs containers as non-root UID 1000
RUN useradd -m -u 1000 user
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch torchaudio && \
    pip install --no-cache-dir -r requirements.txt

COPY --chown=user:user . .
RUN python download_models.py && chown -R user:user /app

USER user
EXPOSE 7860
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-7860}"]
