"""Unit tests for SessionBehavior InteractionPolicy window_topbar policy."""

from __future__ import annotations

import pytest

from sdk.session_behavior import InteractionPolicy


def test_interaction_policy_window_topbar_normalization() -> None:
    assert InteractionPolicy().window_topbar == "auto"
    assert InteractionPolicy().to_camel_dict()["windowTopbar"] == "auto"
    assert InteractionPolicy(window_topbar="show").window_topbar == "show"
    assert InteractionPolicy(window_topbar="hide").window_topbar == "hide"
    assert InteractionPolicy(window_topbar=" SHOW ").window_topbar == "show"  # type: ignore[arg-type]
    assert InteractionPolicy(window_topbar=True).window_topbar == "show"  # type: ignore[arg-type]
    assert InteractionPolicy(window_topbar=False).window_topbar == "hide"  # type: ignore[arg-type]
    assert InteractionPolicy(window_topbar=None).window_topbar == "auto"  # type: ignore[arg-type]
    assert InteractionPolicy(window_topbar="hide").to_camel_dict()["windowTopbar"] == "hide"

    with pytest.raises(ValueError, match="window_topbar"):
        InteractionPolicy(window_topbar="always")  # type: ignore[arg-type]
