"""Application-owned services shared by runtime composition roots."""

from __future__ import annotations

import contextlib
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from application.agent.execute_host_tool import AgentHostTool
    from application.agent.runtime import AgentRuntime
    from application.plugins.tools import PluginToolService
    from application.runtime.stores import AppStores


@dataclass
class ApplicationServices:
    agent: AgentRuntime | None = field(default=None, kw_only=True)
    plugin_tools: PluginToolService | None = field(default=None, kw_only=True)
    stores: AppStores | None = field(default=None, kw_only=True)
    _closed: bool = field(default=False, init=False, repr=False)
    _runtimes_closed: bool = field(default=False, init=False, repr=False)
    _agent_closed: bool = field(default=False, init=False, repr=False)
    _plugin_tools_closed: bool = field(default=False, init=False, repr=False)
    _lock: threading.RLock = field(
        default_factory=threading.RLock, init=False, repr=False
    )

    def start_agent(
        self,
        config_manager,
        root: str | Path | None = None,
        *,
        tools: tuple[AgentHostTool, ...] = (),
    ) -> None:
        from application.agent.runtime import AgentRuntime, agent_app_folders

        if self.stores is not None:
            layout = self.stores.layout
        else:
            from core.storage.layout import StorageLayout

            layout = StorageLayout.from_env()
        if root is None:
            root = layout.agent_dir

        with self._lock:
            if self._closed:
                raise RuntimeError("Application services are closed")
            if self.agent is None:
                self.agent = AgentRuntime(
                    config_manager, root, tools=tools, app_folders=agent_app_folders(layout)
                )
                self._agent_closed = False
            if self.stores is not None:
                bind_hub = getattr(self.agent, "bind_storage_hub", None)
                if callable(bind_hub):
                    bind_hub(self.stores.hub)
            self.agent.start()

    def get_plugin_tools(self) -> PluginToolService:
        from application.plugins.tools import PluginToolService

        with self._lock:
            if self._closed:
                raise RuntimeError("Application services are closed")
            if self.plugin_tools is None:
                self.plugin_tools = PluginToolService()
                self._plugin_tools_closed = False
            return self.plugin_tools

    def close_runtimes(self) -> None:
        """Close active worker runtimes while keeping ``AppStores`` open for bridge drain."""
        with self._lock:
            self._closed = True
            if self._runtimes_closed:
                return
            agent = self.agent if not self._agent_closed else None
            plugin_tools = self.plugin_tools if not self._plugin_tools_closed else None
        first_error: Exception | None = None
        # In-flight HTTP tools must be able to settle without this registry lock.
        if agent is not None:
            try:
                agent.close()
            except Exception as exc:
                first_error = exc
            else:
                with self._lock:
                    self._agent_closed = True
        if plugin_tools is not None:
            try:
                plugin_tools.close()
            except Exception as exc:
                if first_error is None:
                    first_error = exc
            else:
                with self._lock:
                    self._plugin_tools_closed = True
        with self._lock:
            self._runtimes_closed = (
                (self.agent is None or self._agent_closed)
                and (self.plugin_tools is None or self._plugin_tools_closed)
            )
        if first_error is not None:
            raise first_error

    def close(self) -> None:
        runtime_error: Exception | None = None
        try:
            self.close_runtimes()
        except Exception as exc:
            runtime_error = exc
        with self._lock:
            stores = self.stores
            self.stores = None
            agent_retained = self.agent is not None and not self._agent_closed
        if stores is not None:
            if agent_retained:
                with contextlib.suppress(Exception):
                    stores.hub.unregister("db.agent")
            with contextlib.suppress(Exception):
                from application.memory.manage_memories import shutdown_memory_runtime

                shutdown_memory_runtime()
            with contextlib.suppress(Exception):
                from application.knowledge.runtime import shutdown_knowledge_runtime

                shutdown_knowledge_runtime()
            with contextlib.suppress(Exception):
                from core.chat_history.sqlite_session_store import close_all_session_stores

                close_all_session_stores()
            stores.close()
        if runtime_error is not None:
            raise runtime_error
