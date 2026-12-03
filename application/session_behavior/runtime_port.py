"""Host implementation of :class:`sdk.session_behavior.SessionRuntimePort`."""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
import threading
from typing import Any
import uuid

from ai.llm.adapter_factory import LLMAdapterFactory
from application.session_behavior.llm_client import (
    complete_runtime_llm,
    stream_runtime_llm,
)
from application.session_behavior.presentation_profile import (
    build_session_presentation_profile,
    create_runtime_dialog_stream_parser,
    extract_character_tags,
    list_background_media_views,
    list_effect_group_views,
    parse_runtime_dialog_output,
    resolve_active_background_view,
)
from core.chat_history.identity import DialogIdentities
from sdk.adapters.dialog_format import DialogStreamParser
from sdk.frontend_ui import _controller_for_plugin
from sdk.messages import LLMDialogMessage
from sdk.session_behavior import (
    BackgroundMediaView,
    BehaviorStateEnvelope,
    BehaviorTransition,
    CharacterSummaryView,
    DialogStreamSession,
    EffectGroupView,
    SessionPresentationProfile,
)


class _HostDialogStreamSession:
    """Turn-scoped dialog stream sink wrapping ChatTurnService lifecycle and queue delivery."""

    def __init__(self, *, plugin_id: str, queue: Any, chat_turn_service: Any) -> None:
        if queue is None:
            raise RuntimeError("Dialog delivery queue is unavailable.")
        self._plugin_id = plugin_id
        self._queue = queue
        self._chat_turn_service = chat_turn_service
        self._lock = threading.Lock()
        self._identities = DialogIdentities(f"plugin:{plugin_id}:{uuid.uuid4().hex}")
        self._owned_turn: Any = None
        self._turn_handle: Any = None
        self._turn_id: int | None = None
        self._delivered = 0

    def __enter__(self) -> _HostDialogStreamSession:
        turn_service = self._chat_turn_service
        if (
            turn_service is not None
            and hasattr(turn_service, "is_active")
            and not turn_service.is_active()
        ):
            self._owned_turn = turn_service.begin_turn()
            self._turn_handle = self._owned_turn
            self._turn_id = getattr(self._owned_turn, "id", None)
        elif turn_service is not None:
            current_fn = getattr(turn_service, "current_turn", None)
            self._turn_handle = current_fn() if callable(current_fn) else None
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        del exc_type, exc, tb
        if self._owned_turn is not None and self._chat_turn_service is not None:
            self._chat_turn_service.mark_generation_complete(self._owned_turn)
            if self._delivered == 0:
                self._chat_turn_service.mark_idle(self._owned_turn)

    def is_cancelled(self) -> bool:
        handle = self._turn_handle
        if handle is None:
            return False
        check = getattr(handle, "is_cancelled", None)
        return bool(check()) if callable(check) else False

    @property
    def delivered_count(self) -> int:
        with self._lock:
            return self._delivered

    def deliver(
        self, dialog: LLMDialogMessage | Mapping[str, Any]
    ) -> LLMDialogMessage | None:
        if isinstance(dialog, LLMDialogMessage):
            parsed = dialog
        elif isinstance(dialog, Mapping):
            parsed = LLMDialogMessage.model_validate(dict(dialog))
        else:
            raise TypeError(
                "deliver_dialogs entries must be LLMDialogMessage or mapping objects"
            )
        if self.is_cancelled():
            return None
        with self._lock:
            if self.is_cancelled():
                return None
            dialog_id = self._identities.next(parsed.model_dump(by_alias=True))
            msg = parsed.model_copy(
                update={"turn_id": self._turn_id, "dialog_id": dialog_id}
            )
            self._queue.put(msg)
            self._delivered += 1
            return msg

    def deliver_many(
        self, dialogs: Sequence[LLMDialogMessage | Mapping[str, Any]]
    ) -> int:
        delivered = 0
        for item in dialogs:
            if self.deliver(item) is not None:
                delivered += 1
        return delivered


class HostSessionRuntimePort:
    """Thread-safe host port isolating LLM credentials, queues, and UI events from plugins."""

    def __init__(
        self,
        *,
        plugin_id: str,
        config: Any,
        runtime_components: Any = None,
        app_runtime: Any = None,
        capability: Any = None,
    ) -> None:
        self._plugin_id = str(plugin_id or "").strip()
        self._config = config
        self._runtime_components = runtime_components
        self._app_runtime = app_runtime
        self._capability = capability
        self._presentation_lock = threading.RLock()
        self._presentations_by_page: dict[str, list[str]] = {}
        self._presentation_order: list[tuple[str, str]] = []

    def complete_llm(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
        extra_params: Mapping[str, Any] | None = None,
    ) -> str:
        """Execute an isolated stateless LLM completion using host credentials."""
        return complete_runtime_llm(
            config=self._config,
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            model=model,
            extra_params=extra_params,
            adapter_factory=LLMAdapterFactory,
        )

    def stream_llm(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
        extra_params: Mapping[str, Any] | None = None,
        cancelled: Callable[[], bool] | None = None,
    ) -> Iterator[str]:
        """Execute an isolated streaming LLM completion using host credentials."""
        return stream_runtime_llm(
            config=self._config,
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            model=model,
            extra_params=extra_params,
            cancelled=cancelled,
            adapter_factory=LLMAdapterFactory,
        )

    def list_characters(self) -> tuple[CharacterSummaryView, ...]:
        """Return read-only character metadata views without exposing secrets."""
        config_root = getattr(self._config, "config", None)
        characters = getattr(config_root, "characters", None) or ()
        views: list[CharacterSummaryView] = []
        for character in characters:
            name = str(getattr(character, "name", "") or "").strip()
            if not name:
                continue
            display_name = str(getattr(character, "display_name", "") or "").strip()
            aliases = (display_name,) if display_name and display_name != name else ()
            description = str(
                getattr(character, "character_brief", "")
                or getattr(character, "character_setting", "")
                or ""
            ).strip()
            tags, sprite_tags = extract_character_tags(character)
            sprite_groups = tuple(
                str(group).strip()
                for group in (getattr(character, "sprite_groups", None) or ())
                if str(group).strip()
            )
            has_voice = bool(
                str(getattr(character, "refer_audio_path", "") or "").strip()
                or str(getattr(character, "gpt_model_path", "") or "").strip()
                or str(getattr(character, "sovits_model_path", "") or "").strip()
            )
            views.append(
                CharacterSummaryView(
                    name=name,
                    description=description,
                    aliases=aliases,
                    tags=tags,
                    sprite_groups=sprite_groups,
                    has_voice=has_voice,
                    sprite_tags=sprite_tags,
                )
            )
        return tuple(views)

    def get_background_info(
        self, name: str | None = None
    ) -> BackgroundMediaView | None:
        """Return a read-only summary for one named or active session background."""
        return resolve_active_background_view(
            config=self._config,
            app_runtime=self._app_runtime,
            capability=self._capability,
            name=name,
        )

    def list_backgrounds(self) -> tuple[BackgroundMediaView, ...]:
        """Return read-only summaries for all configured background groups."""
        return list_background_media_views(self._config)

    def list_effects(
        self, *, selected_only: bool = False
    ) -> tuple[EffectGroupView, ...]:
        """Return read-only summaries for configured (or active) effect groups."""
        return list_effect_group_views(
            config=self._config,
            app_runtime=self._app_runtime,
            capability=self._capability,
            selected_only=selected_only,
        )

    def get_presentation_profile(
        self,
        *,
        speaker_names: Sequence[str] = (),
        locale: str | None = None,
        use_background: bool | None = False,
        use_narration: bool = False,
        use_choice: bool = False,
        use_stat: bool = False,
        use_cg: bool | None = False,
        use_effect: bool | None = False,
        use_cot: bool = False,
    ) -> SessionPresentationProfile:
        """Return session dialog format, media mode, voice rules, and active requirements."""
        return build_session_presentation_profile(
            config=self._config,
            runtime_components=self._runtime_components,
            app_runtime=self._app_runtime,
            capability=self._capability,
            speaker_names=speaker_names,
            locale=locale,
            use_background=use_background,
            use_narration=use_narration,
            use_choice=use_choice,
            use_stat=use_stat,
            use_cg=use_cg,
            use_effect=use_effect,
            use_cot=use_cot,
        )

    def parse_dialog_output(
        self,
        raw_text: str,
        *,
        format_id: str | None = None,
    ) -> tuple[LLMDialogMessage, ...]:
        """Parse raw LLM output using host dialog format parsers."""
        return parse_runtime_dialog_output(
            raw_text,
            format_id=format_id,
            runtime_components=self._runtime_components,
            app_runtime=self._app_runtime,
            capability=self._capability,
        )

    def create_dialog_stream_parser(
        self,
        *,
        format_id: str | None = None,
    ) -> DialogStreamParser:
        """Create an incremental parser for the configured session dialog format."""
        return create_runtime_dialog_stream_parser(
            format_id=format_id,
            runtime_components=self._runtime_components,
            app_runtime=self._app_runtime,
            capability=self._capability,
        )

    def _resolve_dialog_queue(self) -> Any | None:
        direct = getattr(self._runtime_components, "dialog_queue", None)
        if direct is not None:
            return direct
        workflow = getattr(self._runtime_components, "workflow", None)
        if workflow is not None:
            try:
                from application.runtime.workflow import get_chat_workflow_handles

                handles = get_chat_workflow_handles(workflow)
                if getattr(handles, "dialog_queue", None) is not None:
                    return handles.dialog_queue
            except Exception:
                pass
        if self._app_runtime is not None:
            return getattr(self._app_runtime, "dialog_queue", None)
        return None

    def open_dialog_stream(self) -> DialogStreamSession:
        """Open a turn-scoped sink for incrementally delivering parsed dialogs."""
        return _HostDialogStreamSession(
            plugin_id=self._plugin_id,
            queue=self._resolve_dialog_queue(),
            chat_turn_service=getattr(self._app_runtime, "chat_turn_service", None),
        )

    def deliver_dialogs(
        self,
        dialogs: Sequence[LLMDialogMessage | Mapping[str, Any]],
    ) -> int:
        """Enqueue plugin-authored dialog items for sprite, voice, and UI rendering."""
        queue = self._resolve_dialog_queue()
        if queue is None:
            raise RuntimeError("Dialog delivery queue is unavailable.")
        items = list(dialogs)
        if not items:
            return 0
        with self.open_dialog_stream() as stream:
            return stream.deliver_many(items)

    def commit_async_transition(
        self,
        *,
        expected_state_version: int,
        transition: BehaviorTransition,
        branch_id: str | None = None,
    ) -> BehaviorStateEnvelope:
        """Commit a transition produced outside synchronous command handling via OCC."""
        if self._capability is None:
            raise RuntimeError("SessionBehaviorCapability is unavailable.")
        return self._capability.commit_external_transition(
            expected_state_version=expected_state_version,
            transition=transition,
            branch_id=branch_id,
        )

    def present_plugin_page(
        self,
        page_id: str,
        *,
        title: str = "",
        mode: str = "overlay",
        params: Mapping[str, Any] | None = None,
        slot: str | None = None,
        order: int | None = None,
        replaces: Sequence[str] | None = None,
        pointer_mode: str | None = None,
        region: str | Mapping[str, Any] | None = None,
        chrome: str | None = None,
        keep_mounted: bool | None = None,
        opaque_surface: bool | None = None,
    ) -> str:
        """Present a registered overlay or slot layer page scoped to this behavior's plugin_id."""
        if not self._plugin_id:
            raise RuntimeError("Behavior plugin_id is unavailable.")
        clean_page_id = str(page_id or "").strip()
        payload: dict[str, Any] = {}
        if title:
            payload["title"] = str(title)
        if params:
            payload["params"] = dict(params)
        controller = _controller_for_plugin(self._plugin_id)
        presentation_id = controller.present_page(
            clean_page_id,
            mode=mode,
            payload=payload or None,
            slot=slot,
            order=order,
            replaces=replaces,
            pointer_mode=pointer_mode,
            region=region,
            chrome=chrome,
            keep_mounted=keep_mounted,
            opaque_surface=opaque_surface,
        )
        with self._presentation_lock:
            self._presentations_by_page.setdefault(clean_page_id, []).append(
                presentation_id
            )
            self._presentation_order.append((clean_page_id, presentation_id))
        return presentation_id

    def _drop_page_presentation_locked(self, page_id: str, pres_id: str) -> None:
        ids = self._presentations_by_page.get(page_id)
        if not ids:
            return
        ids[:] = [item for item in ids if item != pres_id]
        if not ids:
            del self._presentations_by_page[page_id]

    def dismiss_plugin_page(self, page_id: str | None = None) -> None:
        """Dismiss overlay presentation(s) by page_id, presentation_id, or most recent."""
        if not self._plugin_id:
            return
        target = str(page_id or "").strip()
        to_dismiss: list[str] = []
        with self._presentation_lock:
            if not target:
                if self._presentation_order:
                    pid_page, pres_id = self._presentation_order.pop()
                    self._drop_page_presentation_locked(pid_page, pres_id)
                    to_dismiss.append(pres_id)
            elif target in self._presentations_by_page:
                popped = self._presentations_by_page.pop(target)
                popped_set = set(popped)
                self._presentation_order = [
                    pair
                    for pair in self._presentation_order
                    if pair[1] not in popped_set
                ]
                to_dismiss.extend(reversed(popped))
            else:
                for idx in range(len(self._presentation_order) - 1, -1, -1):
                    pid_page, pres_id = self._presentation_order[idx]
                    if pres_id == target:
                        self._presentation_order.pop(idx)
                        self._drop_page_presentation_locked(pid_page, pres_id)
                        to_dismiss.append(pres_id)
                        break
        if not to_dismiss:
            return
        controller = _controller_for_plugin(self._plugin_id)
        for pres_id in to_dismiss:
            controller.dismiss_page(pres_id)

    def emit_custom_event(
        self,
        event_type: str,
        payload: Mapping[str, Any],
    ) -> None:
        """Emit a namespaced custom event onto the active frontend stream."""
        clean_type = str(event_type or "").strip()
        if not clean_type:
            raise ValueError("event_type must be non-empty.")
        if self._capability is None:
            return
        self._capability.emit_runtime_event(
            {
                "type": "plugin.behavior.event",
                "pluginId": self._plugin_id,
                "eventType": clean_type,
                "payload": dict(payload),
            }
        )


__all__ = ["HostSessionRuntimePort"]
