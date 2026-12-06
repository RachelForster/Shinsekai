"""Single source of truth for built-in AI provider specifications and capabilities."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from config.tts_provider_specs import (
    DEFAULT_TTS_SERVER_URL,
    FISH_AUDIO_GGUF_DEFAULT_URL,
    FISH_AUDIO_LOCAL_DEFAULT_URL,
    HTTPS_DEFAULT_TTS_SERVER_URL,
    LEGACY_DEFAULT_TTS_SERVER_URL,
    QWEN3_TTS_GGUF_DEFAULT_URL,
    TTS_NONE_ALIASES,
    TTS_PROVIDER_SPECS,
    TtsProviderSpec,
    TtsTransportKind,
    TtsWorkPathMode,
)

T2iProviderKind = Literal["local", "cloud"]


@dataclass(frozen=True, slots=True)
class LlmProviderSpec:
    id: str
    default_base_url: str
    default_models: tuple[str, ...]
    requires_api_key: bool = True
    label: str | None = None
    label_key: str | None = None


@dataclass(frozen=True, slots=True)
class VisionProviderSpec:
    id: str
    llm_provider: str
    default_model: str
    requires_api_key: bool = True


@dataclass(frozen=True, slots=True)
class T2iProviderSpec:
    id: str
    kind: T2iProviderKind
    catalog_label: str
    label: str | None = None
    label_key: str | None = None
    default_base_url: str = ""
    default_model: str = ""
    llm_provider: str = ""
    llm_key_aliases: tuple[str, ...] = ()
    inherits_llm_base_url: bool = False


LLM_PROVIDER_SPECS: tuple[LlmProviderSpec, ...] = (
    LlmProviderSpec(
        id="Deepseek",
        default_base_url="https://api.deepseek.com/v1",
        default_models=("deepseek-chat", "deepseek-reasoner"),
        label="Deepseek",
    ),
    LlmProviderSpec(
        id="ChatGPT",
        default_base_url="https://api.openai.com/v1",
        default_models=("gpt-4o", "gpt-4", "gpt-3.5-turbo"),
        label="ChatGPT",
    ),
    LlmProviderSpec(
        id="Gemini",
        default_base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        default_models=("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"),
        label="Gemini",
    ),
    LlmProviderSpec(
        id="Claude",
        default_base_url="https://api.anthropic.com/v1",
        default_models=(
            "claude-3-opus-20240229",
            "claude-3-sonnet-20240229",
            "claude-3-haiku-20240307",
        ),
        label="Claude",
    ),
    LlmProviderSpec(
        id="豆包",
        default_base_url="https://ark.cn-beijing.volces.com/api/v3",
        default_models=(
            "doubao-seed-1.6",
            "doubao-seed-1.6-flash",
            "doubao-seed-1.6-thinking",
        ),
        label_key="domain.llmProvider.doubao",
    ),
    LlmProviderSpec(
        id="通义千问",
        default_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        default_models=("qwen-max", "qwen-plus"),
        label_key="domain.llmProvider.qwen",
    ),
    LlmProviderSpec(
        id="硅基流动",
        default_base_url="https://api.siliconflow.cn/v1",
        default_models=("Qwen/Qwen2.5-7B-Instruct", "deepseek-ai/DeepSeek-V3"),
        label_key="domain.llmProvider.siliconflow",
    ),
    LlmProviderSpec(
        id="智谱",
        default_base_url="https://open.bigmodel.cn/api/paas/v4",
        default_models=("glm-4-flash", "glm-4-air"),
        label_key="domain.llmProvider.zhipu",
    ),
    LlmProviderSpec(
        id="ModelScope",
        default_base_url="https://api-inference.modelscope.cn/v1",
        default_models=("Qwen/Qwen2.5-72B-Instruct", "deepseek-ai/DeepSeek-V3"),
        label_key="domain.llmProvider.modelscope",
    ),
    LlmProviderSpec(
        id="Moonshot",
        default_base_url="https://api.moonshot.cn/v1",
        default_models=("moonshot-v1-8k", "moonshot-v1-32k"),
        label="Moonshot",
    ),
    LlmProviderSpec(
        id="OpenRouter",
        default_base_url="https://openrouter.ai/api/v1",
        default_models=("openrouter/free", "openai/gpt-4o-mini"),
        label="OpenRouter",
    ),
    LlmProviderSpec(
        id="Groq",
        default_base_url="https://api.groq.com/openai/v1",
        default_models=("llama-3.3-70b-versatile", "llama-3.1-8b-instant"),
        label_key="domain.llmProvider.groq",
    ),
    LlmProviderSpec(
        id="Ollama",
        default_base_url="http://127.0.0.1:11434/v1",
        default_models=(),
        requires_api_key=False,
        label="Ollama",
    ),
)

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

T2I_PROVIDER_SPECS: tuple[T2iProviderSpec, ...] = (
    T2iProviderSpec(
        id="comfyui",
        kind="local",
        catalog_label="ComfyUI",
        label="ComfyUI",
    ),
    T2iProviderSpec(
        id="stable diffusion",
        kind="local",
        catalog_label="Stable Diffusion",
        label="Stable Diffusion",
    ),
    T2iProviderSpec(
        id="openai",
        kind="cloud",
        catalog_label="OpenAI (Compatible)",
        label_key="domain.t2iProvider.openai",
        default_base_url="https://api.openai.com/v1",
        default_model="gpt-image-1",
        llm_provider="ChatGPT",
        llm_key_aliases=("ChatGPT", "OpenAI"),
        inherits_llm_base_url=True,
    ),
    T2iProviderSpec(
        id="gemini",
        kind="cloud",
        catalog_label="Google Gemini",
        label_key="domain.t2iProvider.gemini",
        default_base_url="https://generativelanguage.googleapis.com",
        default_model="gemini-2.5-flash-image",
        llm_provider="Gemini",
        llm_key_aliases=("Gemini",),
        inherits_llm_base_url=False,
    ),
    T2iProviderSpec(
        id="siliconflow",
        kind="cloud",
        catalog_label="SiliconFlow",
        label_key="domain.t2iProvider.siliconflow",
        default_base_url="https://api.siliconflow.cn/v1",
        default_model="Qwen/Qwen-Image",
        llm_provider="硅基流动",
        llm_key_aliases=("硅基流动", "SiliconFlow"),
        inherits_llm_base_url=True,
    ),
    T2iProviderSpec(
        id="doubao",
        kind="cloud",
        catalog_label="Doubao Seedream",
        label_key="domain.t2iProvider.doubao",
        default_base_url="https://ark.cn-beijing.volces.com/api/v3",
        default_model="doubao-seedream-4-5-251128",
        llm_provider="豆包",
        llm_key_aliases=("豆包", "Doubao"),
        inherits_llm_base_url=True,
    ),
    T2iProviderSpec(
        id="minimax",
        kind="cloud",
        catalog_label="MiniMax Image",
        label_key="domain.t2iProvider.minimax",
        default_base_url="https://api.minimaxi.com/v1",
        default_model="image-01",
        llm_provider="",
        llm_key_aliases=("MiniMax",),
        inherits_llm_base_url=False,
    ),
)

BUILTIN_TTS_SERVER_URLS: frozenset[str] = frozenset(
    {
        HTTPS_DEFAULT_TTS_SERVER_URL,
        *(spec.default_server_url for spec in TTS_PROVIDER_SPECS if spec.default_server_url),
    }
)


def _build_tts_aliases() -> dict[str, str]:
    aliases: dict[str, str] = {}
    for spec in TTS_PROVIDER_SPECS:
        for token in (spec.id, *spec.aliases):
            normalized = token.strip().lower()
            existing = aliases.get(normalized)
            if existing is not None and existing != spec.id:
                raise ValueError(f"Conflicting TTS alias {normalized!r}: {existing!r} vs {spec.id!r}")
            aliases[normalized] = spec.id
    return aliases


TTS_PROVIDER_ALIASES: dict[str, str] = _build_tts_aliases()
_TTS_NONE_SET = frozenset(TTS_NONE_ALIASES)

_LLM_BY_ID = {spec.id: spec for spec in LLM_PROVIDER_SPECS}
_LLM_BY_LOWER = {spec.id.casefold(): spec for spec in LLM_PROVIDER_SPECS}
_VISION_BY_ID = {spec.id: spec for spec in VISION_PROVIDER_SPECS}
_T2I_BY_ID = {spec.id: spec for spec in T2I_PROVIDER_SPECS}
_TTS_BY_ID = {spec.id: spec for spec in TTS_PROVIDER_SPECS}


def get_llm_provider_spec(provider: str | None) -> LlmProviderSpec | None:
    clean = str(provider or "").strip()
    if not clean:
        return None
    return _LLM_BY_ID.get(clean) or _LLM_BY_LOWER.get(clean.casefold())


def get_vision_provider_spec(provider: str | None) -> VisionProviderSpec | None:
    clean = str(provider or "").strip().lower()
    return _VISION_BY_ID.get(clean) if clean else None


def get_t2i_provider_spec(provider: str | None) -> T2iProviderSpec | None:
    clean = str(provider or "").strip().lower()
    return _T2I_BY_ID.get(clean) if clean else None


def normalize_tts_provider_slug(value: str | None, *, default_if_empty: str = "none") -> str:
    low = str(value or "").strip().lower()
    if not low:
        return default_if_empty
    if low in _TTS_NONE_SET:
        return "none"
    return TTS_PROVIDER_ALIASES.get(low, low)


def get_tts_provider_spec(provider: str | None) -> TtsProviderSpec | None:
    slug = normalize_tts_provider_slug(provider, default_if_empty="")
    if not slug or slug == "none":
        return None
    return _TTS_BY_ID.get(slug)


def tts_provider_supports_work_path(provider: str | None) -> bool:
    spec = get_tts_provider_spec(provider)
    return bool(spec is not None and spec.supports_work_path)


__all__ = [
    "BUILTIN_TTS_SERVER_URLS",
    "DEFAULT_TTS_SERVER_URL",
    "FISH_AUDIO_GGUF_DEFAULT_URL",
    "FISH_AUDIO_LOCAL_DEFAULT_URL",
    "HTTPS_DEFAULT_TTS_SERVER_URL",
    "LEGACY_DEFAULT_TTS_SERVER_URL",
    "LLM_PROVIDER_SPECS",
    "LlmProviderSpec",
    "QWEN3_TTS_GGUF_DEFAULT_URL",
    "T2I_PROVIDER_SPECS",
    "T2iProviderKind",
    "T2iProviderSpec",
    "TTS_NONE_ALIASES",
    "TTS_PROVIDER_ALIASES",
    "TTS_PROVIDER_SPECS",
    "TtsProviderSpec",
    "TtsTransportKind",
    "TtsWorkPathMode",
    "VISION_PROVIDER_SPECS",
    "VisionProviderSpec",
    "get_llm_provider_spec",
    "get_t2i_provider_spec",
    "get_tts_provider_spec",
    "get_vision_provider_spec",
    "normalize_tts_provider_slug",
    "tts_provider_supports_work_path",
]
