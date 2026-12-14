"""Single source of truth for built-in T2I provider specifications."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

T2iProviderKind = Literal["local", "cloud"]

DEFAULT_T2I_PROVIDER = "comfyui"
DEFAULT_CLOUD_T2I_PROVIDER = "openai"
DEFAULT_T2I_API_URL = "http://127.0.0.1:8188"
DEFAULT_T2I_PROMPT_NODE_ID = "6"
DEFAULT_T2I_OUTPUT_NODE_ID = "9"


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
    price_table_prefixes: tuple[str, ...] = ()
    """Key prefixes of this provider's models in the public price table; see
    ``LlmProviderSpec.price_table_prefixes``."""
    billing_url: str = ""
    """The provider's own console page showing the account balance or billing,
    opened from the cost page; empty when there is none to link to."""

    @property
    def is_cloud(self) -> bool:
        return self.kind == "cloud"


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
        billing_url="https://platform.openai.com/settings/organization/billing/overview",
        price_table_prefixes=("",),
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
        billing_url="https://aistudio.google.com/billing",
        price_table_prefixes=("gemini",),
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
        billing_url="https://cloud.siliconflow.cn/expensebill",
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
        billing_url="https://console.volcengine.com/finance/account-overview/",
        price_table_prefixes=("volcengine",),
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
        billing_url="https://platform.minimax.cn/user-center/payment/balance",
        price_table_prefixes=("minimax",),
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

_T2I_BY_ID = {spec.id: spec for spec in T2I_PROVIDER_SPECS}


def get_t2i_provider_spec(provider: str | None) -> T2iProviderSpec | None:
    clean = str(provider or "").strip().lower()
    return _T2I_BY_ID.get(clean) if clean else None


__all__ = [
    "DEFAULT_CLOUD_T2I_PROVIDER",
    "DEFAULT_T2I_API_URL",
    "DEFAULT_T2I_OUTPUT_NODE_ID",
    "DEFAULT_T2I_PROMPT_NODE_ID",
    "DEFAULT_T2I_PROVIDER",
    "T2I_PROVIDER_SPECS",
    "T2iProviderKind",
    "T2iProviderSpec",
    "get_t2i_provider_spec",
]
