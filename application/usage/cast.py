"""Identify a chat by its non-player cast, independent of selection order."""

from __future__ import annotations

import json
from typing import Any

from sdk.adapters.usage import usage_cast


def cast_identity(config: Any, names: list[str] | tuple[str, ...], player: str = "") -> tuple[str, str]:
    members: dict[str, str] = {}
    by_name = {
        item.name.strip().casefold(): item
        for item in getattr(getattr(config, "config", None), "characters", ()) or ()
        if getattr(item, "name", "")
    }
    for raw in names:
        name = str(raw or "").strip()
        if not name or name.casefold() == str(player or "").strip().casefold():
            continue
        char = by_name.get(name.casefold())
        stable_id = getattr(char, "id", None)
        key = f"id:{stable_id}" if stable_id else f"name:{name.casefold()}"
        members[key] = getattr(char, "name", name)
    if not members:
        return "", ""
    return json.dumps(sorted(members), ensure_ascii=False), "、".join(sorted(members.values()))


def meter_chat(startup: Any, args: Any):
    return usage_cast(*cast_identity(
        getattr(startup, "config", None), getattr(startup, "character_names", ()) or (),
        getattr(args, "player_character", ""),
    ))
