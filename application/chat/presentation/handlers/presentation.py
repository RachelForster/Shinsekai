"""
UI worker 用 TTS 输出消息处理器（见 handler_registry.UIOutputMessageHandler）。

依赖从 :mod:`application.runtime.context` 取得；对话音轨使用 playback 桥接。
"""

from __future__ import annotations

import re
import traceback
from pathlib import Path
from typing import Any, List

from i18n import tr as tr_i18n

from ai.asr.asr_adapter import get_asr_log
from application.chat.presentation.replay import ReplayPresentationMessage
from application.runtime.context import get_app_runtime
from application.runtime.latency.probe import latency_probe
from core.messaging.dialog_tokens import (
    SYSTEM_UI_SKIP,
    match_bgm_name,
    match_cg_name,
    match_choice_name,
    match_cot_name,
    match_scene_name,
    match_stat_name,
)
from sdk.handlers import UIOutputMessageHandler
from sdk.messages import PresentationMessage

# How long "this line's voice failed" stays on the stage before it clears by itself.
TTS_FAILED_NOTICE_SECONDS = 4.0
TTS_FAILED_MESSAGE_KEY = "chat.stage.ttsFailed"

def _ui() -> Any:
    return get_app_runtime().ui_update_manager


def get_character_by_name(name: str):
    return get_app_runtime().config.get_character_by_name(name)


def _play() -> Any:
    return get_app_runtime().ui_playback


def _busy_preview_cot(raw: str, max_len: int = 200) -> str:
    """去掉 COT 里类似 <摘要> 的标签，压成单行用于 busy bar。"""
    s = re.sub(r"<[^>]+>", " ", raw or "")
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > max_len:
        s = s[: max_len - 1] + "…"
    return s


class ChainOfThoughtUiHandler(UIOutputMessageHandler):
    """思维链（COT）仅更新底栏 busy bar，不进入对白/ TTS。"""

    def can_handle(self, out: PresentationMessage) -> bool:
        return out.is_system_message and match_cot_name(out.name or "")

    def handle(self, out: PresentationMessage) -> None:
        preview = _busy_preview_cot(out.text or "")
        label = tr_i18n("desktop.cot_busy_prefix")
        text = f"{label} · {preview}" if preview else label
        _ui().post_busy_bar(text, 0.0)


class OptionsUiHandler(UIOutputMessageHandler):
    def can_handle(self, out: PresentationMessage) -> bool:
        return out.is_system_message and match_choice_name(out.name or "")

    def handle(self, out: PresentationMessage) -> None:
        _ui().hide_busy_bar()
        sp = out.text or ""
        option_list = [p.strip() for p in sp.split("/") if p.strip()]
        if isinstance(out, ReplayPresentationMessage):
            _ui().post_options(option_list, selected_index=out.selected_index)
            return
        label = tr_i18n("dialog.option_badge")
        formatted_option = (
            f"<p style='line-height: 135%; letter-spacing: 2px; color:#84C2D5;'>"
            f"<b>{label}</b>：{sp}</p>"
        )
        _ui().chat_history.append(formatted_option)
        _ui().post_options(option_list)


class NumericUiHandler(UIOutputMessageHandler):
    def can_handle(self, out: PresentationMessage) -> bool:
        return out.is_system_message and match_stat_name(out.name or "")

    def handle(self, out: PresentationMessage) -> None:
        _ui().hide_busy_bar()
        _ui().post_numeric_value(out.text or "")


class SceneUiHandler(UIOutputMessageHandler):
    def can_handle(self, out: PresentationMessage) -> bool:
        return out.is_system_message and match_scene_name(out.name or "")

    def handle(self, out: PresentationMessage) -> None:
        _ui().hide_busy_bar()
        try:
            idx = int(out.asset_id) - 1
            bg = _ui().bg_group
            if idx < 0 or idx >= len(bg):
                raise IndexError("背景图片的index不正常")
            bg_path = Path(bg[idx].get("path")).as_posix()
            transition = str(getattr(out, "transition", "") or "").strip()
            if transition:
                try:
                    _ui().post_background(bg_path, transition=transition)
                except TypeError:
                    _ui().post_background(bg_path)
            else:
                _ui().post_background(bg_path)
        except Exception as e:
            traceback.print_exc()
            print("更新背景失败", e)


class BgmUiHandler(UIOutputMessageHandler):
    def can_handle(self, out: PresentationMessage) -> bool:
        return out.is_system_message and match_bgm_name(out.name or "")

    def handle(self, out: PresentationMessage) -> None:
        _ui().hide_busy_bar()
        _ui().switch_bgm(out.audio_path or "")


class CgUiHandler(UIOutputMessageHandler):
    def can_handle(self, out: PresentationMessage) -> bool:
        return out.is_system_message and match_cg_name(out.name or "")

    def handle(self, out: PresentationMessage) -> None:
        _ui().hide_busy_bar()
        if isinstance(out, ReplayPresentationMessage) and not out.audio_path:
            return
        try:
            path = out.audio_path or ""
            if "no person" in (out.text or ""):
                _ui().post_background(path)
            else:
                _ui().post_cg(path)
        except Exception as e:
            print(f"更新CG失败：{e}")
            traceback.print_exc()


class SystemMiscUiHandler(UIOutputMessageHandler):
    """NARR 等其余 system 消息（有对话等待）。"""

    def can_handle(self, out: PresentationMessage) -> bool:
        if not out.is_system_message:
            return False
        name = out.name or ""
        if name in SYSTEM_UI_SKIP:
            return False
        return True

    def handle(self, out: PresentationMessage) -> None:
        _ui().hide_busy_bar()
        replay = out if isinstance(out, ReplayPresentationMessage) else None
        extra_kwargs: dict[str, Any] = {}
        if replay is not None:
            extra_kwargs["animate"] = replay.animate
        elif out.text:
            latency_probe.mark_first_present()
        message_key = str(getattr(out, "message_key", "") or "").strip()
        if message_key:
            extra_kwargs["message_key"] = message_key
        message_params = getattr(out, "message_params", None)
        if message_params:
            extra_kwargs["message_params"] = dict(message_params)
        error_code = str(getattr(out, "error_code", "") or "").strip()
        if error_code:
            extra_kwargs["error_code"] = error_code
        error_params = getattr(out, "error_params", None)
        if error_params:
            extra_kwargs["error_params"] = dict(error_params)
        if getattr(out, "record_history", True) is False:
            extra_kwargs["record_history"] = False
        if out.dialog_id:
            extra_kwargs["dialog_id"] = out.dialog_id
        _ui().update_dialog(
            out.name,
            out.text or "",
            "#84C2D5",
            **extra_kwargs,
        )
        if replay is not None:
            return
        _ui().resolve_effect(
            effect=out.effect, args={"character_name": out.name}, after_dialog=False
        )
        ev = _play().task_done_requested
        if ev and not ev.is_set():
            sp = out.text or ""
            ev.wait(timeout=max(len(sp) / 10, 0.5))

    def post_process(self, out: PresentationMessage) -> None:
        if not out.is_final_segment or isinstance(out, ReplayPresentationMessage):
            return
        get_app_runtime().ui_update_manager.resolve_effect(
            effect=out.effect,
            args={"character_name": out.name},
            after_dialog=True,
        )


class CharacterDialogUiHandler(UIOutputMessageHandler):
    def __init__(self):
        super().__init__()
        self._last_character = None
        self._last_sprite = None
        self._last_catalog_by_character: dict[str, tuple[str, ...]] = {}

    def can_handle(self, out: PresentationMessage) -> bool:
        return not out.is_system_message

    def handle(self, out: PresentationMessage) -> None:
        rt = get_app_runtime()
        ui = rt.ui_update_manager
        ui.hide_busy_bar()
        ch = _play()
        replay = out if isinstance(out, ReplayPresentationMessage) else None
        character_name = out.name
        stage_name = str(getattr(out, "display_name", "") or "").strip() or character_name
        speech = out.text or ""
        sprite_id = out.asset_id
        audio_path = out.audio_path
        if audio_path:
            audio_path = Path(audio_path).as_posix()
        effect = out.effect
        is_player = character_name == str(getattr(rt, "player_character", "") or "")
        if is_player and replay is None:
            allow_dialogue = bool(getattr(rt, "allow_player_dialogue", True))
            generated_dialogue = allow_dialogue and bool(speech)
            continuation = allow_dialogue and out.timeout == 0 and bool(audio_path)
            if sprite_id is not None and (generated_dialogue or not continuation):
                queue_portrait = getattr(ui, "queue_player_portrait", None)
                if callable(queue_portrait):
                    queue_portrait(character_name, int(sprite_id) - 1)
            if not generated_dialogue:
                if sprite_id is not None and not continuation:
                    return
                if not bool(getattr(rt, "read_player_speech", False)) or not audio_path:
                    return
                # User-controlled input echoes are audio-only; AI dialogue is visible.
                speech = ""
            if not bool(getattr(rt, "read_player_speech", False)):
                audio_path = ""
        is_continuation = not speech  # 非首段，仅播放音频

        if not is_continuation and replay is None:
            latency_probe.mark_first_present()

        character_config = get_character_by_name(character_name)
        if character_config and not is_player and replay is not None and replay.restore_sprite:
            try:
                index = int(sprite_id) - 1
            except (TypeError, ValueError):
                index = None
            if stage_name != character_name:
                ui.update_sprite(
                    character_name,
                    index,
                    slot=replay.sprite_slot,
                    display_name=stage_name,
                )
            else:
                ui.update_sprite(character_name, index, slot=replay.sprite_slot)
        elif character_config and not is_player and replay is None:
            try:
                catalog = tuple(
                    str(
                        sprite.get("path", "")
                        if isinstance(sprite, dict)
                        else getattr(sprite, "path", "")
                    )
                    for sprite in (getattr(character_config, "sprites", None) or [])
                )
                catalog_changed = (
                    self._last_catalog_by_character.get(stage_name) != catalog
                )
                if sprite_id is not None and (
                    catalog_changed
                    or self._last_character != stage_name
                    or self._last_sprite != sprite_id
                ):
                    if stage_name != character_name:
                        ui.update_sprite(
                            character_name,
                            int(sprite_id) - 1,
                            display_name=stage_name,
                        )
                    else:
                        ui.update_sprite(character_name, int(sprite_id) - 1)
                    self._last_character = stage_name
                    self._last_sprite = sprite_id
                    self._last_catalog_by_character[stage_name] = catalog
            except (ValueError, TypeError, IndexError) as e:
                print(f"PresentationWorker: 立绘更新跳过（索引或数据无效）: {e}")

        if not is_continuation:
            fallback_color = "#84C2D5"
            if replay is None:
                if not character_config:
                    print(f"PresentationWorker: 未找到角色配置「{character_name}」，跳过立绘；仅在有台词时用占位颜色显示")
                ui.post_notification(f"{stage_name}正在回复……")
            if speech:
                color = character_config.color if character_config else fallback_color
                ui.update_dialog(
                    stage_name,
                    speech,
                    color,
                    is_system=False,
                    **({"voice_id": out.voice_id} if out.voice_id else {}),
                    **({"dialog_id": out.dialog_id} if out.dialog_id else {}),
                    **({"animate": replay.animate} if replay is not None else {}),
                )
        if replay is not None:
            return
        if getattr(out, "voice_failed", False):
            # After "... is replying" above, so the notice is not replaced the moment it shows.
            ui.post_notification(
                "",
                clear_after=TTS_FAILED_NOTICE_SECONDS,
                message_key=TTS_FAILED_MESSAGE_KEY,
                message_params={"name": stage_name},
            )
        motion = str(getattr(out, "motion", "") or "").strip()
        if motion and not is_player:
            post_motion = getattr(ui, "post_sprite_motion", None)
            if callable(post_motion):
                post_motion(stage_name, motion)
        if not is_continuation or str(effect or "").strip():
            ui.resolve_effect(
                effect=effect, args={"character_name": stage_name}, after_dialog=False
            )

        _tmo = out.timeout
        min_stop_time = (
            _tmo
            if (_tmo is not None and _tmo > 0)
            else (max(len(speech) / 8, 0.5) if speech else 0.3)
        )
        audio_exists = bool(audio_path and Path(audio_path).exists())
        controller = getattr(ch, "playback_controller", None)
        ev = ch.task_done_requested
        if audio_exists and controller is not None:
            volume = 1.0
            if character_config:
                volume = float(
                    getattr(character_config, "speech_volume", 1.0) or 1.0
                )

            def pause_asr_when_started() -> None:
                get_asr_log().info(
                    "CharacterDialogUiHandler: playback started -> post_pause_asr "
                    "(character=%s)",
                    character_name,
                )
                ui.post_pause_asr()

            result = controller.play_and_wait(
                character_name=stage_name,
                audio_path=audio_path,
                volume=volume,
                minimum_duration_seconds=min_stop_time,
                on_started=pause_asr_when_started,
            )
            if result.error:
                print(f"UIWorker: 对话音频播放失败: {result.error}")
        elif controller is not None:
            controller.wait_interruptibly(min_stop_time)
        elif ev and not ev.is_set():
            # Compatibility fallback for isolated handler integrations that do
            # not initialize UIWorker and therefore have no playback backend.
            ev.wait(timeout=min_stop_time)

    def post_process(self, out: PresentationMessage) -> None:
        if not out.is_final_segment or isinstance(out, ReplayPresentationMessage):
            return
        stage_name = str(getattr(out, "display_name", "") or "").strip() or (out.name or "")
        get_app_runtime().ui_update_manager.resolve_effect(
            effect=out.effect,
            args={"character_name": stage_name},
            after_dialog=True,
        )


def get_ui_output_handlers() -> List[UIOutputMessageHandler]:
    return [
        OptionsUiHandler(),
        NumericUiHandler(),
        SceneUiHandler(),
        BgmUiHandler(),
        CgUiHandler(),
        ChainOfThoughtUiHandler(),
        SystemMiscUiHandler(),
        CharacterDialogUiHandler(),
    ]
