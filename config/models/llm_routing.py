"""Pure per-feature LLM routing settings (which model each AI feature uses).

Every routed feature owns flat ``ApiConfig`` fields so the frontend schema form
can bind them directly:

* ``llm_route_<feature>_provider`` — provider id; empty follows the main chat model.
* ``llm_route_<feature>_base_url`` — endpoint; empty uses the provider's default URL.
* ``llm_route_<feature>_api_key`` — the slot's own key (never borrowed from the main model).
* ``llm_route_<feature>_model`` — model id; empty uses the provider's default model.
* ``llm_route_<feature>_flex`` — request ``service_tier="flex"`` for this feature.
* ``llm_route_<feature>_flex_standard_fallback`` — when Flex capacity stays
  exhausted after the retries, send once at the standard price (off by default).

``llm_main_flex`` / ``llm_main_flex_standard_fallback`` are the same switches
for the main chat model. Flex only applies on providers whose spec supports it
(see ``config/specs/llm.py``).
"""

from __future__ import annotations

from typing import Literal, get_args

from pydantic import BaseModel, Field

from config.models.common import DefaultIfNone

LlmFeatureId = Literal["memory", "compact", "proactive", "perception"]
"""AI features that issue their own LLM requests and can be routed separately.

* ``memory`` — long-term memory extraction.
* ``compact`` — conversation history compaction / summaries.
* ``proactive`` — host-initiated turns (screen perception proactive speech and
  hidden plugin prompts such as heartbeat questions).
* ``perception`` — cloud summaries of shared-screen perception.
"""

LLM_FEATURE_IDS: tuple[str, ...] = get_args(LlmFeatureId)

LLM_ROUTE_FIELD_SUFFIXES: tuple[str, ...] = (
    "provider",
    "base_url",
    "api_key",
    "model",
    "flex",
    "flex_standard_fallback",
)


def llm_route_field(feature: str, suffix: str) -> str:
    """Return the flat ``ApiConfig`` field name of one routing slot setting."""
    return f"llm_route_{feature}_{suffix}"


_FOLLOW = "留空跟随主对话模型"
_URL = "接口地址；留空使用该服务商默认地址"
_KEY = "独立的 API Key（不使用主对话的 Key）"
_MODEL = "模型名；留空使用该服务商默认模型"
_FLEX = "Flex 节能：在支持的服务商（OpenAI）上使用 service_tier=flex（更便宜、更慢），不支持时自动忽略"
_FALLBACK = "Flex 容量不足且多次重试仍失败时，允许按原价（标准档位）发送一次；默认关闭，关闭时直接报错"


def _text(label: str, detail: str) -> object:
    return Field(default="", description=f"{label}：{detail}")


def _flex(label: str) -> object:
    return Field(default=False, description=f"{label}：{_FLEX}")


def _fallback(label: str) -> object:
    return Field(default=False, description=f"{label}：{_FALLBACK}")


class LlmRoutingSettings(BaseModel):
    """Mixin fields for per-feature model slots and the Flex saving mode."""

    llm_main_flex: DefaultIfNone[bool] = _flex("主对话")
    llm_main_flex_standard_fallback: DefaultIfNone[bool] = _fallback("主对话")

    llm_route_memory_provider: DefaultIfNone[str] = _text("记忆提取服务商", _FOLLOW)
    llm_route_memory_base_url: DefaultIfNone[str] = _text("记忆提取", _URL)
    llm_route_memory_api_key: DefaultIfNone[str] = _text("记忆提取", _KEY)
    llm_route_memory_model: DefaultIfNone[str] = _text("记忆提取", _MODEL)
    llm_route_memory_flex: DefaultIfNone[bool] = _flex("记忆提取")
    llm_route_memory_flex_standard_fallback: DefaultIfNone[bool] = _fallback("记忆提取")

    llm_route_compact_provider: DefaultIfNone[str] = _text("历史压缩服务商", _FOLLOW)
    llm_route_compact_base_url: DefaultIfNone[str] = _text("历史压缩", _URL)
    llm_route_compact_api_key: DefaultIfNone[str] = _text("历史压缩", _KEY)
    llm_route_compact_model: DefaultIfNone[str] = _text("历史压缩", _MODEL)
    llm_route_compact_flex: DefaultIfNone[bool] = _flex("历史压缩")
    llm_route_compact_flex_standard_fallback: DefaultIfNone[bool] = _fallback("历史压缩")

    llm_route_proactive_provider: DefaultIfNone[str] = _text("主动发言服务商", _FOLLOW)
    llm_route_proactive_base_url: DefaultIfNone[str] = _text("主动发言", _URL)
    llm_route_proactive_api_key: DefaultIfNone[str] = _text("主动发言", _KEY)
    llm_route_proactive_model: DefaultIfNone[str] = _text("主动发言", _MODEL)
    llm_route_proactive_flex: DefaultIfNone[bool] = _flex("主动发言")
    llm_route_proactive_flex_standard_fallback: DefaultIfNone[bool] = _fallback("主动发言")

    llm_route_perception_provider: DefaultIfNone[str] = _text("感知摘要服务商", _FOLLOW)
    llm_route_perception_base_url: DefaultIfNone[str] = _text("感知摘要", _URL)
    llm_route_perception_api_key: DefaultIfNone[str] = _text("感知摘要", _KEY)
    llm_route_perception_model: DefaultIfNone[str] = _text("感知摘要", _MODEL)
    llm_route_perception_flex: DefaultIfNone[bool] = _flex("感知摘要")
    llm_route_perception_flex_standard_fallback: DefaultIfNone[bool] = _fallback("感知摘要")


__all__ = [
    "LLM_FEATURE_IDS",
    "LLM_ROUTE_FIELD_SUFFIXES",
    "LlmFeatureId",
    "LlmRoutingSettings",
    "llm_route_field",
]
