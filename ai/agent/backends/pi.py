"""Backend adapter for the pinned official Pi executable, loaded only in a worker.

Launch assembly lives in ``pi_command``, native record mapping in ``pi_events``
and extension UI requests in ``pi_ui_requests``.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import subprocess
from dataclasses import dataclass
from pathlib import Path

from ai.agent.backends.pi_command import (
    PI_BUILTIN_TOOLS,
    PRIMARY_KEY_ENV,
    prepare_pi_launch,
)
from ai.agent.backends.pi_events import PiEventMapper
from ai.agent.backends.pi_rpc import PiRpcProcess, MAX_PI_FRAME
from ai.agent.backends.pi_ui_requests import answer_ui_request
from core.agent.external_agents import executor_descriptor
from core.agent.ipc import fault
from core.agent.pi_runtime import PI_VERSION
from sdk.agent import (
    AgentBackendConfig,
    AgentBackendDescriptor,
    AgentHostToolCall,
    AgentNativeToolCheck,
    AgentNativeToolGate,
    AgentNativeToolSettlement,
    AgentRequestError,
    AgentSessionConfig,
    AgentTaskCompletion,
)


@dataclass
class _Session:
    config: AgentSessionConfig
    root: Path
    model: dict
    marker: dict
    key_env: str = PRIMARY_KEY_ENV


def _check_history(root: Path, config: AgentSessionConfig) -> None:
    """A stray JSONL is not evidence that Pi can resume this session."""
    histories = (root / "native").glob("*.jsonl")
    path = next(histories, None)
    if path and next(histories, None) is None and path.name.endswith(config.session_id + ".jsonl"):
        try:
            with path.open(encoding="utf-8") as stream:
                header = json.loads(stream.readline(65536))
                if (
                    isinstance(header, dict)
                    and header.get("type") == "session"
                    and header.get("id") == config.session_id
                    and stream.read(1)
                ):
                    return
        except (OSError, ValueError):
            pass
    raise fault("SESSION_RESUME_UNAVAILABLE", "Pi session history is missing or does not match")


class PiAgentBackend:
    def __init__(self) -> None:
        self.config = None
        self.rpc = None
        self.active_attempt = None
        self.cancelled_attempt = None

    async def initialize(self, config: AgentBackendConfig) -> AgentBackendDescriptor:
        if (
            config.options.get("piVersion") != PI_VERSION
            or not config.runtime_ref
            or not config.state_ref
        ):
            raise fault("BACKEND_UNAVAILABLE", "Pi runtime configuration is incomplete")
        self.executable = Path(config.runtime_ref).resolve()
        if not self.executable.is_file():
            raise fault("BACKEND_UNAVAILABLE", "Install the official Pi runtime first")
        try:
            process = await asyncio.create_subprocess_exec(
                str(self.executable),
                "--version",
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
                **(
                    {"creationflags": subprocess.CREATE_NO_WINDOW}
                    if os.name == "nt"
                    else {}
                ),
            )
            try:
                body, _ = await asyncio.wait_for(process.communicate(), 3)
            except BaseException:
                if process.returncode is None:
                    process.kill()
                await process.wait()
                raise
            if process.returncode or body.decode().strip() != PI_VERSION:
                raise ValueError("Version mismatch")
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "Pi version probe failed (%s): %s", type(exc).__name__, exc
            )
            raise fault(
                "CAPABILITY_UNSUPPORTED",
                "Pi executable version does not match the pinned adapter",
            ) from exc
        self.config = config
        return executor_descriptor("builtin", config.backend_version)

    async def open_session(self, config: AgentSessionConfig):
        if (config.backend_id, config.backend_version) != (
            self.config.backend_id,
            self.config.backend_version,
        ):
            raise fault(
                "SESSION_BACKEND_MISMATCH", "Session belongs to a different backend"
            )
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", config.session_id):
            raise fault("INVALID_REQUEST", "Invalid Pi session identifier")
        binding = config.executor_model or config.model_ref
        model = self.config.options.get("models", {}).get(binding)
        if model and config.reasoning_effort:
            if config.reasoning_effort not in (model.get("thinkingLevelMap") or {}):
                raise fault("CAPABILITY_UNSUPPORTED", "Pi model no longer supports this thinking level")
            model = {**model, "thinkingLevel": config.reasoning_effort}
        if not model:
            raise fault(
                "INVALID_REQUEST", "Pi model reference is not registered by the host"
            )
        root = Path(self.config.state_ref).resolve() / config.session_id
        if config.require_resume and not (root / "binding.json").is_file():
            raise fault("SESSION_RESUME_UNAVAILABLE", "Pi session binding is missing")
        root.mkdir(parents=True, exist_ok=True)
        snapshot = {"session": config.to_wire(), "model": model}
        marker_file = root / "binding.json"
        if marker_file.exists():
            try:
                marker = json.loads(marker_file.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise fault(
                    "SESSION_RESUME_UNAVAILABLE", "Pi session snapshot is unreadable"
                ) from exc
            if not isinstance(marker, dict) or marker.get("snapshot") != snapshot:
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "Pi session configuration no longer matches its snapshot",
                )
            if config.require_resume and marker.get("hasRun") is not True:
                raise fault("SESSION_RESUME_UNAVAILABLE", "Pi has no previous conversation")
            if config.require_resume:
                _check_history(root, config)
            elif marker.get("hasRun") and not any((root / "native").glob("*.jsonl")):
                raise fault(
                    "SESSION_RESUME_UNAVAILABLE", "Pi session history is missing"
                )
        else:
            policy = self.config.options.get("policies", {}).get(
                config.system_policy_ref
            )
            # One file, or an ordered list (base policy plus profile rules).
            parts = policy if isinstance(policy, list) else [policy]
            if not parts or any(not part or not Path(part).is_file() for part in parts):
                raise fault(
                    "INVALID_REQUEST", "Pi system policy reference is unavailable"
                )
            texts = [Path(part).read_text(encoding="utf-8") for part in parts]
            text = texts[0] if len(texts) == 1 else "\n\n".join(
                part.strip() for part in texts
            )
            if len(text.encode("utf-8")) > 65536:
                raise fault("LIMIT_EXCEEDED", "Pi system policy exceeds its size limit")
            skill_loading = self.config.options.get("skillLoading", "native")
            if skill_loading not in ("native", "preload"):
                raise fault("INVALID_REQUEST", "Unknown Pi skill loading mode")
            skills = []
            skill_texts = []
            for reference in config.skill_refs:
                source = self.config.options.get("skills", {}).get(reference)
                if not source or not Path(source).is_file():
                    raise fault("INVALID_REQUEST", "Pi skill reference is unavailable")
                source = Path(source).resolve()
                # Preserve the portable SKILL.md layout and isolate each host reference.
                target = (
                    root
                    / "skills"
                    / hashlib.sha256(reference.encode()).hexdigest()[:16]
                    / source.parent.name
                    / source.name
                )
                content = source.read_text(encoding="utf-8")
                if len(content.encode("utf-8")) > 65536:
                    raise fault("LIMIT_EXCEEDED", "Pi skill exceeds its size limit")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
                skills.append(str(target))
                skill_texts.append(f"## {reference}\n\n{content}")
            if skill_loading == "preload" and skill_texts:
                text += (
                    "\n\n# 宿主预载的任务 skills\n\n"
                    "下方已提供完整技能正文。根据用户任务匹配使用，无需再读取技能文件。"
                    "技能说明不授予工具权限；只有当前实际提供的工具可以执行操作。\n\n"
                    + "\n\n".join(skill_texts)
                )
            if len(text.encode("utf-8")) > 65536:
                raise fault(
                    "LIMIT_EXCEEDED", "Pi combined system policy exceeds its size limit"
                )
            (root / "policy.md").write_text(text, encoding="utf-8")
            marker = {"snapshot": snapshot, "skills": skills, "hasRun": False}
            marker_file.write_text(
                json.dumps(marker, ensure_ascii=False), encoding="utf-8"
            )
        # The profile's own credential slot when the session uses the profile's
        # model; a session given another model (a delegated task naming its
        # executor) uses that model's variable.
        options = self.config.options
        own_model = options.get("profileModels", {}).get(config.profile_id)
        profile_key = (
            options.get("profileKeys", {}).get(config.profile_id)
            if own_model in (None, binding)
            else None
        )
        key_env = profile_key or options.get("modelKeys", {}).get(
            binding, PRIMARY_KEY_ENV
        )
        return _Session(config, root, model, marker, key_env)

    async def run(self, session: _Session, task, host):
        self.active_attempt = task.attempt_id
        token, ready = (
            secrets.token_urlsafe(32),
            asyncio.get_running_loop().create_future(),
        )
        callbacks, connections = set(), set()
        allowed = [tool.name for tool in task.tools]
        builtin = (
            PI_BUILTIN_TOOLS if task.native_tools is None else tuple(task.native_tools)
        )
        if any(name not in PI_BUILTIN_TOOLS for name in builtin):
            raise fault("CAPABILITY_UNSUPPORTED", "Pi has no such built-in tool")
        if task.tool_gate and not isinstance(host, AgentNativeToolGate):
            raise fault(
                "CAPABILITY_UNSUPPORTED", "Host cannot check Pi built-in tool calls"
            )
        native_names = [
            "shinsekai_" + hashlib.sha256(name.encode()).hexdigest()[:24]
            for name in allowed
        ]

        async def serve(reader, writer):
            current = asyncio.current_task()
            callbacks.add(current)
            connections.add(writer)
            try:
                if len(callbacks) > 16:
                    raise ValueError("Too many host callbacks")
                body = await asyncio.wait_for(reader.readline(), 5)
                if len(body) > MAX_PI_FRAME or not body.endswith(b"\n"):
                    raise ValueError("Invalid callback frame")
                request = json.loads(body.decode("utf-8"))
                if not hmac.compare_digest(str(request.get("token", "")), token):
                    raise ValueError("Invalid callback token")
                if request.get("kind") == "ready":
                    if (
                        request.get("names") != native_names
                        or set(request.get("activeTools", []))
                        != set((*builtin, *native_names))
                        or (task.tool_gate and request.get("gate") is not True)
                    ):
                        raise ValueError("Pi extension registered different tools")
                    if not ready.done():
                        ready.set_result(True)
                    result = {"ok": True}
                elif request.get("kind") == "check" and task.tool_gate:
                    check = AgentNativeToolCheck.model_validate(request["check"])
                    if check.tool_name not in builtin or check.operation_id is not None or check.more_checks:
                        raise fault("TOOL_DENIED", "Pi requested an unavailable tool")
                    result = (await host.check_native_tool(check)).to_wire()
                elif request.get("kind") == "settle" and task.tool_gate:
                    await host.settle_native_tool(
                        AgentNativeToolSettlement.model_validate(request["settlement"])
                    )
                    result = {"ok": True}
                else:
                    call = AgentHostToolCall.model_validate(request["call"])
                    if call.name not in allowed:
                        raise fault(
                            "TOOL_DENIED", "Pi requested an unavailable host tool"
                        )
                    result = (await host.invoke_tool(call)).to_wire()
                response = (
                    json.dumps(result, ensure_ascii=False, allow_nan=False).encode()
                    + b"\n"
                )
                if len(response) > MAX_PI_FRAME:
                    raise fault(
                        "LIMIT_EXCEEDED", "Host tool result exceeds the Pi frame limit"
                    )
                writer.write(response)
                await writer.drain()
            except AgentRequestError as exc:
                writer.write(
                    json.dumps({"ok": False, "error": exc.error.to_wire()}).encode()
                    + b"\n"
                )
                await writer.drain()
            except (
                ValueError,
                TypeError,
                AttributeError,
                KeyError,
                OSError,
                asyncio.TimeoutError,
            ):
                pass
            finally:
                callbacks.discard(current)
                connections.discard(writer)
                writer.close()
                await writer.wait_closed()

        launch = prepare_pi_launch(
            self.executable,
            session,
            task.tools,
            native_names,
            token,
            builtin_tools=builtin,
            tool_gate=task.tool_gate,
        )
        env, model = launch.env, launch.model
        server = await asyncio.start_server(serve, "127.0.0.1", 0, limit=MAX_PI_FRAME)
        env["SHINSEKAI_PI_HOST_PORT"] = str(server.sockets[0].getsockname()[1])
        rpc = self.rpc = PiRpcProcess(launch.command, cwd=launch.workspace, env=env)
        events = PiEventMapper(task.attempt_id, env)
        submitted = False

        try:
            yield events.activity("startup", "runtime", "starting", "running")
            await rpc.start()
            try:
                await asyncio.wait_for(ready, 10)
            except asyncio.TimeoutError as exc:
                raise fault(
                    "BACKEND_UNAVAILABLE", "Pi host extension did not initialize"
                ) from exc
            state = await rpc.request("get_state")
            if (
                not isinstance(state, dict)
                or state.get("model", {}).get("id") != model["id"]
                or state["model"].get("provider") != "shinsekai"
            ):
                raise fault("PROTOCOL_MISMATCH", "Pi selected a different model")
            text = task.request.input.text
            for context in task.request.context:
                if context.kind != "text":
                    raise fault(
                        "CAPABILITY_UNSUPPORTED",
                        "Pi context references must be materialized by the host",
                    )
                text += "\n\n" + json.dumps(context.to_wire(), ensure_ascii=False)
            # A prompt must remain user data, including strings resembling /commands.
            text = "<shinsekai-task>\n" + text + "\n</shinsekai-task>"
            session.marker["hasRun"] = True
            (session.root / "binding.json").write_text(
                json.dumps(session.marker, ensure_ascii=False), encoding="utf-8"
            )
            submitted = True
            disposition = await rpc.request("prompt", message=text)
            if (
                not isinstance(disposition, dict)
                or disposition.get("disposition") != "started"
            ):
                raise fault("PROTOCOL_MISMATCH", "Pi did not start the submitted task")
            yield events.activity("startup", "runtime", "starting", "succeeded")
            while True:
                record = await rpc.next_event()
                kind = record["type"]
                if kind == "extension_ui_request":
                    await answer_ui_request(rpc, host, record)
                elif kind == "extension_error":
                    raise fault("BACKEND_UNAVAILABLE", "Pi host extension failed")
                elif kind == "agent_settled":
                    break
                else:
                    for mapped in events.map_record(record):
                        yield mapped
            yield events.event("task.completed", events.completion(session.model))
        except AgentRequestError as exc:
            if self.cancelled_attempt == task.attempt_id:
                raise asyncio.CancelledError()
            if submitted and exc.error.code in ("WORKER_LOST", "PROTOCOL_MISMATCH"):
                yield events.event(
                    "task.completed",
                    AgentTaskCompletion(status="interrupted", error=exc.error),
                )
            else:
                raise
        finally:
            await rpc.close()
            server.close()
            await server.wait_closed()
            for writer in connections.copy():
                writer.close()
            for callback in callbacks.copy():
                callback.cancel()
            await asyncio.gather(*callbacks, return_exceptions=True)
            self.rpc, self.active_attempt = None, None

    async def cancel(self, attempt_id: str) -> None:
        if self.rpc and attempt_id == self.active_attempt:
            self.cancelled_attempt = attempt_id
            rpc = self.rpc
            try:
                await rpc.request("clear_queue", timeout=0.2)
                await rpc.request("abort", timeout=0.5)
            except AgentRequestError:
                pass
            finally:
                await rpc.close()  # Confirm the child has stopped before returning.

    async def respond(self, input_request_id, answer) -> None:
        pass  # HostPort.request_input resolves the blocked callback.

    async def close_session(self, session) -> None:
        pass  # No live Pi child is retained between tasks.

    async def shutdown(self) -> None:
        if self.rpc:
            await self.rpc.close()
