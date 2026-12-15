"""
消息处理器调度器 — DialogMediaDispatcher 和 UiOutputMessageDispatcher。

处理器抽象类在 :mod:`sdk.handlers`；具体实现见
:mod:`application.chat.presentation.handlers.dialog_media` / :mod:`application.chat.presentation.handlers.presentation`。
"""

from __future__ import annotations

from collections.abc import Callable
import logging
from typing import TYPE_CHECKING, List

from sdk.desktop_only import is_mobile
from sdk.handlers import MessageHandler, UIOutputMessageHandler
from sdk.messages import LLMDialogMessage, PresentationMessage
from application.chat.presentation.handlers.prepared import PreparedItem, whole
from application.chat.presentation.replay import ReplayPresentationMessage

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from application.chat.dialog_media import (
        AssetLookupStrategy,
        SpriteAssetResolver,
        TtsGenerationStrategy,
    )


class DialogMediaDispatcher:
    def __init__(self, handlers: List[MessageHandler]) -> None:
        if not handlers:
            raise ValueError("至少需要一个 dialog media handler（末项应为缺省）")
        self._handlers = list(handlers)

    @property
    def handlers(self) -> tuple[MessageHandler, ...]:
        return tuple(self._handlers)

    def init_handlers(self) -> None:
        for h in self._handlers:
            h.init()

    def dispatch(self, msg: LLMDialogMessage) -> None:
        for h in self._handlers:
            if h.can_handle(msg):
                h.pre_process(msg)
                h.handle(msg)
                h.post_process(msg)
                return
        raise RuntimeError(f"无 dialog media handler 匹配: {msg.name!r}")

    def prepare(self, msg: LLMDialogMessage) -> PreparedItem | None:
        """The first step of ``dispatch(msg)``; the returned item holds the rest (see ``prepared``).

        Only a handler that offers ``prepare`` (and whose ``handle`` is the one that goes with it)
        does work here; any other handler runs whole in the returned item.
        """
        for h in self._handlers:
            if h.can_handle(msg):
                prepare = staged_prepare(h)
                if prepare is None:
                    return whole(lambda: self._run_whole(h, msg))
                h.pre_process(msg)
                rest = prepare(msg)
                return PreparedItem(lambda: self._finish(h, msg, rest), release=rest.discard if rest else _nothing)
        raise RuntimeError(f"无 dialog media handler 匹配: {msg.name!r}")

    @staticmethod
    def _run_whole(handler: MessageHandler, msg: LLMDialogMessage) -> None:
        handler.pre_process(msg)
        handler.handle(msg)
        handler.post_process(msg)

    @staticmethod
    def _finish(handler: MessageHandler, msg: LLMDialogMessage, rest: PreparedItem | None) -> None:
        if rest is not None:
            rest.run()
        handler.post_process(msg)


def _nothing() -> None:
    return None


def staged_prepare(handler: MessageHandler) -> Callable[[LLMDialogMessage], PreparedItem | None] | None:
    """``handler.prepare`` when it splits the handler's own ``handle``; else ``None``.

    A subclass that redefines ``handle`` below the class that defines ``prepare`` keeps its own
    ``handle``: it is run whole.
    """
    mro = type(handler).__mro__
    owner = next((index for index, klass in enumerate(mro) if "prepare" in vars(klass)), None)
    if owner is None or any("handle" in vars(klass) for klass in mro[:owner]):
        return None
    prepare = getattr(handler, "prepare", None)
    return prepare if callable(prepare) else None


class UiOutputMessageDispatcher:
    def __init__(self, handlers: List[UIOutputMessageHandler], *, live_only: int = 0) -> None:
        if not handlers:
            raise ValueError("至少需要一个 UI handler（末项应为缺省）")
        self._handlers = list(handlers)
        self._live_only = live_only

    def init_handlers(self) -> None:
        for h in self._handlers:
            h.init()

    @staticmethod
    def _try_dispatch_handler(handler: UIOutputMessageHandler, out: PresentationMessage) -> bool:
        if not handler.can_handle(out):
            return False
        handler.pre_process(out)
        handler.handle(out)
        handler.post_process(out)
        return True

    def dispatch(self, out: PresentationMessage) -> None:
        is_replay = isinstance(out, ReplayPresentationMessage)
        handlers = self._handlers[self._live_only :] if is_replay else self._handlers
        for index, h in enumerate(handlers):
            if not is_replay and index < self._live_only:
                try:
                    if self._try_dispatch_handler(h, out):
                        return
                except Exception:
                    logger.exception(
                        "Plugin UI output handler %s failed; falling through to remaining handlers",
                        type(h).__name__,
                    )
                    continue
            elif self._try_dispatch_handler(h, out):
                return
        raise RuntimeError(
            f"无 UI handler 匹配: is_system={out.is_system_message!r} name={out.name!r}"
        )


def default_dialog_media_handler_chain(
    *,
    asset_lookup_strategy: AssetLookupStrategy | None = None,
    sprite_resolver: SpriteAssetResolver | None = None,
    tts_generation_strategy: TtsGenerationStrategy | None = None,
) -> DialogMediaDispatcher:
    """插件 handler 在前，内置链在后（先匹配先处理）。"""
    from application.chat.presentation.handlers.dialog_media import (
        get_dialog_media_handlers,
    )

    if is_mobile():
        plugin_handlers: list[MessageHandler] = []
    else:
        try:
            from plugin_system.host import get_plugin_dialog_media_handlers

            plugin_handlers = list(get_plugin_dialog_media_handlers())
        except ModuleNotFoundError:
            plugin_handlers = []

    chain = plugin_handlers + list(
        get_dialog_media_handlers(
            asset_lookup_strategy=asset_lookup_strategy,
            sprite_resolver=sprite_resolver,
            tts_generation_strategy=tts_generation_strategy,
        )
    )
    return DialogMediaDispatcher(chain)


def default_presentation_handler_chain() -> UiOutputMessageDispatcher:
    from application.chat.presentation.handlers.presentation import get_ui_output_handlers

    if is_mobile():
        plugins: list[UIOutputMessageHandler] = []
    else:
        try:
            from plugin_system.host import get_plugin_ui_handlers

            plugins = list(get_plugin_ui_handlers())
        except ModuleNotFoundError:
            plugins = []
    return UiOutputMessageDispatcher(plugins + list(get_ui_output_handlers()), live_only=len(plugins))
