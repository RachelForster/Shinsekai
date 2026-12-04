"""Persist per-dialog presentation checkpoints and derived replay audio."""
from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from application.chat.stage_events import (
    REPLAY_OBSERVED_EVENTS,
    fold_event_into_snapshot,
    make_empty_chat_snapshot,
    project_replay_frame,
)
from core.chat_history.storage import chat_history_session_dir
from core.chat_history.identity import CHAT_TURN_ID, DialogIdentities
from core.chat_history.text import parse_assistant_dialog_content
from core.messaging.dialog_tokens import match_scene_name
from sdk.host.voice_tags import strip_voice_tone_tags
from sdk.messages import LLMDialogMessage


def replay_history_messages(history_file: Path):
    try:
        messages = json.loads(history_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [message for message in messages if isinstance(message, dict)] if isinstance(messages, list) else []


def _index_dialog(by_id, by_text, identity, key, value):
    if identity:
        by_id[identity] = value
    if key not in by_text:
        by_text[key] = value
    elif by_text[key] != value:
        by_text[key] = None


def replay_dialog_inputs(messages):
    """Index original speech, voice instructions, and explicit sprite cues from saved turns."""
    by_id, by_text, sprites = {}, {}, {}
    speech_by_id, speech_by_text = {}, {}
    instruct_by_id, instruct_by_text = {}, {}
    for message in messages:
        if message.get("role") != "assistant":
            continue
        identities = DialogIdentities(message.get(CHAT_TURN_ID))
        for item in parse_assistant_dialog_content(message.get("content", "")):
            try:
                dialog = LLMDialogMessage.model_validate(item)
            except (TypeError, ValueError):
                continue
            identity = identities.next(item)
            speaker, text = dialog.name.strip(), (dialog.text or "").strip()
            if match_scene_name(speaker):
                sprites.clear()
                continue
            key = (speaker, text)
            stripped_text = strip_voice_tone_tags(text)
            stripped_key = (
                (speaker, stripped_text)
                if stripped_text and stripped_text != text
                else None
            )
            speech = (dialog.translate or "").strip() or text
            if speech:
                _index_dialog(speech_by_id, speech_by_text, identity, key, speech)
                if stripped_key is not None:
                    _index_dialog(speech_by_id, speech_by_text, "", stripped_key, speech)
            voice_instruct = str(getattr(dialog, "voice_instruct", "") or "").strip()
            if voice_instruct:
                _index_dialog(instruct_by_id, instruct_by_text, identity, key, voice_instruct)
                if stripped_key is not None:
                    _index_dialog(instruct_by_id, instruct_by_text, "", stripped_key, voice_instruct)
            asset_id = str(dialog.asset_id or "")
            if re.fullmatch(r"[1-9][0-9]{0,8}", asset_id):
                sprites[speaker] = asset_id
            if not text or speaker not in sprites:
                continue
            payload = {"asset_id": sprites[speaker], "effect": dialog.effect or ""}
            _index_dialog(by_id, by_text, identity, key, payload)
            if stripped_key is not None:
                _index_dialog(by_id, by_text, "", stripped_key, payload)
    return by_id, by_text, speech_by_id, speech_by_text, instruct_by_id, instruct_by_text


def portable_urls(value):
    if isinstance(value, dict):
        return {key: portable_urls(item) for key, item in value.items()}
    if isinstance(value, list):
        return [portable_urls(item) for item in value]
    if isinstance(value, str) and "/api/" in value:
        url = urlsplit(value)
        if url.path.startswith("/api/"):
            query = [(k, v) for k, v in parse_qsl(url.query) if k not in {"token", "shinsekai_bridge_token"}]
            return urlunsplit(("", "", url.path, urlencode(query), ""))
    return value


class ReplayStore:
    def __init__(self, history_path):
        self.directory = chat_history_session_dir(history_path) / "replay"

    def path(self, key: str, suffix: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{64}", key) or suffix not in {"frame.json", "voice.json", "wav"}:
            raise ValueError("Invalid replay resource")
        return self.directory / f"{key}.{suffix}"

    def read(self, key, suffix):
        try:
            value = json.loads(self.path(key, suffix).read_text(encoding="utf-8"))
            return value if isinstance(value, dict) else None
        except (OSError, ValueError):
            return None

    def write(self, key, suffix, value):
        self.directory.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.directory,
                                             prefix=".replay-", suffix=".tmp", delete=False) as stream:
                temporary = Path(stream.name)
                json.dump(value, stream, ensure_ascii=False)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, self.path(key, suffix))
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)


class ReplayRecorder:
    """Observe resolved stage output; never re-run media selection on playback."""

    def __init__(self, store):
        self.store = store
        self._snapshot = make_empty_chat_snapshot()
        self.message = None

    @property
    def frame(self) -> dict[str, Any]:
        return project_replay_frame(self._snapshot)

    def record_message(self, message):
        if message.dialog_id and message.text:
            # Replay resolves archived audio separately from the original temporary path.
            self.message = (message.dialog_id, message.model_dump(exclude={"audio_path", "voice_id"}))

    def observe(self, event):
        kind = str(event.get("type") or "")
        if kind in REPLAY_OBSERVED_EVENTS:
            self._snapshot = fold_event_into_snapshot(self._snapshot, event)
        elif kind == "dialog.end":
            match = re.search(r"data-dialog-id=['\"]([0-9a-f]{64})['\"]", event.get("fullHtml", ""))
            if match:
                frame = project_replay_frame(self._snapshot)
                if self.message and self.message[0] == match[1]:
                    frame["message"] = self.message[1]
                    self.message = None
                self.store.write(match[1], "frame.json", portable_urls(frame))
