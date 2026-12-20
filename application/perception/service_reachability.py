"""Whether the vision service answers, so the stage can say that nobody is watching.

Only a failed connection counts. A slow, busy or confused service did answer and is
reported elsewhere; here the question is whether shared frames reach anyone at all.
"""

from __future__ import annotations

import logging
from typing import Any

from ai.perception.decision_client import is_connection_failure

logger = logging.getLogger(__name__)
_RECHECK_INTERVAL_SEC = 4.0
_IDLE_CHECK_INTERVAL_SEC = 10.0
_CHECK_TIMEOUT_SEC = 1.2


def set_service_unreachable(coord: Any, unreachable: bool) -> None:
    with coord._lock:
        if coord._service_unreachable == unreachable:
            return
        coord._service_unreachable = unreachable
    coord._emit_state()


def check_service(coord: Any, cfg: Any, now_mono: float) -> None:
    """Ask the service itself whether it is there while a still screen sends it nothing.

    Once it is gone, this notices that it came back. While it is there, only a service on this
    computer is asked, and only when no request went out lately that would have told already.
    """
    with coord._lock:
        if not (coord._screen_share_active or coord._video_call_active):
            return
        last, interval = coord._last_service_check, _RECHECK_INTERVAL_SEC
        if not coord._service_unreachable:
            if coord._capture_paused or not cfg.is_local_service:
                return
            last = max(last, coord._last_ocr_monotonic, coord._last_infer_monotonic)
            interval = _IDLE_CHECK_INTERVAL_SEC
        if now_mono - last < interval:
            return
        coord._last_service_check = now_mono
        generation = coord._screen_generation
    try:
        health = coord.decision_client.probe_health(cfg, timeout=_CHECK_TIMEOUT_SEC)
    except Exception:
        logger.debug("vision service check failed", exc_info=True)
        return
    unreachable = not health.get("ok")
    if unreachable and not health.get("connectionFailed"):
        return  # slow or confused, but there
    with coord._lock:
        if generation != coord._screen_generation:
            return  # the share it was asked for has ended
    set_service_unreachable(coord, unreachable)


__all__ = ["check_service", "is_connection_failure", "set_service_unreachable"]
