"""Cross-language contract guard linking ApiConfig perception bounds/defaults with frontend."""

from __future__ import annotations

import ast
import math
from pathlib import Path
import re

from config.models.api_settings import ApiConfig

REPO_ROOT = Path(__file__).resolve().parents[3]
PERCEPTION_DEFAULTS_TS = REPO_ROOT / "frontend" / "src" / "shared" / "config" / "perceptionDefaults.ts"

_DEFAULT_KEY_MAP: tuple[tuple[str, str], ...] = (
    ("perception_api_key", "apiKey"),
    ("perception_base_url", "baseUrl"),
    ("perception_model", "model"),
    ("perception_interval_sec", "intervalSec"),
    ("perception_capture_interval_sec", "captureIntervalSec"),
    ("perception_ocr_interval_sec", "ocrIntervalSec"),
    ("perception_frame_max_side", "frameMaxSide"),
    ("perception_diff_threshold", "diffThreshold"),
    ("perception_reflex_cooldown_sec", "reflexCooldownSec"),
    ("perception_salience_threshold", "salienceThreshold"),
    ("perception_proactive_cooldown_sec", "proactiveCooldownSec"),
)

_BOUND_KEY_MAP: tuple[tuple[str, str], ...] = (
    ("perception_interval_sec", "intervalSec"),
    ("perception_capture_interval_sec", "captureIntervalSec"),
    ("perception_ocr_interval_sec", "ocrIntervalSec"),
    ("perception_frame_max_side", "frameMaxSide"),
    ("perception_diff_threshold", "diffThreshold"),
    ("perception_reflex_cooldown_sec", "reflexCooldownSec"),
    ("perception_salience_threshold", "salienceThreshold"),
    ("perception_proactive_cooldown_sec", "proactiveCooldownSec"),
)


def _extract_ts_object_block(source: str, const_name: str) -> str:
    match = re.search(
        rf"export const {re.escape(const_name)}\s*=\s*\{{(.*?)\}}\s*as const;",
        source,
        re.DOTALL,
    )
    assert match is not None, f"Missing {const_name} in {PERCEPTION_DEFAULTS_TS}"
    return match.group(1)


def _parse_ts_defaults(source: str) -> dict[str, object]:
    block = _extract_ts_object_block(source, "PERCEPTION_DEFAULTS")
    parsed: dict[str, object] = {}
    for line in block.splitlines():
        m = re.match(r"^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*,?\s*$", line)
        if not m:
            continue
        parsed[m.group(1)] = ast.literal_eval(m.group(2))
    return parsed


def _parse_ts_bounds(source: str) -> dict[str, tuple[float, float]]:
    block = _extract_ts_object_block(source, "PERCEPTION_BOUNDS")
    parsed: dict[str, tuple[float, float]] = {}
    for m in re.finditer(
        r"([A-Za-z0-9_]+)\s*:\s*\{\s*max\s*:\s*([^,\s}]+)\s*,\s*min\s*:\s*([^,\s}]+)\s*,?\s*\}",
        block,
    ):
        parsed[m.group(1)] = (float(m.group(3)), float(m.group(2)))
    return parsed


def _field_bounds(field_name: str) -> tuple[float, float]:
    field_info = ApiConfig.model_fields[field_name]
    ge_val = next((getattr(meta, "ge", None) for meta in field_info.metadata if hasattr(meta, "ge")), None)
    le_val = next((getattr(meta, "le", None) for meta in field_info.metadata if hasattr(meta, "le")), None)
    assert ge_val is not None and le_val is not None, f"Missing ge/le metadata on {field_name}"
    return float(ge_val), float(le_val)


def test_frontend_perception_defaults_match_api_config() -> None:
    ts_source = PERCEPTION_DEFAULTS_TS.read_text(encoding="utf-8")
    ts_defaults = _parse_ts_defaults(ts_source)
    for py_field, ts_key in _DEFAULT_KEY_MAP:
        assert ts_key in ts_defaults, f"Missing {ts_key!r} in PERCEPTION_DEFAULTS"
        py_default = ApiConfig.model_fields[py_field].default
        ts_default = ts_defaults[ts_key]
        if isinstance(py_default, (int, float)) and isinstance(ts_default, (int, float)):
            assert math.isclose(float(py_default), float(ts_default), rel_tol=0.0, abs_tol=1e-9), (
                f"{py_field} default {py_default!r} != TS {ts_key} {ts_default!r}"
            )
        else:
            assert py_default == ts_default, f"{py_field} default {py_default!r} != TS {ts_key} {ts_default!r}"


def test_frontend_perception_bounds_match_api_config() -> None:
    ts_source = PERCEPTION_DEFAULTS_TS.read_text(encoding="utf-8")
    ts_bounds = _parse_ts_bounds(ts_source)
    for py_field, ts_key in _BOUND_KEY_MAP:
        assert ts_key in ts_bounds, f"Missing {ts_key!r} in PERCEPTION_BOUNDS"
        py_min, py_max = _field_bounds(py_field)
        ts_min, ts_max = ts_bounds[ts_key]
        assert math.isclose(py_min, ts_min, rel_tol=0.0, abs_tol=1e-9), (
            f"{py_field} min {py_min} != TS {ts_key}.min {ts_min}"
        )
        assert math.isclose(py_max, ts_max, rel_tol=0.0, abs_tol=1e-9), (
            f"{py_field} max {py_max} != TS {ts_key}.max {ts_max}"
        )


def test_frontend_perception_consumers_do_not_reintroduce_drifted_literals() -> None:
    guarded_files = [
        REPO_ROOT / "frontend" / "src" / "features" / "api-settings" / "apiSettingsUtils.ts",
        REPO_ROOT / "frontend" / "src" / "features" / "api-settings" / "PerceptionAdvancedFields.tsx",
        REPO_ROOT / "frontend" / "src" / "features" / "api-settings" / "perceptionSettingsFormat.ts",
        REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "sampleData.ts",
        REPO_ROOT / "frontend" / "src" / "features" / "chat-stage" / "controllers" / "useChatStageScreenShareController.ts",
        REPO_ROOT / "frontend" / "src" / "features" / "chat-stage" / "hooks" / "useScreenShareCapture.ts",
        REPO_ROOT / "frontend" / "src" / "features" / "chat-stage" / "hooks" / "useVideoCallCapture.ts",
    ]
    for path in guarded_files:
        text = path.read_text(encoding="utf-8")
        assert "0.035" not in text, f"Stale 0.035 literal found in {path.relative_to(REPO_ROOT)}"
        assert "0.78" not in text, f"Stale 0.78 literal found in {path.relative_to(REPO_ROOT)}"
        assert '"EMPTY"' not in text, f"Stale EMPTY literal found in {path.relative_to(REPO_ROOT)}"
