"""Non-interactive discovery. Never submit a prompt, change a default or accept a trust dialog."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import threading

from core.agent.executor_catalog import acp_catalog, acp_options, claude_catalog, codex_catalog, variant_catalog


def discover(kind, prefix, env):
    if kind not in ("codex", "claude", "cursor", "antigravity", "dsh") or not prefix:
        return []
    args = {
        "codex": ["app-server"],
        "claude": ["-p", "--input-format", "stream-json", "--output-format", "stream-json",
                   "--verbose", "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands"],
        "cursor": ["models"], "antigravity": ["models"], "dsh": ["acp"],
    }[kind]
    with tempfile.TemporaryDirectory(prefix="sk-models-", ignore_cleanup_errors=True) as cwd:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        command = [*prefix, *args]
        if kind in ("cursor", "antigravity"):
            result = subprocess.run(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    creationflags=flags, timeout=25)
            if result.returncode:
                return []
            return variant_catalog((result.stdout or result.stderr).decode("utf-8", "replace"), kind)
        with subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=flags) as proc:
            timer = threading.Timer(25, proc.kill)
            timer.daemon = True
            timer.start()
            try:
                return _query(kind, proc, cwd)
            finally:
                timer.cancel()
                try:
                    proc.stdin.close()
                    proc.wait(timeout=2)
                except (OSError, subprocess.TimeoutExpired):
                    proc.kill()


def _query(kind, proc, cwd):
    def send(value):
        proc.stdin.write((json.dumps(value) + "\n").encode())
        proc.stdin.flush()

    def read(idx):
        for _ in range(500):
            line = proc.stdout.readline(4 * 1024 * 1024)
            if not line:
                break
            obj = json.loads(line)
            if not isinstance(obj, dict):
                continue
            if kind == "claude" and obj.get("type") == "control_response":
                reply = obj.get("response") or {}
                if reply.get("request_id") == "inventory" and reply.get("subtype") == "success":
                    return reply.get("response") or {}
            if obj.get("id") == idx and not obj.get("method"):
                return obj.get("result") or {}
        return {}

    def rpc(idx, method, **params):
        send({"jsonrpc": "2.0", "id": idx, "method": method, "params": params})
        return read(idx)

    if kind == "claude":
        send({"type": "control_request", "request_id": "inventory",
              "request": {"subtype": "initialize", "hooks": {}}})
        return claude_catalog(read(1))
    client = {"name": "shinsekai", "version": "1"}
    if kind == "codex":
        if not rpc(1, "initialize", clientInfo=client):
            return []
        send({"method": "initialized"})
        models, cursor = [], None
        for i in range(2, 17):
            page = rpc(i, "model/list", includeHidden=False, limit=100, cursor=cursor)
            models.extend(codex_catalog(page))
            cursor = page.get("nextCursor")
            if not cursor:
                return models
        return []
    capabilities = rpc(1, "initialize", protocolVersion=1, clientCapabilities={}, clientInfo=client)
    if "close" not in (capabilities.get("agentCapabilities") or {}).get("sessionCapabilities", {}):
        return []
    reply = rpc(2, "session/new", cwd=cwd, mcpServers=[])
    if not reply.get("sessionId"):
        return []
    try:
        options = acp_catalog(reply)
        model, _ = acp_options(reply, "model")
        # The thought_level selector may change with each provider. Only query
        # this disposable session. Never send it a prompt or change CLI settings.
        for index, row in enumerate(options, 4):
            if row["default"]:
                continue
            row["efforts"] = {}
            if index >= 24 or not model.get("id"):
                continue
            selected = rpc(index, "session/set_config_option", sessionId=reply["sessionId"],
                           configId=model["id"], value=row["id"])
            current, _ = acp_options(selected, "model")
            if current.get("currentValue") == row["id"]:
                row["efforts"] = acp_options(selected, "thought_level")[1]
        return options
    finally:
        rpc(3, "session/close", sessionId=reply["sessionId"])


def tool_environment():
    return {k: v for k, v in os.environ.items() if not k.startswith("SHINSEKAI_") and k != "CLAUDECODE"} | {
        "DISABLE_AUTOUPDATER": "1", "NO_COLOR": "1", "NO_OPEN_BROWSER": "1",
    }
