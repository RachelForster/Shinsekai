"""Generic Open-Closed StrategyRegistry mapping `(kind, strategy_id)` to factories."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from core.perception.strategies.contracts import STRATEGY_KINDS, StrategyKind

StrategyFactory = Callable[..., Any]


class StrategyRegistryError(ValueError):
    """Base error raised for strategy registration or instantiation failures."""


class DuplicateStrategyError(StrategyRegistryError):
    """Raised when registering a duplicate `(kind, strategy_id)` without `overwrite=True`."""


class StrategyNotFoundError(StrategyRegistryError, KeyError):
    """Raised when looking up an unregistered `(kind, strategy_id)`."""


class StrategyConfigError(StrategyRegistryError):
    """Raised when a strategy factory rejects YAML-supplied parameters."""


class StrategyRegistry:
    """Pluggable Open-Closed registry holding factories for all 7 perception strategy kinds."""

    def __init__(self) -> None:
        self._factories: dict[StrategyKind, dict[str, StrategyFactory]] = {
            kind: {} for kind in STRATEGY_KINDS
        }

    def register(
        self,
        kind: StrategyKind,
        strategy_id: str,
        factory: StrategyFactory,
        *,
        overwrite: bool = False,
    ) -> StrategyFactory:
        """Register `factory` under `(kind, strategy_id)`."""
        if kind not in self._factories:
            raise StrategyConfigError(f"Unknown strategy kind: {kind!r}")
        clean_id = str(strategy_id or "").strip()
        if not clean_id:
            raise StrategyConfigError("Strategy id must be a non-empty string")
        if not callable(factory):
            raise StrategyConfigError(f"Factory for {kind}:{clean_id} must be callable")
        bucket = self._factories[kind]
        if clean_id in bucket and not overwrite:
            raise DuplicateStrategyError(
                f"Strategy {clean_id!r} is already registered for kind {kind!r}"
            )
        bucket[clean_id] = factory
        return factory

    def decorator(
        self,
        kind: StrategyKind,
        strategy_id: str,
        *,
        overwrite: bool = False,
    ) -> Callable[[StrategyFactory], StrategyFactory]:
        """Decorator registering a strategy class or factory function."""

        def _wrap(factory: StrategyFactory) -> StrategyFactory:
            return self.register(kind, strategy_id, factory, overwrite=overwrite)

        return _wrap

    def has(self, kind: StrategyKind, strategy_id: str) -> bool:
        """Return True if `(kind, strategy_id)` is registered."""
        bucket = self._factories.get(kind)
        if bucket is None:
            return False
        return str(strategy_id or "").strip() in bucket

    def list_ids(self, kind: StrategyKind) -> tuple[str, ...]:
        """Return registered strategy IDs for `kind` in registration order."""
        if kind not in self._factories:
            raise StrategyConfigError(f"Unknown strategy kind: {kind!r}")
        return tuple(self._factories[kind].keys())

    def list_all(self) -> dict[StrategyKind, tuple[str, ...]]:
        """Return a snapshot mapping every strategy kind to its registered IDs."""
        return {kind: tuple(bucket.keys()) for kind, bucket in self._factories.items()}

    def create(
        self,
        kind: StrategyKind,
        strategy_id: str,
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        """Instantiate the registered strategy for `(kind, strategy_id)` with `params`."""
        if kind not in self._factories:
            raise StrategyConfigError(f"Unknown strategy kind: {kind!r}")
        clean_id = str(strategy_id or "").strip()
        bucket = self._factories[kind]
        factory = bucket.get(clean_id)
        if factory is None:
            raise StrategyNotFoundError(
                f"Unknown strategy {clean_id!r} for kind {kind!r}; "
                f"available={tuple(bucket.keys())}"
            )
        if params is not None and not isinstance(params, Mapping):
            raise StrategyConfigError(
                f"Params for {kind}:{clean_id} must be a mapping, got {type(params).__name__}"
            )
        kwargs = dict(params) if params else {}
        try:
            return factory(**kwargs)
        except (TypeError, ValueError, OverflowError) as exc:
            raise StrategyConfigError(
                f"Invalid params for {kind}:{clean_id}: {exc}"
            ) from exc

    def clone(self) -> "StrategyRegistry":
        """Create a shallow copy so tests/plugins can extend without mutating globals."""
        copied = StrategyRegistry()
        for kind, bucket in self._factories.items():
            copied._factories[kind].update(bucket)
        return copied


__all__ = [
    "DuplicateStrategyError",
    "StrategyConfigError",
    "StrategyFactory",
    "StrategyNotFoundError",
    "StrategyRegistry",
    "StrategyRegistryError",
]
