"""
应用运行期共享上下文：在 main 中 set_app_runtime 后，各模块通过 get_app_runtime() 访问
配置、管理器、队列、繁简转换、展示消息发送等。Handler 不依赖 worker 类型。
"""

from __future__ import annotations

import math
import secrets
import threading
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, List, Optional

from core.effects import AmbientEffectAsset, ImageEffectAsset
from core.messaging.chat_turn_service import ChatTurnService
from application.runtime.extensions import (
    RuntimeExtensions,
    RuntimeSlot,
    runtime_slot_property,
)
from application.runtime.playback_settlement import PlaybackSettlement
from application.runtime.services import ApplicationServices
from application.runtime.summarize_tool_arguments import summarize_tool_arguments
from application.runtime.turn_cancel import CancelToken
from sdk.agent import AgentRequester, NullAgentRequester
from sdk.host.llm_runtime import set_llm_host_runtime

TOOL_CONFIRMATION_TIMEOUT_SEC = 120.0
"""How long a tool waits for the user's answer; none by then counts as a refusal."""


@dataclass
class UiPlaybackBridge:
    """由 presentation worker 写入，供输出 handler 做对话音轨与跳过。"""

    task_done_requested: Any = None
    playback_controller: Any = None


@dataclass
class PendingToolConfirmation:
    confirmation_id: str
    tool_name: str
    event: threading.Event = field(default_factory=threading.Event)
    confirmed: bool | None = None


class ToolConfirmationController:
    """Correlate one-time user decisions with the risky prompt that created them."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pending: dict[str, PendingToolConfirmation] = {}

    def create(self, tool_name: str) -> PendingToolConfirmation:
        prompt = PendingToolConfirmation(
            confirmation_id=secrets.token_urlsafe(24),
            tool_name=str(tool_name or ""),
        )
        with self._lock:
            self._pending[prompt.confirmation_id] = prompt
        return prompt

    def resolve(self, confirmation_id: str, action: str) -> bool:
        normalized_id = str(confirmation_id or "").strip()
        normalized_action = str(action or "").strip().casefold()
        if not normalized_id or normalized_action not in {"confirm", "cancel"}:
            return False
        with self._lock:
            prompt = self._pending.pop(normalized_id, None)
        if prompt is None:
            return False
        prompt.confirmed = normalized_action == "confirm"
        prompt.event.set()
        return True

    def discard(self, confirmation_id: str) -> None:
        with self._lock:
            self._pending.pop(str(confirmation_id or "").strip(), None)


def _saved_system_settings(manager: Any) -> Any:
    """The settings as they are saved now: the app may change them while a chat runs."""
    backend = getattr(manager, "active_backend", None)
    if backend is not None:
        try:
            return backend.load_system_config()
        except Exception:
            pass
    return getattr(getattr(manager, "config", None), "system_config", None)


def _last_user_words(rt: Any) -> str:
    from ai.tools.agent_tools import last_user_words

    try:
        return last_user_words(rt.llm_manager.get_messages())
    except Exception:  # No chat yet; the step is judged by what it does.
        return ""


@dataclass
class AppRuntime:
    config: Any  # ConfigManager
    ui_update_manager: Any  # UIUpdateManager
    llm_manager: Any  # LLMManager
    tts_manager: Optional[Any]  # TTSManager | None
    t2i_manager: Optional[Any]  # T2IManager | None
    bgm_list: List[Any]
    user_input_queue: Any
    dialog_queue: Any
    presentation_queue: Any
    text_processor: Any  # TextProcessor
    opencc: Any  # OpenCC
    player_character: str = ""
    read_player_speech: bool = False
    allow_player_dialogue: bool = True
    background: Any = None
    effect_keyword_map: dict = field(default_factory=dict)  # keyword → audio_path
    effect_image_keyword_map: dict[str, ImageEffectAsset] = field(default_factory=dict)
    ambient_effect_keyword_map: dict[str, AmbientEffectAsset] = field(default_factory=dict)
    ui_playback: UiPlaybackBridge = field(default_factory=UiPlaybackBridge)
    chat_turn_service: ChatTurnService = field(default_factory=ChatTurnService)
    tool_confirmations: ToolConfirmationController = field(
        default_factory=ToolConfirmationController
    )
    agent_requester: AgentRequester = field(default_factory=NullAgentRequester, kw_only=True)
    services: ApplicationServices = field(default_factory=ApplicationServices, kw_only=True)
    turn_context_pipeline: Any = field(default=None, kw_only=True)
    prepare_perception_turn: Callable[[str, str], bool] | None = field(default=None, kw_only=True)
    playback: PlaybackSettlement = field(default_factory=PlaybackSettlement, kw_only=True)
    """Which segments really reached the user; settles each turn once (see playback_settlement)."""
    director_mode: Any = field(default=None, kw_only=True)
    """The session's ``DirectorMode``, decided when it started; ``None`` reads the switch as it is."""
    extensions: RuntimeExtensions = field(default_factory=RuntimeExtensions, kw_only=True)
    """Typed storage for capability-owned state; new capabilities define their own ``RuntimeSlot``."""

    # Backward-compatible shims backed by ``extensions`` for pre-existing capabilities.
    outfit_controller = runtime_slot_property(RuntimeSlot("outfit_controller"))
    character_state = runtime_slot_property(RuntimeSlot("character_state"))
    performances = runtime_slot_property(RuntimeSlot("performances"))
    shown_sprites = runtime_slot_property(RuntimeSlot("shown_sprites"))
    agent_reports = runtime_slot_property(RuntimeSlot("agent_reports"))


_runtime: Optional[AppRuntime] = None
_scoped_runtime: ContextVar[AppRuntime | None] = ContextVar(
    "app_runtime", default=None
)


def set_app_runtime(rt: Optional[AppRuntime]) -> None:
    global _runtime
    _runtime = rt


def get_app_runtime() -> AppRuntime:
    rt = try_get_app_runtime()
    if rt is None:
        raise RuntimeError("尚未调用 set_app_runtime：请在创建 Worker 之前完成应用上下文注册")
    return rt


def try_get_app_runtime() -> Optional[AppRuntime]:
    scoped = _scoped_runtime.get()
    return scoped if scoped is not None else _runtime


@contextmanager
def app_runtime_scope(rt: AppRuntime) -> Iterator[None]:
    """Bind a runtime view to this task without changing other workers' state."""
    token = _scoped_runtime.set(rt)
    try:
        yield
    finally:
        _scoped_runtime.reset(token)


def get_tool_confirmation_controller() -> ToolConfirmationController:
    rt = try_get_app_runtime()
    if rt is None:
        raise RuntimeError("application runtime is unavailable")
    controller = getattr(rt, "tool_confirmations", None)
    if not isinstance(controller, ToolConfirmationController):
        controller = ToolConfirmationController()
        rt.tool_confirmations = controller
    return controller


def resolve_pending_tool_confirmation(
    confirmation_id: str,
    action: str,
) -> bool:
    """Resolve exactly one risky-tool prompt using its one-time identifier."""
    rt = try_get_app_runtime()
    if rt is None:
        return False
    return get_tool_confirmation_controller().resolve(confirmation_id, action)


def emit_presentation_message(
    character_name: str,
    speech: str,
    sprite: str | None,
    audio_path: str,
    *,
    dialog_id: str = "",
    is_system_message: bool = False,
    effect: str = "",
    transition: str = "",
    motion: str = "",
    message_key: str = "",
    message_params: Mapping[str, Any] | None = None,
    error_code: str = "",
    error_params: Mapping[str, Any] | None = None,
    record_history: bool = True,
    turn_id: int | None = None,
    session_epoch: int | None = None,
) -> None:
    """Emit one presentation-ready dialog media message.

    ``turn_id`` / ``session_epoch``: see ``PresentationMessage`` (a CG made in the background).
    """
    from sdk.messages import PresentationMessage

    rt = get_app_runtime()
    audio_path = audio_path or ""
    out = PresentationMessage(
        audio_path=audio_path,
        dialog_id=str(dialog_id or ""),
        name=character_name,
        asset_id=sprite,
        text=speech,
        is_system_message=is_system_message,
        effect=effect,
        transition=transition,
        motion=motion,
        message_key=str(message_key or ""),
        message_params=dict(message_params or {}),
        error_code=str(error_code or ""),
        error_params=dict(error_params or {}),
        record_history=bool(record_history),
        turn_id=turn_id,
        session_epoch=session_epoch,
    )
    rt.presentation_queue.put(out)


def is_generating() -> bool:
    """Compatibility query delegated to the chat turn service."""
    rt = try_get_app_runtime()
    return rt is not None and rt.chat_turn_service.is_active()


class _ApplicationLLMHostRuntime:
    """Application-owned implementation of the SDK LLM host contract."""

    _judge: Any = None
    _judge_config: Any = None

    def notify_tool_call(self, tool_name: str) -> None:
        rt = try_get_app_runtime()
        if rt is None:
            return
        try:
            from i18n import tr

            rt.ui_update_manager.post_busy_bar(
                tr("main.notify_tool_calling", name=tool_name),
                4.0,
                kind="tool",
            )
        except Exception:
            pass

    def confirm_risky_tool(
        self,
        tool_name: str,
        risk: str,
        args_text: str,
    ) -> bool:
        rt = try_get_app_runtime()
        if rt is None:
            return str(risk or "").casefold() != "high"
        ui = rt.ui_update_manager
        detail = summarize_tool_arguments(args_text, tool_name=tool_name)

        controller = get_tool_confirmation_controller()
        prompt = controller.create(tool_name)
        # The turn that asks: interrupting or closing it ends the wait as a refusal.
        service = getattr(rt, "chat_turn_service", None)
        current_turn = getattr(service, "current_turn", None)
        turn = current_turn() if callable(current_turn) else None
        cancel = CancelToken(getattr(turn, "cancelled", None))
        try:
            if hasattr(ui, "post_tool_confirmation"):
                ui.post_tool_confirmation(
                    confirmation_id=prompt.confirmation_id,
                    tool_name=tool_name,
                    detail=detail,
                    risk=risk,
                )
            else:
                from i18n import tr

                confirm_label = tr(
                    "tool_confirmation.confirm",
                    tool=tool_name,
                )
                if detail:
                    confirm_label = f"{confirm_label}\n{detail}"
                ui.post_options(
                    [
                        {
                            "action": "cancel",
                            "confirmationId": prompt.confirmation_id,
                            "kind": "tool-confirmation",
                            "label": tr("common.cancel"),
                        },
                        {
                            "action": "confirm",
                            "confirmationId": prompt.confirmation_id,
                            "kind": "tool-confirmation",
                            "label": confirm_label,
                        },
                    ]
                )
            resolved = cancel.wait(prompt.event, TOOL_CONFIRMATION_TIMEOUT_SEC)
        finally:
            controller.discard(prompt.confirmation_id)
            try:
                if hasattr(ui, "clear_tool_confirmation"):
                    ui.clear_tool_confirmation(prompt.confirmation_id)
                else:
                    ui.post_options([])
            except Exception:
                pass
        if resolved is None:  # the turn was interrupted or closed: no answer counts as a refusal
            return False
        if not resolved:
            try:
                from i18n import tr

                ui.post_notification(
                    tr("tool_confirmation.timeout", tool=tool_name)
                )
            except Exception:
                pass
            return False
        return prompt.confirmed is True

    def check_tool_permission(self, tool_name: str, args_text: str) -> str:
        from application.agent.apply_approval_level import StepApprovals, approval_level_of
        from application.runtime.check_tool_permission import check_chat_tool_permission

        rt = try_get_app_runtime()
        config = getattr(rt, "config", None)
        system = _saved_system_settings(config)
        return check_chat_tool_permission(
            tool_name,
            args_text,
            authorized_dirs=tuple(getattr(system, "agent_authorized_dirs", None) or ()),
            # Read anew each time: the user may turn it down while the model thinks.
            approvals=StepApprovals(
                lambda: approval_level_of(_saved_system_settings(config)), self._step_judge(rt)
            ),
            user_words=_last_user_words(rt),
        )

    def _step_judge(self, rt: Any) -> Any:
        """The fast model's check, kept while the settings object stays the same."""
        from application.agent.judge_permission import FastModelJudge

        config = getattr(rt, "config", None)
        if self._judge is None or self._judge_config is not config:
            self._judge, self._judge_config = FastModelJudge(config), config
        return self._judge

    def post_context_token_estimate(self, estimate: dict[str, int]) -> None:
        rt = try_get_app_runtime()
        ui = getattr(rt, "ui_update_manager", None) if rt is not None else None
        post = getattr(ui, "post_context_token_estimate", None)
        if post is not None:
            post(estimate)

    def notify_tool_ready(self, group: str, message: str) -> None:
        del group
        if not message or try_get_app_runtime() is None:
            return
        try:
            emit_presentation_message(
                character_name="",
                speech=message,
                sprite="",
                audio_path="",
                is_system_message=True,
            )
        except Exception:
            pass

    def set_user_display_name(self, display_name: str) -> str | None:
        rt = try_get_app_runtime()
        if rt is None:
            return "chat runtime is not ready"
        ui = getattr(rt, "ui_update_manager", None)
        if ui is None or not hasattr(ui, "set_user_display_name"):
            return "chat UI does not support user display name updates"
        ui.set_user_display_name(display_name)
        return None

    def manage_reminders(self, request: dict[str, str]) -> dict[str, object]:
        from application.reminders import manage_character_reminders

        return manage_character_reminders(request)

    def set_do_not_disturb(self, minutes: int) -> dict[str, object]:
        rt = try_get_app_runtime()
        service = getattr(rt, "chat_turn_service", None) if rt is not None else None
        if not callable(getattr(service, "set_quiet_for", None)):
            return {"ok": False, "error": "chat runtime is not ready"}
        service.set_quiet_for(minutes * 60 if minutes > 0 else None)
        remaining = math.ceil(service.quiet_remaining() / 60)
        return {"ok": True, "active": remaining > 0, "minutesRemaining": remaining}

    def get_agent_requester(self) -> AgentRequester:
        rt = try_get_app_runtime()
        requester = getattr(rt, "agent_requester", None) if rt is not None else None
        return requester if requester is not None else NullAgentRequester()


set_llm_host_runtime(_ApplicationLLMHostRuntime())
