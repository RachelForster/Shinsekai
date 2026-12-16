"""Shared fixtures for bridge transport tests."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _restore_global_ui_language():
    """Bridge routes call ``init_i18n`` when a saved config changes ``ui_language``.

    That mutates the process-global language, so restore it after each test to
    keep later tests (which expect the default zh_CN messages) order-independent.
    """
    import i18n

    saved = i18n._current
    try:
        yield
    finally:
        i18n._current = saved
