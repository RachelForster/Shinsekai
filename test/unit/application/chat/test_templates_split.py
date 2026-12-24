"""Structural guards and runtime hook delegation tests for ``application.chat.templates``."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from application.chat.templates import catalog, presets, runtime, serialization, session_payload, session_reconcile
from application.chat.templates import _compose_runtime_template

REPO_ROOT = Path(__file__).resolve().parents[4]
TEMPLATES_DIR = REPO_ROOT / "application" / "chat" / "templates"


def test_templates_package_modules_stay_compact() -> None:
    expected = (
        "presets.py",
        "runtime.py",
        "serialization.py",
        "catalog.py",
        "session_reconcile.py",
        "session_payload.py",
    )
    for name in expected:
        line_count = len((TEMPLATES_DIR / name).read_text(encoding="utf-8").splitlines())
        assert line_count <= 320, f"{name} unexpectedly grew to {line_count} lines"

    init_lines = len((TEMPLATES_DIR / "__init__.py").read_text(encoding="utf-8").splitlines())
    assert init_lines <= 120, f"templates/__init__.py grew to {init_lines} lines"
    assert presets._MAX_FALLBACK_PRESET_STORES == 16
    assert runtime.DEFAULT_EMPTY_SCENARIO
    assert serialization.MARK_SCENARIO
    assert callable(catalog._list_templates)
    assert callable(session_reconcile._rename_template_session_character)
    assert callable(session_payload._save_template_session_payload)


def test_runtime_composition_honors_facade_monkeypatches(monkeypatch) -> None:
    monkeypatch.setattr("application.chat.templates.json_format_reminder", lambda: "CUSTOM_REMINDER")
    monkeypatch.setattr("application.chat.templates.translate_template", lambda key, **_kw: f"tr:{key}")

    effect_ctx = SimpleNamespace(
        catalog=[SimpleNamespace(label="thunder", kind="audio", modes=("before",))]
    )
    rendered = _compose_runtime_template("sys", "scenario", effect_ctx, locale="en")
    assert "CUSTOM_REMINDER" in rendered
    assert "tr:" in rendered or "thunder" in rendered
