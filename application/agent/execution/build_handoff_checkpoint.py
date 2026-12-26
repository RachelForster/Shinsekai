"""Handoff checkpoint for the successor executor, built from the actual files.

The completion log alone is not trusted: a write may have landed after the last
recorded message. Changes are therefore computed from the original copy saved
when the task first touched a file and the file's current content.
"""

from __future__ import annotations

import base64
import difflib
import os

from core.agent.permissions.file_identity import FileVersion, read_bytes, read_version
from sdk.agent import AgentTask

CHECKPOINT_KIND = "shinsekai.handoff/1"
_MAX_MESSAGES = 8
_MAX_MESSAGE_CHARS = 2000
_MAX_DIFF_CHARS = 8000
_MAX_FILE_BYTES = 2 * 1024 * 1024


def _text(body: bytes | None) -> str | None:
    if body is None:
        return None
    return body.decode("utf-8", errors="replace")


def _diff(path: str, original: dict | None) -> tuple[str | None, bool]:
    """Unified diff from the saved original to the current content."""
    if original is None or original.get("content") is None:
        return None, False
    before = _text(base64.b64decode(original["content"]))
    after = _text(read_bytes(path, _MAX_FILE_BYTES)) if os.path.exists(path) else ""
    if after is None:
        return None, False
    lines = difflib.unified_diff(
        before.splitlines(keepends=True),
        after.splitlines(keepends=True),
        fromfile="original",
        tofile="current",
    )
    text = "".join(lines)
    return text[:_MAX_DIFF_CHARS], len(text) > _MAX_DIFF_CHARS


def build_checkpoint(
    task: AgentTask,
    *,
    reason: dict,
    messages: list[str],
    operations: list[dict],
    originals: list[dict],
    checks: list[dict],
) -> dict:
    originals_by_path = {os.path.normcase(item["target"]): item for item in originals}
    files = []
    for key, original in originals_by_path.items():
        path = original["target"]
        current = read_version(path)
        applied = [
            op
            for op in operations
            if os.path.normcase(op["target"]) == key and op["state"] == "applied"
        ]
        last = FileVersion.from_record(applied[-1]["actual"]) if applied else None
        diff, truncated = _diff(path, original)
        files.append(
            {
                "path": path,
                "existedBefore": FileVersion.from_record(original["version"]).exists,
                "existsNow": current.exists,
                "currentSha256": current.sha256,
                "appliedWrites": len(applied),
                # The file differs from the last version this task chain wrote.
                "changedSinceLastWrite": bool(last and not last.same_content(current)),
                "diffFromOriginal": diff,
                "diffTruncated": truncated,
            }
        )
    return {
        "kind": CHECKPOINT_KIND,
        "parentTaskId": task.task_id,
        "rootTaskId": task.root_task_id or task.task_id,
        "reason": reason,
        "originalRequest": task.input.text,
        "completedSteps": [
            text[:_MAX_MESSAGE_CHARS] for text in messages if text
        ][-_MAX_MESSAGES:],
        "files": files,
        "openSteps": [
            {"tool": check["tool"], "path": check["target"], "verdict": check["state"]}
            for check in checks
        ],
    }
