"""Platform-target guards for desktop-only capabilities.

Embedded / mobile runtimes must not import modules that depend on desktop-native
facilities (pygame, Qt, subprocess TTS servers, GPU or vector stores). Modules
that require such facilities declare a module-level ``__desktop_only__ = True``
marker so :mod:`test.unit.architecture.test_mobile_boundary` can reject an
accidental import from the mobile chat-runtime core.

The primary enforcement is the static architecture test, which reads the marker
and curates the desktop-only module list. The runtime ``desktop_only`` decorator
is a fail-fast guard for the rare case where a desktop-only callable is still
reached on a non-desktop runtime; it is not a substitute for deferring the
import itself.
"""

from __future__ import annotations

import os
import sys
from functools import wraps
from typing import Any, Callable, TypeVar

_F = TypeVar("_F", bound=Callable[..., Any])

_RUNTIME_TARGET_ENV = "SHINSEKAI_RUNTIME_TARGET"

# Module-level marker convention. Modules whose import graph requires desktop
# native facilities set ``__desktop_only__ = True`` and are excluded from the
# mobile chat-runtime import closure.
DESKTOP_ONLY_MARKER = "__desktop_only__"

_MOBILE_PLATFORMS = frozenset({"android", "emscripten", "ios", "wasi"})


def is_desktop() -> bool:
    """Return True when this process runs in the desktop Python runtime.

    An explicit ``SHINSEKAI_RUNTIME_TARGET`` wins over platform inference so
    packaged builds and tests can pin the target deterministically.
    """
    target = str(os.environ.get(_RUNTIME_TARGET_ENV) or "").strip().lower()
    if target in {"desktop", "headless"}:
        return True
    if target in {"mobile", "toy", "web"}:
        return False
    return sys.platform not in _MOBILE_PLATFORMS


def is_mobile() -> bool:
    """Return True when this process runs in the embedded Android/mobile runtime."""
    return not is_desktop()


def desktop_only(func: _F) -> _F:
    """Mark a callable as desktop-only and fail fast on non-desktop runtimes.

    Prefer deferring the desktop-only import entirely on mobile; this decorator
    only guards against a callable that was nonetheless reached.
    """

    @wraps(func)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        if is_mobile():
            raise RuntimeError(
                f"{func.__qualname__} is desktop-only and cannot run on this platform"
            )
        return func(*args, **kwargs)

    setattr(wrapper, DESKTOP_ONLY_MARKER, True)
    return wrapper  # type: ignore[return-value]


__all__ = [
    "DESKTOP_ONLY_MARKER",
    "desktop_only",
    "is_desktop",
    "is_mobile",
]
