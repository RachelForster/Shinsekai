"""Antigravity (``agy``) as a task executor, through its Agent Client Protocol server.

``agy acp`` speaks JSON-RPC 2.0 over stdio and loads the user's own settings, MCP
servers, skills and rules. The session is kept in ``default`` mode, so Antigravity
asks before edits and commands; each ask goes through the host gate, which applies
the user's permission level (``antigravity_tools``). The task policy is appended
to Antigravity's own system prompt with ``_meta.antigravity.systemPrompt.append``,
and a follow-up task resumes the saved ACP session.
"""

from __future__ import annotations

import asyncio
import re
import sys

from ai.agent.backends.external.antigravity_tools import AcpTools, reset_mode
from ai.agent.backends.external.process import AgentProcess, child_environment
from ai.agent.backends.external.rpc import JsonRpcChannel, RpcError
from ai.agent.backends.external.session import ExternalSession, task_prompt
from ai.agent.backends.external.model_options import apply_acp
from core.agent.executor_quota import quota_fault
from core.agent.ipc import fault
from sdk.agent import AgentRequestError

PROTOCOL_VERSION = 1
START_TIMEOUT = 60.0
OPEN_TIMEOUT = 120.0
DRAIN_S = 0.05
"""Updates come before the prompt's reply; this is how long queued ones may still take."""
AUTH_REQUIRED_CODE = -32000
_AUTH_WORDS = re.compile(r"(?i)authenticat|sign[ -]?in|\blog ?in\b|credential")
_STOP_FAULTS = {
    "max_tokens": ("LIMIT_EXCEEDED", "Antigravity reached its output limit"),
    "max_turn_requests": ("LIMIT_EXCEEDED", "Antigravity reached its step limit"),
    "refusal": ("BACKEND_UNAVAILABLE", "Antigravity declined the task"),
}
_CLIENT = {
    "fs": {"readTextFile": True, "writeTextFile": True},
    "terminal": False,
    "elicitation": {"form": {}},
}
"""``elicitation.form`` lets Antigravity ask questions as forms instead of in its answer."""


def _auth_failed(exc: RpcError) -> bool:
    return exc.code == AUTH_REQUIRED_CODE or bool(_AUTH_WORDS.search(exc.message or ""))


def _sign_in() -> AgentRequestError:
    return fault("AUTH_REQUIRED", "Antigravity needs you to sign in on this computer")


class AntigravityAdapter:
    def __init__(self) -> None:
        self.process: AgentProcess | None = None
        self.channel: JsonRpcChannel | None = None
        self.session_id: str | None = None
        self.closed = False

    def command_for(self, session: ExternalSession) -> list[str]:
        """The ACP server's command line; a ``.py`` program (a test double) runs on this Python."""
        executable = str(session.executable)
        if executable.lower().endswith(".py"):
            return [sys.executable, executable, "acp"]
        return [executable, "acp"]

    # ----- startup -----------------------------------------------------------------

    async def _start(self, session: ExternalSession) -> JsonRpcChannel:
        self.process = AgentProcess(self.command_for(session), cwd=session.workspace, env=child_environment())
        await self.process.start()
        channel = self.channel = JsonRpcChannel(self.process)
        channel.start()
        try:
            reply = await channel.request(
                "initialize",
                {
                    "protocolVersion": PROTOCOL_VERSION,
                    "clientCapabilities": _CLIENT,
                    "clientInfo": {"name": "shinsekai", "version": "1"},
                },
                timeout=START_TIMEOUT,
            )
        except RpcError as exc:
            raise fault("BACKEND_UNAVAILABLE", "Antigravity refused to start") from exc
        if not isinstance(reply, dict) or reply.get("protocolVersion") != PROTOCOL_VERSION:
            raise fault("PROTOCOL_MISMATCH", "Antigravity speaks a different protocol version")
        return channel

    async def _open(self, channel: JsonRpcChannel, session: ExternalSession) -> str:
        """Never replace an established conversation without the user knowing."""
        params = {
            "cwd": str(session.workspace),
            "mcpServers": [],
            "_meta": {"antigravity": {"systemPrompt": {"append": session.policy}}},
        }
        saved = session.state.get("sessionId")
        if isinstance(saved, str) and saved:
            try:
                reply = await channel.request("session/resume", {"sessionId": saved, **params}, timeout=OPEN_TIMEOUT)
            except RpcError as exc:
                if _auth_failed(exc):
                    raise _sign_in() from exc
                raise fault("SESSION_RESUME_UNAVAILABLE", "Antigravity could not resume the conversation") from exc
            if not isinstance(reply, dict) or reply.get("sessionId", saved) != saved:
                raise fault("SESSION_RESUME_UNAVAILABLE", "Antigravity did not confirm the saved conversation")
            reply.setdefault("sessionId", saved)
        elif session.has_run:
            raise fault("SESSION_RESUME_UNAVAILABLE", "Antigravity has no saved conversation id")
        else:
            try:
                reply = await channel.request("session/new", params, timeout=OPEN_TIMEOUT)
            except RpcError as exc:
                if _auth_failed(exc):
                    raise _sign_in() from exc
                raise fault("BACKEND_UNAVAILABLE", "Antigravity could not start a conversation") from exc
        session_id = reply.get("sessionId") if isinstance(reply, dict) else None
        if not isinstance(session_id, str) or not session_id:
            raise fault("PROTOCOL_MISMATCH", "Antigravity did not name its conversation")
        self.session_id = session_id
        if session.state.get("sessionId") != session_id:
            session.state["sessionId"] = session_id
            session.save()
        modes = reply.get("modes") if isinstance(reply.get("modes"), dict) else {}
        if modes.get("currentModeId", "default") != "default":
            await reset_mode(channel, session_id)
        await apply_acp(channel, session_id, reply, session.config)
        return session_id

    # ----- one task ------------------------------------------------------------------

    async def run(self, session: ExternalSession, task, host, events, gate):
        text = task_prompt(task)
        try:
            channel = await self._start(session)
            session_id = await self._open(channel, session)
        except asyncio.TimeoutError as exc:
            raise fault("BACKEND_UNAVAILABLE", "Antigravity did not answer") from exc
        except AgentRequestError as exc:
            if exc.error.code == "WORKER_LOST":
                raise fault("BACKEND_UNAVAILABLE", "Antigravity stopped while starting") from exc
            raise
        yield events.runtime("startup", "starting", "succeeded")
        tools = AcpTools(channel, gate, events, session.workspace, session_id)
        session.marker["hasRun"] = True
        session.save()
        prompt = asyncio.ensure_future(
            channel.request("session/prompt", {"sessionId": session_id, "prompt": [{"type": "text", "text": text}]})
        )
        try:
            async for event in self._pump(channel, prompt, tools):
                yield event
            try:
                reply = await prompt
            except RpcError as exc:
                if _auth_failed(exc):
                    raise _sign_in() from exc
                if exc.quota_refused():
                    error = quota_fault("Antigravity reported a billing or quota limit").error
                else:
                    message = events.redacted(str(exc.message or ""))[:300]
                    error = fault("BACKEND_UNAVAILABLE", f"Antigravity stopped with an error: {message}").error
                await tools.settle_all()
                for event in events.finish():
                    yield event
                yield events.event("task.completed", events.completion("failed", error=error))
                return
            except AgentRequestError as exc:
                if exc.error.code == "WORKER_LOST":
                    raise fault("WORKER_LOST", "Antigravity stopped before finishing the task") from exc
                raise
        finally:
            if not prompt.done():
                prompt.cancel()
            await asyncio.gather(prompt, return_exceptions=True)
        await tools.settle_all()
        reply = reply if isinstance(reply, dict) else {}
        usage = reply.get("usage")
        if isinstance(usage, dict) and ("inputTokens" in usage or "outputTokens" in usage):
            yield events.set_usage(usage.get("inputTokens") or 0, usage.get("outputTokens") or 0)
        for event in events.finish():
            yield event
        stop = str(reply.get("stopReason") or "")
        if stop == "end_turn":
            completion = events.completion("succeeded", stop_reason=stop)
        elif stop == "cancelled":
            completion = events.completion("cancelled", stop_reason=stop)
        else:
            code, message = _STOP_FAULTS.get(stop, ("BACKEND_UNAVAILABLE", "Antigravity stopped without finishing"))
            completion = events.completion("failed", error=fault(code, message).error, stop_reason=stop)
        yield events.event("task.completed", completion)

    async def _pump(self, channel: JsonRpcChannel, prompt: asyncio.Future, tools: AcpTools):
        """Answer the agent and pass on its updates until the prompt is answered."""
        reader: asyncio.Future | None = None
        try:
            while True:
                if reader is None:
                    reader = asyncio.ensure_future(channel.next())
                if prompt.done():
                    # Updates arrive before the reply; take those already queued.
                    done, _ = await asyncio.wait({reader}, timeout=DRAIN_S)
                    if not done:
                        return
                else:
                    await asyncio.wait({prompt, reader}, return_when=asyncio.FIRST_COMPLETED)
                    if not reader.done():
                        continue
                message, reader = reader.result(), None
                if message is None:
                    return  # The agent's output ended; the prompt's future says how.
                async for event in tools.handle(message):
                    yield event
        finally:
            if reader is not None and not reader.done():
                reader.cancel()
                await asyncio.gather(reader, return_exceptions=True)

    # ----- stopping ------------------------------------------------------------------

    async def cancel(self) -> None:
        channel, session_id = self.channel, self.session_id
        if channel is not None and session_id and not channel.ended:
            try:
                await asyncio.wait_for(channel.notify("session/cancel", {"sessionId": session_id}), 2)
            except (AgentRequestError, asyncio.TimeoutError):
                pass
        if self.process is not None:
            await self.process.stop()

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        channel, session_id = self.channel, self.session_id
        if channel is not None and session_id and not channel.ended:
            try:
                # Ends the session's background work; the conversation stays resumable.
                await channel.request("session/close", {"sessionId": session_id}, timeout=5)
            except (RpcError, AgentRequestError, asyncio.TimeoutError):
                pass
        if self.process is not None:
            await self.process.stop()
        if channel is not None:
            await channel.close()


__all__ = ["AntigravityAdapter"]
