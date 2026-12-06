"""Pure transcript formatting, segment-merge, and turn transcription handling for StreamingASRController."""

from __future__ import annotations

from typing import TYPE_CHECKING

from ai.asr.controller_activation import pause_adapter_safe, pause_local_mic_safe

if TYPE_CHECKING:
    from ai.asr.streaming_controller import StreamingASRController


def format_asr_piece(raw_text: str, language: str) -> str:
    """Normalize whitespace in a recognized speech segment for the configured language."""
    normalized_lang = str(language or "").strip().lower()
    if normalized_lang.startswith("en"):
        return str(raw_text or "").strip()
    return str(raw_text or "").replace(" ", "").strip()


def separator_for_language(language: str) -> str:
    """Return the segment join separator for the configured ASR language."""
    normalized_lang = str(language or "").strip().lower()
    return " " if normalized_lang.startswith("en") else "，"


def append_hold_piece(
    original_text: str,
    raw_text: str,
    language: str,
    *,
    is_partial: bool,
) -> tuple[str, str, bool]:
    """Append a hold-to-talk partial or segment-final piece.

    Returns ``(next_current, next_original, has_content)``.
    """
    piece = format_asr_piece(raw_text, language)
    if not piece:
        return "", original_text, False
    sep = separator_for_language(language) if original_text else ""
    next_current = f"{original_text}{sep}{piece}"
    next_original = next_current if not is_partial else original_text
    return next_current, next_original, True


def merge_final_piece(
    original_text: str,
    current_text: str,
    raw_text: str,
    language: str,
) -> tuple[str, str, str, bool]:
    """Merge a finalized utterance piece with accumulated hold/partial text.

    Returns ``(next_current, next_original, displayed, has_content)``.
    """
    final_piece = format_asr_piece(raw_text, language)
    if not final_piece:
        return current_text, original_text, "", False
    sep = separator_for_language(language) if original_text else ""
    built = f"{original_text}{sep}{final_piece}"
    stripped_current = current_text.strip()
    if stripped_current and (
        stripped_current == built.strip() or stripped_current.endswith(final_piece)
    ):
        next_current = current_text
        next_original = current_text
    else:
        next_current = built
        next_original = built
    return next_current, next_original, next_current.strip(), True


def process_transcription_event(
    controller: StreamingASRController,
    text: str,
    is_partial: bool,
) -> None:
    """Handle one incoming partial or finalized transcription from the active adapter."""
    raw_text = str(text or "")
    with controller._lock:
        if controller._closed or not controller._enabled or controller._turn_paused:
            return
        adapter = controller._adapter
        language = str(getattr(adapter, "language", "") or "").strip().lower()
        if controller._hold_to_talk:
            next_current, next_original, has_content = append_hold_piece(
                controller._original_text, raw_text, language, is_partial=is_partial
            )
            if not has_content:
                return
            controller._current_text = next_current
            controller._original_text = next_original
            controller._emit_event_safe({"type": "asr.partial", "text": controller._current_text})
            return
        if is_partial:
            if not raw_text:
                return
            previous = controller._current_text
            controller._current_text = f"{controller._original_text}{raw_text}"
            displayed = controller._current_text
            if displayed != previous or controller._silence_timer is None:
                controller._schedule_silence_submit_locked()
        else:
            controller._cancel_silence_timer_locked()
            next_current, next_original, displayed, has_content = merge_final_piece(
                controller._original_text, controller._current_text, raw_text, language
            )
            if not has_content:
                return
            controller._current_text = next_current
            controller._original_text = next_original
            controller._turn_paused = True
            controller._active = False
            active_adapter = adapter

    if is_partial:
        controller._emit_event_safe({"type": "asr.partial", "text": displayed})
        return

    with controller._lock:
        if controller._closed or not controller._enabled or not controller._turn_paused:
            return
        active_runner = controller._active_runner_locked()
    pause_local_mic_safe(controller)
    pause_adapter_safe(controller, active_runner)
    try:
        accepted = controller._submit_final(displayed)
    except BaseException as exc:
        controller._report_error("submit", exc)
        accepted = False
    if accepted is False:
        with controller._lock:
            if not controller._closed and controller._enabled:
                controller._turn_paused = False
                controller._clear_on_activation = True
        controller._activate_async()
        return
    controller._emit_event_safe({"type": "asr.final", "text": displayed})
    controller._emit_state()
