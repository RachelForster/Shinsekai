"""Provider-neutral record of what one AI request consumed, and where to send it.

Adapters report a :class:`UsageEvent` after each billable request; the host binds
one sink (a store) per process. Reporting never raises: metering must not be able
to break a chat turn.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
import logging
import threading
import time

logger = logging.getLogger(__name__)

USAGE_KIND_LLM = "llm"
USAGE_KIND_TTS = "tts"
USAGE_KIND_T2I = "t2i"
USAGE_KIND_VISION = "vision"
USAGE_KINDS = (USAGE_KIND_LLM, USAGE_KIND_TTS, USAGE_KIND_T2I, USAGE_KIND_VISION)
DEFAULT_USAGE_FEATURE = "other"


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


UsageSink = Callable[[UsageEvent], None]

_sink_lock = threading.Lock()
_sink: UsageSink | None = None
_feature: ContextVar[str] = ContextVar("usage_feature", default="")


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


def label_usage(adapter: object, feature: str) -> None:
    """Mark every request ``adapter`` issues as belonging to ``feature``."""
    try:
        adapter.usage_feature = str(feature or "").strip()  # type: ignore[attr-defined]
    except Exception:
        logger.debug("Adapter does not accept a usage label", exc_info=True)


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
    "label_usage",
    "report_usage",
    "usage_feature",
]
