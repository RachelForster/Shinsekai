"""Typed per-session state slots for ``AppRuntime`` capabilities.

New chat capabilities should declare a module-local ``RuntimeSlot[T]`` and read/write
their session state through ``AppRuntime.extensions`` instead of adding new fields to
``AppRuntime`` in ``application/runtime/context.py``.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import threading
from types import MappingProxyType
from typing import Any, Generic, Mapping, TypeVar

T = TypeVar("T")

_UNSET = object()


@dataclass(frozen=True, slots=True)
class RuntimeSlot(Generic[T]):
    """Typed key for storing capability-owned state inside ``AppRuntime.extensions``."""

    name: str
    default: T | None = None
    legacy_attr: str | None = None

    def __post_init__(self) -> None:
        cleaned = str(self.name or "").strip()
        if not cleaned:
            raise ValueError("RuntimeSlot.name must not be empty")
        object.__setattr__(self, "name", cleaned)
        if self.legacy_attr is not None:
            attr = str(self.legacy_attr).strip()
            object.__setattr__(self, "legacy_attr", attr or None)

    def get(self, runtime: Any) -> T | None:
        """Read this slot from ``runtime`` (falling back to ``legacy_attr`` for test doubles)."""
        if runtime is None:
            return self.default
        extensions = getattr(runtime, "extensions", None)
        if isinstance(extensions, RuntimeExtensions):
            found = extensions.get(self)
            if found is not None:
                return found
            return self.default
        if self.legacy_attr:
            fallback = getattr(runtime, self.legacy_attr, None)
            if fallback is not None:
                return fallback
        return self.default

    def set(self, runtime: Any, value: T | None) -> None:
        """Write ``value`` into this slot on ``runtime`` (``None`` clears the slot)."""
        if runtime is None:
            return
        extensions = getattr(runtime, "extensions", None)
        if isinstance(extensions, RuntimeExtensions):
            extensions.set(self, value)
            return
        if self.legacy_attr:
            setattr(runtime, self.legacy_attr, value)

    def clear(self, runtime: Any, *, only_if: Any = _UNSET) -> bool:
        """Remove this slot from ``runtime``; when ``only_if`` is given, clear only if identical."""
        if runtime is None:
            return False
        extensions = getattr(runtime, "extensions", None)
        if isinstance(extensions, RuntimeExtensions):
            return extensions.clear(self, only_if=only_if)
        if self.legacy_attr:
            current = getattr(runtime, self.legacy_attr, None)
            if current is None:
                return False
            if only_if is not _UNSET and current is not only_if:
                return False
            setattr(runtime, self.legacy_attr, None)
            return True
        return False

    def get_or_set(self, runtime: Any, factory: Callable[[], T]) -> T:
        """Atomically return the stored value or populate this slot with ``factory()``."""
        extensions = getattr(runtime, "extensions", None) if runtime is not None else None
        if isinstance(extensions, RuntimeExtensions):
            return extensions.get_or_set(self, factory)
        existing = self.get(runtime)
        if existing is not None:
            return existing
        created = factory()
        self.set(runtime, created)
        return created


class RuntimeExtensions:
    """Thread-safe capability state bag owned by one ``AppRuntime`` session."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._values: dict[str, Any] = {}

    def get(self, slot: RuntimeSlot[T]) -> T | None:
        with self._lock:
            return self._values.get(slot.name, slot.default)

    def set(self, slot: RuntimeSlot[T], value: T | None) -> None:
        with self._lock:
            if value is None:
                self._values.pop(slot.name, None)
            else:
                self._values[slot.name] = value

    def clear(self, slot: RuntimeSlot[Any], *, only_if: Any = _UNSET) -> bool:
        with self._lock:
            if slot.name not in self._values:
                return False
            if only_if is not _UNSET and self._values[slot.name] is not only_if:
                return False
            del self._values[slot.name]
            return True

    def get_or_set(self, slot: RuntimeSlot[T], factory: Callable[[], T]) -> T:
        with self._lock:
            existing = self._values.get(slot.name)
            if existing is not None:
                return existing
            created = factory()
            self._values[slot.name] = created
            return created

    def keys(self) -> tuple[str, ...]:
        with self._lock:
            return tuple(sorted(self._values))

    def snapshot(self) -> Mapping[str, Any]:
        with self._lock:
            return MappingProxyType(dict(self._values))

    def __contains__(self, item: object) -> bool:
        key = item.name if isinstance(item, RuntimeSlot) else item
        if not isinstance(key, str):
            return False
        with self._lock:
            return key in self._values

    def __len__(self) -> int:
        with self._lock:
            return len(self._values)


def runtime_slot_property(slot: RuntimeSlot[Any]) -> property:
    """Create a backward-compatible property on ``AppRuntime`` backed by ``self.extensions``."""

    def _getter(self: Any) -> Any:
        return self.extensions.get(slot)

    def _setter(self: Any, value: Any) -> None:
        self.extensions.set(slot, value)

    return property(_getter, _setter)


__all__ = [
    "RuntimeExtensions",
    "RuntimeSlot",
    "runtime_slot_property",
]
