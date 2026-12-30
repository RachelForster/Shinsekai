"""Provider-neutral record of what one AI request consumed, and where to send it.

Adapters report a :class:`UsageEvent` after each billable request; the host binds
one sink (a store) per process. Reporting never raises: metering must not be able
to break a chat turn.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
import logging
import threading
import time
from typing import Any
from urllib.parse import urlsplit

logger = logging.getLogger(__name__)

USAGE_KIND_LLM = "llm"
USAGE_KIND_TTS = "tts"
USAGE_KIND_T2I = "t2i"
USAGE_KIND_VISION = "vision"
USAGE_KINDS = (USAGE_KIND_LLM, USAGE_KIND_TTS, USAGE_KIND_T2I, USAGE_KIND_VISION)
DEFAULT_USAGE_FEATURE = "other"
_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "0.0.0.0"})  # noqa: S104


@dataclass(frozen=True, slots=True)
class UsageEvent:
    """What a single request consumed, as reported by the provider.

    ``input_tokens`` counts every prompt token, cached ones included;
    ``cached_input_tokens`` / ``cache_write_tokens`` are the parts of it billed at
    the cache-read / cache-write rate. ``output_tokens`` includes
    ``reasoning_tokens``. ``characters`` is the billed text length of a speech
    request and ``images`` the number of pictures an image request produced. ``reported_cost`` is the provider's own figure for this request, when
    it sends one (``reported_currency`` is then set).
    """

    kind: str
    provider: str
    model: str
    feature: str = DEFAULT_USAGE_FEATURE
    tier: str = ""
    base_host: str = ""
    input_tokens: int = 0
    cached_input_tokens: int = 0
    cache_write_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    characters: int = 0
    images: int = 0
    reported_cost: float | None = None
    reported_currency: str = ""
    created_at: float = field(default_factory=time.time)
    cast_key: str = ""
    cast_label: str = ""


UsageSink = Callable[[UsageEvent], None]

_sink_lock = threading.Lock()
_sink: UsageSink | None = None
_feature: ContextVar[str] = ContextVar("usage_feature", default="")


# One active chat per runtime. Media workers do not inherit ContextVars.
_chat_cast: tuple[str, str] = ("", "")
_CHAT_FEATURES = frozenset({
    "chat", "compact", "memory", "proactive", "perception", "stage_cues", "speech",
    "image", "vision", "behavior", "plugin",
})


@contextmanager
def usage_cast(key: str, label: str) -> Iterator[None]:
    """Share the running chat's cast with its workers until shutdown completes."""
    global _chat_cast
    active = (key, label)
    with _sink_lock:
        _chat_cast = active
    try:
        yield
    finally:
        with _sink_lock:
            if _chat_cast is active:
                _chat_cast = ("", "")


def bind_usage_sink(sink: UsageSink | None) -> None:
    """Install (or clear) this process's destination for usage events."""
    global _sink
    with _sink_lock:
        _sink = sink


def report_usage(event: UsageEvent) -> None:
    """Hand ``event`` to the bound sink; a missing or failing sink is ignored."""
    sink = _sink
    if sink is None:
        return
    try:
        key, label = _chat_cast
        if key and not event.cast_key and event.feature in _CHAT_FEATURES:
            event = replace(event, cast_key=key, cast_label=label)
        sink(event)
    except Exception:
        logger.debug("Usage sink rejected an event", exc_info=True)


def current_usage_feature(default: str = DEFAULT_USAGE_FEATURE) -> str:
    """Feature label of the request being issued on this thread/task."""
    return _feature.get() or default


@contextmanager
def usage_feature(feature: str, *, override: bool = True) -> Iterator[None]:
    """Label requests issued inside the block with ``feature``.

    With ``override=False`` an enclosing label wins, so an inner generic scope
    (``chat``) does not hide an outer specific one (``proactive``).
    """
    if not override and _feature.get():
        yield
        return
    token = _feature.set(str(feature or "").strip())
    try:
        yield
    finally:
        _feature.reset(token)


def usage_host(url: Any) -> str:
    """Lower-case host name of ``url``, as stored in :attr:`UsageEvent.base_host`."""
    try:
        return (urlsplit(str(url or "")).hostname or "").lower()
    except ValueError:
        return ""


def is_loopback_host(host: str) -> bool:
    """Whether ``host`` is this machine, whose models cost nothing."""
    return host in _LOOPBACK_HOSTS


__all__ = [
    "DEFAULT_USAGE_FEATURE",
    "USAGE_KINDS",
    "USAGE_KIND_LLM",
    "USAGE_KIND_T2I",
    "USAGE_KIND_TTS",
    "USAGE_KIND_VISION",
    "UsageEvent",
    "UsageSink",
    "bind_usage_sink",
    "current_usage_feature",
    "is_loopback_host",
    "report_usage",
    "usage_cast",
    "usage_feature",
    "usage_host",
]
