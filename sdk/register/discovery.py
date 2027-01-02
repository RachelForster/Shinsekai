"""Plugin class and manifest import-entry discovery registry."""

from __future__ import annotations

import importlib
import logging
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from typing import Type

from sdk.plugin import PluginBase
from sdk.types import PluginDescriptor

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class _ClassEntry:
    cls: Type[PluginBase]
    enabled: bool = True


@dataclass(frozen=True)
class _ImportEntry:
    entry: str
    enabled: bool = True


class PluginDiscoveryRegistry:
    """
    Collect plugin classes or import entries; resolve lazily via :meth:`iter_enabled_classes`.
    """

    def __init__(self) -> None:
        self._class_entries: list[_ClassEntry] = []
        self._import_entries: list[_ImportEntry] = []

    def register_class(self, cls: Type[PluginBase], *, enabled: bool = True) -> None:
        if not isinstance(cls, type) or not issubclass(cls, PluginBase):
            raise TypeError(f"{cls!r} must be a subclass of PluginBase")
        self._class_entries.append(_ClassEntry(cls=cls, enabled=enabled))

    def register_entry(self, entry: str, *, enabled: bool = True) -> None:
        cleaned = entry.strip()
        if not cleaned:
            raise ValueError("Plugin entry cannot be empty")
        self._import_entries.append(_ImportEntry(entry=cleaned, enabled=enabled))

    def register_descriptors(self, descriptors: Iterable[PluginDescriptor]) -> None:
        for d in descriptors:
            self.register_entry(d.entry, enabled=d.enabled)

    def iter_enabled_classes(self) -> Iterator[Type[PluginBase]]:
        seen: set[str] = set()
        for class_entry in self._class_entries:
            if not class_entry.enabled:
                continue
            key = f"{class_entry.cls.__module__}:{class_entry.cls.__qualname__}"
            if key in seen:
                continue
            seen.add(key)
            yield class_entry.cls
        for import_entry in self._import_entries:
            if not import_entry.enabled:
                continue
            try:
                cls = self._import_class(import_entry.entry)
            except Exception:
                logger.exception(
                    "Skipping plugin manifest entry %r (import failed)",
                    import_entry.entry,
                )
                continue
            key = f"{cls.__module__}:{cls.__qualname__}"
            if key in seen:
                continue
            seen.add(key)
            yield cls

    def _import_class(self, entry: str) -> Type[PluginBase]:
        if ":" in entry:
            mod_name, _, attr = entry.partition(":")
            module = importlib.import_module(mod_name)
            cls = getattr(module, attr)
        else:
            module = importlib.import_module(entry)
            cls = getattr(module, "Plugin", None)
            if cls is None:
                raise AttributeError(
                    f"Module {entry!r} has no 'Plugin' attribute; use package.module:ClassName"
                )
        if not isinstance(cls, type) or not issubclass(cls, PluginBase):
            raise TypeError(f"{cls!r} is not a subclass of PluginBase")
        return cls
