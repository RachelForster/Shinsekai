"""Cross-layer contract tests between bridge error/task codes and frontend i18n."""

from __future__ import annotations

import ast
import json
from pathlib import Path
import re

from application.runtime.tasks import TASK_COMPLETED_MESSAGE_KEY
from frontend_bridge_core.bridge_i18n_fallbacks import (
    BRIDGE_ERROR_FALLBACKS,
    BRIDGE_TASK_FALLBACKS,
    BRIDGE_TASK_KEY_PREFIX,
)
from sdk.lang import SUPPORTED_LANGS

REPO_ROOT = Path(__file__).resolve().parents[3]
BRIDGE_ROOT = REPO_ROOT / "frontend_bridge_core"
BACKEND_LOCALES_DIR = REPO_ROOT / "i18n" / "locales"
FRONTEND_MESSAGES_DIR = REPO_ROOT / "frontend" / "src" / "shared" / "i18n" / "messages"
PLACEHOLDER_RE = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}")
TS_ENTRY_RE = re.compile(r'"((?:error|task\.(?:bridge|status))\.[A-Za-z0-9_.]+)"\s*:\s*\n?\s*"((?:\\.|[^"\\])*)"')


def _extract_placeholders(template: str) -> set[str]:
    return set(PLACEHOLDER_RE.findall(template.replace("{{", "").replace("}}", "")))


def _extract_frontend_entries(locale: str, filename: str) -> dict[str, str]:
    text = (FRONTEND_MESSAGES_DIR / locale / filename).read_text(encoding="utf-8")
    entries: dict[str, str] = {}
    for key, raw_val in TS_ENTRY_RE.findall(text):
        entries[key] = json.loads(f'"{raw_val}"')
    return entries


def _collect_bridge_error_and_task_codes() -> tuple[set[str], set[str]]:
    error_codes: set[str] = set()
    task_keys: set[str] = set()

    for py_file in sorted(BRIDGE_ROOT.rglob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                fn = node.func
                name = fn.id if isinstance(fn, ast.Name) else getattr(fn, "attr", None)
                if (
                    name == "bridge_error"
                    and len(node.args) >= 3
                    and isinstance(node.args[2], ast.Constant)
                    and isinstance(node.args[2].value, str)
                ):
                    error_codes.add(node.args[2].value)
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                if (
                    node.value.startswith(BRIDGE_TASK_KEY_PREFIX)
                    and len(node.value) > len(BRIDGE_TASK_KEY_PREFIX)
                ):
                    task_keys.add(node.value[len(BRIDGE_TASK_KEY_PREFIX) :])

    return error_codes, task_keys


def test_bridge_err_and_task_sections_stay_pruned_from_backend_locales() -> None:
    for locale in SUPPORTED_LANGS:
        bundle = json.loads((BACKEND_LOCALES_DIR / f"{locale}.json").read_text(encoding="utf-8"))
        bridge = bundle.get("bridge", {})
        assert "err" not in bridge, f"bridge.err must stay migrated out of i18n/locales/{locale}.json"
        assert "task" not in bridge, f"bridge.task must stay migrated out of i18n/locales/{locale}.json"


def test_every_bridge_error_code_maps_to_three_frontend_locales_and_fallback() -> None:
    error_codes, _ = _collect_bridge_error_and_task_codes()
    assert len(error_codes) >= 45
    assert set(BRIDGE_ERROR_FALLBACKS) == error_codes, (
        f"BRIDGE_ERROR_FALLBACKS drift: "
        f"missing={sorted(error_codes - set(BRIDGE_ERROR_FALLBACKS))}, "
        f"unused={sorted(set(BRIDGE_ERROR_FALLBACKS) - error_codes)}"
    )

    for locale in SUPPORTED_LANGS:
        entries = _extract_frontend_entries(locale, "platform.ts")
        missing = sorted(f"error.{code}" for code in error_codes if f"error.{code}" not in entries)
        assert not missing, f"Frontend locale {locale} missing bridge error keys: {missing}"
        for code in error_codes:
            expected_ph = _extract_placeholders(BRIDGE_ERROR_FALLBACKS[code])
            actual_ph = _extract_placeholders(entries[f"error.{code}"])
            assert actual_ph == expected_ph, (
                f"Placeholder mismatch for error.{code} in {locale}: "
                f"fallback={expected_ph}, frontend={actual_ph}"
            )


def test_every_bridge_task_key_maps_to_three_frontend_locales_and_fallback() -> None:
    _, task_keys = _collect_bridge_error_and_task_codes()
    assert len(task_keys) >= 50
    assert set(BRIDGE_TASK_FALLBACKS) == task_keys, (
        f"BRIDGE_TASK_FALLBACKS drift: "
        f"missing={sorted(task_keys - set(BRIDGE_TASK_FALLBACKS))}, "
        f"unused={sorted(set(BRIDGE_TASK_FALLBACKS) - task_keys)}"
    )

    for locale in SUPPORTED_LANGS:
        entries = _extract_frontend_entries(locale, "shell.ts")
        missing = sorted(
            f"{BRIDGE_TASK_KEY_PREFIX}{key}"
            for key in task_keys
            if f"{BRIDGE_TASK_KEY_PREFIX}{key}" not in entries
        )
        assert not missing, f"Frontend locale {locale} missing bridge task keys: {missing}"
        for key in task_keys:
            expected_ph = _extract_placeholders(BRIDGE_TASK_FALLBACKS[key])
            actual_ph = _extract_placeholders(entries[f"{BRIDGE_TASK_KEY_PREFIX}{key}"])
            assert actual_ph == expected_ph, (
                f"Placeholder mismatch for task.bridge.{key} in {locale}: "
                f"fallback={expected_ph}, frontend={actual_ph}"
            )


def test_runtime_task_status_keys_exist_in_three_frontend_locales() -> None:
    for locale in SUPPORTED_LANGS:
        entries = _extract_frontend_entries(locale, "shell.ts")
        assert TASK_COMPLETED_MESSAGE_KEY in entries, (
            f"Frontend locale {locale} missing runtime task key: {TASK_COMPLETED_MESSAGE_KEY}"
        )
