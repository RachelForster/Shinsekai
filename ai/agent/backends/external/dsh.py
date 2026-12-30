"""DeepSeek's DSH as a task executor, through its ``acp`` profile.

DSH asks the client only about steps its own policy stops, so the task runs with an
overlay (``assets/agent/dsh``) that turns every tool call into a question. The
question carries just the call's id; what the step does was said by the
``tool_call`` update before it, under DSH's own tool names.
"""

from __future__ import annotations

import os
from pathlib import Path

from ai.agent.backends.external.acp import AcpAdapter
from ai.agent.backends.external.acp_calls import command_in, short_line
from ai.agent.backends.external.acp_tools import AcpTools
from ai.agent.backends.external.rpc import RpcError
from core.paths import resource_path

OVERLAY = "assets/agent/dsh/overlay.yml"
ACCOUNT_PROVIDER = "deepseek-account"
KEY_PROVIDER = "deepseek-official"
KEY_VARIABLE = "DEEPSEEK_API_KEY"
SHELLS = {"pwsh": "powershell", "bash": "bash"}
BOOKKEEPING = (
    "todo_write", "skill", "job_output", "job_list", "job_kill", "get_goal", "create_goal", "update_goal",
)
"""Steps that only touch DSH's own lists and jobs."""
UNREADABLE = ("apply_patch", "str_replace_editor")
"""File tools whose effect the gate cannot be told; the overlay leaves them out."""
TARGET_FIELDS = ("url", "query", "description", "file_path", "path", "command", "pattern", "prompt", "name")


class DshTools(AcpTools):
    @staticmethod
    def _step(call: dict) -> tuple[str, dict]:
        raw = call.get("rawInput")
        return str(call.get("title") or ""), raw if isinstance(raw, dict) else {}

    def planned(self, call: dict) -> list[tuple[str, dict]] | None:
        name, raw = self._step(call)
        path = raw.get("file_path")
        if name in SHELLS:
            command, shell = raw.get("command"), SHELLS[name]
            if not isinstance(command, str) or not command.strip():
                return []
            return [(shell, {"command": command_in(raw, command, self.workspace, shell)})]
        if name in ("read", "read_image", "write", "edit"):
            if not isinstance(path, str) or not path:
                return []
            if name == "write":
                return [("write", {"path": path, "content": raw.get("content")})]
            if name == "edit":
                change = {"oldText": raw.get("old_string"), "newText": raw.get("new_string")}
                return [("edit", {"path": path, "edits": [change]})]
            return [("ls" if os.path.isdir(self.workspace / path) else "read", {"path": path})]
        if name in ("glob", "grep"):
            fields = {"pattern": raw.get("pattern"), "path": raw.get("path"), "glob": raw.get("include")}
            return [("find" if name == "glob" else "grep", {key: value for key, value in fields.items() if value})]
        # Without a name there is nothing to ask about; other tools are put to the permission level by name.
        return [] if not name or name in UNREADABLE else None

    def allowed_already(self, call_id: str, call: dict) -> bool:
        return self._step(call)[0] in BOOKKEEPING

    def labelled(self, call: dict) -> str:
        return self._step(call)[0]

    def described(self, call: dict) -> tuple[str, str]:
        name, raw = self._step(call)
        planned = self.planned(call)
        if planned:
            tool, arguments = planned[0]
            return tool, str(raw.get("command") or arguments.get("path") or arguments.get("pattern") or "")
        queries = raw.get("queries")
        searched = ", ".join(map(str, queries)) if isinstance(queries, list) else ""
        texts = [searched, *(raw.get(key) for key in TARGET_FIELDS)]
        return name or "tool", short_line(next((text for text in texts if isinstance(text, str) and text.strip()), ""))

    def ready(self, call: dict) -> bool:
        return self._step(call)[0] != "todo_write"  # The step list shows it.

    def todo_steps(self, call: dict) -> list[tuple[str, str]] | None:
        name, raw = self._step(call)
        todos = raw.get("todos")
        if name != "todo_write" or not isinstance(todos, list) or call.get("status") == "completed":
            return None
        steps = (todo for todo in todos if isinstance(todo, dict))
        return [(str(todo.get("content") or ""), str(todo.get("status") or "")) for todo in steps]


def account_model(reply: dict) -> str | None:
    """The signed-in account's model to use instead of one that needs an API key this computer does not have."""
    for option in reply.get("configOptions") or []:
        if not isinstance(option, dict) or option.get("id") != "model":
            continue
        if KEY_PROVIDER not in str(option.get("currentValue")) or os.environ.get(KEY_VARIABLE):
            return None
        for group in option.get("options") or []:
            if isinstance(group, dict) and group.get("group") == ACCOUNT_PROVIDER and group.get("options"):
                return group["options"][0].get("value")
    return None


class DshAdapter(AcpAdapter):
    name = "DSH"
    tools_type = DshTools

    def command_for(self, session) -> list[str]:
        self.arguments = ("--profile", "acp", "--patch", str(Path(resource_path(OVERLAY)).resolve()))
        return super().command_for(session)

    async def opened(self, channel, session_id: str, reply: dict) -> None:
        model = account_model(reply)
        if model:
            params = {"sessionId": session_id, "configId": "model", "value": model}
            try:
                await channel.request("session/set_config_option", params, timeout=30)
            except RpcError:
                pass  # The prompt says what is wrong with the model it has.


__all__ = ["DshAdapter", "DshTools", "account_model"]
