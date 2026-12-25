"""An ACP program's questions to the user, relayed to Shinsekai's input card.

Antigravity asks through ``elicitation/create`` (its ``ask_question`` tool and
question forms) once the client offers ``elicitation.form``. Each choice field of
the form is asked with its options as buttons, each text or number field with a
text box, and each yes/no field (or a form with no fields) as a yes/no card: it
is the agent asking the user, so the permission level never answers it. A
permission request whose options are named choices rather than
allow/reject is put to the user the same way.
"""

from __future__ import annotations

import uuid

from sdk.agent import AgentInputOption, AgentInputRequest, AgentRequestError

STANDARD_OPTIONS = ("allow_once", "allow_always", "reject_once", "reject_always")
WRITE_IN = "_other"
"""The free-text companion of a choice field; the card offers buttons only."""


def _choices(field: dict) -> list[tuple[object, str]] | None:
    """(value, label) pairs of a choice field; ``None`` when the field takes free input."""
    if field.get("type") == "array" and isinstance(field.get("items"), dict):
        field = field["items"]
    for key in ("oneOf", "anyOf"):
        entries = field.get(key)
        if isinstance(entries, list):
            pairs = [
                (entry["const"], str(entry.get("title") or entry["const"]))
                for entry in entries
                if isinstance(entry, dict) and "const" in entry
            ]
            if pairs:
                return pairs
    values = field.get("enum")
    if isinstance(values, list) and values:
        names = field.get("enumNames")
        names = names if isinstance(names, list) and len(names) == len(values) else values
        return [(value, str(name)) for value, name in zip(values, names)]
    return None


async def _ask(host, agent: str, question: str, labels: list[str] | None = None) -> object:
    """The user's answer: the chosen label's index, or the typed text without labels."""
    labels = [label.strip() or str(index) for index, label in enumerate(labels or [], 1)]
    options = tuple(AgentInputOption(value=f"o{index}", label=label) for index, label in enumerate(labels, 1))
    request = AgentInputRequest(
        input_request_id="acp-" + uuid.uuid4().hex,
        kind="question",
        question=question.strip() or f"{agent} asks a question",
        options=options,
    )
    value = (await host.request_input(request)).value
    if not labels:
        return "" if value is None else str(value)
    chosen = str(value)
    index = int(chosen[1:]) - 1 if chosen.startswith("o") and chosen[1:].isdigit() else -1
    if not 0 <= index < len(labels):
        raise ValueError("The answer is not one of the choices")
    return index


async def _ask_yes_no(host, agent: str, question: str) -> bool:
    """The user's yes or no on a confirmation card."""
    request = AgentInputRequest(
        input_request_id="acp-" + uuid.uuid4().hex,
        kind="confirmation",
        question=question.strip() or f"{agent} asks a question",
    )
    value = (await host.request_input(request)).value
    if type(value) is not bool:
        raise ValueError("The answer is not yes or no")
    return value


def _question(*parts: object) -> str:
    """The card's text: each distinct part once."""
    return "\n\n".join(dict.fromkeys(text for text in (str(part or "").strip() for part in parts) if text))


async def answer_form(params: dict, host, agent: str) -> dict:
    """The reply to ``elicitation/create``: accept with the user's answers, or cancel."""
    if params.get("mode", "form") != "form":
        return {"action": "decline"}  # Only forms are offered.
    schema = params.get("requestedSchema") if isinstance(params.get("requestedSchema"), dict) else {}
    properties = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
    message = params.get("message") or ""
    fields = {key: field for key, field in properties.items() if isinstance(field, dict)}
    content: dict = {}
    try:
        if not fields:
            allowed = await _ask_yes_no(host, agent, _question(message))
            return {"action": "accept", "content": {}} if allowed else {"action": "decline"}
        for key, field in fields.items():
            base = key[: -len(WRITE_IN)]
            if key.endswith(WRITE_IN) and base in fields and _choices(fields[base]) is not None:
                continue
            question = _question(message, field.get("title"), field.get("description"))
            choices = _choices(field)
            if choices is not None:
                value = choices[await _ask(host, agent, question, [label for _, label in choices])][0]
                content[key] = [value] if field.get("type") == "array" else value
            elif field.get("type") == "boolean":
                content[key] = await _ask_yes_no(host, agent, question)
            else:
                text = await _ask(host, agent, question)
                kind = field.get("type")
                content[key] = int(text) if kind == "integer" else float(text) if kind == "number" else text
    except (AgentRequestError, ValueError):
        return {"action": "cancel"}  # No usable answer: the question is dismissed.
    return {"action": "accept", "content": content}


def has_named_choices(options: object) -> bool:
    """Whether a permission request offers choices beyond allow and reject."""
    kinds = [option.get("kind") for option in options if isinstance(option, dict)] if isinstance(options, list) else []
    return any(kind not in STANDARD_OPTIONS for kind in kinds) or kinds.count("allow_once") > 1


async def choose_option(params: dict, host, agent: str) -> dict | None:
    """The option the user picks for a permission request with named choices; ``None`` if none."""
    options = [
        option
        for option in params.get("options") or []
        if isinstance(option, dict)
        and option.get("optionId") is not None
        and option.get("kind") not in ("allow_always", "reject_always")
    ]
    if not options:
        return None
    tool = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}
    texts = [
        item["content"].get("text")
        for item in tool.get("content") or []
        if isinstance(item, dict) and isinstance(item.get("content"), dict) and item["content"].get("type") == "text"
    ]
    question = _question(tool.get("title"), *texts) or f"{agent} asks you to choose"
    try:
        index = await _ask(host, agent, question, [str(option.get("name") or option["optionId"]) for option in options])
    except (AgentRequestError, ValueError):
        return None
    return {"outcome": {"outcome": "selected", "optionId": options[index]["optionId"]}}


__all__ = ["answer_form", "choose_option", "has_named_choices"]
