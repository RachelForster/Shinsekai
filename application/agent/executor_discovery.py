"""The external settings window and the host share sanitized project preferences."""

from __future__ import annotations

import threading
import time

from core.agent.executor_preferences import ExecutorSettings
from core.agent.external_agents import EXTERNAL_AGENTS
from core.agent.subscriptions.read import inspect_program


class ExecutorDiscovery:
    def __init__(self, registry, settings: ExecutorSettings):
        self.registry = registry
        self.settings = settings
        self._busy = set()
        self._lock = threading.RLock()

    def refresh(self, *, force=False):
        with self._lock:
            for kind in EXTERNAL_AGENTS:
                if kind in self._busy or not self.registry.enabled(kind):
                    continue
                previous = self.settings.inventory[kind].get()
                if not force and 0 <= time.time() - previous.checked < 300:
                    continue
                self._busy.add(kind)
                threading.Thread(target=self._update, args=(kind,), name="agent-models-" + kind, daemon=True).start()

    def _update(self, kind):
        try:
            try:
                program = self.registry.bind(kind)
                info, rows = inspect_program(kind, program.executable)
            except Exception:
                info, rows = {}, []
            with self._lock:
                self.settings.record(kind, info, rows)
        finally:
            with self._lock:
                self._busy.discard(kind)

    def view(self, payload=None):
        with self._lock:
            current = self.settings.inventory["builtin"].get()
            if current.models != self.registry.pi_models.models or not current.fresh():
                self.settings.record("builtin", {"login": "shared"},
                                     [item.model_dump() for item in self.registry.pi_models.models])
            if payload is not None:
                if self._busy:
                    return {"error": "scanning"}
                data = self.settings.save(payload.settings, payload.revision)
            else:
                data = self.settings.read()
            return {**data, "busy": sorted(self._busy)}
