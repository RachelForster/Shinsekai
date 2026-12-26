import pytest

from core.messaging.busy_kind import BUSY_KINDS, DEFAULT_BUSY_KIND, normalize_busy_kind


@pytest.mark.parametrize("kind", sorted(BUSY_KINDS))
def test_known_kinds_pass_through(kind: str) -> None:
    assert normalize_busy_kind(kind) == kind


@pytest.mark.parametrize("kind", [None, "", "  ", "unknown", 3])
def test_missing_or_unknown_kinds_fall_back_to_reply(kind: object) -> None:
    assert normalize_busy_kind(kind) == DEFAULT_BUSY_KIND


def test_kind_is_case_and_space_insensitive() -> None:
    assert normalize_busy_kind("  Voice ") == "voice"
