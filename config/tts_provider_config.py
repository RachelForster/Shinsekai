from __future__ import annotations

from collections.abc import Mapping
import os
from pathlib import Path
import shutil
from typing import Any
from urllib.parse import urlparse

LEGACY_DEFAULT_TTS_SERVER_URL = "http://127.0.0.1:9880"
HTTPS_DEFAULT_TTS_SERVER_URL = "https://127.0.0.1:9880"
DEFAULT_TTS_SERVER_URL = LEGACY_DEFAULT_TTS_SERVER_URL
QWEN3_TTS_GGUF_DEFAULT_URL = "http://127.0.0.1:9882"
FISH_AUDIO_GGUF_DEFAULT_URL = "http://127.0.0.1:9882"
FISH_AUDIO_LOCAL_DEFAULT_URL = "http://127.0.0.1:8080"
TTS_PROVIDER_DEFAULT_URLS = {
    "genie-tts": DEFAULT_TTS_SERVER_URL,
    "gpt-sovits": DEFAULT_TTS_SERVER_URL,
    "index-tts": LEGACY_DEFAULT_TTS_SERVER_URL,
    "qwen3-tts-gguf": QWEN3_TTS_GGUF_DEFAULT_URL,
    "fish-audio-gguf": FISH_AUDIO_GGUF_DEFAULT_URL,
    "fish-audio-local": FISH_AUDIO_LOCAL_DEFAULT_URL,
}
BUILTIN_TTS_SERVER_URLS = {
    LEGACY_DEFAULT_TTS_SERVER_URL,
    HTTPS_DEFAULT_TTS_SERVER_URL,
    DEFAULT_TTS_SERVER_URL,
    QWEN3_TTS_GGUF_DEFAULT_URL,
    FISH_AUDIO_GGUF_DEFAULT_URL,
    FISH_AUDIO_LOCAL_DEFAULT_URL,
}
INSTALLED_TTS_BUNDLES_PATH = Path("data/tts_bundles/installed")
REMOTE_TTS_PROVIDERS = {"kaggle-gpt-sovits"}
LOCAL_SERVER_TTS_PROVIDERS = {"gpt-sovits", "genie-tts", "index-tts"}
OPTIONAL_PATH_TTS_PROVIDERS = {"qwen3-tts-gguf", "fish-audio-gguf", "fish-audio-local"}
SERVER_CONFIG_TTS_PROVIDERS = (
    LOCAL_SERVER_TTS_PROVIDERS | REMOTE_TTS_PROVIDERS | OPTIONAL_PATH_TTS_PROVIDERS
)
TTS_PROVIDER_BUNDLE_KEYS: dict[str, tuple[str, ...]] = {
    "genie-tts": ("genie_tts_server",),
    "gpt-sovits": ("gpt_sovits_v2pro", "gpt_sovits_nvidia50"),
}

_LOCAL_HOSTNAMES = frozenset({"127.0.0.1", "localhost", "0.0.0.0", "::1"})
_LLAMA_BACKEND_ALIASES = frozenset({"llama", "llama-cpp", "llama.cpp", "llamacpp", "gguf"})


def is_official_fish_audio_url(url: str | None) -> bool:
    """Return True when ``url`` is empty or targets an official ``fish.audio`` host."""
    raw = str(url or "").strip()
    if not raw:
        return True
    parsed = urlparse(raw)
    host = (parsed.hostname or "").strip().lower()
    return host == "api.fish.audio" or host.endswith(".fish.audio")


def is_loopback_tts_url(url: str | None) -> bool:
    """Return True when ``url`` points to a local loopback HTTP(S) endpoint."""
    raw = str(url or "").strip()
    if not raw:
        return False
    parsed = urlparse(raw)
    host = (parsed.hostname or "").strip().lower()
    return parsed.scheme in {"http", "https"} and host in _LOCAL_HOSTNAMES


def _is_siliconflow_url(url: str | None) -> bool:
    raw = str(url or "").strip()
    if not raw:
        return True
    host = (urlparse(raw).hostname or "").strip().lower()
    return (
        host == "siliconflow.cn"
        or host.endswith(".siliconflow.cn")
        or host == "siliconflow.com"
        or host.endswith(".siliconflow.com")
    )


def _looks_local_http_url(url: str | None) -> bool:
    return is_loopback_tts_url(url)


def resolve_legacy_fish_audio_provider(extra: Mapping[str, Any] | None = None) -> str:
    """Resolve legacy mixed ``fish-audio-s2-pro`` config into a concrete provider slug."""
    if not isinstance(extra, Mapping):
        return "fish-audio-cloud"
    backend = str(extra.get("backend") or "").strip().lower()
    if backend in _LLAMA_BACKEND_ALIASES:
        return "fish-audio-gguf"
    if any(
        str(extra.get(key) or "").strip()
        for key in ("model_path", "mmproj_path", "llama_server_path")
    ):
        return "fish-audio-gguf"
    if any(
        str(extra.get(key) or "").strip()
        for key in (
            "fish_speech_dir",
            "llama_checkpoint_path",
            "decoder_checkpoint_path",
            "python_path",
        )
    ):
        return "fish-audio-local"
    base_url = str(extra.get("base_url") or extra.get("tts_server_url") or "").strip()
    if base_url and not is_official_fish_audio_url(base_url):
        return "fish-audio-local"
    return "fish-audio-cloud"


def resolve_legacy_openai_speech_provider(extra: Mapping[str, Any] | None = None) -> str:
    """Resolve legacy standalone ``openai-speech`` config into ``siliconflow-tts`` or ``openai-tts``."""
    if not isinstance(extra, Mapping):
        return "siliconflow-tts"
    base_url = str(extra.get("base_url") or extra.get("base_api_url") or "").strip()
    if _is_siliconflow_url(base_url):
        return "siliconflow-tts"
    return "openai-tts"


def normalize_tts_provider(value: str | None) -> str:
    raw = str(value or "").strip()
    low = raw.lower()
    if low in {"none", "off", "disable", "disabled", "不使用"}:
        return "none"
    legacy = {
        "genie tts": "genie-tts",
        "gpt sovits": "gpt-sovits",
        "gpt-sovits": "gpt-sovits",
        "kaggle": "kaggle-gpt-sovits",
        "kaggle gpt sovits": "kaggle-gpt-sovits",
        "kaggle gpt-sovits": "kaggle-gpt-sovits",
        "kaggle-gpt-sovits": "kaggle-gpt-sovits",
        "qwen3-tts": "qwen3-tts-gguf",
        "qwen3 tts": "qwen3-tts-gguf",
        "qwen3-tts-gguf": "qwen3-tts-gguf",
        "qwen3 tts gguf": "qwen3-tts-gguf",
        "llama-tts": "qwen3-tts-gguf",
        "openai": "openai-tts",
        "siliconflow": "siliconflow-tts",
        "openai-speech": "siliconflow-tts",
        "minimax": "minimax-tts",
        "qwen": "qwen-tts",
        "elevenlabs": "elevenlabs-tts",
        "fish-audio": "fish-audio-cloud",
        "fish-audio-s2-pro": "fish-audio-cloud",
        "fish-audio-s2-pro-gguf": "fish-audio-gguf",
        "fish-audio-s2-pro-local": "fish-audio-local",
    }
    if low in legacy:
        return legacy[low]
    if not low:
        return "none"
    return low


def is_http_url(value: str) -> bool:
    parsed = urlparse(str(value or "").strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def uses_shared_tts_server_config(provider: str | None) -> bool:
    return normalize_tts_provider(provider) in SERVER_CONFIG_TTS_PROVIDERS


def requires_tts_work_path(provider: str | None) -> bool:
    return normalize_tts_provider(provider) in LOCAL_SERVER_TTS_PROVIDERS


def default_tts_server_url(provider: str | None) -> str:
    return TTS_PROVIDER_DEFAULT_URLS.get(normalize_tts_provider(provider), "")


def tts_server_url_or_default(provider: str | None, current_url: str | None = "") -> str:
    clean_url = str(current_url or "").strip()
    default_url = default_tts_server_url(provider)
    if default_url and (not clean_url or clean_url in BUILTIN_TTS_SERVER_URLS):
        return default_url
    return clean_url


def _resolve_extracted_bundle_root(path: Path) -> Path:
    sub = [entry for entry in path.iterdir() if not entry.name.startswith(".")]
    if len(sub) == 1 and sub[0].is_dir():
        return sub[0]
    return path


def _is_valid_bundle_root(provider: str, path: Path) -> bool:
    if provider == "gpt-sovits":
        return (path / "api_v2.py").is_file()
    if provider == "genie-tts":
        return (path / "start.py").is_file() and (path / "runtime").is_dir()
    return False


def _installed_tts_bundle_root_for_key(
    provider: str,
    key: str,
    project_root: str | Path | None = None,
) -> Path | None:
    base = INSTALLED_TTS_BUNDLES_PATH
    bundle_dir = (Path(project_root) / base if project_root else base) / key
    try:
        if not bundle_dir.is_dir():
            return None
        root = _resolve_extracted_bundle_root(bundle_dir)
        if _is_valid_bundle_root(provider, root):
            return root.resolve()
    except OSError:
        return None
    return None


def _has_qwen3_tts_weights(directory: Path) -> bool:
    try:
        if not directory.is_dir():
            return False
        ggufs = [p for p in directory.glob("*.gguf") if p.is_file() and p.stat().st_size > 0]
    except OSError:
        return False
    return any("mmproj" not in p.name.lower() for p in ggufs) and any(
        "mmproj" in p.name.lower() for p in ggufs
    )


def _has_llama_server_binary(*candidate_dirs: Path) -> bool:
    exe_name = "llama-server.exe" if os.name == "nt" else "llama-server"
    for directory in candidate_dirs:
        try:
            if (directory / "llama.cpp" / exe_name).is_file() or (directory / exe_name).is_file():
                return True
        except OSError:
            continue
    return bool(shutil.which(exe_name) or shutil.which("llama-server"))


def _installed_qwen3_tts_bundle_path(project_root: str | Path | None = None) -> str:
    base_root = Path(project_root) if project_root else Path(".")
    weight_dirs = (
        base_root / "data" / "models" / "qwen3-tts-gguf",
        base_root / "data" / "cache" / "qwen3-tts-gguf",
    )
    binary_dirs = (
        *weight_dirs,
        base_root / "data" / "models" / "perception-gguf",
        base_root / "data" / "cache" / "perception-gguf",
    )
    for directory in weight_dirs:
        if _has_qwen3_tts_weights(directory) and _has_llama_server_binary(*binary_dirs):
            try:
                return directory.resolve().as_posix()
            except OSError:
                return ""
    return ""


def installed_tts_bundle_paths(project_root: str | Path | None = None) -> dict[str, str]:
    paths: dict[str, str] = {}
    for provider, keys in TTS_PROVIDER_BUNDLE_KEYS.items():
        roots = [
            root
            for key in keys
            if (root := _installed_tts_bundle_root_for_key(provider, key, project_root)) is not None
        ]
        if roots:
            newest = max(roots, key=lambda root: root.stat().st_mtime)
            paths[provider] = newest.as_posix()
    qwen3_path = _installed_qwen3_tts_bundle_path(project_root)
    if qwen3_path:
        paths["qwen3-tts-gguf"] = qwen3_path
    return paths


def installed_tts_bundles_path(
    provider: str | None = None,
    project_root: str | Path | None = None,
) -> str:
    provider_key = normalize_tts_provider(provider)
    if not provider_key or provider_key == "none":
        return ""
    return installed_tts_bundle_paths(project_root).get(provider_key, "")


def default_tts_work_path(
    provider: str | None,
    current_path: str | None = "",
    project_root: str | Path | None = None,
) -> str:
    provider_key = normalize_tts_provider(provider)
    if provider_key == "kaggle-gpt-sovits":
        return ""
    clean_path = str(current_path or "").strip()
    if clean_path or not requires_tts_work_path(provider_key):
        return clean_path
    return installed_tts_bundles_path(provider_key, project_root)


def _cfg_value(api_config: Any, field: str, default: Any = "") -> Any:
    if isinstance(api_config, dict):
        return api_config.get(field, default)
    return getattr(api_config, field, default)


def normalize_tts_provider_map(
    raw: Any,
    *,
    kaggle_allowed: bool = True,
) -> dict[str, str]:
    from collections.abc import Mapping

    if not isinstance(raw, Mapping):
        return {}
    normalized: dict[str, str] = {}
    for raw_key, raw_value in raw.items():
        key = normalize_tts_provider(str(raw_key or ""))
        if not key or key == "none" or not uses_shared_tts_server_config(key):
            continue
        if not kaggle_allowed and key == "kaggle-gpt-sovits":
            continue
        value = str(raw_value or "").strip() if raw_value is not None else ""
        if value:
            normalized[key] = value
    return normalized


def resolve_tts_server_url_for_config(
    api_config: Any,
    provider: str | None = None,
) -> str:
    active_provider = normalize_tts_provider(str(_cfg_value(api_config, "tts_provider", "") or ""))
    target_provider = normalize_tts_provider(provider) if provider is not None else active_provider
    if not uses_shared_tts_server_config(target_provider):
        return ""
    url_map = normalize_tts_provider_map(
        _cfg_value(api_config, "tts_server_urls", None),
        kaggle_allowed=True,
    )
    candidate = url_map.get(target_provider, "")
    if not candidate and target_provider == active_provider:
        candidate = str(_cfg_value(api_config, "gpt_sovits_url", "") or "").strip()
    return tts_server_url_or_default(target_provider, candidate)


def resolve_tts_work_path_for_config(
    api_config: Any,
    provider: str | None = None,
    project_root: str | Path | None = None,
) -> str:
    active_provider = normalize_tts_provider(str(_cfg_value(api_config, "tts_provider", "") or ""))
    target_provider = normalize_tts_provider(provider) if provider is not None else active_provider
    if not uses_shared_tts_server_config(target_provider) or target_provider == "kaggle-gpt-sovits":
        return ""
    path_map = normalize_tts_provider_map(
        _cfg_value(api_config, "tts_work_paths", None),
        kaggle_allowed=False,
    )
    candidate = path_map.get(target_provider, "")
    if not candidate and target_provider == active_provider:
        candidate = str(_cfg_value(api_config, "gpt_sovits_api_path", "") or "").strip()
    return default_tts_work_path(target_provider, candidate, project_root)


def resolve_active_tts_server_config(
    api_config: Any,
    project_root: str | Path | None = None,
) -> tuple[str, str, str]:
    provider = normalize_tts_provider(str(_cfg_value(api_config, "tts_provider", "") or ""))
    url = resolve_tts_server_url_for_config(api_config, provider)
    work_path = resolve_tts_work_path_for_config(api_config, provider, project_root)
    return url, work_path, provider
