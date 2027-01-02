from __future__ import annotations

from sdk.chat_ui_theme import validate_manifest


def _manifest(tokens: dict) -> dict:
    return {"schema": 1, "id": "status-theme", "name": {"en": "Status"}, "tokens": tokens}


def test_top_tools_and_status_blocks_are_accepted_and_clamped() -> None:
    result = validate_manifest(
        _manifest(
            {
                "topTools": {
                    "background": "rgba(16, 20, 56, 0.9)",
                    "color": "#ffffff",
                    "labelColor": "#c4d0ff",
                    "buttonBackground": "rgba(255, 255, 255, 0.1)",
                    "buttonColor": "#f4f7ff",
                    "backdropBlurPx": 99,
                },
                "status": {
                    "background": "#101438",
                    "accentColor": "#7b8cff",
                    "voiceColor": "#f48fb1",
                    "mediaColor": "#a78bfa",
                    "toolColor": "#60a5fa",
                    "systemColor": "#e8c97a",
                    "errorColor": "#ff5c7a",
                    "textSizePx": 40,
                },
            }
        )
    )

    assert result.ok, result.errors
    tokens = result.normalized["tokens"]
    assert tokens["topTools"]["labelColor"] == "#c4d0ff"
    assert tokens["topTools"]["backdropBlurPx"] == 32
    assert tokens["status"]["voiceColor"] == "#f48fb1"
    assert tokens["status"]["textSizePx"] == 20


def test_status_blocks_reject_unknown_fields_frames_and_unsafe_values() -> None:
    result = validate_manifest(
        _manifest(
            {
                "topTools": {"labelColor": "red; top: 0", "frameWidthPx": 12},
                "status": {"voiceColor": "url(x)", "unknownField": 1, "textSizePx": "big"},
            }
        )
    )

    assert not result.ok
    joined = "\n".join(result.errors)
    assert "tokens.topTools.labelColor" in joined
    assert "tokens.topTools.frameWidthPx" in joined
    assert "tokens.status.voiceColor" in joined
    assert "tokens.status.unknownField" in joined
    assert "tokens.status.textSizePx" in joined


def test_status_flow_wording_and_surface_colour_are_theme_options() -> None:
    result = validate_manifest(
        _manifest(
            {
                "global": {"surfaceColor": "#10143a"},
                "status": {"flow": True, "wording": "character"},
            }
        )
    )

    assert result.ok, result.errors
    tokens = result.normalized["tokens"]
    assert tokens["global"]["surfaceColor"] == "#10143a"
    assert tokens["status"] == {"flow": True, "wording": "character"}


def test_status_flow_and_wording_reject_other_values() -> None:
    result = validate_manifest(_manifest({"status": {"flow": "yes", "wording": "cute"}}))

    assert not result.ok
    assert any("tokens.status.flow" in error for error in result.errors)
    assert any("tokens.status.wording" in error for error in result.errors)


def test_preview_text_is_kept_per_language():
    manifest = {
        "schema": 1,
        "id": "preview-text-theme",
        "name": {"zh_CN": "示例"},
        "tokens": {},
        "previewText": {"zh_CN": "快说句话试试看吧～"},
    }
    result = validate_manifest(manifest)
    assert result.ok, result.errors
    assert result.normalized["previewText"] == {"zh_CN": "快说句话试试看吧～"}


def test_preview_text_must_be_a_language_map():
    manifest = {
        "schema": 1,
        "id": "preview-text-theme",
        "name": {"zh_CN": "示例"},
        "tokens": {},
        "previewText": "快说句话试试看吧～",
    }
    result = validate_manifest(manifest)
    assert not result.ok
    assert any("previewText" in error for error in result.errors)


def test_dialog_bleed_is_a_boolean_switch():
    manifest = {"schema": 1, "id": "bleed-theme", "name": {"zh_CN": "示例"}, "tokens": {"dialog": {"bleed": True}}}
    result = validate_manifest(manifest)
    assert result.ok, result.errors
    assert result.normalized["tokens"]["dialog"]["bleed"] is True

    manifest["tokens"]["dialog"]["bleed"] = "yes"
    result = validate_manifest(manifest)
    assert not result.ok
    assert any("bleed" in error for error in result.errors)


def test_toolbar_captions_is_a_boolean_switch():
    manifest = {"schema": 1, "id": "caption-theme", "name": {"zh_CN": "示例"}, "tokens": {"toolbar": {"captions": True}}}
    result = validate_manifest(manifest)
    assert result.ok, result.errors
    assert result.normalized["tokens"]["toolbar"]["captions"] is True

    manifest["tokens"]["toolbar"]["captions"] = 1
    result = validate_manifest(manifest)
    assert not result.ok
    assert any("captions" in error for error in result.errors)
