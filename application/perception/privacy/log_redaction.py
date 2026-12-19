"""Log-safe stand-ins for screen text, selections, summaries and barks.

Perception logs may say how long something was and let lines be matched up within one
run, but never what the screen, the selection or the character's bubble said.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets

# Per-process key: short texts cannot be looked up in a precomputed table, and the same
# text still gets the same tag for the whole run.
_RUN_KEY = secrets.token_bytes(16)


def text_fingerprint(text: object) -> str:
    """Return `len=N tag=xxxxxxxx` for a text without revealing it."""
    raw = str(text or "")
    if not raw:
        return "len=0"
    tag = hmac.new(_RUN_KEY, raw.encode("utf-8"), hashlib.sha256).hexdigest()[:8]
    return f"len={len(raw)} tag={tag}"


__all__ = ["text_fingerprint"]
