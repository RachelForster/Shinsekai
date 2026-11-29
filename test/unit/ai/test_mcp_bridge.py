from __future__ import annotations

import asyncio
import importlib
import sys
from contextlib import asynccontextmanager
from types import ModuleType
from typing import Any

import pytest

import ai.tools.mcp_bridge as mcp_bridge_module


class _DummySession:
    def __init__(self, read: Any, write: Any, *, events: list[str], fail_init: bool = False) -> None:
        self.read = read
        self.write = write
        self.events = events
        self.fail_init = fail_init
        self.initialized = False

    async def __aenter__(self) -> _DummySession:
        self.events.append("session:enter")
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.events.append("session:exit")

    async def initialize(self) -> None:
        if self.fail_init:
            raise RuntimeError("handshake failed")
        self.initialized = True
        self.events.append("session:initialize")


class _DummyHttpClient:
    def __init__(self, headers: dict[str, str] | None, events: list[str]) -> None:
        self.headers = headers
        self.events = events

    async def __aenter__(self) -> _DummyHttpClient:
        self.events.append("http_client:enter")
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.events.append("http_client:exit")


def _install_fake_streamable_http(
    monkeypatch: pytest.MonkeyPatch,
    *,
    modern_fn: Any = None,
    legacy_fn: Any = None,
    create_http_client_fn: Any = None,
    missing_streamable_module: bool = False,
) -> None:
    import mcp.client as mcp_client_pkg
    import mcp.shared as mcp_shared_pkg

    if missing_streamable_module:
        monkeypatch.setitem(sys.modules, "mcp.client.streamable_http", None)  # type: ignore[arg-type]
        if hasattr(mcp_client_pkg, "streamable_http"):
            monkeypatch.delattr(mcp_client_pkg, "streamable_http")
    else:
        mod = ModuleType("mcp.client.streamable_http")
        if modern_fn is not None:
            mod.streamable_http_client = modern_fn  # type: ignore[attr-defined]
        if legacy_fn is not None:
            mod.streamablehttp_client = legacy_fn  # type: ignore[attr-defined]
        monkeypatch.setitem(sys.modules, "mcp.client.streamable_http", mod)
        monkeypatch.setattr(mcp_client_pkg, "streamable_http", mod, raising=False)

    if create_http_client_fn is not None:
        utils_mod = ModuleType("mcp.shared._httpx_utils")
        utils_mod.create_mcp_http_client = create_http_client_fn  # type: ignore[attr-defined]
        monkeypatch.setitem(sys.modules, "mcp.shared._httpx_utils", utils_mod)
        monkeypatch.setattr(mcp_shared_pkg, "_httpx_utils", utils_mod, raising=False)


def test_mcp_bridge_module_imports_without_legacy_streamablehttp_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _install_fake_streamable_http(
        monkeypatch,
        modern_fn=lambda url, **kwargs: None,
    )
    reloaded = importlib.reload(mcp_bridge_module)
    assert hasattr(reloaded, "MCPBridge")

    _install_fake_streamable_http(monkeypatch, missing_streamable_module=True)
    reloaded = importlib.reload(mcp_bridge_module)
    assert hasattr(reloaded, "MCPBridge")


def test_connect_streamable_http_mcp_v2_without_headers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    calls: list[tuple[str, dict[str, Any]]] = []

    @asynccontextmanager
    async def fake_streamable_http_client(url: str, **kwargs: Any):
        calls.append((url, kwargs))
        events.append("transport:enter")
        try:
            yield ("read-v2", "write-v2")
        finally:
            events.append("transport:exit")

    _install_fake_streamable_http(monkeypatch, modern_fn=fake_streamable_http_client)
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events),
    )

    async def _run() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        await bridge.connect_streamable_http("https://example.com/mcp")
        assert isinstance(bridge.session, _DummySession)
        assert bridge.session.read == "read-v2"
        assert bridge.session.write == "write-v2"
        assert bridge.session.initialized is True
        await bridge.close()

    asyncio.run(_run())
    assert calls == [("https://example.com/mcp", {})]
    assert events == [
        "transport:enter",
        "session:enter",
        "session:initialize",
        "session:exit",
        "transport:exit",
    ]


def test_connect_streamable_http_mcp_v2_with_headers_manages_http_client_lifo(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    created_headers: list[dict[str, str] | None] = []
    transport_calls: list[tuple[str, Any]] = []

    def fake_create_mcp_http_client(headers: dict[str, str] | None = None) -> _DummyHttpClient:
        created_headers.append(headers)
        return _DummyHttpClient(headers, events)

    @asynccontextmanager
    async def fake_streamable_http_client(url: str, *, http_client: Any = None):
        transport_calls.append((url, http_client))
        events.append("transport:enter")
        try:
            yield ("read-v2-hdr", "write-v2-hdr")
        finally:
            events.append("transport:exit")

    _install_fake_streamable_http(
        monkeypatch,
        modern_fn=fake_streamable_http_client,
        create_http_client_fn=fake_create_mcp_http_client,
    )
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events),
    )

    async def _run() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        await bridge.connect_streamable_http(
            "https://example.com/mcp",
            headers={"Authorization": "Bearer secret"},
        )
        assert isinstance(bridge.session, _DummySession)
        assert bridge.session.read == "read-v2-hdr"
        assert bridge.session.write == "write-v2-hdr"
        await bridge.close()

    asyncio.run(_run())
    assert created_headers == [{"Authorization": "Bearer secret"}]
    assert len(transport_calls) == 1
    assert transport_calls[0][0] == "https://example.com/mcp"
    assert isinstance(transport_calls[0][1], _DummyHttpClient)
    assert events == [
        "http_client:enter",
        "transport:enter",
        "session:enter",
        "session:initialize",
        "session:exit",
        "transport:exit",
        "http_client:exit",
    ]


def test_connect_streamable_http_supports_three_tuple_from_mcp_v1_modern(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []

    @asynccontextmanager
    async def fake_streamable_http_client(url: str, **kwargs: Any):
        events.append("transport:enter")
        try:
            yield ("read-v1", "write-v1", lambda: "sess-123")
        finally:
            events.append("transport:exit")

    _install_fake_streamable_http(monkeypatch, modern_fn=fake_streamable_http_client)
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events),
    )

    async def _run() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        await bridge.connect_streamable_http("https://example.com/mcp")
        assert isinstance(bridge.session, _DummySession)
        assert bridge.session.read == "read-v1"
        assert bridge.session.write == "write-v1"
        await bridge.close()

    asyncio.run(_run())
    assert events == [
        "transport:enter",
        "session:enter",
        "session:initialize",
        "session:exit",
        "transport:exit",
    ]


def test_connect_streamable_http_falls_back_to_legacy_streamablehttp_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    calls: list[tuple[str, dict[str, str] | None]] = []

    @asynccontextmanager
    async def fake_legacy_client(url: str, headers: dict[str, str] | None = None):
        calls.append((url, headers))
        events.append("legacy:enter")
        try:
            yield ("read-legacy", "write-legacy", lambda: None)
        finally:
            events.append("legacy:exit")

    _install_fake_streamable_http(monkeypatch, legacy_fn=fake_legacy_client)
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events),
    )

    async def _run() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        await bridge.connect_streamable_http(
            "https://example.com/mcp",
            headers={"X-API-Key": "k"},
        )
        assert isinstance(bridge.session, _DummySession)
        assert bridge.session.read == "read-legacy"
        assert bridge.session.write == "write-legacy"
        await bridge.close()

    asyncio.run(_run())
    assert calls == [("https://example.com/mcp", {"X-API-Key": "k"})]
    assert events == [
        "legacy:enter",
        "session:enter",
        "session:initialize",
        "session:exit",
        "legacy:exit",
    ]


def test_connect_streamable_http_cleans_up_on_init_failure_and_missing_module(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []

    def fake_create_mcp_http_client(headers: dict[str, str] | None = None) -> _DummyHttpClient:
        return _DummyHttpClient(headers, events)

    @asynccontextmanager
    async def fake_streamable_http_client(url: str, *, http_client: Any = None):
        events.append("transport:enter")
        try:
            yield ("r", "w")
        finally:
            events.append("transport:exit")

    _install_fake_streamable_http(
        monkeypatch,
        modern_fn=fake_streamable_http_client,
        create_http_client_fn=fake_create_mcp_http_client,
    )
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events, fail_init=True),
    )

    async def _run_fail_init() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        with pytest.raises(RuntimeError, match="handshake failed"):
            await bridge.connect_streamable_http(
                "https://example.com/mcp",
                headers={"Authorization": "Bearer bad"},
            )
        assert bridge.session is None
        assert bridge._stack is None

    asyncio.run(_run_fail_init())
    assert events == [
        "http_client:enter",
        "transport:enter",
        "session:enter",
        "session:exit",
        "transport:exit",
        "http_client:exit",
    ]

    _install_fake_streamable_http(monkeypatch, missing_streamable_module=True)

    async def _run_missing() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        with pytest.raises(RuntimeError, match="missing mcp.client.streamable_http"):
            await bridge.connect_streamable_http("https://example.com/mcp")
        assert bridge.session is None
        assert bridge._stack is None

    asyncio.run(_run_missing())


def test_connect_streamable_http_falls_back_to_httpx_when_utils_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import mcp.shared as mcp_shared_pkg

    events: list[str] = []
    seen_clients: list[Any] = []

    @asynccontextmanager
    async def fake_streamable_http_client(url: str, *, http_client: Any = None):
        seen_clients.append((url, http_client))
        events.append("transport:enter")
        try:
            yield ("r-fb", "w-fb")
        finally:
            events.append("transport:exit")

    _install_fake_streamable_http(monkeypatch, modern_fn=fake_streamable_http_client)
    monkeypatch.setitem(sys.modules, "mcp.shared._httpx_utils", None)  # type: ignore[arg-type]
    if hasattr(mcp_shared_pkg, "_httpx_utils"):
        monkeypatch.delattr(mcp_shared_pkg, "_httpx_utils")

    fake_httpx2 = ModuleType("httpx2")
    fake_httpx2.AsyncClient = lambda headers=None: _DummyHttpClient(headers, events)  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "httpx2", fake_httpx2)
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events),
    )

    async def _run() -> None:
        bridge = mcp_bridge_module.MCPBridge()
        await bridge.connect_streamable_http(
            "https://example.com/mcp",
            headers={"X-Test": "1"},
        )
        await bridge.close()

    asyncio.run(_run())
    assert len(seen_clients) == 1
    assert seen_clients[0][0] == "https://example.com/mcp"
    assert isinstance(seen_clients[0][1], _DummyHttpClient)
    assert seen_clients[0][1].headers == {"X-Test": "1"}
    assert events == [
        "http_client:enter",
        "transport:enter",
        "session:enter",
        "session:initialize",
        "session:exit",
        "transport:exit",
        "http_client:exit",
    ]


def test_connect_sse_and_stdio_work_without_streamable_http_module(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    _install_fake_streamable_http(monkeypatch, missing_streamable_module=True)

    @asynccontextmanager
    async def fake_sse_client(url: str, headers: Any = None, **kwargs: Any):
        events.append(f"sse:{url}")
        yield ("r-sse", "w-sse")

    @asynccontextmanager
    async def fake_stdio_client(params: Any):
        events.append(f"stdio:{params.command}")
        yield ("r-stdio", "w-stdio")

    monkeypatch.setattr(mcp_bridge_module, "sse_client", fake_sse_client)
    monkeypatch.setattr(mcp_bridge_module, "stdio_client", fake_stdio_client)
    monkeypatch.setattr(
        mcp_bridge_module,
        "ClientSession",
        lambda read, write: _DummySession(read, write, events=events),
    )

    async def _run() -> None:
        async with mcp_bridge_module.MCPBridge() as bridge:
            await bridge.connect_sse("https://example.com/sse")
            assert isinstance(bridge.session, _DummySession)
            assert bridge.session.read == "r-sse"
            await bridge.connect_stdio("python", ["-m", "srv"])
            assert bridge.session.read == "r-stdio"

    asyncio.run(_run())
    assert "sse:https://example.com/sse" in events
    assert "stdio:python" in events
