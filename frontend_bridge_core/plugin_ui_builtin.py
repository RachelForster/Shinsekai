"""Builtin schema and persistence adapters for bundled first-party plugins."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from frontend_bridge_core.i18n_helpers import bridge_tr


def _plugin_data_root(plugin_id: str) -> Path:
    cleaned = plugin_id.strip().replace("/", "_") or "unknown"
    return Path("data/plugins") / cleaned


def _plugin_config_field(
    key: str,
    label: str,
    field_type: str,
    *,
    default: Any = None,
    description: str = "",
    max_value: float | int | None = None,
    min_value: float | int | None = None,
    options: list[tuple[str, str]] | None = None,
    path_kind: str | None = None,
    placeholder: str = "",
    span: str | None = None,
    step: float | int | None = None,
) -> dict[str, Any]:
    field: dict[str, Any] = {
        "defaultValue": default,
        "key": key,
        "label": label,
        "type": field_type,
    }
    if description:
        field["description"] = description
    if max_value is not None:
        field["max"] = max_value
    if min_value is not None:
        field["min"] = min_value
    if options:
        field["options"] = [
            {"label": option_label, "value": option_value}
            for option_label, option_value in options
        ]
    if path_kind:
        field["pathKind"] = path_kind
    if placeholder:
        field["placeholder"] = placeholder
    if span:
        field["span"] = span
    if step is not None:
        field["step"] = step
    return field


def _builtin_plugin_config_page(
    plugin_id: str,
    page_id: str,
    state: Any = None,
) -> dict[str, Any] | None:
    tr = lambda key: bridge_tr(state, f"plugin_ui.{key}")
    root = _plugin_data_root(plugin_id)
    if plugin_id == "com.shinsekai.moondream_vision" and page_id == "moondream_vision":
        from dataclasses import asdict

        from plugins.moondream_vision.config_model import default_config_path, load_config

        cfg = load_config(default_config_path(root))
        cfg.clamp()
        return {
            "description": tr("moondream_desc"),
            "restartHint": tr("moondream_restart_hint"),
            "schema": [
                {
                    "description": tr("moondream_model_section_desc"),
                    "fields": [
                        _plugin_config_field(
                            "enabled",
                            tr("moondream_enabled"),
                            "boolean",
                            default=False,
                            span="full",
                        ),
                        _plugin_config_field(
                            "model_id",
                            tr("moondream_model_id"),
                            "text",
                            default="vikhyatk/moondream2",
                            placeholder="vikhyatk/moondream2",
                        ),
                        _plugin_config_field(
                            "revision",
                            tr("moondream_revision"),
                            "text",
                            default="",
                            placeholder=tr("moondream_revision_ph"),
                        ),
                        _plugin_config_field(
                            "cache_dir",
                            tr("moondream_cache_dir"),
                            "text",
                            default="",
                            placeholder=tr("moondream_cache_dir_ph"),
                            span="full",
                        ),
                        _plugin_config_field(
                            "device",
                            tr("moondream_device"),
                            "select",
                            default="auto",
                            options=[
                                (tr("moondream_device_auto"), "auto"),
                                ("CUDA", "cuda"),
                                ("Apple MPS", "mps"),
                                ("CPU", "cpu"),
                            ],
                        ),
                        _plugin_config_field(
                            "quantization",
                            tr("moondream_quantization"),
                            "select",
                            default="none",
                            description=tr("moondream_quantization_desc"),
                            options=[
                                (tr("moondream_quant_none"), "none"),
                                ("INT8", "int8"),
                                ("INT4 (NF4)", "int4"),
                            ],
                        ),
                    ],
                    "id": "model",
                    "title": tr("moondream_model_section_title"),
                },
                {
                    "fields": [
                        _plugin_config_field(
                            "motion_poll_sec",
                            tr("moondream_motion_poll"),
                            "number",
                            default=0.35,
                            description=tr("moondream_motion_poll_desc"),
                            max_value=3.0,
                            min_value=0.12,
                            step=0.05,
                        ),
                        _plugin_config_field(
                            "diff_threshold",
                            tr("moondream_diff_threshold"),
                            "number",
                            default=0.35,
                            description=tr("moondream_diff_threshold_desc"),
                            max_value=0.35,
                            min_value=0.003,
                            step=0.002,
                        ),
                        _plugin_config_field(
                            "mouse_move_percent",
                            tr("moondream_mouse_move"),
                            "number",
                            default=1.1,
                            description=tr("moondream_mouse_move_desc"),
                            max_value=25.0,
                            min_value=0.02,
                            step=0.05,
                        ),
                        _plugin_config_field(
                            "interval_sec",
                            tr("moondream_interval_sec"),
                            "number",
                            default=30,
                            description=tr("moondream_interval_sec_desc"),
                            max_value=600.0,
                            min_value=5.0,
                            step=1.0,
                        ),
                        _plugin_config_field(
                            "monitor_index",
                            tr("moondream_monitor_index"),
                            "integer",
                            default=1,
                            description=tr("moondream_monitor_index_desc"),
                            max_value=16,
                            min_value=0,
                            step=1,
                        ),
                        _plugin_config_field(
                            "infer_max_side",
                            tr("moondream_infer_max_side"),
                            "integer",
                            default=512,
                            description=tr("moondream_infer_max_side_desc"),
                            max_value=8192,
                            min_value=0,
                            step=128,
                        ),
                    ],
                    "id": "triggers",
                    "title": tr("moondream_triggers_title"),
                },
                {
                    "fields": [
                        _plugin_config_field(
                            "question_screen_diff",
                            tr("moondream_q_screen_diff"),
                            "textarea",
                            default="",
                            placeholder="screen thumbnail changed a lot since last successful capture",
                            span="full",
                        ),
                        _plugin_config_field(
                            "question_foreground",
                            tr("moondream_q_foreground"),
                            "textarea",
                            default="",
                            placeholder="focused window changed (Windows)",
                            span="full",
                        ),
                        _plugin_config_field(
                            "question_new_window",
                            tr("moondream_q_new_window"),
                            "textarea",
                            default="",
                            placeholder="new top-level window opened",
                            span="full",
                        ),
                        _plugin_config_field(
                            "question_mouse",
                            tr("moondream_q_mouse"),
                            "textarea",
                            default="",
                            placeholder="user moved mouse beyond threshold",
                            span="full",
                        ),
                        _plugin_config_field(
                            "question",
                            tr("moondream_q_unified"),
                            "textarea",
                            default="",
                            placeholder="Legacy: one English prompt for all triggers only if the four fields above are empty",
                            span="full",
                        ),
                        _plugin_config_field(
                            "message_prefix",
                            tr("moondream_message_prefix"),
                            "text",
                            default="[Screen] ",
                            placeholder=tr("moondream_message_prefix_ph"),
                            span="full",
                        ),
                    ],
                    "id": "prompts",
                    "title": tr("moondream_prompts_title"),
                },
            ],
            "values": asdict(cfg),
        }
    if plugin_id == "com.shinsekai.playwright_browser" and page_id == "playwright_browser":
        from dataclasses import asdict

        from plugins.playwright_browser.config_model import default_config_path, load_config

        cfg = load_config(default_config_path(root))
        cfg.clamp()
        return {
            "description": tr("playwright_desc"),
            "restartHint": tr("playwright_restart_hint"),
            "schema": [
                {
                    "fields": [
                        _plugin_config_field(
                            "browser_type",
                            tr("playwright_browser_type"),
                            "select",
                            default="chromium",
                            options=[
                                (tr("playwright_opt_chromium"), "chromium"),
                                (tr("playwright_opt_firefox"), "firefox"),
                                (tr("playwright_opt_webkit"), "webkit"),
                                (tr("playwright_opt_msedge"), "msedge"),
                                (tr("playwright_opt_chrome"), "chrome"),
                            ],
                        ),
                        _plugin_config_field(
                            "headless",
                            tr("playwright_headless"),
                            "boolean",
                            default=True,
                        ),
                    ],
                    "id": "browser",
                    "title": tr("playwright_title"),
                },
            ],
            "values": asdict(cfg),
        }
    return None


def _save_builtin_plugin_config(plugin_id: str, page_id: str, values: dict[str, Any]) -> None:
    def _float_value(key: str, default: float) -> float:
        raw = values.get(key, default)
        if raw is None or raw == "":
            return default
        return float(raw)

    def _int_value(key: str, default: int) -> int:
        raw = values.get(key, default)
        if raw is None or raw == "":
            return default
        return int(raw)

    root = _plugin_data_root(plugin_id)
    if plugin_id == "com.shinsekai.moondream_vision" and page_id == "moondream_vision":
        from plugins.moondream_vision.config_model import (
            MoondreamVisionConfig,
            default_config_path,
            save_config,
        )

        cfg = MoondreamVisionConfig(
            enabled=bool(values.get("enabled", False)),
            model_id=str(values.get("model_id") or "vikhyatk/moondream2").strip() or "vikhyatk/moondream2",
            revision=str(values.get("revision") or "").strip(),
            cache_dir=str(values.get("cache_dir") or "").strip(),
            device=str(values.get("device") or "auto").strip().lower(),
            quantization=str(values.get("quantization") or "none").strip().lower(),
            motion_poll_sec=_float_value("motion_poll_sec", MoondreamVisionConfig.motion_poll_sec),
            diff_threshold=_float_value("diff_threshold", MoondreamVisionConfig.diff_threshold),
            mouse_move_percent=_float_value("mouse_move_percent", MoondreamVisionConfig.mouse_move_percent),
            interval_sec=_float_value("interval_sec", MoondreamVisionConfig.interval_sec),
            monitor_index=_int_value("monitor_index", MoondreamVisionConfig.monitor_index),
            infer_max_side=_int_value("infer_max_side", MoondreamVisionConfig.infer_max_side),
            question=str(values.get("question") or "").strip(),
            question_screen_diff=str(values.get("question_screen_diff") or "").strip(),
            question_mouse=str(values.get("question_mouse") or "").strip(),
            question_new_window=str(values.get("question_new_window") or "").strip(),
            question_foreground=str(values.get("question_foreground") or "").strip(),
            message_prefix=str(values.get("message_prefix") or MoondreamVisionConfig.message_prefix),
        )
        save_config(default_config_path(root), cfg)
        return

    if plugin_id == "com.shinsekai.playwright_browser" and page_id == "playwright_browser":
        from plugins.playwright_browser import browser
        from plugins.playwright_browser.config_model import (
            PlaywrightBrowserConfig,
            default_config_path,
            save_config,
        )

        cfg = PlaywrightBrowserConfig(
            browser_type=str(values.get("browser_type") or "chromium").strip().lower(),
            headless=bool(values.get("headless", True)),
        )
        save_config(default_config_path(root), cfg)
        browser.set_plugin_root(str(root))
        return

    raise KeyError(f"plugin page config not supported: {plugin_id}/{page_id}")
