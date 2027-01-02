from __future__ import annotations

import json
import zipfile
from pathlib import Path

import pytest

from sdk.chat_ui_theme import (
    MANIFEST_NAME,
    _main,
    classify_asset_kind,
    locate_manifest_root,
    pack_theme,
    safe_extract,
    slugify_theme_id,
    validate_manifest,
    validate_theme_dir,
)


def _valid_manifest() -> dict:
    return {
        "schema": 1,
        "id": "valid-theme",
        "name": {"en": "Valid"},
        "author": "Tester",
        "version": "1.0.0",
        "description": "Demo theme",
        "preview": "assets/preview.png",
        "tokens": {
            "global": {"themeColor": "#123456", "fontFamily": "Arial", "scrimOpacity": 0.65},
            "fonts": [{"family": "Demo", "src": "assets/demo.woff2", "weight": 400}],
            "dialog": {
                "backdropBlurPx": 20,
                "background": "rgba(1,2,3,0.8)",
                "backgroundImage": "assets/dialog.png",
                "chrome": "panel",
                "ctcColor": "#00f5ff",
                "frameImage": "assets/dialog-frame.svg",
                "frameOutsetPx": 5,
                "frameSlice": 36,
                "frameWidthPx": 14,
                "heightPx": 120,
                "letterSpacingEm": 0.04,
                "lineHeight": 1.65,
                "nameInputGapVh": 20,
                "offsetY": -10,
                "padding": 16,
                "paddingInlinePx": 64,
                "sheen": "none",
                "textAlign": "justify",
                "textShadow": "0 1px 2px rgba(0,0,0,0.3)",
                "widthPct": 80,
            },
            "options": {
                "active": {"background": "rgba(40,40,40,0.9)"},
                "hover": {"color": "#ffffff"},
                "icon": "none",
                "placement": "center",
                "textShadow": "0 1px 2px rgba(0,0,0,0.4)",
                "widthMode": "fixed",
            },
            "input": {
                "bottomInsetPx": 8,
                "fieldBackground": "rgba(20,20,20,0.7)",
                "fieldBorderRadius": "10px",
                "layout": "default",
                "microphoneImage": "assets/microphone.png",
                "sendPlacement": "outside",
            },
            "toolbar": {"placement": "input-top", "reveal": "always"},
            "name": {
                "align": "left",
                "decoration": "none",
                "fontFamily": "Demo",
                "hideWhenStartOption": False,
                "overlapPx": 14,
                "sheen": "none",
                "textShadow": "0 1px 2px rgba(0,0,0,0.2)",
            },
            "typewriter": {"cps": 25, "sound": "assets/type.wav"},
        },
    }


def _write_theme(root: Path, manifest: dict | None = None) -> Path:
    theme_dir = root / "theme"
    assets = theme_dir / "assets"
    assets.mkdir(parents=True)
    data = manifest or _valid_manifest()
    (theme_dir / MANIFEST_NAME).write_text(json.dumps(data), encoding="utf-8")
    for name in (
        "preview.png",
        "demo.woff2",
        "dialog-frame.svg",
        "dialog.png",
        "microphone.png",
        "type.wav",
    ):
        (assets / name).write_bytes(b"asset")
    return theme_dir


def test_slugify_and_validate_manifest_normalizes_rich_theme() -> None:
    assert slugify_theme_id(" Demo Theme! ") == "demo-theme"
    assert slugify_theme_id("!!!") == "theme"
    assert classify_asset_kind("assets/panel.png") == "image"
    assert classify_asset_kind("fonts/font.woff2") == "font"
    assert classify_asset_kind("sfx/type.wav") == "audio"
    assert classify_asset_kind("notes/readme.txt") is None

    result = validate_manifest(_valid_manifest())

    assert result.ok is True
    assert result.normalized["author"] == "Tester"
    assert result.normalized["preview"] == "assets/preview.png"
    assert result.normalized["tokens"]["global"]["scrimOpacity"] == 0.65
    assert result.normalized["tokens"]["dialog"]["chrome"] == "panel"
    assert result.normalized["tokens"]["dialog"]["backdropBlurPx"] == 20
    assert result.normalized["tokens"]["dialog"]["ctcColor"] == "#00f5ff"
    assert result.normalized["tokens"]["dialog"]["lineHeight"] == 1.65
    assert result.normalized["tokens"]["dialog"]["letterSpacingEm"] == 0.04
    assert result.normalized["tokens"]["dialog"]["sheen"] == "none"
    assert result.normalized["tokens"]["dialog"]["textAlign"] == "justify"
    assert result.normalized["tokens"]["dialog"]["frameOutsetPx"] == 5
    assert result.normalized["tokens"]["dialog"]["frameWidthPx"] == 14
    assert result.normalized["tokens"]["dialog"]["paddingInlinePx"] == 64
    assert result.normalized["tokens"]["options"]["active"]["background"] == "rgba(40,40,40,0.9)"
    assert result.normalized["tokens"]["input"]["sendPlacement"] == "outside"
    assert result.normalized["tokens"]["input"]["bottomInsetPx"] == 8
    assert result.normalized["tokens"]["input"]["microphoneImage"] == "assets/microphone.png"
    assert result.normalized["tokens"]["name"]["overlapPx"] == 14
    assert result.normalized["tokens"]["name"]["decoration"] == "none"
    assert result.normalized["tokens"]["name"]["sheen"] == "none"
    assert result.normalized["tokens"]["typewriter"]["sound"] == "assets/type.wav"


@pytest.mark.parametrize(
    "manifest",
    [
        None,
        {"schema": 2, "id": "bad", "name": {"en": "Bad"}, "tokens": {}},
        {"schema": 1, "id": "-bad", "name": {"en": "Bad"}, "tokens": {}},
        {"schema": 1, "id": "bad", "name": {}, "tokens": {}},
        {"schema": 1, "id": "bad", "name": {"en": "Bad"}, "tokens": []},
        {
            "schema": 1,
            "id": "bad",
            "name": {"en": "Bad"},
            "tokens": {"dialog": {"background": "red; position:absolute"}},
        },
        {
            "schema": 1,
            "id": "bad",
            "name": {"en": "Bad"},
            "tokens": {"typewriter": {"sound": "../escape.wav"}},
            "preview": "https://example.test/preview.png",
        },
    ],
)
def test_validate_manifest_rejects_invalid_shapes(manifest) -> None:
    result = validate_manifest(manifest)

    assert result.ok is False
    assert result.errors


@pytest.mark.parametrize(
    "tokens",
    [
        {"send": {"backgroundSlice": [12, 24, 36, 48]}},
        {"send": {"frameOutsetPx": 2}},
        {"options": {"hover": {"frameWidthPx": 8}}},
    ],
)
def test_validate_manifest_rejects_frames_on_components_without_frame_layers(tokens: dict) -> None:
    manifest = _valid_manifest()
    manifest["tokens"] = tokens

    result = validate_manifest(manifest)

    assert result.ok is False
    assert any("不是规范允许的字段" in error for error in result.errors)


def test_validate_manifest_ignores_removed_logs_block_and_clamps_group_b_bounds() -> None:
    manifest = _valid_manifest()
    manifest["tokens"] = {
        "global": {"scrimOpacity": 2.5},
        "dialog": {
            "backdropBlurPx": 99,
            "ctcColor": "red; position:absolute",
            "letterSpacingEm": -0.2,
            "lineHeight": 9.0,
            "textAlign": "right",
        },
        "send": {"frameImage": "assets/legacy.svg", "frameSlice": 24},
        "logs": {"line": {"frameImage": "assets/legacy.svg", "frameSlice": 16}},
    }

    result = validate_manifest(manifest)

    assert result.ok is False
    assert any("ctcColor" in err for err in result.errors)
    assert any("tokens.logs 已移除" in warn for warn in result.warnings)
    assert "logs" not in result.normalized["tokens"]

    manifest["tokens"]["dialog"]["ctcColor"] = "#7edcf5"
    clean_result = validate_manifest(manifest)
    assert clean_result.ok is True
    assert clean_result.normalized["tokens"]["global"]["scrimOpacity"] == 1.0
    assert clean_result.normalized["tokens"]["dialog"]["backdropBlurPx"] == 32
    assert clean_result.normalized["tokens"]["dialog"]["letterSpacingEm"] == -0.02
    assert clean_result.normalized["tokens"]["dialog"]["lineHeight"] == 2.4
    assert clean_result.normalized["tokens"]["dialog"]["textAlign"] == "right"
    assert clean_result.normalized["tokens"]["send"]["frameImage"] == "assets/legacy.svg"
    assert "logs" not in clean_result.normalized["tokens"]


def test_validate_manifest_normalizes_independent_background_slices() -> None:
    manifest = _valid_manifest()
    manifest["tokens"]["dialog"]["backgroundSlice"] = [-10, 24, 250, 48]

    result = validate_manifest(manifest)

    assert result.ok is True
    assert result.normalized["tokens"]["dialog"]["backgroundSlice"] == [1, 24, 200, 48]


@pytest.mark.parametrize("background_slice", [[12, 24], [12, 24, "invalid", 48]])
def test_validate_manifest_rejects_invalid_independent_background_slices(background_slice: list) -> None:
    manifest = _valid_manifest()
    manifest["tokens"]["dialog"]["backgroundSlice"] = background_slice

    result = validate_manifest(manifest)

    assert result.ok is False
    assert any("backgroundSlice" in error for error in result.errors)


def test_validate_manifest_normalizes_independent_frame_slices() -> None:
    manifest = _valid_manifest()
    manifest["tokens"]["dialog"]["frameSlice"] = [-10, 24, 250, 48]

    result = validate_manifest(manifest)

    assert result.ok is True
    assert result.normalized["tokens"]["dialog"]["frameSlice"] == [1, 24, 200, 48]


def test_validate_manifest_rejects_invalid_frame_slice_array() -> None:
    manifest = _valid_manifest()
    manifest["tokens"]["dialog"]["frameSlice"] = [12, 24]

    result = validate_manifest(manifest)

    assert result.ok is False
    assert any("frameSlice" in error for error in result.errors)


def test_validate_theme_dir_warns_for_missing_assets_and_reports_bad_json(tmp_path: Path) -> None:
    theme_dir = _write_theme(tmp_path)
    (theme_dir / "assets" / "dialog.png").unlink()

    result = validate_theme_dir(theme_dir)

    assert result.ok is True
    assert any("assets/dialog.png" in warning for warning in result.warnings)

    broken = tmp_path / "broken"
    broken.mkdir()
    (broken / MANIFEST_NAME).write_text("{", encoding="utf-8")
    assert validate_theme_dir(broken).ok is False
    assert validate_theme_dir(tmp_path / "missing").ok is False


def test_pack_theme_extracts_safely_and_locates_manifest_root(tmp_path: Path) -> None:
    theme_dir = _write_theme(tmp_path)
    output = tmp_path / "dist" / "theme.zip"

    assert pack_theme(theme_dir, output) == output
    assert output.is_file()

    extracted = tmp_path / "extracted"
    assert safe_extract(output, extracted) == extracted
    assert locate_manifest_root(extracted) == extracted

    nested = tmp_path / "nested"
    nested_theme = nested / "one"
    nested_theme.mkdir(parents=True)
    (nested_theme / MANIFEST_NAME).write_text("{}", encoding="utf-8")
    assert locate_manifest_root(nested) == nested_theme
    assert locate_manifest_root(tmp_path / "dist") is None


def test_safe_extract_rejects_zip_slip_entries(tmp_path: Path) -> None:
    zip_path = tmp_path / "bad.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("../escape.txt", "bad")

    with pytest.raises(ValueError, match="路径穿越"):
        safe_extract(zip_path, tmp_path / "out")


def test_pack_theme_rejects_invalid_manifest(tmp_path: Path) -> None:
    theme_dir = _write_theme(
        tmp_path,
        {"schema": 1, "id": "bad", "name": {"en": "Bad"}, "tokens": {"unknown": {}}},
    )

    with pytest.raises(ValueError, match="主题校验失败"):
        pack_theme(theme_dir, tmp_path / "bad.zip")


def test_cli_validate_and_pack_return_codes(tmp_path: Path, capsys) -> None:
    theme_dir = _write_theme(tmp_path)
    output = tmp_path / "theme.zip"

    assert _main(["validate", str(theme_dir)]) == 0
    assert "OK" in capsys.readouterr().out
    assert _main(["pack", str(theme_dir), "-o", str(output)]) == 0
    assert "packed ->" in capsys.readouterr().out

    broken = tmp_path / "broken-cli"
    broken.mkdir()
    assert _main(["validate", str(broken)]) == 1
    assert "FAILED" in capsys.readouterr().out
