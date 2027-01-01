"""
Clout City Records — Dedicated AI Vocal Generation Worker (FastAPI)
===================================================================
Runs genuine commercially-permitted open-source AI vocal generation:
  - Kokoro-82M v1.0 ONNX (Apache 2.0) — neural lyric-to-vocal generation
  - OpenVoice v2 ToneColorConverter (MIT) — zero-shot voice reference timbre cloning
  - PyWORLD 48 kHz Studio Singing Vocoder (MIT) — melody, cadence, harmonies & doubles
  - Built-in faster-whisper (MIT) ASR lyric verification endpoint (/verify-lyrics)

Supports BOTH:
  1. Local fast-path (/generate-vocals with shared filesystem paths)
  2. Remote HTTP async jobs (/v2/jobs + lossless 48 kHz 24-bit FLAC stem streaming)
     for free/low-cost remote hosts (Hugging Face Spaces, Modal, Docker VPS, etc.)
     without hitting 60s reverse-proxy timeouts.

Start locally:
  ai-worker/.venv/bin/uvicorn server:app --app-dir ai-worker --host 127.0.0.1 --port 8091
"""

from __future__ import annotations

import base64
import gc
import hmac
import os
import re
import shutil
import tempfile
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Optional

import numpy as np
import soundfile as sf
import torch
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from vocal_composer import CloutAiVocalEngine

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = Path(os.environ.get("CLOUT_AI_MODELS_DIR", str(BASE_DIR / "models")))
JOBS_ROOT_DIR = Path(os.environ.get("CLOUT_AI_JOBS_DIR", str(Path(tempfile.gettempdir()) / "clout_ai_worker_jobs")))
JOBS_ROOT_DIR.mkdir(parents=True, exist_ok=True)
JOB_TTL_SEC = int(os.environ.get("CLOUT_AI_JOB_TTL_SEC", "1800"))
MAX_REF_AUDIO_BYTES = 38 * 1024 * 1024

IS_ZEROGPU = os.environ.get("SPACES_ZERO_GPU", "").strip().lower() in ("1", "true", "yes")
FORCE_CPU = os.environ.get("CLOUT_AI_FORCE_CPU", "").strip().lower() in ("1", "true", "yes") or IS_ZEROGPU
DEVICE = "cpu" if FORCE_CPU else ("cuda" if torch.cuda.is_available() else "cpu")

app = FastAPI(title="Clout City Records AI Vocal Worker", version="2.1.0")

_engine: Optional[CloutAiVocalEngine] = None
_engine_error: Optional[str] = None
_engine_lock = threading.Lock()
_infer_lock = threading.Lock()
_whisper_model: Any = None

_jobs_lock = threading.Lock()
_jobs: dict[str, dict[str, Any]] = {}
_voice_cache_lock = threading.Lock()
_voice_profile_cache: dict[str, Any] = {}  # profile_id -> VoiceReferenceProfile (max 16 entries in RAM)
_VOICE_CACHE_DIR = JOBS_ROOT_DIR / "_voice_cache"
_VOICE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="clout-ai-job")


def _compute_profile_id(raw_bytes: bytes) -> str:
    import hashlib

    return f"vp_{hashlib.sha256(raw_bytes).hexdigest()[:24]}"


def _disk_cache_path(profile_id: str) -> Path:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "", profile_id)[:40]
    return _VOICE_CACHE_DIR / f"{safe}.pt"


def _load_voice_profile_from_disk(profile_id: str):
    p = _disk_cache_path(profile_id)
    if not p.exists():
        return None
    try:
        data = torch.load(str(p), map_location=torch.device(DEVICE), weights_only=False)
        if isinstance(data, dict) and "speaker_embedding" in data:
            from vocal_composer import VoiceReferenceProfile

            return VoiceReferenceProfile(
                median_f0_hz=float(data["median_f0_hz"]),
                min_f0_hz=float(data["min_f0_hz"]),
                max_f0_hz=float(data["max_f0_hz"]),
                spectral_centroid_hz=float(data["spectral_centroid_hz"]),
                register_label=str(data["register_label"]),
                base_voice_pool=list(data["base_voice_pool"]),
                duration_sec=float(data["duration_sec"]),
                speaker_embedding=data["speaker_embedding"].to(DEVICE) if hasattr(data["speaker_embedding"], "to") else data["speaker_embedding"],
                profile_id=profile_id,
            )
    except Exception:
        pass
    return None


def _save_voice_profile_to_disk(profile_id: str, vp: Any) -> None:
    try:
        p = _disk_cache_path(profile_id)
        payload = {
            "median_f0_hz": vp.median_f0_hz,
            "min_f0_hz": vp.min_f0_hz,
            "max_f0_hz": vp.max_f0_hz,
            "spectral_centroid_hz": vp.spectral_centroid_hz,
            "register_label": vp.register_label,
            "base_voice_pool": vp.base_voice_pool,
            "duration_sec": vp.duration_sec,
            "speaker_embedding": vp.speaker_embedding.cpu() if hasattr(vp.speaker_embedding, "cpu") else vp.speaker_embedding,
        }
        tmp = p.with_suffix(".pt.tmp")
        torch.save(payload, str(tmp))
        os.replace(tmp, p)
        # Keep bounded disk cache (max 24 voice profiles)
        files = sorted(_VOICE_CACHE_DIR.glob("*.pt"), key=lambda f: f.stat().st_mtime, reverse=True)
        for stale in files[24:]:
            stale.unlink(missing_ok=True)
    except Exception:
        pass


def _get_cached_voice_profile_by_id(profile_id: Optional[str]):
    if not profile_id:
        return None
    with _voice_cache_lock:
        cached = _voice_profile_cache.get(profile_id)
        if cached is not None:
            return cached
    disk_vp = _load_voice_profile_from_disk(profile_id)
    if disk_vp is not None:
        with _voice_cache_lock:
            if len(_voice_profile_cache) >= 16:
                _voice_profile_cache.pop(next(iter(_voice_profile_cache)))
            _voice_profile_cache[profile_id] = disk_vp
        return disk_vp
    return None


def _get_cached_voice_profile(engine: CloutAiVocalEngine, ref_path: str, known_profile_id: Optional[str] = None):
    if known_profile_id:
        cached = _get_cached_voice_profile_by_id(known_profile_id)
        if cached is not None:
            return cached, True

    raw = Path(ref_path).read_bytes()
    pid = known_profile_id or _compute_profile_id(raw)
    cached = _get_cached_voice_profile_by_id(pid)
    if cached is not None:
        return cached, True

    vp = engine.analyze_voice_reference(ref_path, profile_id=pid)
    with _voice_cache_lock:
        if len(_voice_profile_cache) >= 16:
            _voice_profile_cache.pop(next(iter(_voice_profile_cache)))
        _voice_profile_cache[pid] = vp
    _save_voice_profile_to_disk(pid, vp)
    return vp, False


def _get_expected_token() -> str:
    return (os.environ.get("CLOUT_AI_WORKER_TOKEN") or "").strip()


def require_worker_auth(
    authorization: Optional[str] = Header(default=None),
    x_clout_worker_token: Optional[str] = Header(default=None),
) -> None:
    expected = _get_expected_token()
    if not expected:
        return
    provided = ""
    if x_clout_worker_token:
        provided = x_clout_worker_token.strip()
    elif authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing AI worker bearer token.")


def get_engine() -> CloutAiVocalEngine:
    global _engine, _engine_error
    if _engine is not None:
        return _engine
    with _engine_lock:
        if _engine is not None:
            return _engine
        try:
            _engine = CloutAiVocalEngine(MODELS_DIR, device=DEVICE)
            _engine_error = None
            return _engine
        except Exception as exc:
            _engine_error = str(exc)
            raise


def _cleanup_expired_jobs() -> None:
    now = time.time()
    to_remove: list[tuple[str, Optional[str]]] = []
    with _jobs_lock:
        for jid, job in list(_jobs.items()):
            updated = float(job.get("_updatedAt", now))
            if job.get("status") in ("completed", "failed", "cancelled") and (now - updated) > JOB_TTL_SEC:
                to_remove.append((jid, job.get("_workDir")))
                _jobs.pop(jid, None)
    for _jid, wdir in to_remove:
        if wdir and os.path.isdir(wdir):
            shutil.rmtree(wdir, ignore_errors=True)


@app.on_event("startup")
def startup_preload():
    try:
        get_engine()
        print(f"[clout-ai-worker] Loaded AI Vocal Engine on device={DEVICE} (models={MODELS_DIR})")
    except Exception as exc:
        print(f"[clout-ai-worker] Startup model warning: {exc}")


class GenerateVocalsRequest(BaseModel):
    referenceVocalPath: str
    lyrics: str
    bpm: float = 132.0
    musicalKey: str = "C"
    musicalScale: str = "minor"
    firstBeatSec: float = 0.0
    genre: str = "Melodic rap"
    presetId: Optional[str] = None
    vocalStyle: Optional[str] = None
    mood: Optional[str] = None
    versionIndices: list[int] = Field(default_factory=lambda: [1, 2, 3])
    outputDir: str
    seed: str = "clout"
    voiceConsentGranted: bool = False
    maxDurationSec: Optional[float] = None
    generationMode: Optional[str] = None
    controls: dict[str, Any] = Field(default_factory=dict)


class RemoteJobRequest(BaseModel):
    referenceVocalBase64: Optional[str] = None
    referenceFilename: str = "voice_reference.flac"
    voiceProfileId: Optional[str] = None
    lyrics: str
    bpm: float = 132.0
    musicalKey: str = "C"
    musicalScale: str = "minor"
    firstBeatSec: float = 0.0
    genre: str = "Melodic rap"
    presetId: Optional[str] = None
    vocalStyle: Optional[str] = None
    mood: Optional[str] = None
    versionIndices: list[int] = Field(default_factory=lambda: [1, 2, 3])
    seed: str = "clout"
    voiceConsentGranted: bool = False
    maxDurationSec: Optional[float] = None
    generationMode: Optional[str] = None
    controls: dict[str, Any] = Field(default_factory=dict)


class VerifyLyricsRequest(BaseModel):
    audioPath: Optional[str] = None
    audioBase64: Optional[str] = None
    expectedLyrics: str


def _encode_stem_lossless(wav_path: str) -> tuple[str, str]:
    """
    Convert a 24-bit PCM WAV stem to lossless 24-bit FLAC for 3-5x faster
    remote HTTP transfer with zero lossy compression. Falls back to WAV if needed.
    """
    flac_path = str(Path(wav_path).with_suffix(".flac"))
    try:
        data, sr = sf.read(wav_path, dtype="float32", always_2d=True)
        sf.write(flac_path, data, sr, format="FLAC", subtype="PCM_24")
        if os.path.exists(flac_path) and os.path.getsize(flac_path) > 512:
            os.remove(wav_path)
            return flac_path, "flac"
    except Exception as exc:
        print(f"[clout-ai-worker] FLAC encode fallback to WAV ({wav_path}): {exc}")
    return wav_path, "wav"


def _voice_profile_summary(vp: Any, cache_hit: bool = False) -> dict[str, Any]:
    return {
        "voiceProfileId": getattr(vp, "profile_id", "") or None,
        "voiceProfileCacheHit": cache_hit,
        "medianPitchHz": vp.median_f0_hz,
        "minPitchHz": vp.min_f0_hz,
        "maxPitchHz": vp.max_f0_hz,
        "spectralCentroidHz": vp.spectral_centroid_hz,
        "registerLabel": vp.register_label,
        "referenceDurationSec": vp.duration_sec,
        "speakerEmbeddingExtracted": True,
        "rawReferenceReusedAsOutput": False,
    }


def _build_health_payload() -> dict[str, Any]:
    ready = False
    err = _engine_error
    eng = None
    try:
        eng = get_engine()
        ready = True
        err = None
    except Exception as exc:
        err = str(exc)

    kokoro_q = bool(getattr(eng, "kokoro_quantized", False)) if eng else False
    ov_q = bool(getattr(getattr(eng, "converter", None), "quantized", False)) if eng else False
    prewarmed = len(getattr(eng, "_base_se_cache", {})) if eng else 0

    return {
        "ok": ready,
        "ready": ready,
        "service": "clout-city-records-ai-vocal-worker",
        "protocolVersion": 2,
        "workerOptimizationVersion": "3.0-tdpsola-presets-fp32vc",
        "remoteAsyncSupported": True,
        "voiceProfileCachingSupported": True,
        "authRequired": bool(_get_expected_token()),
        "device": DEVICE,
        "zeroGpuHost": IS_ZEROGPU,
        "cudaAvailable": DEVICE == "cuda",
        "gpuName": torch.cuda.get_device_name(0) if DEVICE == "cuda" else None,
        "kokoroQuantized": kokoro_q,
        "openvoiceQuantized": ov_q,
        "prewarmedBaseVoices": prewarmed,
        "cachedVoiceProfiles": len(_voice_profile_cache),
        "acestepConfigured": bool(os.environ.get("ACESTEP_API_URL", "").strip()),
        "models": {
            "lyricVocalGenerator": f"Kokoro-82M v1.0 {'INT8 ' if kokoro_q else ''}ONNX (Apache 2.0)",
            "voiceCloning": "OpenVoice v2 ToneColorConverter FP32 (MIT)",
            "singingVocoder": "Formant-Preserving Glottal TD-PSOLA Musical Auto-Tune (MIT)",
            "optionalGpuSinging": "ACE-Step 1.5 (MIT) via ACESTEP_API_URL",
        },
        "error": err,
    }


@app.get("/")
def root():
    return _build_health_payload()


@app.get("/health")
def health():
    return _build_health_payload()


def _execute_remote_job(
    job_id: str,
    req: RemoteJobRequest,
    work_dir: str,
    ref_path: Optional[str],
    known_profile_id: Optional[str],
) -> None:
    t_job_start = time.perf_counter()

    def update(**fields: Any) -> None:
        with _jobs_lock:
            job = _jobs.get(job_id)
            if job is not None:
                job.update(fields)
                job["_updatedAt"] = time.time()

    def is_cancelled() -> bool:
        with _jobs_lock:
            job = _jobs.get(job_id)
            return job is None or bool(job.get("_cancelRequested"))

    try:
        if is_cancelled():
            update(status="cancelled", stage="cancelled", message="Cancelled before start.")
            return

        update(
            status="running",
            stage="analyzing_voice",
            progress=10,
            message="Loading cached voice profile..." if known_profile_id and _get_cached_voice_profile_by_id(known_profile_id) else "Extracting 256-dim speaker tone embedding from voice reference...",
        )
        with _infer_lock:
            if is_cancelled():
                update(status="cancelled", stage="cancelled", message="Generation cancelled by user.")
                return

            engine = get_engine()
            t_vp = time.perf_counter()
            if known_profile_id and not ref_path:
                voice_profile = _get_cached_voice_profile_by_id(known_profile_id)
                if voice_profile is None:
                    raise RuntimeError("VOICE_PROFILE_CACHE_MISS")
                vp_cache_hit = True
            else:
                voice_profile, vp_cache_hit = _get_cached_voice_profile(
                    engine, ref_path or "", known_profile_id=known_profile_id
                )
            voice_analysis_ms = int((time.perf_counter() - t_vp) * 1000)

            vp_summary = _voice_profile_summary(voice_profile, cache_hit=vp_cache_hit)
            update(
                stage="generating_vocals",
                progress=18,
                voiceReferenceAnalysis=vp_summary,
                message=(
                    "Reused cached voice embedding (0ms analysis). Synthesizing new AI vocals..."
                    if vp_cache_hit
                    else "Voice profile ready. Synthesizing new AI vocal performance from lyrics..."
                ),
            )

            v_indices = [int(v) for v in (req.versionIndices or [1, 2, 3]) if int(v) in (1, 2, 3)]
            if not v_indices:
                v_indices = [1, 2, 3]

            versions_out: list[dict[str, Any]] = []
            stem_files: dict[str, str] = {}
            total_v = len(v_indices)
            total_pack_ms = 0
            is_preview = req.maxDurationSec is not None and float(req.maxDurationSec) > 0.0

            for idx, v_idx in enumerate(v_indices):
                if is_cancelled():
                    update(status="cancelled", stage="cancelled", message="Generation cancelled by user.")
                    return

                v_base_pct = 20 + int((idx / total_v) * 74)
                v_span_pct = max(10, int((1 / total_v) * 70))
                song_tag = "Quick Preview" if is_preview else f"Song {v_idx}"

                def on_line(step_num: int, total_steps: int, section_label: str) -> None:
                    frac = step_num / max(1, total_steps)
                    pct = min(94, v_base_pct + int(frac * v_span_pct))
                    update(
                        stage=f"generating_version_{v_idx}",
                        progress=pct,
                        message=f"{song_tag} — step {step_num}/{total_steps} ({section_label})...",
                    )

                v_out_dir = os.path.join(work_dir, f"ai_v{v_idx}")
                res = engine.generate_version_vocals(
                    version_index=v_idx,
                    lyrics=req.lyrics,
                    voice_profile=voice_profile,
                    bpm=req.bpm,
                    musical_key=req.musicalKey,
                    musical_scale=req.musicalScale,
                    first_beat_sec=req.firstBeatSec,
                    genre=req.genre,
                    controls=req.controls,
                    output_dir=v_out_dir,
                    seed_str=req.seed,
                    max_duration_sec=req.maxDurationSec,
                    preset_id=req.presetId,
                    vocal_style=req.vocalStyle,
                    mood=req.mood,
                    on_line_progress=on_line,
                    should_cancel=is_cancelled,
                )

                update(
                    progress=min(96, v_base_pct + v_span_pct),
                    message=f"{song_tag} — packing lossless 24-bit FLAC stems...",
                )
                t_pack = time.perf_counter()
                stems_meta: dict[str, dict[str, Any]] = {}
                for stem_key, path_key in (
                    ("lead", "leadWavPath"),
                    ("harmonies", "harmoniesWavPath"),
                    ("doubles", "doublesWavPath"),
                    ("adlibs", "adlibsWavPath"),
                ):
                    src_wav = res.get(path_key)
                    if not src_wav or not os.path.exists(src_wav):
                        raise RuntimeError(f"Missing generated stem '{stem_key}' for version {v_idx}")
                    packed_path, ext = _encode_stem_lossless(src_wav)
                    stem_id = f"v{v_idx}_{stem_key}.{ext}"
                    stem_files[stem_id] = packed_path
                    stems_meta[stem_key] = {
                        "stemId": stem_id,
                        "format": ext,
                        "bytes": os.path.getsize(packed_path),
                        "downloadPath": f"/v2/jobs/{job_id}/stems/{stem_id}",
                    }
                pack_ms = int((time.perf_counter() - t_pack) * 1000)
                total_pack_ms += pack_ms

                public_ver = {k: v for k, v in res.items() if not k.endswith("WavPath")}
                public_ver["stems"] = stems_meta
                if isinstance(public_ver.get("timingsMs"), dict):
                    public_ver["timingsMs"]["stemPackMs"] = pack_ms
                versions_out.append(public_ver)

                gc.collect()
                if DEVICE == "cuda" and torch.cuda.is_available():
                    torch.cuda.empty_cache()
                update(
                    progress=min(98, 20 + int(((idx + 1) / total_v) * 76)),
                    completedVersions=len(versions_out),
                    versions=list(versions_out),
                    _stemFiles=dict(stem_files),
                    message=f"{song_tag} vocals complete — lossless 24-bit stems ready.",
                )

            total_worker_ms = int((time.perf_counter() - t_job_start) * 1000)
            update(
                status="completed",
                stage="completed",
                progress=100,
                voiceReferenceAnalysis=vp_summary,
                versions=versions_out,
                _stemFiles=stem_files,
                timingsMs={
                    "voiceAnalysisMs": voice_analysis_ms,
                    "voiceCacheHit": vp_cache_hit,
                    "stemPackMs": total_pack_ms,
                    "totalWorkerMs": total_worker_ms,
                },
                message=f"Completed {len(versions_out)} AI vocal performance(s).",
            )
    except Exception as exc:
        if is_cancelled():
            update(status="cancelled", stage="cancelled", message="Generation cancelled by user.")
            return
        traceback.print_exc()
        update(
            status="failed",
            stage="failed",
            error=str(exc),
            message=f"AI vocal generation failed: {exc}",
        )


@app.post("/v2/jobs", status_code=202, dependencies=[Depends(require_worker_auth)])
def create_remote_job(req: RemoteJobRequest):
    _cleanup_expired_jobs()

    if not req.voiceConsentGranted:
        raise HTTPException(
            status_code=403,
            detail="Explicit voice owner consent is required before AI voice replication can run.",
        )
    if len((req.lyrics or "").strip()) < 6:
        raise HTTPException(status_code=400, detail="Submitted lyrics are required to generate new AI vocals.")

    job_id = f"aijob_{uuid.uuid4().hex[:14]}"
    work_dir = str(JOBS_ROOT_DIR / job_id)
    os.makedirs(work_dir, exist_ok=True)

    ref_path: Optional[str] = None
    known_profile_id: Optional[str] = (req.voiceProfileId or "").strip() or None

    # Fast path: reuse cached voice embedding with 0-byte upload!
    if known_profile_id and _get_cached_voice_profile_by_id(known_profile_id) is not None:
        ref_path = None
    else:
        raw_b64 = (req.referenceVocalBase64 or "").strip()
        if not raw_b64:
            shutil.rmtree(work_dir, ignore_errors=True)
            if known_profile_id:
                raise HTTPException(status_code=409, detail="VOICE_PROFILE_CACHE_MISS")
            raise HTTPException(status_code=400, detail="Voice reference audio is required.")
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",", 1)[1]
        try:
            ref_bytes = base64.b64decode(raw_b64, validate=False)
        except Exception:
            shutil.rmtree(work_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail="Invalid base64 voice reference payload.")
        if len(ref_bytes) < 256:
            shutil.rmtree(work_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail="Voice reference audio is empty or too small.")
        if len(ref_bytes) > MAX_REF_AUDIO_BYTES:
            shutil.rmtree(work_dir, ignore_errors=True)
            raise HTTPException(status_code=413, detail="Voice reference audio exceeds 38 MB limit.")

        known_profile_id = _compute_profile_id(ref_bytes)
        safe_ext = Path(req.referenceFilename or "voice_reference.flac").suffix.lower()
        if safe_ext not in (".wav", ".flac", ".mp3", ".m4a", ".ogg", ".webm"):
            safe_ext = ".wav"
        ref_path = os.path.join(work_dir, f"voice_reference{safe_ext}")
        with open(ref_path, "wb") as f:
            f.write(ref_bytes)

    now = time.time()
    with _jobs_lock:
        _jobs[job_id] = {
            "ok": True,
            "jobId": job_id,
            "status": "queued",
            "stage": "queued",
            "progress": 5,
            "message": "Queued on Clout AI Vocal Worker...",
            "device": DEVICE,
            "completedVersions": 0,
            "voiceReferenceAnalysis": None,
            "versions": [],
            "timingsMs": None,
            "error": None,
            "_workDir": work_dir,
            "_stemFiles": {},
            "_createdAt": now,
            "_updatedAt": now,
        }

    _executor.submit(_execute_remote_job, job_id, req, work_dir, ref_path, known_profile_id)
    return {"ok": True, "jobId": job_id, "status": "queued", "voiceProfileCacheHit": ref_path is None}


@app.get("/v2/jobs/{job_id}", dependencies=[Depends(require_worker_auth)])
def get_remote_job(job_id: str):
    _cleanup_expired_jobs()
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail=f"AI vocal job not found or expired: {job_id}")
        return {k: v for k, v in job.items() if not k.startswith("_")}


@app.get("/v2/jobs/{job_id}/stems/{stem_id}", dependencies=[Depends(require_worker_auth)])
def download_remote_stem(job_id: str, stem_id: str):
    if not re.fullmatch(r"v[123]_(lead|harmonies|doubles|adlibs)\.(flac|wav)", stem_id):
        raise HTTPException(status_code=400, detail="Invalid stem identifier.")
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="AI vocal job not found or expired.")
        stem_path = (job.get("_stemFiles") or {}).get(stem_id)
    if not stem_path or not os.path.exists(stem_path):
        raise HTTPException(status_code=404, detail="Requested stem file is not ready.")
    media_type = "audio/flac" if stem_id.endswith(".flac") else "audio/wav"
    return FileResponse(stem_path, media_type=media_type, filename=stem_id)


@app.delete("/v2/jobs/{job_id}", dependencies=[Depends(require_worker_auth)])
def delete_remote_job(job_id: str):
    wdir = None
    with _jobs_lock:
        job = _jobs.get(job_id)
        if job:
            job["_cancelRequested"] = True
            if job.get("status") not in ("running", "queued"):
                _jobs.pop(job_id, None)
                wdir = job.get("_workDir")
    if wdir and os.path.isdir(wdir):
        shutil.rmtree(wdir, ignore_errors=True)
    return {"ok": True, "deleted": bool(job)}


@app.post("/generate-vocals", dependencies=[Depends(require_worker_auth)])
def generate_vocals(req: GenerateVocalsRequest):
    if not req.voiceConsentGranted:
        raise HTTPException(
            status_code=403,
            detail="Explicit voice owner consent is required before AI voice replication can run.",
        )
    if not os.path.exists(req.referenceVocalPath):
        raise HTTPException(status_code=400, detail=f"Reference vocal file not found: {req.referenceVocalPath}")
    if len((req.lyrics or "").strip()) < 6:
        raise HTTPException(status_code=400, detail="Submitted lyrics are required to generate new AI vocals.")

    try:
        with _infer_lock:
            engine = get_engine()
            voice_profile, vp_cache_hit = _get_cached_voice_profile(engine, req.referenceVocalPath)

            versions = []
            for v_idx in req.versionIndices:
                v_out_dir = os.path.join(req.outputDir, f"ai_v{v_idx}")
                res = engine.generate_version_vocals(
                    version_index=int(v_idx),
                    lyrics=req.lyrics,
                    voice_profile=voice_profile,
                    bpm=req.bpm,
                    musical_key=req.musicalKey,
                    musical_scale=req.musicalScale,
                    first_beat_sec=req.firstBeatSec,
                    genre=req.genre,
                    controls=req.controls,
                    output_dir=v_out_dir,
                    seed_str=req.seed,
                    max_duration_sec=req.maxDurationSec,
                    preset_id=req.presetId,
                    vocal_style=req.vocalStyle,
                    mood=req.mood,
                )
                versions.append(res)

        return {
            "ok": True,
            "device": DEVICE,
            "voiceReferenceAnalysis": _voice_profile_summary(voice_profile, cache_hit=vp_cache_hit),
            "versions": versions,
        }
    except HTTPException:
        raise
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"AI vocal generation failed: {exc}")


@app.post("/verify-lyrics", dependencies=[Depends(require_worker_auth)])
def verify_lyrics(req: VerifyLyricsRequest):
    """Transcribe generated vocals via faster-whisper (MIT) to verify the newly submitted lyrics were actually performed."""
    global _whisper_model
    temp_path: Optional[str] = None
    target_path = req.audioPath
    try:
        if not target_path and req.audioBase64:
            raw_b64 = req.audioBase64.strip()
            if "," in raw_b64:
                raw_b64 = raw_b64.split(",", 1)[1]
            data = base64.b64decode(raw_b64, validate=False)
            fd, temp_path = tempfile.mkstemp(prefix="clout_asr_", suffix=".wav")
            os.close(fd)
            with open(temp_path, "wb") as f:
                f.write(data)
            target_path = temp_path

        if not target_path or not os.path.exists(target_path):
            raise HTTPException(status_code=400, detail="Audio file not found.")

        import librosa
        from faster_whisper import WhisperModel

        if _whisper_model is None:
            _whisper_model = WhisperModel("tiny.en", device="cpu", compute_type="int8")

        audio_16k, _ = librosa.load(target_path, sr=16000, mono=True)
        segments, _info = _whisper_model.transcribe(audio_16k, beam_size=3, vad_filter=False)
        transcript = " ".join(seg.text.strip() for seg in segments).strip()

        def tokenize(text: str) -> set[str]:
            return set(w for w in re.findall(r"[a-z]+", text.lower()) if len(w) >= 3)

        expected_tokens = tokenize(req.expectedLyrics)
        actual_tokens = tokenize(transcript)
        matched = sorted(expected_tokens.intersection(actual_tokens))
        overlap_ratio = len(matched) / max(1, len(expected_tokens))

        return {
            "ok": True,
            "transcript": transcript,
            "matchedKeywords": matched,
            "keywordMatchRatio": round(overlap_ratio, 3),
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Lyric ASR verification failed: {exc}")
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass
