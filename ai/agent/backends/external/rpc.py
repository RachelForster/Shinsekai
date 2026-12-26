"""JSON-RPC over an agent's stdin/stdout, where either side may send requests.

Used for Antigravity's ACP server and Codex's app server. Replies to our requests
resolve their futures; everything the agent sends on its own (notifications and
its requests to us) arrives in order through ``next``.
"""

from __future__ import annotations

import asyncio
import itertools
from collections.abc import Mapping

from ai.agent.backends.external.process import AgentProcess
from core.agent.executor_quota import payment_refused
from core.agent.ipc import fault

_ENDED = object()


class RpcError(Exception):
    """The agent answered a request with an error."""

    def __init__(self, code: object, message: str, data: object = None) -> None:
        super().__init__(message)
        self.code, self.message, self.data = code, message, data

    def quota_refused(self) -> bool:
        data = self.data if isinstance(self.data, Mapping) else {}
        codes = (self.code, data.get("code"), data.get("status"), data.get("httpStatusCode"))
        return any(code in (402, "402", "RESOURCE_EXHAUSTED", "insufficient_quota") for code in codes) or (
            payment_refused(self.message)
        )


class JsonRpcChannel:
    def __init__(self, process: AgentProcess, *, version_field: bool = True) -> None:
        self.process = process
        self.version_field = version_field
        self._ids = itertools.count(1)
        self._pending: dict[object, asyncio.Future] = {}
        self._incoming: asyncio.Queue = asyncio.Queue()
        self._reader: asyncio.Task | None = None
        self.ended = False

    def start(self) -> None:
        self._reader = asyncio.create_task(self._read())

    async def _read(self) -> None:
        try:
            async for message in self.process.messages():
                if "method" in message:
                    await self._incoming.put(message)
                    continue
                future = self._pending.pop(message.get("id"), None)
                if future is not None and not future.done():
                    future.set_result(message)
        finally:
            self.ended = True
            for future in self._pending.values():
                if not future.done():
                    future.set_exception(fault("WORKER_LOST", "The coding agent stopped"))
            self._pending.clear()
            await self._incoming.put(_ENDED)

    def _frame(self, body: dict) -> dict:
        return {"jsonrpc": "2.0", **body} if self.version_field else body

    async def request(self, method: str, params: Mapping | None = None, *, timeout: float | None = None) -> object:
        if self.ended:
            raise fault("WORKER_LOST", "The coding agent stopped")
        request_id = next(self._ids)
        future = asyncio.get_running_loop().create_future()
        self._pending[request_id] = future
        await self.process.send(self._frame({"id": request_id, "method": method, "params": dict(params or {})}))
        try:
            reply = await (asyncio.wait_for(future, timeout) if timeout else future)
        finally:
            self._pending.pop(request_id, None)
        if "error" in reply and reply["error"] is not None:
            error = reply["error"] if isinstance(reply["error"], dict) else {"message": str(reply["error"])}
            raise RpcError(error.get("code"), str(error.get("message") or "error"), error.get("data"))
        return reply.get("result")

    async def notify(self, method: str, params: Mapping | None = None) -> None:
        await self.process.send(self._frame({"method": method, "params": dict(params or {})}))

    async def respond(self, request_id: object, result: object = None) -> None:
        await self.process.send(self._frame({"id": request_id, "result": result}))

    async def respond_error(self, request_id: object, code: int, message: str) -> None:
        await self.process.send(self._frame({"id": request_id, "error": {"code": code, "message": message}}))

    async def next(self) -> dict | None:
        """The agent's next notification or request; ``None`` once its output ended."""
        message = await self._incoming.get()
        if message is _ENDED:
            await self._incoming.put(_ENDED)  # Later calls see the end too.
            return None
        return message

    def drop_queued(self) -> None:
        """Ignore the historical playback returned while loading an ACP session."""
        while not self._incoming.empty():
            if self._incoming.get_nowait() is _ENDED:
                self._incoming.put_nowait(_ENDED)
                return

    async def close(self) -> None:
        if self._reader is not None:
            self._reader.cancel()
            await asyncio.gather(self._reader, return_exceptions=True)


__all__ = ["JsonRpcChannel", "RpcError"]
