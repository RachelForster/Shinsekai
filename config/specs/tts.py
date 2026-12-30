"""Single source of truth for built-in TTS provider specifications."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


LEGACY_DEFAULT_TTS_SERVER_URL = "http://127.0.0.1:9880"
HTTPS_DEFAULT_TTS_SERVER_URL = "https://127.0.0.1:9880"
DEFAULT_TTS_SERVER_URL = LEGACY_DEFAULT_TTS_SERVER_URL
QWEN3_TTS_GGUF_DEFAULT_URL = "http://127.0.0.1:9882"
FISH_AUDIO_GGUF_DEFAULT_URL = "http://127.0.0.1:9882"
FISH_AUDIO_LOCAL_DEFAULT_URL = "http://127.0.0.1:8080"

TTS_NONE_ALIASES: tuple[str, ...] = ("none", "off", "disable", "disabled", "不使用")

TtsTransportKind = Literal[
    "managed_cloud",
    "legacy_cloud",
    "browser_cloud",
    "local_server",
    "optional_path_server",
    "remote_server",
    "local_legacy",
]
TtsWorkPathMode = Literal["required", "optional", "unsupported"]


@dataclass(frozen=True, slots=True)
class VoiceDesignSpec:
    min_description: int
    min_text: int
    max_text: int
    max_previews: int
    alternate_urls: tuple[str, ...] = ()
    kind: str = "direct"
    models: tuple[str, ...] = ()
    languages: tuple[str, ...] = ("zh", "en", "ja")
    max_description: int = 500
    label: str = ""


SEED_V3 = "doubao-seed-tts-3.0"
SEED_V3_URL = "https://voice.cn-beijing.volces.com/api/v3"
QWEN_DESIGN_MODELS = (
    "qwen-audio-3.1-tts-flash", "qwen-audio-3.1-tts-plus",
    "qwen-audio-3.0-tts-flash", "qwen-audio-3.0-tts-plus",
)
COSY_DESIGN_MODELS = ("cosyvoice-v3.5-plus", "cosyvoice-v3.5-flash")


@dataclass(frozen=True, slots=True)
class TtsProviderSpec:
    id: str
    transport_kind: TtsTransportKind
    work_path_mode: TtsWorkPathMode
    label_key: str
    catalog_label: str = ""
    catalog_order: int = 999
    in_select_options: bool = True
    aliases: tuple[str, ...] = ()
    default_server_url: str = ""
    default_cloud_base_url: str = ""
    default_model: str = ""
    llm_provider: str = ""
    llm_key_aliases: tuple[str, ...] = ()
    inherits_llm_base_url: bool = False
    allow_loopback_without_api_key: bool = False
    server_copy_prefix: str = ""
    path_disabled_reason_key: str = ""
    voice_design: VoiceDesignSpec | None = None
    reference_trial: bool = False
    bundle_keys: tuple[str, ...] = ()
    price_table_prefixes: tuple[str, ...] = ()
    """Key prefixes of this provider's models in the public price table; see
    ``LlmProviderSpec.price_table_prefixes``."""
    billing_url: str = ""
    """The provider's own console page showing the account balance or billing,
    opened from the cost page; empty when there is none to link to."""
    balance_api: str = ""
    """Balance lookup usable with the provider's API key (``core/usage/balance.py``)."""
    known_models: tuple[str, ...] = ()
    """Model / resource IDs the settings offer in the model field; any other can still be typed."""
    model_probe: bool = False
    """Whether ``ai/tts/model_listing.py`` can check which ``known_models`` an API key and voice
    can use (with one short request to each)."""

    @property
    def is_cloud(self) -> bool:
        return self.transport_kind in {
            "managed_cloud",
            "legacy_cloud",
            "browser_cloud",
            "remote_server",
        }

    @property
    def is_backend_cloud(self) -> bool:
        return self.transport_kind in {"managed_cloud", "legacy_cloud"}

    @property
    def is_managed_cloud(self) -> bool:
        return self.transport_kind == "managed_cloud"

    @property
    def uses_shared_server(self) -> bool:
        return self.transport_kind in {
            "local_server",
            "optional_path_server",
            "remote_server",
        }

    @property
    def requires_work_path(self) -> bool:
        return self.work_path_mode == "required"

    @property
    def supports_work_path(self) -> bool:
        return self.work_path_mode in {"required", "optional"}


TTS_PROVIDER_SPECS: tuple[TtsProviderSpec, ...] = (
    TtsProviderSpec(
        id="siliconflow-tts",
        billing_url="https://cloud.siliconflow.cn/expensebill",
        balance_api="siliconflow",
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.siliconflow-tts",
        catalog_label="SiliconFlow Speech",
        catalog_order=8,
        aliases=("siliconflow", "openai-speech"),
        default_cloud_base_url="https://api.siliconflow.cn/v1",
        default_model="FunAudioLLM/CosyVoice2-0.5B",
        llm_provider="硅基流动",
        llm_key_aliases=("硅基流动", "SiliconFlow"),
        inherits_llm_base_url=True,
    ),
    TtsProviderSpec(
        id="openai-tts",
        billing_url="https://platform.openai.com/settings/organization/billing/overview",
        price_table_prefixes=("",),
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.openai-tts",
        catalog_label="OpenAI Speech (Compatible)",
        catalog_order=9,
        aliases=("openai",),
        default_cloud_base_url="https://api.openai.com/v1",
        default_model="gpt-4o-mini-tts",
        llm_provider="ChatGPT",
        llm_key_aliases=("ChatGPT", "OpenAI"),
        inherits_llm_base_url=True,
        allow_loopback_without_api_key=True,
    ),
    TtsProviderSpec(
        id="doubao-tts",
        billing_url="https://console.volcengine.com/finance/account-overview/",
        voice_design=VoiceDesignSpec(
            1, 1, 300, 1, (SEED_V3_URL,), "seed", (SEED_V3,), ("zh", "en"), 200, "Doubao Seed TTS 3.0",
        ),
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.doubao-tts",
        catalog_label="Doubao TTS",
        catalog_order=15,
        aliases=("doubao", "volcengine-tts"),
        default_cloud_base_url="https://openspeech.bytedance.com/api/v3/tts/unidirectional",
        default_model="seed-tts-2.0",
        # 3.0 is its own API and model id; 1.0/2.0 official voices and voices cloned for them
        # are resource IDs on the unidirectional API.
        known_models=("doubao-seed-tts-3.0", "seed-tts-2.0", "seed-icl-2.0", "seed-tts-1.0", "seed-icl-1.0"),
        model_probe=True,
    ),
    TtsProviderSpec(
        id="qwen-tts",
        billing_url="https://billing-cost.console.aliyun.com/home",
        price_table_prefixes=("dashscope",),
        voice_design=VoiceDesignSpec(
            1, 15, 200, 1, kind="bailian", models=QWEN_DESIGN_MODELS, languages=("zh", "en"),
        ),
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.qwen-tts",
        catalog_label="Qwen TTS (DashScope)",
        catalog_order=10,
        aliases=("qwen",),
        default_cloud_base_url="https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
        default_model="qwen3-tts-flash",
        known_models=("qwen3-tts-flash", *QWEN_DESIGN_MODELS),
        llm_provider="通义千问",
        llm_key_aliases=("通义千问", "Qwen"),
    ),
    TtsProviderSpec(
        id="minimax-tts",
        billing_url="https://platform.minimax.cn/user-center/payment/balance",
        price_table_prefixes=("minimax",),
        voice_design=VoiceDesignSpec(1, 1, 200, 1, ("https://api.minimax.io/v1",)),
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.minimax-tts",
        catalog_label="MiniMax Speech",
        catalog_order=11,
        aliases=("minimax",),
        default_cloud_base_url="https://api.minimaxi.com/v1",
        default_model="speech-02-hd",
        llm_provider="MiniMax",
        llm_key_aliases=("MiniMax",),
    ),
    TtsProviderSpec(
        id="moss-tts",
        billing_url="https://platform.moss.cn/app/wallet",
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.moss-tts",
        catalog_label="MOSS-TTS",
        catalog_order=16,
        aliases=("moss", "mosi-tts"),
        default_cloud_base_url="https://api.moss.cn/v1",
        default_model="moss-tts-2.0-pro-preview",
        known_models=(
            "moss-tts-2.0-pro-preview",
            "moss-tts-2.0-flash-preview",
            "moss-tts-1.5-flash",
            "moss-tts-1.0-pro",
        ),
    ),
    TtsProviderSpec(
        id="fish-audio-cloud",
        billing_url="https://fish.audio/app/developers/billing/",
        balance_api="fish_audio",
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.fish-audio-cloud",
        catalog_label="Fish Audio Cloud",
        catalog_order=12,
        aliases=("fish-audio", "fish-audio-s2-pro"),
        default_cloud_base_url="https://api.fish.audio",
        default_model="s2-pro",
    ),
    TtsProviderSpec(
        id="elevenlabs-tts",
        billing_url="https://elevenlabs.io/app/subscription",
        price_table_prefixes=("elevenlabs",),
        balance_api="elevenlabs",
        voice_design=VoiceDesignSpec(20, 100, 200, 3, kind="create"),
        transport_kind="managed_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.elevenlabs-tts",
        catalog_label="ElevenLabs",
        catalog_order=13,
        aliases=("elevenlabs",),
        default_cloud_base_url="https://api.elevenlabs.io/v1",
        default_model="eleven_multilingual_v2",
    ),
    TtsProviderSpec(
        id="cosyvoice",
        billing_url="https://billing-cost.console.aliyun.com/home",
        price_table_prefixes=("dashscope",),
        voice_design=VoiceDesignSpec(
            1, 15, 200, 1, kind="bailian", models=COSY_DESIGN_MODELS, languages=("zh", "en"),
            label="CosyVoice 3.5 (DashScope)",
        ),
        transport_kind="legacy_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.cosyvoice",
        catalog_label="CosyVoice (Legacy)",
        catalog_order=14,
        default_cloud_base_url="https://dashscope.aliyuncs.com/api/v1/tts/cosyvoice",
        default_model="cosyvoice-v2",
        known_models=("cosyvoice-v2", *COSY_DESIGN_MODELS),
        llm_provider="通义千问",
        llm_key_aliases=("通义千问", "Qwen"),
    ),
    TtsProviderSpec(
        id="genie-tts",
        transport_kind="local_server",
        work_path_mode="required",
        label_key="domain.ttsProvider.genie-tts",
        catalog_label="Genie TTS",
        catalog_order=2,
        aliases=("genie tts",),
        default_server_url=DEFAULT_TTS_SERVER_URL,
        server_copy_prefix="genie",
        bundle_keys=("genie_tts_server",),
    ),
    TtsProviderSpec(
        id="gpt-sovits",
        transport_kind="local_server",
        work_path_mode="required",
        label_key="domain.ttsProvider.gpt-sovits",
        catalog_label="GPT SoVITS",
        catalog_order=3,
        aliases=("gpt sovits",),
        default_server_url=DEFAULT_TTS_SERVER_URL,
        server_copy_prefix="gptSovits",
        bundle_keys=("gpt_sovits_v2pro", "gpt_sovits_nvidia50"),
    ),
    TtsProviderSpec(
        id="qwen3-tts-gguf",
        reference_trial=True,
        transport_kind="optional_path_server",
        work_path_mode="optional",
        label_key="domain.ttsProvider.qwen3-tts-gguf",
        catalog_label="Qwen3-TTS (llama.cpp GGUF)",
        catalog_order=1,
        aliases=("qwen3-tts", "qwen3 tts", "qwen3 tts gguf", "llama-tts"),
        default_server_url=QWEN3_TTS_GGUF_DEFAULT_URL,
        server_copy_prefix="qwen3Gguf",
    ),
    TtsProviderSpec(
        id="fish-audio-gguf",
        transport_kind="optional_path_server",
        work_path_mode="optional",
        label_key="domain.ttsProvider.fish-audio-gguf",
        catalog_label="Fish Audio S2 Pro (Local GGUF)",
        catalog_order=4,
        aliases=("fish-audio-s2-pro-gguf",),
        default_server_url=FISH_AUDIO_GGUF_DEFAULT_URL,
        server_copy_prefix="fishAudioGguf",
    ),
    TtsProviderSpec(
        id="fish-audio-local",
        transport_kind="optional_path_server",
        work_path_mode="optional",
        label_key="domain.ttsProvider.fish-audio-local",
        catalog_label="Fish Audio S2 Pro (Local Server)",
        catalog_order=5,
        aliases=("fish-audio-s2-pro-local",),
        default_server_url=FISH_AUDIO_LOCAL_DEFAULT_URL,
        server_copy_prefix="fishAudioLocal",
    ),
    TtsProviderSpec(
        id="index-tts",
        transport_kind="local_server",
        work_path_mode="required",
        label_key="domain.ttsProvider.index-tts",
        catalog_label="IndexTTS",
        catalog_order=6,
        default_server_url=LEGACY_DEFAULT_TTS_SERVER_URL,
        server_copy_prefix="indexTts",
    ),
    TtsProviderSpec(
        id="kaggle-gpt-sovits",
        transport_kind="remote_server",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.kaggle-gpt-sovits",
        catalog_label="Kaggle GPT-SoVITS",
        catalog_order=7,
        aliases=("kaggle", "kaggle gpt sovits", "kaggle gpt-sovits"),
        server_copy_prefix="kaggle",
        path_disabled_reason_key="ops.api.tts.kaggle.pathDisabledReason",
    ),
    TtsProviderSpec(
        id="gpt-sovits-api",
        transport_kind="local_legacy",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.gpt-sovits-api",
        in_select_options=False,
    ),
    TtsProviderSpec(
        id="browser-speech",
        transport_kind="browser_cloud",
        work_path_mode="unsupported",
        label_key="domain.ttsProvider.browser-speech",
        in_select_options=False,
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
_TTS_BY_ID = {spec.id: spec for spec in TTS_PROVIDER_SPECS}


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


# Design-only runtime. Do not register it as a chat TTS engine.
LOCAL_DESIGN = TtsProviderSpec(
    id="qwen3-voice-design", transport_kind="local_server", work_path_mode="unsupported",
    label_key="", catalog_label="Qwen3-TTS VoiceDesign (1.7B)",
    voice_design=VoiceDesignSpec(1, 1, 200, 1, kind="local"),
)
VOICE_DESIGN_SPECS = (
    *sorted((s for s in TTS_PROVIDER_SPECS if s.voice_design),
            key=lambda s: bool(s.voice_design.models)),
    LOCAL_DESIGN,
)


__all__ = [
    "BUILTIN_TTS_SERVER_URLS",
    "DEFAULT_TTS_SERVER_URL",
    "FISH_AUDIO_GGUF_DEFAULT_URL",
    "FISH_AUDIO_LOCAL_DEFAULT_URL",
    "HTTPS_DEFAULT_TTS_SERVER_URL",
    "LEGACY_DEFAULT_TTS_SERVER_URL",
    "QWEN3_TTS_GGUF_DEFAULT_URL",
    "TTS_NONE_ALIASES",
    "TTS_PROVIDER_ALIASES",
    "TTS_PROVIDER_SPECS",
    "TtsProviderSpec",
    "TtsTransportKind",
    "TtsWorkPathMode",
    "get_tts_provider_spec",
    "normalize_tts_provider_slug",
    "tts_provider_supports_work_path",
]
