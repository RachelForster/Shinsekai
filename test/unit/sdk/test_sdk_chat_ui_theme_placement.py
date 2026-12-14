"""tokens.<element>.dock / .motion and tokens.tiers of a chat_ui theme."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict

from sdk.chat_ui_theme import MANIFEST_NAME, validate_manifest, validate_theme_dir


def _manifest(tokens: Dict[str, Any]) -> Dict[str, Any]:
    return {"schema": 1, "id": "placement-test", "name": {"en": "Placement"}, "tokens": tokens}


def test_dock_and_motion_are_kept_and_clamped() -> None:
    result = validate_manifest(
        _manifest(
            {
                "topTools": {
                    "dock": {"anchor": "bottom-left", "offsetX": 9999, "offsetY": -8},
                    "motion": {"enter": "fade", "durationMs": 5000, "distancePx": 12},
                }
            }
        )
    )
    assert result.ok, result.errors
    top_tools = result.normalized["tokens"]["topTools"]
    assert top_tools["dock"] == {"anchor": "bottom-left", "offsetX": 600, "offsetY": -8}
    assert top_tools["motion"] == {"enter": "fade", "durationMs": 800, "distancePx": 12}


def test_dock_does_not_replace_the_input_layout_field() -> None:
    result = validate_manifest(_manifest({"input": {"layout": "pill", "dock": {"offsetY": 4}}}))
    assert result.ok, result.errors
    assert result.normalized["tokens"]["input"] == {"layout": "pill", "dock": {"offsetY": 4}}


def test_dock_rejects_unknown_anchor_and_fields() -> None:
    result = validate_manifest(_manifest({"dialog": {"dock": {"anchor": "nowhere", "spin": 1}}}))
    assert not result.ok
    assert any("dock.anchor" in error for error in result.errors)
    assert any("dock.spin" in error for error in result.errors)


def test_tiers_validate_like_top_level_blocks() -> None:
    result = validate_manifest(
        _manifest(
            {
                "dialog": {"heightPx": 118},
                "tiers": {
                    "phone": {"dialog": {"heightPx": 9999, "dock": {"offsetY": -12}}, "toolbar": {"placement": "input-top"}},
                    "compact": {"name": {"textSizePx": 12}},
                },
            }
        )
    )
    assert result.ok, result.errors
    tiers = result.normalized["tokens"]["tiers"]
    assert tiers["phone"]["dialog"] == {"heightPx": 260, "dock": {"offsetY": -12}}
    assert tiers["phone"]["toolbar"] == {"placement": "input-top"}
    assert tiers["compact"]["name"] == {"textSizePx": 12}


def test_tiers_reject_unknown_tier_and_blocks_that_cannot_vary() -> None:
    result = validate_manifest(_manifest({"tiers": {"huge": {}, "phone": {"fonts": [], "dialog": {"bogus": 1}}}}))
    assert not result.ok
    joined = "\n".join(result.errors)
    assert "tokens.tiers.huge" in joined
    assert "tokens.tiers.phone.fonts" in joined
    assert "tokens.tiers.phone: tokens.dialog.bogus" in joined


def test_decor_and_panel_are_validated():
    manifest = {
        "schema": 1,
        "id": "decor-test",
        "name": {"en": "Decor"},
        "tokens": {
            "dialog": {"overlayImage": "petals.svg", "overlayImage2": "../x.svg", "overlayOpacity": 3},
            "input": {"topLine": "linear-gradient(90deg, transparent, #fff)"},
            "panel": {"background": "rgba(1, 2, 3, 0.9)", "bogus": 1},
        },
    }
    result = validate_manifest(manifest)
    assert not result.ok
    assert any("overlayImage2" in error for error in result.errors)
    assert any("tokens.panel.bogus" in error for error in result.errors)
    tokens = result.normalized["tokens"]
    assert tokens["dialog"] == {"overlayImage": "petals.svg", "overlayOpacity": 1.0}
    assert tokens["input"]["topLine"].startswith("linear-gradient")
    assert tokens["panel"] == {"background": "rgba(1, 2, 3, 0.9)"}


def test_theme_dir_warns_for_missing_decor_pictures(tmp_path: Path) -> None:
    tokens = {
        "dialog": {"overlayImage": "assets/petals.svg", "overlayImage2": "assets/haze.svg", "ctcImage": "assets/ctc.png"},
        "tiers": {"phone": {"dialog": {"overlayImage": "assets/phone-petals.svg"}}},
    }
    (tmp_path / MANIFEST_NAME).write_text(json.dumps(_manifest(tokens)), encoding="utf-8")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "petals.svg").write_text("<svg/>", encoding="utf-8")

    result = validate_theme_dir(tmp_path)

    assert result.ok
    missing = "\n".join(result.warnings)
    for ref in ("assets/haze.svg", "assets/ctc.png", "assets/phone-petals.svg"):
        assert ref in missing
    assert "assets/petals.svg" not in missing
