"""Whether the vision service answers, so the stage can say that nobody is watching.

Only a failed connection counts. A slow, busy or confused service did answer and is
reported elsewhere; here the question is whether shared frames reach anyone at all.
"""

from __future__ import annotations

import logging
from typing import Any
import urllib.error

logger = logging.getLogger(__name__)
_RECHECK_INTERVAL_SEC = 4.0
_RECHECK_TIMEOUT_SEC = 1.2


def is_connection_failure(error: BaseException) -> bool:
    return isinstance(error, urllib.error.URLError) and not isinstance(error, urllib.error.HTTPError)


def set_service_unreachable(coord: Any, unreachable: bool) -> None:
    with coord._lock:
        if coord._service_unreachable == unreachable:
            return
        coord._service_unreachable = unreachable
    coord._emit_state()


def recheck_service(coord: Any, cfg: Any, now_mono: float) -> None:
    """Notice that the service came up even while a still screen sends it nothing."""
    with coord._lock:
        if not coord._service_unreachable or not (coord._screen_share_active or coord._video_call_active):
            return
        if now_mono - coord._last_service_check < _RECHECK_INTERVAL_SEC:
            return
        coord._last_service_check = now_mono
    try:
        health = coord.decision_client.probe_health(cfg, timeout=_RECHECK_TIMEOUT_SEC)
    except Exception:
        logger.debug("vision service recheck failed", exc_info=True)
        return
    if health.get("ok"):
        set_service_unreachable(coord, False)


__all__ = ["is_connection_failure", "recheck_service", "set_service_unreachable"]
