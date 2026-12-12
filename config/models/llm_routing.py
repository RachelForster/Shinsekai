"""Pure per-feature LLM routing settings (which model each AI feature uses).

Every routed feature owns two flat ``ApiConfig`` fields so the frontend schema
form can bind them directly:

* ``llm_route_<feature>_provider`` — provider id; empty follows the main chat provider.
* ``llm_route_<feature>_model`` — model id; empty uses the provider's configured model.

Features without an override keep using the main chat model.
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

FLEX_ELIGIBLE_LLM_FEATURES: frozenset[str] = frozenset({"memory", "compact", "perception"})
"""Background features that may use the slower, cheaper ``service_tier="flex"``.

Interactive turns (main chat, proactive speech) never use Flex: its queueing
latency would stall the conversation.
"""


def llm_route_provider_field(feature: str) -> str:
    return f"llm_route_{feature}_provider"


def llm_route_model_field(feature: str) -> str:
    return f"llm_route_{feature}_model"


def _route_field(description: str) -> object:
    return Field(default="", description=description)


class LlmRoutingSettings(BaseModel):
    """Mixin fields for per-feature model routing and the Flex saving mode."""

    llm_flex_mode: DefaultIfNone[bool] = Field(
        default=False,
        description=(
            "Flex 节能模式：后台任务（记忆提取、历史压缩、感知摘要）在支持的服务商上使用 "
            "service_tier=flex（更便宜、更慢），不支持时自动忽略"
        ),
    )
    llm_route_memory_provider: DefaultIfNone[str] = _route_field("记忆提取使用的 LLM 服务商；留空跟随主对话")
    llm_route_memory_model: DefaultIfNone[str] = _route_field("记忆提取使用的模型；留空使用该服务商已配置的模型")
    llm_route_compact_provider: DefaultIfNone[str] = _route_field("历史压缩使用的 LLM 服务商；留空跟随主对话")
    llm_route_compact_model: DefaultIfNone[str] = _route_field("历史压缩使用的模型；留空使用该服务商已配置的模型")
    llm_route_proactive_provider: DefaultIfNone[str] = _route_field(
        "主动发言（心跳/感知主动提问）使用的 LLM 服务商；留空跟随主对话"
    )
    llm_route_proactive_model: DefaultIfNone[str] = _route_field(
        "主动发言（心跳/感知主动提问）使用的模型；留空使用该服务商已配置的模型"
    )
    llm_route_perception_provider: DefaultIfNone[str] = _route_field("感知摘要使用的 LLM 服务商；留空跟随主对话")
    llm_route_perception_model: DefaultIfNone[str] = _route_field("感知摘要使用的模型；留空使用该服务商已配置的模型")


__all__ = [
    "FLEX_ELIGIBLE_LLM_FEATURES",
    "LLM_FEATURE_IDS",
    "LlmFeatureId",
    "LlmRoutingSettings",
    "llm_route_model_field",
    "llm_route_provider_field",
]
