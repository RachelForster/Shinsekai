"""Maps Pi extension UI requests to host input requests and replies to Pi."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sdk.agent import AgentInputOption, AgentInputRequest


async def answer_ui_request(rpc, host, record) -> None:
    method = record.get("method")
    if method not in ("select", "confirm", "input", "editor"):
        return
    options = tuple(
        AgentInputOption(value=str(index), label=value)
        for index, value in enumerate(record.get("options", []))
    )
    timeout = record.get("timeout")
    request = AgentInputRequest(
        input_request_id="pi-" + record["id"],
        kind="confirmation" if method == "confirm" else "question",
        question="\n".join(
            str(record[key]) for key in ("title", "message") if record.get(key)
        )
        or "Pi requests input",
        options=options,
        expires_at=(
            datetime.now(timezone.utc) + timedelta(milliseconds=timeout)
            if type(timeout) is int and timeout > 0
            else None
        ),
    )
    answer = await host.request_input(request)
    payload = {"type": "extension_ui_response", "id": record["id"]}
    if method == "confirm":
        payload["confirmed"] = answer.value
    elif method == "select":
        payload["value"] = record["options"][int(answer.value)]
    else:
        payload["value"] = str(answer.value)
    await rpc.send(payload)
