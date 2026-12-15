"""The media stage in two steps: the next line is directed while the one before it is voiced.

Stage 1 runs on the media worker's own thread. It takes each dialog item in turn, skips it as the
one-step worker did (an item of an older turn, or of a cancelled one) and prepares it: the sprite
lookup and the stage director (``DialogMediaDispatcher.prepare``). Stage 2, a thread of its own,
takes the prepared items in the same order and runs the rest: speech synthesis and the
presentation messages; every other kind of item (scene, BGM, CG, plugin handlers) runs whole
there. Stage 1 takes the next item only once stage 2 holds no more than the one it is running, so
it prepares at most one item ahead of the one being voiced, and only stage 1 asks the director:
there is never more than one live director request of the media stage, as with one step.

The output reaches the presentation queue in item order (:class:`~application.runtime.line_order.LineOrder`):
what a later item puts out first (an unbound NPC's line, a replayed sprite) waits for the items
before it.

Both stages check each item's own cancellation: the worker stopped, or the item's turn was
cancelled. Stage 1 stops waiting for a cancelled preparation; stage 2 drops a cancelled item unrun
(``PreparedItem.discard``), skips an item whose turn is no longer the current one when its turn
to run comes (as the one-step worker skipped it when it was taken), and stops waiting for a
cancelled voice step. An item is ``task_done`` on the dialog queue only after stage 2 finished or
dropped it and its output was released, so the presentation worker never takes the turn for
drained while a line is still being made.

A line that switches the character's outfit (``LLMDialogMessage.outfit``) is prepared only once
stage 2 finished every item before it: the switch shows at once and changes the sprites the next
lines are looked up in, exactly when it did with one step.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass, replace
import math
from queue import Queue
import threading
from typing import Any

from application.chat.presentation.handlers.prepared import PreparedItem, whole
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

from ..context import app_runtime_scope, get_app_runtime, try_get_app_runtime
from ..line_order import LineOrder, LineWriter
from ..turn_cancel import CancelToken, cancel_scope
from ..turn_latency_scope import timing_scope_of
from ..turn_output import TurnOutputQueue, clear_turn_output

logger = get_logger(__name__)

_END = object()


@dataclass(eq=False)
class _Staged:
    """One dialog item between the two stages."""

    item: LLMDialogMessage
    turn: Any
    token: CancelToken
    writer: LineWriter
    runtime: Any
    """The runtime the item's work sees: its presentation queue is the item's turn-bound writer."""
    prepared: PreparedItem | None = None
    error: Exception | None = None
    abandoned: bool = False


class _Attempt:
    """Work run on a thread of its own, waited for until it is done or the item is cancelled."""

    def __init__(self) -> None:
        self.done = threading.Event()
        self.lock = threading.Lock()
        self.result: Any = None
        self.error: Exception | None = None
        self.abandoned = False


def _switches_outfit(item: Any) -> bool:
    return bool(str(getattr(item, "outfit", "") or "").strip())


class MediaStages:
    """The two stages of a ``DialogMediaWorker`` (see the module doc); ``run`` is stage 1."""

    def __init__(self, worker: Any, *, order: LineOrder | None = None) -> None:
        self._worker = worker
        self._order = order or LineOrder()
        self._handoff: Queue = Queue(maxsize=1)
        self._idle = threading.Condition()
        self._in_stage_two = 0

    @property
    def order(self) -> LineOrder:
        return self._order

    # -- stage 1 ----------------------------------------------------------------------------
    def run(self) -> None:
        """Take dialog items until the sentinel or the worker stops; returns once stage 2 is done."""
        second = threading.Thread(target=self._stage_two, name="shinsekai-dialog-media-voice", daemon=True)
        second.start()
        worker = self._worker
        try:
            while worker.running:
                self._wait_until_stage_two_holds(1)
                item = worker.dialog_queue.get()
                if item is None:
                    worker.dialog_queue.task_done()
                    break
                staged = self._take(item)
                if staged is None:
                    worker.dialog_queue.task_done()
                    continue
                self._prepare(staged)
                with self._idle:
                    self._in_stage_two += 1
                self._handoff.put(staged)
        finally:
            self._handoff.put(_END)
            second.join()

    def _take(self, item: LLMDialogMessage) -> _Staged | None:
        """The item with its turn, cancellation and writer; ``None`` when it is skipped."""
        try:
            turn = get_app_runtime().chat_turn_service.current_turn()
            turn_id = getattr(item, "turn_id", None)
            if (turn_id is not None and turn_id != turn.id) or turn.is_cancelled():
                return None
            if _switches_outfit(item):
                self._wait_until_stage_two_holds(0)
            return self._open(item, turn)
        except Exception:
            logger.exception("dialog media worker task failed", extra={"event": "dialog_media.worker.failed"})
            return None

    def _open(self, item: LLMDialogMessage, turn: Any) -> _Staged:
        worker = self._worker
        turn_cancelled = getattr(turn, "cancelled", None)
        # The director and speech synthesis read it: nothing new is sent once the item's turn
        # is cancelled or the worker stops, and what comes back late is dropped.
        token = CancelToken(worker._cancel_event, turn_cancelled)
        rt = try_get_app_runtime()
        target = rt.presentation_queue if rt is not None else worker.presentation_queue
        writer = self._order.open(item, target, cancelled=token.is_set)
        scoped = None
        try:
            if rt is not None:
                # Never replace the shared runtime's queue: output is bound to the item's own turn,
                # numbered per item and released in item order.
                scoped = replace(
                    rt,
                    presentation_queue=TurnOutputQueue(
                        writer,
                        worker._cancel_event,
                        turn_cancelled,
                        turn_id=getattr(item, "turn_id", None),
                        dialog_id=str(getattr(item, "dialog_id", "") or ""),
                    ),
                )
        except BaseException:
            self._order.close(writer, dropped=True)  # an item never handed on must not hold the others
            raise
        return _Staged(item=item, turn=turn, token=token, writer=writer, runtime=scoped)

    def _prepare(self, staged: _Staged) -> None:
        dispatcher = self._worker.dialog_media_dispatcher
        item = staged.item
        if not isinstance(dispatcher, DialogMediaDispatcher):  # a stand-in dispatches whole, in stage 2
            staged.prepared = whole(lambda: dispatcher.dispatch(item))
            return
        attempt = self._spawn(staged, lambda: dispatcher.prepare(item), discard_late=True)
        if staged.token.wait(attempt.done, math.inf) is None:
            with attempt.lock:
                attempt.abandoned = True
                late = attempt.result
            if isinstance(late, PreparedItem):
                late.discard()
            staged.abandoned = True
            return
        staged.error = attempt.error
        staged.prepared = attempt.result if attempt.error is None else None

    def _wait_until_stage_two_holds(self, items: int) -> None:
        """Wait until stage 2 has at most ``items`` items handed to it and not finished."""
        with self._idle:
            while self._in_stage_two > items and not self._worker._cancel_event.is_set():
                self._idle.wait(0.1)

    # -- stage 2 ----------------------------------------------------------------------------
    def _stage_two(self) -> None:
        while True:
            staged = self._handoff.get()
            if staged is _END:
                return
            try:
                self._finish(staged)
            except Exception:  # e.g. the runtime went away; the next item must still be taken
                logger.exception("dialog media worker task failed", extra={"event": "dialog_media.worker.failed"})
            finally:
                with self._idle:
                    self._in_stage_two -= 1
                    self._idle.notify_all()
                self._worker.dialog_queue.task_done()

    def _finish(self, staged: _Staged) -> None:
        dropped, ran = True, False
        try:
            if self._skipped(staged):
                if staged.prepared is not None:
                    staged.prepared.discard()
                return
            ran = True
            if staged.error is not None:
                raise staged.error
            dropped = staged.prepared is not None and not self._run(staged)
        except Exception:
            logger.exception("dialog media worker task failed", extra={"event": "dialog_media.worker.failed"})
            self._fallback(staged)
            dropped = False
        finally:
            cancelled = staged.turn.is_cancelled()
            if ran and cancelled:  # before the next items' held output is released
                clear_turn_output(self._worker.presentation_queue)
            self._order.close(staged.writer, dropped=dropped or cancelled)

    def _skipped(self, staged: _Staged) -> bool:
        if staged.abandoned or staged.token.is_set():
            return True
        turn_id = getattr(staged.item, "turn_id", None)
        return turn_id is not None and turn_id != get_app_runtime().chat_turn_service.current_turn().id

    def _run(self, staged: _Staged) -> bool:
        """Run the item's second step; False when its cancellation came first."""
        prepared = staged.prepared
        assert prepared is not None
        attempt = self._spawn(staged, prepared.run)
        if staged.token.wait(attempt.done, math.inf) is None:
            return False  # the step goes on alone; what it puts out is dropped
        if attempt.error is not None and not staged.token.is_set():
            raise attempt.error
        return True

    def _fallback(self, staged: _Staged) -> None:
        """Keep the line visible when its media failed, in its place among the other lines."""
        rt = get_app_runtime()
        turn, item = staged.turn, staged.item
        if turn.id != rt.chat_turn_service.current_turn().id or turn.is_cancelled():
            return
        with app_runtime_scope(replace(rt, presentation_queue=staged.writer)):
            self._worker._emit_fallback(
                rt.opencc.convert(item.name),
                item.text,
                str(item.asset_id) if item.asset_id is not None else None,
                "",
                is_system_message=False,
                effect=item.effect,
            )

    # -- both stages ------------------------------------------------------------------------
    def _spawn(self, staged: _Staged, work: Callable[[], Any], *, discard_late: bool = False) -> _Attempt:
        attempt = _Attempt()

        def target() -> None:
            result = None
            try:
                # The director and voice timings taken here belong to this item, whatever turn is current.
                with cancel_scope(staged.token), timing_scope_of(staged.item), _runtime_scope(staged.runtime):
                    if not staged.token.is_set():
                        result = work()
            except Exception as error:  # noqa: BLE001 - handed to the stage that waits for it
                attempt.error = error
            finally:
                with attempt.lock:
                    attempt.result = result
                    late = attempt.abandoned
                attempt.done.set()
            if late and discard_late and isinstance(result, PreparedItem):
                result.discard()

        threading.Thread(target=target, name="shinsekai-dialog-media-item", daemon=True).start()
        return attempt


@contextmanager
def _runtime_scope(runtime: Any) -> Iterator[None]:
    with app_runtime_scope(runtime) if runtime is not None else nullcontext():
        yield


__all__ = ["MediaStages"]
