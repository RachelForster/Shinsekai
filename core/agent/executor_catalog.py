"""Decode only advertised model options. No bundled model list or subscription tier table."""

from __future__ import annotations

import re


def _safe(value, size=300):
    return isinstance(value, str) and 0 < len(value) <= size and not value.startswith("-") and value.isprintable()


def _row(value, name, levels=(), default=False):
    if not _safe(value):
        return None
    return {
        "id": value, "name": name if _safe(name) else value,
        "efforts": {v: n if _safe(n) else v for v, n in levels if _safe(v, 80)},
        "default": bool(default),
    }


def claude_catalog(reply):
    rows = []
    for item in reply.get("models") or []:
        if not isinstance(item, dict) or item.get("disabled") or item.get("available") is False:
            continue
        levels = item.get("supportedEffortLevels") if item.get("supportsEffort") is not False else ()
        value = item.get("value")
        if value == "default" and item.get("resolvedModel"):
            # 'default' is an alias, not the name to send with --model.
            value = item["resolvedModel"]
        row = _row(value, item.get("displayName"), ((v, v) for v in levels or []),
                   item.get("value") == "default")
        if row and value != "default":
            rows.append(row)
    return rows


def codex_catalog(reply):
    rows = []
    for item in reply.get("data") or []:
        if not isinstance(item, dict) or item.get("hidden") or item.get("available") is False:
            continue
        levels = [(e.get("reasoningEffort"), None) for e in item.get("supportedReasoningEfforts") or []
                  if isinstance(e, dict)]
        row = _row(item.get("model") or item.get("id"), item.get("displayName"), levels, item.get("isDefault"))
        if row:
            rows.append(row)
    return rows


def acp_options(reply, category):
    """Return the option and its flat list of selectable values, preserving the provider."""
    for option in reply.get("configOptions") or []:
        if not isinstance(option, dict) or option.get("category", option.get("id")) != category:
            continue
        values = {}
        for group in option.get("options") or []:
            if not isinstance(group, dict):
                continue
            for choice in group.get("options", [group]):
                if isinstance(choice, dict) and _safe(choice.get("value")):
                    label = choice.get("name") or choice["value"]
                    if "group" in group:
                        label = f"{group.get('name') or group['group']} · {label}"
                    values[choice["value"]] = label
        return option, values
    return {}, {}


def acp_catalog(reply):
    option, models = acp_options(reply, "model")
    _, levels = acp_options(reply, "thought_level")
    return [_row(k, v, levels.items(), k == option.get("currentValue")) for k, v in models.items()]


def variant_catalog(text, kind):
    """Group native variants, always passing the exact ID printed by the CLI."""
    rows, groups = {}, {}
    text = re.sub(r"\x1b\[[0-9;]*[a-zA-Z]", "", text).replace("\u200b", "")
    for line in text.splitlines():
        key, sep, label = line.strip().partition("\t" if kind == "antigravity" else " - ")
        if not sep or not _safe(key) or " " in key or not label.strip():
            continue
        label = label.strip()
        row = _row(key, label, default="(current" in label)
        if not row:
            continue
        rows[key] = row
        if kind == "antigravity":
            # agy models: an ID ending in the same qualifier as its display name.
            base, _, level = key.rpartition("-")
            name, _, suffix = label.rpartition(" (")
            if not base or not name or suffix.rstrip(")").casefold() != level.casefold():
                continue
        else:
            # Cursor prints both parameterized IDs and older, explicitly qualified IDs.
            match = re.fullmatch(r"(.+?)\[([^\]]+)\]", key)
            if match and "effort=" in match[2]:
                attrs = match[2].split(",")
                level = next((a[7:] for a in attrs if a.startswith("effort=")), "")
                rest = ",".join(a for a in attrs if not a.startswith("effort="))
                base = match[1] + (f"[{rest}]" if rest else "")
            else:
                parts = key.split("-")
                index = -2 if parts[-1] == "fast" else -1
                if len(parts) <= abs(index):
                    continue
                level = parts.pop(index)
                # Infer effort tokens from labels returned by this tool, not a fixed enum.
                if not level.isalpha() or level not in label.casefold().split() and not (
                    level.startswith("x") and "extra " + level[1:] in label.casefold()
                ):
                    continue
                base = "-".join(parts)
            name = base
        if _safe(base) and _safe(level, 80):
            groups.setdefault((base, name), {})[level] = key
    for (base, name), variants in groups.items():
        if len(variants) < 2 and kind == "cursor":
            continue
        if kind == "antigravity" and base in rows and rows[base]["name"] != name:
            # The bare ID carries a qualifier of its own, so these are separate models, not levels of one.
            continue
        if base in rows:
            variants[""] = base
        entry = _row(base, name, [(v, v) for v in variants if v])
        entry["variants"] = variants
        entry["default"] = any(rows.get(key, {}).get("default") for key in variants.values())
        for key in variants.values():
            rows.pop(key, None)
        rows[base] = entry
    return list(rows.values())


def pi_catalog(models):
    """Pi in Shinsekai only has access to the host's configured provider bindings."""
    rows = []
    for ref, model in models.items():
        if not ref.startswith("config:") or not isinstance(model, dict):
            continue
        levels = (model.get("thinkingLevelMap") or {}).items() if model.get("reasoning") else ()
        row = _row(ref, model.get("id"), levels)
        if row:
            rows.append(row)
    return rows
