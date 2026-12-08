"""Single source of truth for built-in vision provider specifications."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class VisionProviderSpec:
    id: str
    llm_provider: str
    default_model: str
    requires_api_key: bool = True


VISION_PROVIDER_SPECS: tuple[VisionProviderSpec, ...] = (
    VisionProviderSpec(id="deepseek", llm_provider="Deepseek", default_model="deepseek-flash"),
    VisionProviderSpec(id="chatgpt", llm_provider="ChatGPT", default_model="gpt-4o-mini"),
    VisionProviderSpec(id="gemini", llm_provider="Gemini", default_model="gemini-2.5-flash"),
    VisionProviderSpec(id="claude", llm_provider="Claude", default_model="claude-3-5-sonnet-latest"),
    VisionProviderSpec(id="doubao", llm_provider="豆包", default_model=""),
    VisionProviderSpec(id="qwen", llm_provider="通义千问", default_model="qwen-vl-max"),
    VisionProviderSpec(
        id="ollama",
        llm_provider="Ollama",
        default_model="llava",
        requires_api_key=False,
    ),
)

VISION_NON_REMOTE_PROVIDERS: tuple[str, ...] = ("auto", "moondream")
_VISION_NON_REMOTE_SET = frozenset(VISION_NON_REMOTE_PROVIDERS)

_VISION_BY_ID = {spec.id: spec for spec in VISION_PROVIDER_SPECS}


def is_remote_vision_provider(provider: str | None) -> bool:
    clean = str(provider or "").strip().lower()
    return bool(clean) and clean not in _VISION_NON_REMOTE_SET


def get_vision_provider_spec(provider: str | None) -> VisionProviderSpec | None:
    clean = str(provider or "").strip().lower()
    return _VISION_BY_ID.get(clean) if clean else None


__all__ = [
    "VISION_NON_REMOTE_PROVIDERS",
    "VISION_PROVIDER_SPECS",
    "VisionProviderSpec",
    "get_vision_provider_spec",
    "is_remote_vision_provider",
]
