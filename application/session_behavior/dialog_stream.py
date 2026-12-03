"""Turn-scoped dialog stream session helper for host SessionBehavior runtime."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import threading
from typing import Any
import uuid

from core.chat_history.identity import DialogIdentities
from sdk.messages import LLMDialogMessage


class _HostDialogStreamSession:
    """Turn-scoped dialog stream sink wrapping ChatTurnService lifecycle and queue delivery."""

    def __init__(
        self,
        *,
        plugin_id: str,
        queue: Any,
        chat_turn_service: Any,
        emit_status: Callable[[str], None] | None = None,
    ) -> None:
        if queue is None:
            raise RuntimeError("Dialog delivery queue is unavailable.")
        self._plugin_id = plugin_id
        self._queue = queue
        self._chat_turn_service = chat_turn_service
        self._emit_status = emit_status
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
            if callable(self._emit_status):
                self._emit_status("streaming")
        elif turn_service is not None:
            current_fn = getattr(turn_service, "current_turn", None)
            self._turn_handle = current_fn() if callable(current_fn) else None
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        del exc_type, exc, tb
        if self._owned_turn is not None and self._chat_turn_service is not None:
            self._chat_turn_service.mark_generation_complete(self._owned_turn)
            if self._delivered == 0:
                if (
                    bool(self._chat_turn_service.mark_idle(self._owned_turn))
                    and callable(self._emit_status)
                ):
                    self._emit_status("idle")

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


__all__ = ["_HostDialogStreamSession"]
