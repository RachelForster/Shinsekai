"""A no-tools, single-shot motion agent with explicit preview and save boundaries."""

from __future__ import annotations

import base64
import hashlib
import json
import re
from pathlib import Path
from typing import Any

from ai.llm.template.generation.mmd_motion import motion_instructions
from config.models import Sprite
from core.media.asset_import import PendingAssetBatch
from core.media.asset_tags import numbered_tags, tag_contents
from core.media.avatar.mmd import MmdAdapter, _metadata
from core.media.avatar.mmd_emotion_presets import (EMOTIONS, EmotionStyle, available_face_expressions,
                                                   compile_emotion, compile_gesture_with_expression,
                                                   style_from_setting)
from core.media.avatar.mmd_generated_motion import MotionPlan, compile_mmd_motion, parse_motion_plan
from core.media.avatar.mmd_preset import stage_generated_motion
from sdk.exception.types import AppError
from sdk.host.path_utils import safe_child_path

from .model_assets import _save_avatar_bank


_LOCAL_INTENTS = {
    "nod": ("点头", "颔首", "nod"),
    "shake_head": ("摇头", "shake head"),
    "bow": ("鞠躬", "弯腰致意", "bow"),
    "wave": ("挥手", "招手", "wave"),
    "smile": ("微笑", "笑一笑", "smile"),
    "anger": ("生气", "愤怒", "发怒", "angry"),
    "denial": ("否认", "拒绝", "不同意", "denial"),
    "confusion": ("疑惑", "困惑", "不解", "歪头", "confused"),
    "helpless": ("无奈", "摊手", "耸肩", "helpless"),
    "sadness": ("伤心", "难过", "悲伤", "sad"),
}
_UNSUPPORTED_INTENTS = ("跳跃", "跳起来", "走路", "跑步", "转圈", "踢腿", "后空翻", "jump", "walk", "run")


class MotionValidationError(AppError, ValueError):
    """Keep validation errors catchable while carrying the bridge translation key."""


def _model(use_case: Any, name: str, model_path: str) -> tuple[Path, Any]:
    if not name or not model_path:
        raise MotionValidationError("mmd_motion_model", fallback_message="Character and MMD model are required")
    character = use_case._character(name)
    bank = character.avatars.get("mmd")
    if bank is None or str(bank.model_path) != model_path:
        raise MotionValidationError("mmd_motion_model", fallback_message="MMD model changed; refresh and retry")
    model = use_case._file(model_path, field="model")
    MmdAdapter().inspect(model)
    return model, character


def _available_actions(metadata: Any) -> list[str]:
    result = []
    for action in ("nod", "shake_head", "bow", "wave"):
        try:
            compile_mmd_motion(MotionPlan(action, .5, 60), metadata.bones)
            result.append(action)
        except ValueError:
            pass
    for action in EMOTIONS:
        try:
            compile_emotion(action, EmotionStyle("balanced"), metadata)
            result.append(action)
        except ValueError:
            pass
    return result


def _complete_plan(plan: MotionPlan, expressions: list[str] | None) -> MotionPlan:
    if plan.action in EMOTIONS:
        if plan.expression is not None:
            raise MotionValidationError("mmd_motion_combination", fallback_message="An emotion action cannot have a second facial expression")
        return plan
    if expressions is None:
        return plan
    expression = plan.expression
    if expression is None:
        preferred = "denial" if plan.action == "shake_head" and "denial" in expressions else "smile"
        expression = preferred if preferred in expressions else None
    if expression is None or expression not in expressions:
        raise MotionValidationError("mmd_motion_expression", fallback_message="This PMX model has no suitable facial morph for the requested gesture and expression")
    return MotionPlan(plan.action, plan.intensity, plan.duration_frames, expression)


def _local_plan(prompt: str, actions: list[str], expressions: list[str] | None = None) -> MotionPlan | None:
    text = prompt.casefold()
    if any(word in text for word in _UNSUPPORTED_INTENTS):
        raise MotionValidationError("mmd_motion_unsupported", fallback_message="The requested motion is not supported; describe a facial, head or arm gesture")
    matches = [action for action, aliases in _LOCAL_INTENTS.items() if any(alias in text for alias in aliases)]
    gestures = [action for action in matches if action not in EMOTIONS]
    emotions = [action for action in matches if action in EMOTIONS]
    if len(gestures) > 1 or len(emotions) > 1:
        raise MotionValidationError("mmd_motion_combination", fallback_message="Only one body gesture and one facial expression can be combined")
    if not matches:
        return None
    action = gestures[0] if gestures else emotions[0]
    if action not in actions:
        raise MotionValidationError("mmd_motion_unsupported", fallback_message="The requested motion is not supported by this PMX model")
    duration = re.search(r"(\d+(?:\.\d+)?)\s*(?:秒|s\b)", text)
    frames = round(float(duration.group(1)) * 30) if duration else (90 if action in EMOTIONS else 60)
    if not 30 <= frames <= 120:
        raise MotionValidationError("mmd_motion_duration", fallback_message="Motion duration must be between 1 and 4 seconds")
    intensity = .5 if any(word in text for word in ("轻微", "稍微", "轻轻", "gentle", "gently")) else 1.0 if any(
        word in text for word in ("强烈", "用力", "夸张", "strong")) else .8
    return _complete_plan(MotionPlan(action, intensity, frames, emotions[0] if gestures and emotions else None),
                          expressions)


def _compile(plan: MotionPlan, metadata: Any, style: EmotionStyle) -> bytes:
    if plan.action in EMOTIONS:
        return compile_emotion(plan.action, style, metadata, intensity=plan.intensity,
                               duration_frames=plan.duration_frames)
    if plan.expression is not None:
        return compile_gesture_with_expression(plan, style, metadata)
    return compile_mmd_motion(plan, metadata.bones)


def _plan_from_prompt(config_store: Any, prompt: str, actions: list[str],
                      expressions: list[str] | None = None) -> MotionPlan:
    from ai.llm.llm_manager import LLMAdapterFactory, LLMManager

    provider, model, base_url, api_key = config_store.get_llm_api_config()
    if not provider or not model or not api_key:
        raise MotionValidationError("mmd_motion_configuration", fallback_message="LLM configuration is incomplete")
    options = config_store.merged_llm_factory_kwargs(provider, {
        "llm_provider": provider, "api_key": api_key, "base_url": base_url, "model": model,
    })
    manager = LLMManager(
        adapter=LLMAdapterFactory.create_adapter(**options),
        user_template=motion_instructions(actions, expressions or []),
        tools_enabled=False,
    )
    # Text mode works with the application's heterogeneous LLM providers;
    # strict local parsing, not provider JSON-mode support, is the boundary.
    raw = str(manager.chat(prompt, stream=False, response_format={"type": "text"}, include_local_time=False) or "").strip()
    if raw.startswith("```"):
        raw = raw.split("\n", 1)[-1].removesuffix("```").strip()
    try:
        decoded = json.loads(raw)
    except ValueError as error:
        raise MotionValidationError("mmd_motion_plan", fallback_message="Motion agent did not return a JSON plan") from error
    if isinstance(decoded, dict) and decoded.get("action") == "unsupported":
        raise MotionValidationError("mmd_motion_unsupported", fallback_message="The requested motion is not supported; describe a facial, head or arm gesture")
    plan = parse_motion_plan(decoded)
    if plan.action not in actions:
        raise MotionValidationError("mmd_motion_unsupported", fallback_message="The chosen action is not supported by this PMX model")
    return _complete_plan(plan, expressions)


def preview_generated_mmd_motion(use_case: Any, body: dict) -> dict:
    prompt = body.get("prompt")
    if not isinstance(prompt, str) or not 1 <= len(prompt.strip()) <= 500:
        raise MotionValidationError("mmd_motion_prompt", fallback_message="Motion prompt must be between 1 and 500 characters")
    model, character = _model(use_case, str(body.get("name") or ""), str(body.get("model_path") or ""))
    metadata = model.stat()
    inspected = _metadata(model, metadata.st_mtime_ns, metadata.st_size)
    actions = _available_actions(inspected)
    expressions = available_face_expressions(inspected)
    if not actions:
        raise MotionValidationError("mmd_motion_unsupported", fallback_message="This PMX model has no supported motion bones")
    plan = _local_plan(prompt.strip(), actions, expressions) or _plan_from_prompt(
        use_case._state.config_manager, prompt.strip(), actions, expressions)
    setting = str(character.character_setting or "")[:4000]
    clip = _compile(plan, inspected, style_from_setting(setting))
    return {"plan": plan.as_dict(), "setting_digest": hashlib.sha256(setting.encode("utf-8")).hexdigest(),
            "vmd_base64": base64.b64encode(clip).decode("ascii")}


def save_generated_mmd_motion(use_case: Any, body: dict) -> dict:
    plan = parse_motion_plan(body.get("plan"))
    name = str(body.get("name") or "")
    model_path = str(body.get("model_path") or "")
    tag = body.get("tag")
    if not isinstance(tag, str) or not 1 <= len(tag.strip()) <= 100 or "\n" in tag or "\r" in tag:
        raise MotionValidationError("mmd_motion_tag", fallback_message="Motion tag must be one line of 1 to 100 characters")
    base_state = body.get("state")
    if not isinstance(base_state, dict) or base_state.get("motion"):
        raise MotionValidationError("mmd_motion_state", fallback_message="Motion preview state must not reference another motion")
    with use_case._mutation_lock:
        model, character = _model(use_case, name, model_path)
        bank = character.avatars["mmd"].model_copy(deep=True)
        bank.sprites = [Sprite.model_validate(sprite) for sprite in bank.sprites]
        adapter = MmdAdapter()
        adapter.parse_state(model, base_state)
        metadata = model.stat()
        inspected = _metadata(model, metadata.st_mtime_ns, metadata.st_size)
        setting = str(character.character_setting or "")[:4000]
        if (plan.action in EMOTIONS or plan.expression is not None) and body.get("setting_digest") != hashlib.sha256(setting.encode("utf-8")).hexdigest():
            raise MotionValidationError("mmd_motion_stale", fallback_message="Character setting changed; regenerate the motion preview")
        clip = _compile(plan, inspected, style_from_setting(setting))
        with PendingAssetBatch(safe_child_path(model.parent, "states")) as transaction:
            state_file = stage_generated_motion(model, transaction.path, base_state, clip)
            tags = tag_contents(bank.emotion_tags, len(bank.sprites))
            tags.append(tag.strip())
            bank.sprites.append(Sprite(path=state_file))
            bank.emotion_tags = numbered_tags("立绘", tags)
            try:
                _save_avatar_bank(use_case, name, "mmd", bank)
            except Exception as exc:
                if getattr(exc, "published", False):
                    transaction.preserve()
                raise
            transaction.commit()
    return use_case._after_reload(name)
