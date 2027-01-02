"""Cross-language contract guard linking ApiConfig perception bounds/defaults with frontend."""

from __future__ import annotations

import json
import math
from pathlib import Path
import re

from config.models.api_settings import ApiConfig
from config.providers import DEFAULT_FRAME_MAX_SIDE
from core.perception.policy import DEFAULT_SCREEN_OCR_POLICY

REPO_ROOT = Path(__file__).resolve().parents[3]
PERCEPTION_DEFAULTS_TS = REPO_ROOT / "frontend" / "src" / "shared" / "config" / "perceptionDefaults.ts"
GENERATED_CONFIG_DEFAULTS_JSON = (
    REPO_ROOT / "frontend" / "src" / "shared" / "config" / "generatedConfigDefaults.json"
)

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


def _parse_ts_bound_references(
    source: str, const_name: str, source_obj: str
) -> dict[str, str]:
    block = _extract_ts_object_block(source, const_name)
    parsed: dict[str, str] = {}
    for match in re.finditer(
        rf"([A-Za-z0-9_]+)\s*:\s*{re.escape(source_obj)}\.([A-Za-z0-9_]+)",
        block,
    ):
        parsed[match.group(1)] = match.group(2)
    return parsed


def _load_generated_defaults() -> dict[str, object]:
    return json.loads(GENERATED_CONFIG_DEFAULTS_JSON.read_text(encoding="utf-8"))


def _field_bounds(field_name: str) -> tuple[float, float]:
    field_info = ApiConfig.model_fields[field_name]
    ge_val = next((getattr(meta, "ge", None) for meta in field_info.metadata if hasattr(meta, "ge")), None)
    le_val = next((getattr(meta, "le", None) for meta in field_info.metadata if hasattr(meta, "le")), None)
    assert ge_val is not None and le_val is not None, f"Missing ge/le metadata on {field_name}"
    return float(ge_val), float(le_val)


def test_frontend_perception_defaults_match_api_config() -> None:
    ts_source = PERCEPTION_DEFAULTS_TS.read_text(encoding="utf-8")
    ts_refs = _parse_ts_bound_references(ts_source, "PERCEPTION_DEFAULTS", "DEFAULT_API_CONFIG")
    generated_api_config = _load_generated_defaults()["apiConfig"]
    assert isinstance(generated_api_config, dict)

    for py_field, ts_key in _DEFAULT_KEY_MAP:
        assert ts_refs.get(ts_key) == py_field, (
            f"PERCEPTION_DEFAULTS.{ts_key} must reference DEFAULT_API_CONFIG.{py_field}, "
            f"got {ts_refs.get(ts_key)!r}"
        )
        assert py_field in generated_api_config, (
            f"Missing {py_field!r} in generatedConfigDefaults.json apiConfig"
        )
        py_default = ApiConfig.model_fields[py_field].default
        gen_default = generated_api_config[py_field]
        if isinstance(py_default, (int, float)) and isinstance(gen_default, (int, float)):
            assert math.isclose(float(py_default), float(gen_default), rel_tol=0.0, abs_tol=1e-9), (
                f"{py_field} default {py_default!r} != generated {gen_default!r}"
            )
        else:
            assert py_default == gen_default, (
                f"{py_field} default {py_default!r} != generated {gen_default!r}"
            )


def test_frontend_perception_bounds_match_api_config() -> None:
    ts_source = PERCEPTION_DEFAULTS_TS.read_text(encoding="utf-8")
    ts_refs = _parse_ts_bound_references(ts_source, "PERCEPTION_BOUNDS", "API_CONFIG_BOUNDS")
    generated_api_bounds = _load_generated_defaults()["apiBounds"]
    assert isinstance(generated_api_bounds, dict)

    for py_field, ts_key in _BOUND_KEY_MAP:
        assert ts_refs.get(ts_key) == py_field, (
            f"PERCEPTION_BOUNDS.{ts_key} must reference API_CONFIG_BOUNDS.{py_field}, "
            f"got {ts_refs.get(ts_key)!r}"
        )
        assert py_field in generated_api_bounds, (
            f"Missing {py_field!r} in generatedConfigDefaults.json apiBounds"
        )
        py_min, py_max = _field_bounds(py_field)
        gen_bounds = generated_api_bounds[py_field]
        assert isinstance(gen_bounds, dict)
        gen_min = float(gen_bounds["min"])
        gen_max = float(gen_bounds["max"])
        assert math.isclose(py_min, gen_min, rel_tol=0.0, abs_tol=1e-9), (
            f"{py_field} min {py_min} != generated {ts_key}.min {gen_min}"
        )
        assert math.isclose(py_max, gen_max, rel_tol=0.0, abs_tol=1e-9), (
            f"{py_field} max {py_max} != generated {ts_key}.max {gen_max}"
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


def test_screen_ocr_policy_aligns_with_api_config_frame_max_side() -> None:
    assert DEFAULT_SCREEN_OCR_POLICY.frame_max_side == DEFAULT_FRAME_MAX_SIDE
    assert DEFAULT_SCREEN_OCR_POLICY.frame_max_side == ApiConfig().perception_frame_max_side
    frame_sampling = (
        REPO_ROOT / "frontend" / "src" / "features" / "chat-stage" / "hooks" / "frameSampling.ts"
    ).read_text(encoding="utf-8")
    assert "PERCEPTION_DEFAULTS.frameMaxSide" in frame_sampling
    assert "PERCEPTION_BOUNDS.frameMaxSide" in frame_sampling
