"""Background coordinator helper for cloud text-only companion micro-reflexes."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import logging
import math
import threading
import time
from typing import Any

from ai.llm.template.integrations.localization import resolve_dynamic_locale
from ai.perception.text_reflex import generate_text_micro_reflex
from core.perception.models import PerceptionConfig

logger = logging.getLogger(__name__)
# Bubbles are half a minute apart, so what she said is counted in lines, not in seconds.
_REMEMBERED_BARKS = 6


@dataclass
class TextReflexState:
    """Mutable per-coordinator tracking for text-only subtitle companion bubbles."""

    last_seq: int = 0
    last_fired_monotonic: float = 0.0
    inflight: bool = False

    def reset(self) -> None:
        self.last_seq = 0
        self.last_fired_monotonic = 0.0
        self.inflight = False


def maybe_schedule_text_micro_reflex(
    coord: Any,
    cfg: PerceptionConfig,
    *,
    time_fn: Callable[[], float] = time.time,
    monotonic_fn: Callable[[], float] = time.monotonic,
    run_sync: bool = False,
) -> bool:
    """Schedule a silent text-only micro-reflex on accumulated subtitles in `text_dominant` scenes."""
    cloud_complete = getattr(coord, "_cloud_complete", None)
    if not cfg.reflex_enabled or not callable(cloud_complete):
        return False

    state: TextReflexState = getattr(coord, "_text_reflex_state", None)
    if state is None:
        return False

    now_wall = time_fn()
    now_mono = monotonic_fn()
    with coord._lock:
        if (
            coord._stop_event.is_set()
            or not coord._screen_share_active
            or coord._capture_paused
            or coord._video_call_active
            or state.inflight
            or coord._is_chat_busy()
            or coord.rp_input_cache.player_busy
        ):
            return False
        if coord.strategy_runtime.active_bundle.ingestion.strategy_id != "text_dominant":
            return False
        cooldown = max(25.0, float(cfg.reflex_cooldown_sec) * 2.0)
        if state.last_fired_monotonic > 0.0 and (now_mono - state.last_fired_monotonic) < cooldown:
            return False
        if not coord._reflex_policy.is_bark_cooldown_open(now=now_mono, cooldown_sec=cfg.reflex_cooldown_sec):
            return False

        cutoff = now_wall - 45.0
        with coord.rp_input_cache._lock:
            subs = [
                item
                for item in coord.rp_input_cache._subtitles.items
                if item.source == "subtitle" and item.timestamp >= cutoff
            ]
        fresh = [item for item in subs if item.seq > state.last_seq]
        total_chars = sum(len(item.text.strip()) for item in fresh)
        has_sentence_end = any(
            item.text.strip().endswith(("。", "！", "？", ".", "!", "?"))
            for item in fresh
        )
        enough = (len(fresh) >= 3 and total_chars >= 24) or (
            len(fresh) >= 2 and total_chars >= 22 and has_sentence_end
        )
        if not enough:
            return False

        state.inflight = True
        state.last_seq = max(state.last_seq, fresh[-1].seq)
        epoch = coord._analysis_epoch
        screen_generation = coord._screen_generation
        recent_subtitles = [item.text for item in subs[-6:]]
        char_name, char_brief, expressions, sprite_choices, sprite_count = (
            coord._character_prompt_metadata()
        )
        voice_style = ""
        if char_brief:
            get_cached_style = getattr(coord.decision_client, "get_cached_voice_style", None)
            if callable(get_cached_style):
                voice_style = get_cached_style(char_name, char_brief) or ""
        recent_barks = coord._reflex_policy.recent_spoken_barks(
            char_name, now=now_mono, max_age_sec=math.inf, limit=_REMEMBERED_BARKS
        )
        locale = resolve_dynamic_locale(coord._locale)

    def _execute() -> None:
        try:
            decision = generate_text_micro_reflex(
                cloud_complete=cloud_complete,
                subtitles=recent_subtitles,
                character_name=char_name,
                voice_style=voice_style,
                sprite_choices=sprite_choices,
                recent_barks=recent_barks,
                locale=locale,
            )
            if decision is None or not decision.bark:
                return
            with coord._lock:
                if (
                    coord._stop_event.is_set()
                    or not coord._screen_share_active
                    or coord._video_call_active
                    or epoch != coord._analysis_epoch
                    or screen_generation != coord._screen_generation
                    or coord._is_chat_busy()
                ):
                    return
            fire_mono = monotonic_fn()
            emitted = coord._maybe_fire_reflex(
                decision,
                character_name=char_name,
                expressions=expressions,
                sprite_count=sprite_count,
                config=cfg,
                sprite_choices=sprite_choices,
                now_mono=fire_mono,
            )
            if emitted is not None:
                with coord._lock:
                    state.last_fired_monotonic = fire_mono
        except Exception:
            logger.debug("cloud text micro-reflex generation failed", exc_info=True)
        finally:
            with coord._lock:
                state.inflight = False

    if run_sync:
        _execute()
    else:
        threading.Thread(
            target=_execute,
            name="perception-text-reflex",
            daemon=True,
        ).start()
    return True


__all__ = [
    "TextReflexState",
    "maybe_schedule_text_micro_reflex",
]
