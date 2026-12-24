"""CLI entry point for ``python -m sdk.chat_ui_theme``."""

from __future__ import annotations

from .archive import _main

if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(_main())
