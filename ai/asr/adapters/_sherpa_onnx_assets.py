"""Model asset specifications and download helpers for Sherpa-ONNX ASR."""

from __future__ import annotations

import os
from pathlib import Path

from core.downloads import download_archive
from core.model_assets.service import (
    ModelAssetSpec,
    _huggingface_cache_roots,
    download_model_asset,
    find_cached_huggingface_snapshot,
)
from sdk.logging import get_logger

_log = get_logger(__name__)

SHERPA_ZIPFORMER_REPO = "csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20"
SHERPA_SENSEVOICE_REPO = "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"

ZIPFORMER_ENCODER = "encoder-epoch-99-avg-1.int8.onnx"
ZIPFORMER_DECODER = "decoder-epoch-99-avg-1.onnx"
ZIPFORMER_JOINER = "joiner-epoch-99-avg-1.int8.onnx"
ZIPFORMER_TOKENS = "tokens.txt"

SENSEVOICE_MODEL = "model.int8.onnx"
SENSEVOICE_TOKENS = "tokens.txt"

SHERPA_ZIPFORMER_ASSET = ModelAssetSpec(
    asset_id="asr.sherpa-zipformer",
    title="Sherpa-ONNX Streaming Zipformer (zh-en int8)",
    variant="streaming-zipformer-bilingual-zh-en",
    repo_id=SHERPA_ZIPFORMER_REPO,
    allow_patterns=(
        ZIPFORMER_ENCODER,
        ZIPFORMER_DECODER,
        ZIPFORMER_JOINER,
        ZIPFORMER_TOKENS,
    ),
    required_file_groups=(
        (ZIPFORMER_ENCODER,),
        (ZIPFORMER_DECODER,),
        (ZIPFORMER_JOINER,),
        (ZIPFORMER_TOKENS,),
    ),
    enforce_allow_patterns=False,
)

SHERPA_SENSEVOICE_ASSET = ModelAssetSpec(
    asset_id="asr.sherpa-sensevoice",
    title="Sherpa-ONNX SenseVoiceSmall (zh/en/ja/ko/yue int8)",
    variant="sense-voice-zh-en-ja-ko-yue-int8",
    repo_id=SHERPA_SENSEVOICE_REPO,
    allow_patterns=(
        SENSEVOICE_MODEL,
        SENSEVOICE_TOKENS,
    ),
    required_file_groups=(
        (SENSEVOICE_MODEL,),
        (SENSEVOICE_TOKENS,),
    ),
    enforce_allow_patterns=False,
)

_SUPPORTED_SENSEVOICE_LANGS = frozenset({"zh", "en", "ja", "yue", "ko"})


def normalize_sensevoice_language(explicit_language: str) -> str:
    """Map an explicit UI/config language code to SenseVoice code, or '' for auto-detect."""
    raw = str(explicit_language or "").strip().lower().replace("-", "_")
    if not raw or raw == "auto":
        return ""
    if raw.startswith("zh_yue") or raw in {"yue", "cantonese"}:
        return "yue"
    if raw.startswith("zh"):
        return "zh"
    if raw in {"ja", "jp"}:
        return "ja"
    if raw.startswith("en"):
        return "en"
    if raw.startswith("ko"):
        return "ko"
    return raw if raw in _SUPPORTED_SENSEVOICE_LANGS else ""


def _download_snapshot_via_direct_http(spec: ModelAssetSpec) -> Path:
    """Fallback downloader using direct HTTP GET when HF mirrors redirect HEAD to huggingface.co."""
    from huggingface_hub import HfApi

    endpoint = (
        os.environ.get("HF_ENDPOINT", "").strip()
        or os.environ.get("HUGGINGFACE_HUB_ENDPOINT", "").strip()
        or "https://hf-mirror.com"
    ).rstrip("/")
    api = HfApi(endpoint=endpoint)
    info = api.model_info(spec.repo_id, revision=spec.revision or None, timeout=15.0)
    revision = str(getattr(info, "sha", "") or "").strip()
    if not revision or len(revision) != 40:
        raise RuntimeError(f"Could not resolve commit hash for {spec.repo_id}")

    hub_root = _huggingface_cache_roots()[0]
    repo_dir = hub_root / ("models--" + spec.repo_id.replace("/", "--"))
    snapshot_dir = repo_dir / "snapshots" / revision
    snapshot_dir.mkdir(parents=True, exist_ok=True)

    for group in spec.required_file_groups:
        rel_path = group[0]
        target = snapshot_dir / rel_path
        if target.is_file() and target.stat().st_size > 0:
            continue
        url = f"{endpoint}/{spec.repo_id}/resolve/{revision}/{rel_path}"
        _log.info("Direct HTTP GET %s -> %s", url, target)
        download_archive(url, target, {"User-Agent": "Shinsekai-Sherpa-ASR"})

    refs_dir = repo_dir / "refs"
    refs_dir.mkdir(parents=True, exist_ok=True)
    (refs_dir / (spec.revision or "main")).write_text(revision, encoding="utf-8")
    return snapshot_dir


def _resolve_or_download_asset(
    spec: ModelAssetSpec,
    explicit_dir: str = "",
    *,
    auto_download: bool = True,
) -> Path:
    clean_dir = str(explicit_dir or "").strip()
    if clean_dir:
        local = Path(clean_dir).expanduser().resolve(strict=False)
        if local.is_dir():
            return local
        raise FileNotFoundError(f"{spec.title} local directory not found: {local}")

    cached = find_cached_huggingface_snapshot(spec)
    if cached is not None:
        return cached
    if not auto_download:
        raise FileNotFoundError(
            f"{spec.title} is not cached locally ({spec.repo_id})."
        )

    _log.info("Downloading missing ASR asset %s (%s)...", spec.asset_id, spec.repo_id)
    try:
        download_model_asset(
            spec,
            update_task=lambda **kw: _log.info(
                "ASR download [%s]: %s", spec.asset_id, kw.get("message", "")
            ),
        )
    except Exception:
        _log.warning(
            "Standard HF snapshot download failed for %s; falling back to direct HTTP GET",
            spec.repo_id,
            exc_info=True,
        )
        _download_snapshot_via_direct_http(spec)

    resolved = find_cached_huggingface_snapshot(spec)
    if resolved is None:
        raise RuntimeError(f"Failed to resolve {spec.title} after download.")
    return resolved


__all__ = [
    "SENSEVOICE_MODEL",
    "SENSEVOICE_TOKENS",
    "SHERPA_SENSEVOICE_ASSET",
    "SHERPA_SENSEVOICE_REPO",
    "SHERPA_ZIPFORMER_ASSET",
    "SHERPA_ZIPFORMER_REPO",
    "ZIPFORMER_DECODER",
    "ZIPFORMER_ENCODER",
    "ZIPFORMER_JOINER",
    "ZIPFORMER_TOKENS",
    "_download_snapshot_via_direct_http",
    "_resolve_or_download_asset",
    "normalize_sensevoice_language",
]
