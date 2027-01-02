"""Unit tests for SDK stage layer slot contracts and option normalization."""

from __future__ import annotations

import pytest

from sdk.stage_layers import (
    PLUGIN_ALLOWED_STAGE_SLOTS,
    PLUGIN_REPLACEABLE_LAYERS,
    STAGE_LAYER_SLOTS,
    extract_stage_layer_options,
    normalize_stage_layer_options,
)


def test_stage_layer_slot_and_replaceable_whitelists() -> None:
    assert PLUGIN_ALLOWED_STAGE_SLOTS < STAGE_LAYER_SLOTS
    for host_reserved in ("dialog", "controls", "chrome", "drawer", "modal"):
        assert host_reserved in STAGE_LAYER_SLOTS
        assert host_reserved not in PLUGIN_ALLOWED_STAGE_SLOTS

    for protected in ("top-tools", "input", "dialog-stack", "desktop-resize", "busy", "notification"):
        assert protected not in PLUGIN_REPLACEABLE_LAYERS


def test_normalize_stage_layer_options_clamps_orders_and_normalizes_regions() -> None:
    assert normalize_stage_layer_options() == {}

    normalized = normalize_stage_layer_options(
        slot="HUD",
        order=95,
        replaces=("background", "sprites", "background"),
        pointer_mode="NONE",
        region={"kind": "dock", "anchor": "top-right", "width": "320px", "height": "240px"},
        chrome="pill",
        keep_mounted=False,
        opaque_surface=True,
    )
    assert normalized == {
        "slot": "hud",
        "order": 79,
        "replaces": ["background", "sprites"],
        "pointerMode": "none",
        "region": {
            "kind": "dock",
            "anchor": "top-right",
            "width": "320px",
            "height": "240px",
        },
        "chrome": "pill",
        "keepMounted": False,
        "opaqueSurface": True,
    }

    assert normalize_stage_layer_options(slot="backdrop", order=-10, region="safe") == {
        "slot": "backdrop",
        "order": 0,
        "region": {"kind": "safe"},
    }
    assert normalize_stage_layer_options(slot="scene", order=250, region="full") == {
        "slot": "scene",
        "order": 99,
        "region": {"kind": "full"},
    }
    assert normalize_stage_layer_options(
        region={"kind": "rect", "left": 10, "top": 20, "width": 300, "height": 200}
    ) == {
        "region": {"kind": "rect", "left": 10.0, "top": 20.0, "width": 300.0, "height": 200.0}
    }


def test_normalize_stage_layer_options_rejects_disallowed_slots_and_replaces() -> None:
    for disallowed_slot in ("chrome", "controls", "dialog", "modal", "drawer", "unknown"):
        with pytest.raises(ValueError, match="Unsupported plugin stage layer slot"):
            normalize_stage_layer_options(slot=disallowed_slot)

    for protected in ("input", "top-tools", "dialog-stack", "modal"):
        with pytest.raises(ValueError, match="cannot replace"):
            normalize_stage_layer_options(replaces=[protected])

    with pytest.raises(TypeError, match="sequence"):
        normalize_stage_layer_options(replaces="sprites")

    with pytest.raises(ValueError, match="integer"):
        normalize_stage_layer_options(order=True)

    with pytest.raises(ValueError, match="dock anchor"):
        normalize_stage_layer_options(region={"kind": "dock", "anchor": "middle-nowhere"})

    with pytest.raises(ValueError, match="width"):
        normalize_stage_layer_options(
            region={"kind": "dock", "anchor": "top-left", "width": "10px; position:fixed"}
        )


def test_extract_stage_layer_options_supports_nested_and_flat_non_strict_folding() -> None:
    extracted = extract_stage_layer_options(
        {
            "stageLayer": {"slot": "underlay", "order": 15, "chrome": "none"},
            "replaces": ["ambient-back"],
            "pointer_mode": "none",
        }
    )
    assert extracted == {
        "slot": "underlay",
        "order": 15,
        "replaces": ["ambient-back"],
        "pointerMode": "none",
        "chrome": "none",
    }

    lenient = extract_stage_layer_options(
        {
            "slot": "chrome",
            "order": "bad",
            "replaces": ["sprites", "input"],
            "region": {"kind": "dock", "anchor": "bad"},
            "chrome": "pill",
        },
        strict=False,
    )
    assert lenient == {
        "replaces": ["sprites"],
        "chrome": "pill",
    }
