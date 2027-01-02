"""Verify the selected model with the running CLI before delivering the task text."""

from __future__ import annotations

import re

from ai.agent.backends.external.rpc import RpcError
from core.agent.executor_catalog import acp_options, claude_catalog, codex_catalog
from core.agent.ipc import fault


def unsupported():
    return fault("CAPABILITY_UNSUPPORTED", "Refresh the available models and reasoning levels",
                 details={"reason": "executor_model"})


def _matches(options, config):
    return any(row["id"] == config.executor_model and (
        not config.reasoning_effort or config.reasoning_effort in row["efforts"]
    ) for row in options)


def cli_args(config, *, cursor=False):
    model = config.executor_model
    if not model:
        return []
    # Do not interpolate shell syntax in a Windows launcher.
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:/+,=\[\]-]*", model):
        raise unsupported()
    if config.reasoning_effort and not re.fullmatch(r"[a-zA-Z0-9_]+", config.reasoning_effort):
        raise unsupported()
    if cursor and config.reasoning_effort:
        raise unsupported()
    return ["--model", model] + (["--effort", config.reasoning_effort] if config.reasoning_effort else [])


def verify_claude(config, init):
    if config.executor_model and (not isinstance(init, dict) or not _matches(claude_catalog(init), config)):
        raise unsupported()


async def codex_defaults(call, config):
    if not config.executor_model:
        return {}
    cursor = None
    for _ in range(15):
        page = await call("model/list", {"includeHidden": False, "limit": 100, "cursor": cursor}, timeout=25)
        if not isinstance(page, dict):
            break
        if _matches(codex_catalog(page), config):
            return {"model": config.executor_model}
        cursor = page.get("nextCursor")
        if not cursor:
            break
    raise unsupported()


async def apply_acp(channel, session_id, reply, config):
    model = config.executor_model
    if not model:
        return
    try:
        native = (reply.get("models") or {}).get("availableModels") or []
        if not config.reasoning_effort and any(item.get("modelId") == model for item in native):
            await channel.request("session/set_model", {"sessionId": session_id, "modelId": model}, timeout=30)
            return
        for category, value in (("model", model), ("thought_level", config.reasoning_effort)):
            if not value:
                continue
            option, choices = acp_options(reply, category)
            if value not in choices or not option.get("id"):
                raise unsupported()
            if option.get("currentValue") != value:
                result = await channel.request("session/set_config_option", {
                    "sessionId": session_id, "configId": option["id"], "value": value,
                }, timeout=30)
                if not isinstance(result, dict) or not result.get("configOptions"):
                    raise unsupported()
                reply = result
                actual, _ = acp_options(reply, category)
                if actual.get("currentValue") != value:
                    raise unsupported()
    except RpcError as exc:
        raise unsupported() from exc
