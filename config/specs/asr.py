"""Single source of truth for built-in ASR provider specifications."""

from __future__ import annotations

from dataclasses import dataclass

DEFAULT_ASR_PROVIDER = "sherpa_onnx"
VOSK_DEFAULT_MODEL_PATH = "./assets/system/models/vosk-model-small-cn-0.22"

ASR_WHISPER_MODEL_PRESETS: tuple[str, ...] = (
    "tiny",
    "base",
    "small",
    "medium",
    "large-v1",
    "large-v2",
    "large-v3",
    "distil-large-v2",
    "distil-large-v3",
)

ASR_COMPUTE_TYPES: tuple[str, ...] = (
    "int8",
    "float16",
    "int8_float16",
    "int16",
    "float32",
)


@dataclass(frozen=True, slots=True)
class AsrProviderSpec:
    id: str
    label: str
    aliases: tuple[str, ...] = ()
    supports_whisper_model: bool = False
    default_model_path: str = ""


ASR_PROVIDER_SPECS: tuple[AsrProviderSpec, ...] = (
    AsrProviderSpec(
        id="sherpa_onnx",
        label="Sherpa-ONNX",
        aliases=("sherpa", "sherpaonnx"),
    ),
    AsrProviderSpec(
        id="vosk",
        label="Vosk",
        default_model_path=VOSK_DEFAULT_MODEL_PATH,
    ),
    AsrProviderSpec(
        id="faster_whisper",
        label="faster-whisper",
        aliases=("fasterwhisper", "whisper"),
        supports_whisper_model=True,
    ),
    AsrProviderSpec(
        id="realtime_stt",
        label="RealtimeSTT",
        aliases=("realtimestt",),
        supports_whisper_model=True,
    ),
)


def _normalize_token(raw: str | None) -> str:
    return str(raw or "").strip().lower().replace("-", "_")


def _build_asr_aliases() -> dict[str, str]:
    aliases: dict[str, str] = {}
    for spec in ASR_PROVIDER_SPECS:
        for token in (spec.id, *spec.aliases):
            normalized = _normalize_token(token)
            existing = aliases.get(normalized)
            if existing is not None and existing != spec.id:
                raise ValueError(f"Conflicting ASR alias {normalized!r}: {existing!r} vs {spec.id!r}")
            aliases[normalized] = spec.id
    return aliases


ASR_PROVIDER_ALIASES: dict[str, str] = _build_asr_aliases()
_ASR_BY_ID = {spec.id: spec for spec in ASR_PROVIDER_SPECS}


def normalize_asr_provider_slug(
    value: str | None,
    *,
    default_if_empty: str = DEFAULT_ASR_PROVIDER,
) -> str:
    """Normalize an ASR provider identifier/alias while passing plugin slugs through."""
    normalized = _normalize_token(value)
    if not normalized:
        return default_if_empty
    return ASR_PROVIDER_ALIASES.get(normalized, normalized)


def get_asr_provider_spec(provider: str | None) -> AsrProviderSpec | None:
    slug = normalize_asr_provider_slug(provider, default_if_empty="")
    return _ASR_BY_ID.get(slug) if slug else None


def asr_provider_supports_whisper_model(provider: str | None) -> bool:
    spec = get_asr_provider_spec(provider)
    return bool(spec is not None and spec.supports_whisper_model)


__all__ = [
    "ASR_COMPUTE_TYPES",
    "ASR_PROVIDER_ALIASES",
    "ASR_PROVIDER_SPECS",
    "ASR_WHISPER_MODEL_PRESETS",
    "AsrProviderSpec",
    "DEFAULT_ASR_PROVIDER",
    "VOSK_DEFAULT_MODEL_PATH",
    "asr_provider_supports_whisper_model",
    "get_asr_provider_spec",
    "normalize_asr_provider_slug",
]
