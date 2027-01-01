---
title: Clout City Records AI Vocal Worker
emoji: 🎤
colorFrom: purple
colorTo: blue
sdk: gradio
sdk_version: 5.29.0
python_version: 3.12
app_file: app.py
pinned: false
license: mit
---

# Clout City Records — Open-Source AI Vocal Generation Worker

Self-hosted, commercially-permitted open-source AI vocal generation engine for Clout City Records.

## Models & Licenses
| Component | Model / Library | License | Disk Size |
|---|---|---|---|
| Lyric-to-Vocal Neural Synthesis | **Kokoro-82M v1.0 INT8 ONNX** | Apache 2.0 | 121 MB (`92 MB` INT8 model + `28 MB` voices) |
| Voice Reference Tone Cloning | **OpenVoice v2 ToneColorConverter FP32** | MIT | 131 MB |
| Singing Pitch & Musical Auto-Tune | **Formant-Preserving Glottal TD-PSOLA + PyWORLD F0** | MIT | < 5 MB |
| Lyric Verification ASR | **faster-whisper (`tiny.en`)** | MIT | ~75 MB (lazy-loaded on `/verify-lyrics` only) |

## Measured Resources (2 CPU threads)
- **Model load time**: `1.3s`
- **Idle RAM**: `1.16 GB`
- **Peak RAM (3 unique songs)**: `2.02 GB` (recommended host: `4 GB+` RAM)
- **3-song generation time**: `~62s` on 2 vCPU (`~15-25s` on GPU)

## Remote API Endpoints
- `GET /health` — Worker readiness, device, and loaded model inventory
- `POST /v2/jobs` — Queue async 3-song AI vocal generation from base64 voice reference + submitted lyrics
- `GET /v2/jobs/{jobId}` — Poll live per-song progress
- `GET /v2/jobs/{jobId}/stems/{stemId}` — Download lossless 48 kHz 24-bit FLAC stems (`lead`, `harmonies`, `doubles`, `adlibs`)
- `DELETE /v2/jobs/{jobId}` — Free temporary stems immediately

## Environment Variables
- `CLOUT_AI_WORKER_TOKEN` *(optional, recommended)*: Shared secret required via `Authorization: Bearer <token>` or `X-Clout-Worker-Token: <token>`
- `PORT` *(default `7860` in Docker/Spaces, `8091` locally)*
