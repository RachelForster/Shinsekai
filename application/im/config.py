"""Pure configuration, validation, and store lookup helpers for standalone IM."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
import threading
from typing import Any

from config.models import is_self_persona, is_self_persona_id, is_self_persona_name
from core.storage.layout import StorageLayout
from core.storage.migrations import MAIN_DB_MIGRATIONS
from core.storage.sqlite_engine import SqliteEngine
from core.storage.stores.im_models import (
    DEFAULT_IM_PROACTIVE_INTERVAL_SEC,
    IM_VOICE_FREQUENCIES,
    ImThread,
    clamp_im_proactive_interval,
    normalize_im_chat_type,
    normalize_im_voice_frequency,
)
from core.storage.stores.im_segments import (
    derive_alt_message,
    make_file_segment,
    make_image_segment,
    make_text_segment,
    normalize_onebot_segments,
)
from core.storage.stores.im_store import SqliteImStore
from sdk.exception import AppError

IM_CALL_MODES: tuple[str, ...] = ("voice", "video")
IM_CALL_OUTCOMES: tuple[str, ...] = ("ended", "missed", "declined", "cancelled")
IM_AUDIO_EXTENSIONS: tuple[str, ...] = (".wav", ".mp3", ".ogg", ".flac")
_FALLBACK_STORES_LOCK = threading.Lock()
_FALLBACK_STORES: dict[Path, SqliteImStore] = {}


def resolve_project_root_path(state: Any) -> Path:
    """Resolve authoritative project root directory from BridgeState."""
    raw = str(getattr(state, "project_root_dir", "") or "").strip()
    if raw:
        return StorageLayout(raw).project_root
    stores = getattr(state, "stores", None)
    layout = getattr(stores, "layout", None)
    if layout is not None:
        return Path(layout.project_root)
    return StorageLayout.from_env().project_root


def get_im_store(state: Any) -> SqliteImStore:
    """Return the AppStores-owned ``SqliteImStore`` (or a root-scoped fallback store)."""
    stores = getattr(state, "stores", None)
    existing = getattr(stores, "im_threads", None) if stores is not None else None
    if existing is not None:
        return existing

    layout = StorageLayout(resolve_project_root_path(state))
    with _FALLBACK_STORES_LOCK:
        cached = _FALLBACK_STORES.get(layout.project_root)
        if cached is not None:
            return cached
        engine = SqliteEngine("db.main", layout.main_db_path, migrations=MAIN_DB_MIGRATIONS)
        engine.migrate()
        store = SqliteImStore(engine)
        store.migrate()
        _FALLBACK_STORES[layout.project_root] = store
        return store


def resolve_player_character_name(config_manager: Any, requested: Any = None) -> str:
    """Resolve canonical user/player speaker display name."""
    explicit = str(requested or "").strip()
    if explicit:
        return explicit
    app_cfg = getattr(config_manager, "config", None)
    chars = list(getattr(app_cfg, "characters", None) or ())
    for item in chars:
        if is_self_persona(item):
            name = str(getattr(item, "name", "") or "").strip()
            if name:
                return name
    return ""


def filter_ai_characters(
    config_manager: Any,
    raw_characters: Sequence[Any],
    *,
    player_character: str = "",
) -> list[str]:
    """Normalize selected AI cast, omitting blanks, duplicates, and the player persona."""
    player_key = str(player_character or "").strip().casefold()
    getter = getattr(config_manager, "get_character_by_name", None)
    out: list[str] = []
    seen: set[str] = set()
    for raw in raw_characters:
        name = str(raw or "").strip()
        if not name:
            continue
        low = name.casefold()
        if low in seen or (player_key and low == player_key):
            continue
        if is_self_persona_id(name) or is_self_persona_name(name):
            continue
        char = getter(name) if callable(getter) else None
        if char is not None and is_self_persona(char):
            continue
        seen.add(low)
        out.append(str(getattr(char, "name", "") or name).strip())
    return out


def require_thread(store: SqliteImStore, thread_id: str) -> ImThread:
    """Load an IM thread or raise structured 404 AppError."""
    clean_id = str(thread_id or "").strip()
    thread = store.get_thread(clean_id) if clean_id else None
    if thread is None:
        raise AppError(
            "im.thread_not_found",
            params={"threadId": clean_id},
            fallback_message=f"IM thread not found: {clean_id}",
            http_status=404,
        )
    return thread


def format_im_call_record(
    mode: str,
    outcome: str,
    duration_sec: int,
    caller: str = "",
) -> str:
    """Encode structured IM call record timeline pill marker."""
    clean_mode = "video" if str(mode or "").strip().lower() == "video" else "voice"
    raw_outcome = str(outcome or "").strip().lower()
    clean_outcome = raw_outcome if raw_outcome in IM_CALL_OUTCOMES else "ended"
    seconds = max(0, int(duration_sec or 0))
    clean_caller = (
        str(caller or "")
        .replace("|", "/")
        .replace("\r", " ")
        .replace("\n", " ")
        .strip()[:80]
    )
    return f"[Shinsekai:call|{clean_mode}|{clean_outcome}|{seconds}|{clean_caller}]"


def apply_im_thread_patch(
    current: ImThread,
    patch: Mapping[str, Any],
    *,
    config_manager: Any = None,
) -> ImThread:
    """Return updated ImThread model from camelCase or snake_case request patch."""
    updates: dict[str, Any] = {}
    if "title" in patch:
        updates["title"] = str(patch.get("title") or "").strip()[:120]
    if "playerCharacter" in patch or "player_character" in patch:
        updates["player_character"] = str(
            patch.get("playerCharacter")
            if "playerCharacter" in patch
            else patch.get("player_character") or ""
        ).strip()
    eff_player = updates.get("player_character", current.player_character)
    if "characters" in patch and isinstance(patch.get("characters"), Sequence) and not isinstance(
        patch.get("characters"), (str, bytes)
    ):
        chars = filter_ai_characters(
            config_manager,
            patch.get("characters") or (),
            player_character=eff_player,
        )
        if not chars:
            raise AppError(
                "im.characters_required",
                fallback_message="At least one AI character is required.",
                http_status=400,
            )
        updates["characters"] = chars
    if "chatType" in patch or "chat_type" in patch:
        raw_type = (
            patch.get("chatType") if "chatType" in patch else patch.get("chat_type")
        )
        eff_chars = updates.get("characters", current.characters)
        updates["chat_type"] = normalize_im_chat_type(raw_type, eff_chars)
    elif "characters" in updates:
        updates["chat_type"] = normalize_im_chat_type("", updates["characters"])

    if "templateId" in patch or "template_id" in patch:
        updates["template_id"] = str(
            patch.get("templateId") if "templateId" in patch else patch.get("template_id") or ""
        ).strip()
        if "templateName" not in patch and "template_name" not in patch:
            updates["template_name"] = ""
    if "templateName" in patch or "template_name" in patch:
        updates["template_name"] = str(
            patch.get("templateName") if "templateName" in patch else patch.get("template_name") or ""
        ).strip()[:120]
    if "systemPrompt" in patch or "system_prompt" in patch:
        updates["system_prompt"] = str(
            patch.get("systemPrompt") if "systemPrompt" in patch else patch.get("system_prompt") or ""
        )
    if "topic" in patch:
        updates["topic"] = " ".join(str(patch.get("topic") or "").split())[:300]
    if "voiceFrequency" in patch or "voice_frequency" in patch:
        raw_freq = (
            patch.get("voiceFrequency")
            if "voiceFrequency" in patch
            else patch.get("voice_frequency")
        )
        if str(raw_freq or "").strip().lower() not in IM_VOICE_FREQUENCIES:
            raise AppError(
                "im.invalid_voice_frequency",
                fallback_message="Invalid IM voice frequency.",
                http_status=400,
            )
        updates["voice_frequency"] = normalize_im_voice_frequency(raw_freq)
    if "proactiveEnabled" in patch or "proactive_enabled" in patch:
        raw_pe = (
            patch.get("proactiveEnabled")
            if "proactiveEnabled" in patch
            else patch.get("proactive_enabled")
        )
        updates["proactive_enabled"] = bool(raw_pe)
    if "proactiveIntervalSec" in patch or "proactive_interval_sec" in patch:
        raw_pi = (
            patch.get("proactiveIntervalSec")
            if "proactiveIntervalSec" in patch
            else patch.get("proactive_interval_sec")
        )
        updates["proactive_interval_sec"] = clamp_im_proactive_interval(raw_pi)
    if "proactiveAllowCalls" in patch or "proactive_allow_calls" in patch:
        raw_ac = (
            patch.get("proactiveAllowCalls")
            if "proactiveAllowCalls" in patch
            else patch.get("proactive_allow_calls")
        )
        updates["proactive_allow_calls"] = bool(raw_ac)
    if "memoryEnabled" in patch or "memory_enabled" in patch:
        raw_me = (
            patch.get("memoryEnabled")
            if "memoryEnabled" in patch
            else patch.get("memory_enabled")
        )
        if raw_me is not None:
            updates["memory_enabled"] = bool(raw_me)
    return current.model_copy(update=updates)


def normalize_im_attachments(raw: Any) -> list[dict[str, Any]]:
    """Normalize uploaded image/file attachment descriptors for an IM turn."""
    if not isinstance(raw, Sequence) or isinstance(raw, (str, bytes)):
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        kind = "image" if str(item.get("kind") or "").lower() == "image" else "file"
        entry = {
            "kind": kind,
            "name": str(item.get("name") or "attachment").strip(),
            "path": str(item.get("path") or "").strip(),
        }
        if item.get("mimeType"):
            entry["mimeType"] = str(item["mimeType"])
        out.append(entry)
    return out


def build_im_user_segments(
    payload: Mapping[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    """Extract canonical OneBot 12 user segments, attachments, and alt text."""
    raw_segments = normalize_onebot_segments(payload.get("message"))
    attachments = normalize_im_attachments(payload.get("attachments"))
    text = str(payload.get("text") or "").strip()

    if raw_segments:
        alt_text = derive_alt_message(raw_segments)
        return raw_segments, attachments, alt_text

    segments: list[dict[str, Any]] = []
    if text:
        segments.append(make_text_segment(text))
    for att in attachments:
        name = str(att.get("name") or "").strip()
        path = str(att.get("path") or "").strip()
        file_id = path or name
        if not file_id:
            continue
        if att.get("kind") == "image":
            segments.append(make_image_segment(file_id, name=name or file_id, path=path))
        else:
            segments.append(make_file_segment(file_id, name=name or file_id, path=path))
    alt_text = text or derive_alt_message(segments)
    return segments, attachments, alt_text


__all__ = [
    "DEFAULT_IM_PROACTIVE_INTERVAL_SEC",
    "IM_AUDIO_EXTENSIONS",
    "IM_CALL_MODES",
    "IM_CALL_OUTCOMES",
    "apply_im_thread_patch",
    "build_im_user_segments",
    "filter_ai_characters",
    "format_im_call_record",
    "get_im_store",
    "normalize_im_attachments",
    "require_thread",
    "resolve_player_character_name",
    "resolve_project_root_path",
]
