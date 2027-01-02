"""Parity and drift-detection tests for Pydantic config models -> Frontend sync."""

from __future__ import annotations

import json
from pathlib import Path

from config.models.sync import (
    EXPORTED_MODELS,
    FRONTEND_CONFIG_DEFAULTS_PATH,
    FRONTEND_CONFIG_TYPES_PATH,
    FRONTEND_OPTIONAL_FIELDS,
    build_frontend_config_defaults_payload,
    sync_config_models,
)


def test_frontend_config_models_artifacts_are_in_sync_with_python_models() -> None:
    assert FRONTEND_CONFIG_TYPES_PATH.is_file()
    assert FRONTEND_CONFIG_DEFAULTS_PATH.is_file()
    assert sync_config_models(check=True) is True

    types_text = FRONTEND_CONFIG_TYPES_PATH.read_text(encoding="utf-8")
    defaults_text = FRONTEND_CONFIG_DEFAULTS_PATH.read_text(encoding="utf-8")
    disk_defaults = json.loads(defaults_text)
    expected_defaults = build_frontend_config_defaults_payload()

    assert disk_defaults == expected_defaults
    assert "story_system_enabled_diagnostic" not in types_text
    assert "story_system_enabled_diagnostic" not in defaults_text
    assert 'chat_ui_runtime_mode: "react";' in types_text

    for model_cls, interface_name in EXPORTED_MODELS:
        assert f"export interface {interface_name} {{" in types_text
        optional_fields = FRONTEND_OPTIONAL_FIELDS.get(model_cls, frozenset())
        assert optional_fields <= set(model_cls.model_fields)


def test_sync_config_models_writes_and_detects_drift(tmp_path: Path) -> None:
    types_target = tmp_path / "generatedConfigTypes.ts"
    defaults_target = tmp_path / "generatedConfigDefaults.json"

    assert sync_config_models(check=True, types_path=types_target, defaults_path=defaults_target) is False
    assert sync_config_models(check=False, types_path=types_target, defaults_path=defaults_target) is True
    assert sync_config_models(check=True, types_path=types_target, defaults_path=defaults_target) is True

    original_types = types_target.read_text(encoding="utf-8")
    types_target.write_text("export interface ApiConfig {}\n", encoding="utf-8")
    assert sync_config_models(check=True, types_path=types_target, defaults_path=defaults_target) is False

    types_target.write_text(original_types, encoding="utf-8")
    assert sync_config_models(check=True, types_path=types_target, defaults_path=defaults_target) is True

    defaults_target.write_text('{"apiConfig": {}}\n', encoding="utf-8")
    assert sync_config_models(check=True, types_path=types_target, defaults_path=defaults_target) is False
