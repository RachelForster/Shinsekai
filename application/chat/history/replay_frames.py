"""Initial background seeding and rolling checkpoint tracking for chat replay."""

from __future__ import annotations

import copy
from collections.abc import Mapping
import re
from typing import Any
from urllib.parse import quote

from application.chat.history.replay_store import ReplayStore, portable_urls
from config.config_manager import character_name_key
from core.sprite.selection import sprite_entry_path

_TRANSPARENT_BACKGROUNDS = frozenset({"", "透明场景", "透明背景"})
_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")


def _portable_bg_ref(raw_path: str) -> str:
    clean = str(raw_path or "").strip()
    if not clean:
        return ""
    if clean.startswith(("http://", "https://", "/api/")):
        return str(portable_urls(clean) or "")
    if clean.startswith(("/assets/", "data:", "blob:")):
        return clean
    return f"/api/media?path={quote(clean)}"


def seed_replay_background(state: Any, snapshot: Mapping[str, Any] | None = None) -> str:
    """Resolve the session's starting background path for replay fallback frames."""
    chat_session = getattr(state, "chat_session", None)
    bg_name = str((chat_session or {}).get("backgroundName") or "").strip()
    if bg_name in {"透明场景", "透明背景"}:
        return ""

    if bg_name:
        config_manager = getattr(state, "config_manager", None)
        get_bg = getattr(config_manager, "get_background_by_name", None)
        if callable(get_bg):
            try:
                bg_cfg = get_bg(bg_name)
            except Exception:
                bg_cfg = None
            for sp in getattr(bg_cfg, "sprites", None) or ():
                raw_path = sprite_entry_path(sp)
                if raw_path:
                    return _portable_bg_ref(raw_path)

    snap_bg = str((snapshot or {}).get("backgroundPath") or "").strip()
    if snap_bg:
        return _portable_bg_ref(snap_bg)
    return ""


class ReplayFrameTracker:
    """Carry rolling stage state across entries lacking per-line frame checkpoints."""

    def __init__(self, initial_background: str = "") -> None:
        self.rolling: dict[str, Any] = {
            "backgroundPath": str(initial_background or ""),
            "bgmPath": "",
            "cgPath": "",
            "ambientEffects": [],
            "sprites": [],
            "stats": [],
            "playerPortrait": None,
        }
        self.has_state = bool(self.rolling["backgroundPath"])

    def on_hidden_system(self, speaker: str) -> None:
        if speaker.strip().casefold() in {"scene", "场景"}:
            self.rolling["sprites"] = []

    def resolve(
        self,
        store: ReplayStore,
        *,
        dialog_id: str,
        role: str,
        speaker: str,
        legacy_message: Mapping[str, Any] | None,
    ) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        raw_frame = (
            store.read(dialog_id, "frame.json")
            if _HEX64_RE.fullmatch(str(dialog_id or ""))
            else None
        )
        if raw_frame is not None:
            recorded_message = (
                raw_frame.get("message")
                if dialog_id and isinstance(raw_frame.get("message"), dict)
                else None
            )
            if "backgroundPath" not in raw_frame:
                bg_path = str(self.rolling["backgroundPath"] or "")
            elif raw_frame.get("backgroundCleared"):
                bg_path = ""
            else:
                bg_path = str(raw_frame.get("backgroundPath") or "") or str(
                    self.rolling["backgroundPath"] or ""
                )
            self.rolling = {
                "backgroundPath": bg_path,
                "bgmPath": str(raw_frame.get("bgmPath") or ""),
                "cgPath": str(raw_frame.get("cgPath") or ""),
                "ambientEffects": copy.deepcopy(list(raw_frame.get("ambientEffects") or [])),
                "sprites": copy.deepcopy(list(raw_frame.get("sprites") or [])),
                "stats": copy.deepcopy(list(raw_frame.get("stats") or [])),
                "playerPortrait": copy.deepcopy(raw_frame.get("playerPortrait")),
            }
            self.has_state = True
            frame_out = {
                k: copy.deepcopy(v)
                for k, v in raw_frame.items()
                if k not in {"message", "backgroundCleared"}
            }
            if bg_path:
                frame_out["backgroundPath"] = bg_path
            elif raw_frame.get("backgroundCleared"):
                frame_out["backgroundPath"] = ""
            return frame_out, recorded_message

        if not self.has_state:
            return None, None

        sprites = copy.deepcopy(list(self.rolling["sprites"]))
        if role == "assistant" and speaker.strip() and isinstance(legacy_message, Mapping):
            explicit_asset = str(legacy_message.get("asset_id") or "").strip()
            if explicit_asset and explicit_asset != "-1":
                sp_key = character_name_key(speaker.strip())
                sprites = [
                    sp
                    for sp in sprites
                    if character_name_key(
                        str(sp.get("characterName") or sp.get("label") or sp.get("id") or "")
                    )
                    != sp_key
                ]
        fallback: dict[str, Any] = {
            "backgroundPath": str(self.rolling["backgroundPath"] or ""),
            "bgmPath": str(self.rolling["bgmPath"] or ""),
            "cgPath": str(self.rolling["cgPath"] or ""),
            "ambientEffects": copy.deepcopy(self.rolling["ambientEffects"]),
            "sprites": sprites,
            "stats": copy.deepcopy(self.rolling["stats"]),
        }
        if self.rolling.get("playerPortrait"):
            fallback["playerPortrait"] = copy.deepcopy(self.rolling["playerPortrait"])
        return fallback, None


__all__ = ["ReplayFrameTracker", "seed_replay_background"]
