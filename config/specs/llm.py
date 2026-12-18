"""Single source of truth for built-in LLM provider specifications."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

LlmBrowserCors = Literal["supported", "proxy-only"]


@dataclass(frozen=True, slots=True)
class LlmProviderSpec:
    id: str
    default_base_url: str
    default_models: tuple[str, ...]
    requires_api_key: bool = True
    label: str | None = None
    label_key: str | None = None
    placeholder_model: str = ""
    browser_cors: LlmBrowserCors = "supported"
    drop_repetition_penalty: bool = True
    drop_frequency_presence_on_reasoning: bool = False
    standalone_label_key: str | None = None
    supports_flex_service_tier: bool = False
    """Accepts a top-level ``service_tier="flex"`` (about half price, slower, best-effort
    capacity) on OpenAI-compatible chat requests, per the provider's official docs:
    OpenAI (Flex processing), Gemini (Flex inference on the OpenAI-compatible
    endpoint) and OpenRouter (service tiers, forwarded to OpenAI / Google models).
    Groq also accepts ``flex``, but there it is a same-price high-rate-limit tier,
    not a saving, so it stays off."""

    price_table_prefixes: tuple[str, ...] = ()
    """Key prefixes under which this provider's models are listed in the public
    price table (LiteLLM), best first; ``""`` means the bare model name. Empty
    when the table does not cover the provider (the user prices it by hand)."""
    billing_url: str = ""
    """The provider's own console page showing the account balance or billing,
    opened from the cost page; empty when there is none to link to."""
    balance_api: str = ""
    """Which balance lookup the provider's normal API key can use (see
    ``core/usage/balance.py``); empty when it offers none."""

    @property
    def effective_placeholder_model(self) -> str:
        return self.placeholder_model or (self.default_models[0] if self.default_models else "")


LLM_PROVIDER_SPECS: tuple[LlmProviderSpec, ...] = (
    LlmProviderSpec(
        id="Deepseek",
        billing_url="https://platform.deepseek.com/top_up",
        price_table_prefixes=("deepseek", ""),
        balance_api="deepseek",
        default_base_url="https://api.deepseek.com/v1",
        default_models=("deepseek-chat", "deepseek-reasoner"),
        label="Deepseek",
        drop_frequency_presence_on_reasoning=True,
    ),
    LlmProviderSpec(
        id="ChatGPT",
        billing_url="https://platform.openai.com/settings/organization/billing/overview",
        price_table_prefixes=("",),
        default_base_url="https://api.openai.com/v1",
        default_models=("gpt-4o", "gpt-4", "gpt-3.5-turbo"),
        label="ChatGPT",
        placeholder_model="gpt-4o-mini",
        drop_frequency_presence_on_reasoning=True,
        standalone_label_key="plat.standalone.preset.chatgpt",
        supports_flex_service_tier=True,
    ),
    LlmProviderSpec(
        id="Gemini",
        billing_url="https://aistudio.google.com/billing",
        price_table_prefixes=("gemini",),
        default_base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        default_models=("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"),
        label="Gemini",
        standalone_label_key="plat.standalone.preset.gemini",
        supports_flex_service_tier=True,
    ),
    LlmProviderSpec(
        id="Claude",
        billing_url="https://platform.claude.com/settings/billing",
        price_table_prefixes=("",),
        default_base_url="https://api.anthropic.com/v1",
        default_models=(
            "claude-3-opus-20240229",
            "claude-3-sonnet-20240229",
            "claude-3-haiku-20240307",
        ),
        label="Claude",
        placeholder_model="claude-sonnet-4-5",
    ),
    LlmProviderSpec(
        id="豆包",
        billing_url="https://console.volcengine.com/finance/account-overview/",
        price_table_prefixes=("volcengine", ""),
        default_base_url="https://ark.cn-beijing.volces.com/api/v3",
        default_models=(
            "doubao-seed-1.6",
            "doubao-seed-1.6-flash",
            "doubao-seed-1.6-thinking",
        ),
        label_key="domain.llmProvider.doubao",
        browser_cors="proxy-only",
        standalone_label_key="plat.standalone.preset.doubao",
    ),
    LlmProviderSpec(
        id="通义千问",
        billing_url="https://billing-cost.console.aliyun.com/home",
        price_table_prefixes=("dashscope",),
        default_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        default_models=("qwen-max", "qwen-plus"),
        label_key="domain.llmProvider.qwen",
        placeholder_model="qwen-plus",
        standalone_label_key="plat.standalone.preset.qwen",
    ),
    LlmProviderSpec(
        id="硅基流动",
        billing_url="https://cloud.siliconflow.cn/expensebill",
        balance_api="siliconflow",
        default_base_url="https://api.siliconflow.cn/v1",
        default_models=("Qwen/Qwen2.5-7B-Instruct", "deepseek-ai/DeepSeek-V3"),
        label_key="domain.llmProvider.siliconflow",
        drop_repetition_penalty=False,
        standalone_label_key="plat.standalone.preset.siliconflow",
    ),
    LlmProviderSpec(
        id="智谱",
        billing_url="https://open.bigmodel.cn/finance/overview",
        price_table_prefixes=("bigmodel", "zai"),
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
        billing_url="https://platform.kimi.com/console/account",
        price_table_prefixes=("moonshot",),
        balance_api="moonshot",
        default_base_url="https://api.moonshot.cn/v1",
        default_models=("moonshot-v1-8k", "moonshot-v1-32k"),
        label="Moonshot",
    ),
    LlmProviderSpec(
        id="OpenRouter",
        billing_url="https://openrouter.ai/settings/credits",
        price_table_prefixes=("openrouter", ""),
        balance_api="openrouter",
        default_base_url="https://openrouter.ai/api/v1",
        default_models=("openrouter/free", "openai/gpt-4o-mini"),
        label="OpenRouter",
        placeholder_model="openai/gpt-4o-mini",
        supports_flex_service_tier=True,
    ),
    LlmProviderSpec(
        id="Groq",
        billing_url="https://console.groq.com/settings/billing",
        price_table_prefixes=("groq",),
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
        placeholder_model="qwen2.5:7b",
        drop_repetition_penalty=False,
        standalone_label_key="plat.standalone.preset.ollama",
    ),
)

_LLM_BY_ID = {spec.id: spec for spec in LLM_PROVIDER_SPECS}
_LLM_BY_LOWER = {spec.id.casefold(): spec for spec in LLM_PROVIDER_SPECS}


def get_llm_provider_spec(provider: str | None) -> LlmProviderSpec | None:
    clean = str(provider or "").strip()
    if not clean:
        return None
    return _LLM_BY_ID.get(clean) or _LLM_BY_LOWER.get(clean.casefold())


__all__ = [
    "LLM_PROVIDER_SPECS",
    "LlmBrowserCors",
    "LlmProviderSpec",
    "get_llm_provider_spec",
]
