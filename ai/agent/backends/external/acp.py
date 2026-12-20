"""The Agent Client Protocol shared by Antigravity, Cursor and DSH.

Each of these programs serves ACP (JSON-RPC 2.0 over stdio) and loads the user's
own settings, MCP servers, skills and rules. ``AcpAdapter`` starts the program,
opens or continues its conversation, sends the task and turns the answer into a
completion; ``acp_tools`` puts its steps through the host gate. A program's own
module says what differs: its command line, how it signs in, where the task
policy goes and how its steps are named.
"""

from __future__ import annotations

import asyncio
import re
import sys

from ai.agent.backends.external.acp_tools import AcpTools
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


class AcpAdapter:
    name = ""
    """The program's name in messages to the user."""
    arguments: tuple[str, ...] = ("acp",)
    client_capabilities: dict = {"fs": {"readTextFile": True, "writeTextFile": True}, "terminal": False}
    tools_type: type[AcpTools] = AcpTools

    def __init__(self) -> None:
        self.process: AgentProcess | None = None
        self.channel: JsonRpcChannel | None = None
        self.session_id: str | None = None
        self.tools: AcpTools | None = None
        self.closed = False

    # ----- what a program may do its own way -------------------------------------------

    def command_for(self, session: ExternalSession) -> list[str]:
        """The ACP server's command line; a ``.py`` program (a test double) runs on this Python."""
        executable = str(session.executable)
        if executable.lower().endswith(".py"):
            return [sys.executable, executable, *self.arguments]
        return [executable, *self.arguments]

    async def environment(self, session: ExternalSession) -> dict[str, str]:
        return child_environment()

    async def sign_in(self, channel: JsonRpcChannel, reply: dict) -> None:
        """Use the sign-in the program already has, when it wants to be told to."""

    def open_params(self, session: ExternalSession) -> dict:
        return {"cwd": str(session.workspace), "mcpServers": []}

    async def resume(self, channel: JsonRpcChannel, saved: str, params: dict) -> object:
        return await channel.request("session/resume", {"sessionId": saved, **params}, timeout=OPEN_TIMEOUT)

    async def opened(self, channel: JsonRpcChannel, session_id: str, reply: dict) -> None:
        """Set the conversation up before the task is sent."""

    def prompt(self, session: ExternalSession, text: str) -> str:
        """The message that carries the task; the policy goes first."""
        return f"<shinsekai-policy>\n{session.policy}\n</shinsekai-policy>\n\n{text}"

    def make_tools(self, channel, gate, events, session: ExternalSession, session_id: str) -> AcpTools:
        return self.tools_type(channel, gate, events, session.workspace, session_id, self.name)

    # ----- startup -----------------------------------------------------------------

    def auth_failed(self, exc: RpcError) -> bool:
        return exc.code == AUTH_REQUIRED_CODE or bool(_AUTH_WORDS.search(exc.message or ""))

    def needs_sign_in(self) -> AgentRequestError:
        return fault("AUTH_REQUIRED", f"{self.name} needs you to sign in on this computer")

    async def _start(self, session: ExternalSession) -> JsonRpcChannel:
        environment = await self.environment(session)
        self.process = AgentProcess(self.command_for(session), cwd=session.workspace, env=environment)
        await self.process.start()
        channel = self.channel = JsonRpcChannel(self.process)
        channel.start()
        try:
            reply = await channel.request(
                "initialize",
                {
                    "protocolVersion": PROTOCOL_VERSION,
                    "clientCapabilities": self.client_capabilities,
                    "clientInfo": {"name": "shinsekai", "version": "1"},
                },
                timeout=START_TIMEOUT,
            )
        except RpcError as exc:
            raise fault("BACKEND_UNAVAILABLE", f"{self.name} refused to start") from exc
        if not isinstance(reply, dict) or reply.get("protocolVersion") != PROTOCOL_VERSION:
            raise fault("PROTOCOL_MISMATCH", f"{self.name} speaks a different protocol version")
        try:
            await self.sign_in(channel, reply)
        except RpcError as exc:
            raise self.needs_sign_in() from exc
        return channel

    async def _open(self, channel: JsonRpcChannel, session: ExternalSession) -> str:
        """Continue the saved conversation, or start a new one."""
        params = self.open_params(session)
        saved = session.state.get("sessionId")
        reply = None
        if isinstance(saved, str) and saved:
            try:
                reply = await self.resume(channel, saved, params)
            except RpcError as exc:
                if self.auth_failed(exc):
                    raise self.needs_sign_in() from exc
                raise fault("SESSION_RESUME_UNAVAILABLE", f"{self.name} could not resume") from exc
            if not isinstance(reply, dict) or reply.get("sessionId", saved) != saved:
                raise fault("SESSION_RESUME_UNAVAILABLE", f"{self.name} changed conversations")
            reply.setdefault("sessionId", saved)
        elif session.has_run:
            raise fault("SESSION_RESUME_UNAVAILABLE", "Missing conversation identifier")
        else:
            try:
                reply = await channel.request("session/new", params, timeout=OPEN_TIMEOUT)
            except RpcError as exc:
                if self.auth_failed(exc):
                    raise self.needs_sign_in() from exc
                raise fault("BACKEND_UNAVAILABLE", f"{self.name} could not start a conversation") from exc
        session_id = reply.get("sessionId") if isinstance(reply, dict) else None
        if not isinstance(session_id, str) or not session_id:
            raise fault("PROTOCOL_MISMATCH", f"{self.name} did not name its conversation")
        self.session_id = session_id
        if session.state.get("sessionId") != session_id:
            session.state["sessionId"] = session_id
            session.save()
        if session.config.executor_model and session.kind != "cursor":
            await apply_acp(channel, session_id, reply, session.config)
        else:
            await self.opened(channel, session_id, reply)
        return session_id

    # ----- one task ------------------------------------------------------------------

    async def run(self, session: ExternalSession, task, host, events, gate):
        text = self.prompt(session, task_prompt(task))
        try:
            channel = await self._start(session)
            session_id = await self._open(channel, session)
        except asyncio.TimeoutError as exc:
            raise fault("BACKEND_UNAVAILABLE", f"{self.name} did not answer") from exc
        except AgentRequestError as exc:
            if exc.error.code == "WORKER_LOST":
                raise fault("BACKEND_UNAVAILABLE", f"{self.name} stopped while starting") from exc
            raise
        yield events.runtime("startup", "starting", "succeeded")
        tools = self.tools = self.make_tools(channel, gate, events, session, session_id)
        session.marker["hasRun"] = True
        session.save()
        replies: list = []
        async for event in self._prompt(channel, session_id, text, tools, events, replies):
            yield event
        if not replies:
            return  # The failure is already reported.
        await tools.settle_all()
        reply = replies[0] if isinstance(replies[0], dict) else {}
        usage = reply.get("usage")
        if isinstance(usage, dict) and ("inputTokens" in usage or "outputTokens" in usage):
            yield events.set_usage(usage.get("inputTokens") or 0, usage.get("outputTokens") or 0)
        for event in events.finish():
            yield event
        yield events.event("task.completed", self.completion(events, str(reply.get("stopReason") or "")))

    def completion(self, events, stop: str):
        if stop == "end_turn":
            return events.completion("succeeded", stop_reason=stop)
        if stop == "cancelled":
            return events.completion("cancelled", stop_reason=stop)
        code, message = {
            "max_tokens": ("LIMIT_EXCEEDED", f"{self.name} reached its output limit"),
            "max_turn_requests": ("LIMIT_EXCEEDED", f"{self.name} reached its step limit"),
            "refusal": ("BACKEND_UNAVAILABLE", f"{self.name} declined the task"),
        }.get(stop, ("BACKEND_UNAVAILABLE", f"{self.name} stopped without finishing"))
        return events.completion("failed", error=fault(code, message).error, stop_reason=stop)

    async def _prompt(
        self, channel: JsonRpcChannel, session_id: str, text: str, tools: AcpTools, events, replies: list
    ):
        """Send the task and pass on what happens; the reply goes to ``replies`` unless it failed."""
        prompt = asyncio.ensure_future(
            channel.request("session/prompt", {"sessionId": session_id, "prompt": [{"type": "text", "text": text}]})
        )
        try:
            async for event in self._pump(channel, prompt, tools):
                yield event
            try:
                replies.append(await prompt)
            except RpcError as exc:
                if self.auth_failed(exc):
                    raise self.needs_sign_in() from exc
                if exc.quota_refused():
                    error = quota_fault(f"{self.name} reported a billing or quota limit").error
                else:
                    message = events.redacted(str(exc.message or ""))[:300]
                    error = fault("BACKEND_UNAVAILABLE", f"{self.name} stopped with an error: {message}").error
                await tools.settle_all()
                for event in events.finish():
                    yield event
                yield events.event("task.completed", events.completion("failed", error=error))
            except AgentRequestError as exc:
                if exc.error.code == "WORKER_LOST":
                    raise fault("WORKER_LOST", f"{self.name} stopped before finishing the task") from exc
                raise
        finally:
            if not prompt.done():
                prompt.cancel()
            await asyncio.gather(prompt, return_exceptions=True)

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


__all__ = ["AcpAdapter", "OPEN_TIMEOUT", "START_TIMEOUT"]
