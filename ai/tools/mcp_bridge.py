"""MCP 客户端桥接：SSE / stdio / streamable HTTP 传输，基于官方 ``mcp`` Python SDK。"""

from __future__ import annotations

import json
import logging
from asyncio.exceptions import CancelledError
from contextlib import AsyncExitStack
from typing import Any

from mcp import ClientSession
from mcp.client.sse import sse_client
from mcp.client.stdio import StdioServerParameters, stdio_client

logger = logging.getLogger(__name__)


def _create_streamable_http_client(headers: dict[str, str]) -> Any:
    """Create the async HTTP client expected by ``streamable_http_client`` across mcp 1.x/2.x."""
    try:
        from mcp.shared._httpx_utils import create_mcp_http_client
    except ImportError:
        create_mcp_http_client = None
    if create_mcp_http_client is not None:
        return create_mcp_http_client(headers=headers)

    try:
        import httpx2 as _httpx
    except ImportError:
        try:
            import httpx as _httpx
        except ImportError as exc:
            raise RuntimeError(
                "Unable to construct an HTTP client with custom headers for streamable_http_client"
            ) from exc
    return _httpx.AsyncClient(headers=headers)


async def _open_streamable_http(
    stack: AsyncExitStack,
    url: str,
    headers: dict[str, str] | None = None,
) -> tuple[Any, Any]:
    """Open a Streamable HTTP transport compatible with both mcp 1.x and 2.x."""
    try:
        from mcp.client import streamable_http as streamable_http_mod
    except ImportError as exc:
        raise RuntimeError(
            "MCP streamable_http transport requires a newer 'mcp' package "
            "(missing mcp.client.streamable_http)"
        ) from exc

    modern_client = getattr(streamable_http_mod, "streamable_http_client", None)
    legacy_client = getattr(streamable_http_mod, "streamablehttp_client", None)

    if modern_client is not None:
        if headers:
            try:
                http_client = _create_streamable_http_client(headers)
            except RuntimeError:
                if legacy_client is None:
                    raise
                transport = legacy_client(url=url, headers=headers)
            else:
                # Caller owns the provided client lifecycle; enter it before the transport so it outlives teardown.
                await stack.enter_async_context(http_client)
                transport = modern_client(url=url, http_client=http_client)
        else:
            transport = modern_client(url=url)
    elif legacy_client is not None:
        transport = legacy_client(url=url, headers=headers)
    else:
        raise RuntimeError(
            "mcp.client.streamable_http exposes neither streamable_http_client nor streamablehttp_client"
        )

    streams = await stack.enter_async_context(transport)
    read, write, *_ = streams
    return read, write


def _mcp_teardown_exc_is_benign(exc: BaseException) -> bool:
    """SSE/ClientSession 关闭时 anyio 常抛出 CancelledError / ExceptionGroup / cancel scope RuntimeError。"""
    if isinstance(exc, CancelledError):
        return True
    if isinstance(exc, RuntimeError):
        msg = str(exc).lower()
        return "cancel scope" in msg
    sub = getattr(exc, "exceptions", None)
    if isinstance(sub, tuple) and sub:
        return all(_mcp_teardown_exc_is_benign(s) for s in sub)
    return False


class MCPBridge:
    """
    包装 MCP ClientSession，并在连接时正确挂接传输层的异步上下文管理器。

    用法（协程内）::

        bridge = MCPBridge()
        await bridge.connect_sse("https://example.com/sse")
        tools = await bridge.list_tools()
        out = await bridge.call_tool(tools[0].name, {})
        await bridge.close()
    """

    def __init__(self) -> None:
        self.session: ClientSession | None = None
        self._stack: AsyncExitStack | None = None

    async def _ensure_fresh_stack(self) -> AsyncExitStack:
        await self.close()
        stack = AsyncExitStack()
        await stack.__aenter__()
        self._stack = stack
        return stack

    async def _enter_session(
        self,
        stack: AsyncExitStack,
        read: Any,
        write: Any,
    ) -> None:
        session_cm = ClientSession(read, write)
        self.session = await stack.enter_async_context(session_cm)
        await self.session.initialize()

    async def connect_sse(
        self,
        url: str,
        headers: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> None:
        """连接基于 SSE 的 MCP 服务（``headers`` 与额外参数透传给 :func:`sse_client`）。"""
        stack = await self._ensure_fresh_stack()
        try:
            transport = sse_client(url=url, headers=headers, **kwargs)
            read, write = await stack.enter_async_context(transport)
            await self._enter_session(stack, read, write)
        except (Exception, CancelledError):
            await self.close()
            raise

    async def connect_stdio(
        self,
        command: str,
        args: list[str] | None = None,
        env: dict[str, str] | None = None,
    ) -> None:
        """连接本地子进程 stdio MCP 服务。"""
        stack = await self._ensure_fresh_stack()
        try:
            params = StdioServerParameters(
                command=command, args=list(args or []), env=env
            )
            transport = stdio_client(params)
            read, write = await stack.enter_async_context(transport)
            await self._enter_session(stack, read, write)
        except (Exception, CancelledError):
            await self.close()
            raise

    async def connect_streamable_http(
        self,
        url: str,
        headers: dict[str, str] | None = None,
    ) -> None:
        """连接基于 Streamable HTTP 的 MCP 服务（兼容 mcp 1.x 与 2.x）。"""
        stack = await self._ensure_fresh_stack()
        try:
            read, write = await _open_streamable_http(stack, url=url, headers=headers)
            await self._enter_session(stack, read, write)
        except (Exception, CancelledError):
            await self.close()
            raise

    async def list_tools(self) -> list[Any]:
        if self.session is None:
            raise RuntimeError("MCPBridge is not connected")
        tools_res = await self.session.list_tools()
        return list(tools_res.tools)

    @staticmethod
    def _text_from_tool_result(result: Any) -> str:
        parts: list[str] = []
        for block in result.content or []:
            btype = getattr(block, "type", None)
            if btype == "text":
                text = getattr(block, "text", None)
                if text is not None:
                    parts.append(str(text))
        return "\n".join(parts)

    async def call_tool(self, tool_name: str, arguments: dict[str, Any] | None) -> str:
        if self.session is None:
            raise RuntimeError("MCPBridge is not connected")
        result = await self.session.call_tool(tool_name, arguments or {})
        text = MCPBridge._text_from_tool_result(result)
        if text:
            return text
        if getattr(result, "is_error", False):
            try:
                return json.dumps(
                    result.model_dump(mode="json"),
                    ensure_ascii=False,
                )
            except Exception:
                logger.exception("call_tool: failed to serialize error result")
                return str(result)
        return ""

    async def close(self) -> None:
        """关闭传输与 session，可重复调用。"""
        self.session = None
        stack = self._stack
        self._stack = None
        if stack is not None:
            try:
                await stack.__aexit__(None, None, None)
            except BaseException:
                logger.debug(
                    "MCPBridge.close: teardown error (original error already propagated)",
                )

    async def __aenter__(self) -> MCPBridge:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        await self.close()
