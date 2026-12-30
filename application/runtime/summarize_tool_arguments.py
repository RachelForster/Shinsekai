"""One short line describing a tool call's arguments, for the stage's confirm option.

The confirm option is a stage choice button: a long argument (a delegated task's brief, a file's
content) must not fill the stage. Every value is cut to one line of ``per_value`` characters and the
whole line to ``total``; the full arguments stay with the tool call itself.
"""

from __future__ import annotations

import json
import re
from typing import Any

PER_VALUE_LIMIT = 36
TOTAL_LIMIT = 60
MAX_ARGUMENTS = 3
HEADLINE_ARGUMENTS = {"request_agent": "task"}
"""Tools whose one argument says it all: only its value is shown, without ``key=``."""
_ELLIPSIS = "…"
_SPACE_RE = re.compile(r"\s+")


def _shorten(text: str, limit: int) -> str:
    flat = _SPACE_RE.sub(" ", text.replace("`", "")).strip()
    if len(flat) <= limit:
        return flat
    return flat[: max(0, limit - 1)].rstrip() + _ELLIPSIS


def _value_text(value: Any) -> str:
    if isinstance(value, str):
        return value
    try:
        return json.dumps(value, ensure_ascii=False)
    except (TypeError, ValueError):
        return str(value)


def summarize_tool_arguments(
    args: Any,
    *,
    tool_name: str = "",
    per_value: int = PER_VALUE_LIMIT,
    total: int = TOTAL_LIMIT,
) -> str:
    """Return ``key=value · key=value`` with every value and the whole line shortened."""
    if isinstance(args, str):
        try:
            parsed: Any = json.loads(args) if args.strip() else {}
        except (TypeError, ValueError):
            return _shorten(args, total)
    else:
        parsed = args
    if not isinstance(parsed, dict):
        return _shorten(_value_text(parsed), total) if parsed not in (None, "") else ""
    headline = parsed.get(HEADLINE_ARGUMENTS.get(tool_name, ""))
    if isinstance(headline, str) and headline.strip():
        return _shorten(headline, total)
    parts = [
        f"{key}={_shorten(_value_text(value), per_value)}"
        for key, value in list(parsed.items())[:MAX_ARGUMENTS]
    ]
    return _shorten(" · ".join(parts), total)
