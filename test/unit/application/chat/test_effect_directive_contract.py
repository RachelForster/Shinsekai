"""Cross-layer contract guard between advertised effect_modes, YAML prompts, and StageEffectController."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from application.chat.build_effect_context import build_effect_context
from application.chat.presentation.effect_controller import StageEffectController
from application.chat.presentation.effect_resolution import (
    EffectCatalog,
    parse_effect_directive,
)
from core.effects import AmbientEffectAsset, ImageEffectAsset, effect_modes

REPO_ROOT = Path(__file__).resolve().parents[4]


def _make_controller(events: list[dict[str, object]]) -> StageEffectController:
    catalog = EffectCatalog(
        audio_map={"rain": "rain.wav"},
        image_map={"flash": ImageEffectAsset("flash.png", "")},
        ambient_map={"rain": AmbientEffectAsset("rain.webm", "rain.wav", "back")},
    )
    return StageEffectController(
        emit=events.append,
        media_url=lambda path: f"media://{path}",
        remove_sprite=lambda _name: None,
        catalog_provider=lambda: catalog,
    )


@pytest.mark.parametrize(
    ("has_image", "has_ambient", "target_label", "expected_event_prefixes"),
    [
        (False, False, "rain", {"before": "effect.play", "after": "effect.play", "loop": "effect.loop.start", "stop": "effect.loop.stop"}),
        (True, False, "flash", {"before": "effect.image.show", "after": "effect.image.show"}),
        (False, True, "rain", {"ambient": "ambient.start", "shelter": "ambient.layer", "expose": "ambient.layer", "ambient-stop": "ambient.stop"}),
    ],
)
def test_every_advertised_effect_mode_dispatches_to_matching_domain(
    has_image: bool,
    has_ambient: bool,
    target_label: str,
    expected_event_prefixes: dict[str, str],
) -> None:
    modes = effect_modes(has_image=has_image, has_ambient=has_ambient)
    assert set(modes) == set(expected_event_prefixes)

    events: list[dict[str, object]] = []
    controller = _make_controller(events)

    for mode in modes:
        raw_directive = f"{mode}:{target_label}"
        parsed = parse_effect_directive(raw_directive)
        assert parsed is not None, f"Failed to parse advertised mode {raw_directive!r}"
        if mode in ("before", "after"):
            assert parsed.mode == "once"
            assert parsed.timing == mode
        else:
            assert parsed.mode == mode

        events.clear()
        if mode == "ambient" and controller._ambient.ambient_effects:
            controller._ambient.stop_all_ambient_effects()
            events.clear()
        if mode == "shelter":
            controller.resolve_effect(f"expose:{target_label}", {}, after_dialog=False)
            events.clear()
        elif mode == "expose":
            controller.resolve_effect(f"shelter:{target_label}", {}, after_dialog=False)
            events.clear()
        elif mode == "ambient-stop":
            controller.resolve_effect(f"ambient:{target_label}", {}, after_dialog=False)
            assert controller.resolve_effect(f"stop:{target_label}", {}, after_dialog=False) is False
            events.clear()
        if mode == "stop":
            controller.resolve_effect(f"loop:{target_label}", {}, after_dialog=False)
            events.clear()

        handled = controller.resolve_effect(
            raw_directive,
            {},
            after_dialog=(mode == "after"),
        )
        assert handled is True, f"Controller rejected advertised mode {raw_directive!r}"
        assert events, f"Controller emitted no events for {raw_directive!r}"
        assert events[-1]["type"] == expected_event_prefixes[mode]


def test_build_effect_context_ambient_lifecycle_round_trip() -> None:
    reader = SimpleNamespace(
        list_effects=lambda: [
            SimpleNamespace(
                name="Weather",
                audio_tags="",
                audio_list=[],
                image_tags="",
                image_list=[],
                image_audio_list=[],
                ambient_tags="Ambient 1: rain\n",
                ambient_list=["rain.webm"],
                ambient_audio_list=["rain.wav"],
                ambient_layers=["front"],
            )
        ]
    )
    ctx = build_effect_context(reader, ["Weather"])
    assert len(ctx.catalog) == 1
    item = ctx.catalog[0]
    assert item.modes == ("ambient", "shelter", "expose", "ambient-stop")

    events: list[dict[str, object]] = []
    controller = StageEffectController(
        emit=events.append,
        media_url=lambda path: f"media://{path}",
        remove_sprite=lambda _name: None,
        catalog_provider=lambda: EffectCatalog(ambient_map=ctx.ambient_keyword_map),
    )

    assert controller.resolve_effect(f"{item.modes[0]}:{item.label}", {}) is True
    assert controller.resolve_effect(f"{item.modes[1]}:{item.label}", {}) is True
    assert controller.resolve_effect(f"{item.modes[2]}:{item.label}", {}) is True
    assert controller.resolve_effect(f"stop:{item.label}", {}) is False
    assert controller.resolve_effect(f"{item.modes[3]}:{item.label}", {}) is True
    assert [ev["type"] for ev in events] == [
        "ambient.start",
        "ambient.layer",
        "ambient.layer",
        "ambient.stop",
    ]
    assert controller._ambient.ambient_effects == {}


@pytest.mark.parametrize("locale", ["zh_CN", "en", "ja"])
def test_dialog_yaml_documents_ambient_stop_contract(locale: str) -> None:
    catalog_path = REPO_ROOT / "ai" / "llm" / "template" / "catalog" / locale / "dialog.yaml"
    data = yaml.safe_load(catalog_path.read_text(encoding="utf-8"))
    r_effect = str(data.get("r_effect") or "")
    assert "ambient-stop:" in r_effect
    assert "ambient-stop-all" in r_effect
