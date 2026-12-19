"""Runtime controller for character sprite outfit groups (session wiring: ``outfit_session``)."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import json
import threading
import time
from typing import Any

from ai.llm.template.session import LEGACY_OUTFIT_CONTEXT_MARKERS, OUTFIT_CONTEXT_MARKER
from application.chat.capabilities.outfit_prompt import OutfitPromptView, lookup_character, render_outfit_block
from application.chat.presentation.initial_sprite import find_character_sprite_by_path
from config.sprites.assets import get_character_assets
from config.sprites.group_match import match_sprite_group_name
from config.sprites.groups import (
    allows_default_group_fallback,
    filter_sprite_indices_for_group,
    has_multiple_sprite_groups,
    list_character_sprite_groups,
    normalize_sprite_group,
    resolve_default_sprite_group,
    resolve_effective_sprite_group,
)
from core.chat_history.models import OutfitState
from core.chat_history.storage import chat_history_db_path, open_session_store, peek_open_session_store
from core.sprite.selection import sprite_entry_path
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID


class OutfitRuntimeController:
    """Thread-safe per-session active outfit group & lock state controller."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.config: Any | None = None
        self.history_arg: str = ""
        self.media_selection_mode: str = "indexed"
        self.output_format: str = DEFAULT_DIALOG_FORMAT_ID
        self.auto_outfit_switch: bool = True
        self.character_names: tuple[str, ...] = ()
        self._states: dict[str, OutfitState] = {}
        self._pending_db_keys: set[str] = set()
        self._transport: Any | None = None
        self._ui_updates: Any | None = None
        self.director_picks_expressions: Callable[[], bool] = lambda: False
        self.player_name = ""  # keeps choosing its own sprite while the director picks the others'
        self._unknown_outfits: set[str] = set()  # characters whose change named no outfit they have
        self._failed_switches: frozenset[str] = frozenset()  # the same, of the reply before this turn

    def begin_turn(self) -> None:
        """A new turn starts: this turn's block reports the outfit changes of the last reply that failed."""
        with self._lock:
            self._failed_switches = frozenset(self._unknown_outfits)
            self._unknown_outfits.clear()

    def initialize(
        self,
        config: Any,
        *,
        history_arg: str = "",
        media_selection_mode: str = "indexed",
        output_format: str = DEFAULT_DIALOG_FORMAT_ID,
        auto_outfit_switch_arg: bool | None = None,
        initial_outfits_raw: str = "",
        character_names: Sequence[str] = (),
    ) -> None:
        parsed_initial: dict[str, Any] = {}
        raw_text = str(initial_outfits_raw or "").strip()
        if raw_text:
            try:
                loaded = json.loads(raw_text)
                if isinstance(loaded, dict):
                    parsed_initial = loaded
            except (TypeError, ValueError):
                parsed_initial = {}

        open_store = None
        if history_arg:
            open_store = (
                open_session_store(history_arg)
                if auto_outfit_switch_arg is not None
                or parsed_initial
                or chat_history_db_path(history_arg).is_file()
                else peek_open_session_store(history_arg)
            )
        stored_states = dict(open_store.list_outfit_states()) if open_store is not None else {}
        if auto_outfit_switch_arg is not None:
            auto_switch = auto_outfit_switch_arg
            if open_store is not None:
                open_store.set_auto_outfit_switch(auto_switch)
        else:
            auto_switch = open_store.get_auto_outfit_switch() if open_store is not None else True

        states: dict[str, OutfitState] = {}
        for cname, item in stored_states.items():
            char = lookup_character(config, cname)
            if char is None or not has_multiple_sprite_groups(char):
                continue
            effective = resolve_effective_sprite_group(char, item.active_group)
            states[cname] = OutfitState(
                character_name=cname,
                active_group=effective,
                locked=bool(item.locked),
                updated_at_ms=int(item.updated_at_ms),
            )

        now_ms = int(time.time() * 1000)
        for raw_cname, spec in parsed_initial.items():
            cname = str(raw_cname or "").strip()
            if not cname or config is None:
                continue
            char = lookup_character(config, cname)
            if char is None or not has_multiple_sprite_groups(char):
                continue
            if cname in stored_states:
                continue
            req_group = ""
            req_locked = False
            if isinstance(spec, str):
                req_group = spec
            elif isinstance(spec, Mapping):
                req_group = str(
                    spec.get("activeGroup") or spec.get("group") or ""
                ).strip()
                req_locked = bool(spec.get("locked", False))
            matched = self._match_valid_group(char, req_group) or resolve_default_sprite_group(char)
            st = OutfitState(
                character_name=cname,
                active_group=matched,
                locked=req_locked,
                updated_at_ms=now_ms,
            )
            states[cname] = st
            if open_store is not None:
                open_store.set_outfit_state(st)

        candidate_names = list(character_names)
        if config is not None:
            for c in getattr(getattr(config, "config", None), "characters", ()) or ():
                n = str(getattr(c, "name", "") or "").strip()
                if n and n not in candidate_names:
                    candidate_names.append(n)

        for cname in candidate_names:
            if cname in states or config is None:
                continue
            char = lookup_character(config, cname)
            if char is None or not has_multiple_sprite_groups(char):
                continue
            states[cname] = OutfitState(
                character_name=cname,
                active_group=resolve_default_sprite_group(char),
                locked=False,
                updated_at_ms=0,
            )

        with self._lock:
            self.config = config
            self.history_arg = str(history_arg or "")
            self.media_selection_mode = (
                "semantic"
                if str(media_selection_mode or "").strip().lower() == "semantic"
                else "indexed"
            )
            self.output_format = (
                str(output_format or DEFAULT_DIALOG_FORMAT_ID).strip().lower()
                or DEFAULT_DIALOG_FORMAT_ID
            )
            self.auto_outfit_switch = auto_switch
            self.character_names = tuple(str(n).strip() for n in character_names if str(n).strip())
            self._states = states
            self._pending_db_keys.clear()

    def bind_runtime(self, *, transport: Any | None, ui_updates: Any | None) -> None:
        with self._lock:
            self._transport = transport
            self._ui_updates = ui_updates

    @staticmethod
    def _match_valid_group(character: Any, requested_group: str | None) -> str | None:
        raw = str(requested_group or "").strip()
        if not raw:
            return None
        norm = normalize_sprite_group(raw)
        groups = list_character_sprite_groups(character)
        if norm in groups:
            return norm
        # Exact name first; otherwise a near name (an older name of a renamed group) that fits one group only.
        return match_sprite_group_name(norm, groups)

    def has_any_multi_group_character(self) -> bool:
        with self._lock:
            config = self.config
            names = self.character_names
        if config is None:
            return False
        checked: set[str] = set()
        for cname in names:
            char = lookup_character(config, cname)
            if char is not None:
                checked.add(cname)
                if has_multiple_sprite_groups(char):
                    return True
        for char in getattr(getattr(config, "config", None), "characters", ()) or ():
            cname = str(getattr(char, "name", "") or "").strip()
            if cname in checked:
                continue
            if has_multiple_sprite_groups(char):
                return True
        return False

    def active_group_for(self, character: Any) -> str | None:
        if character is None or not has_multiple_sprite_groups(character):
            return None
        cname = str(getattr(character, "name", "") or "").strip()
        with self._lock:
            st = self._states.get(cname)
        return resolve_effective_sprite_group(
            character, st.active_group if st is not None else None
        )

    def resolve_initial_sprite_path(self, path: str) -> str:
        if not path or self.config is None:
            return path
        match = find_character_sprite_by_path(self.config, path)
        if match is None:
            return path
        name, index = match
        character = lookup_character(self.config, name)
        if character is None or not has_multiple_sprite_groups(character):
            return path
        indices = filter_sprite_indices_for_group(character, self.active_group_for(character))
        if not indices:
            return ""
        if index in indices:
            return path
        return sprite_entry_path(get_character_assets(character).sprites[indices[0]])

    def is_locked(self, character_name: str) -> bool:
        cname = str(character_name or "").strip()
        with self._lock:
            st = self._states.get(cname)
            return bool(st.locked) if st is not None else False

    def apply_streamed_outfit_switch(
        self,
        character: Any,
        requested_group: str | None,
    ) -> tuple[bool, str]:
        if character is None or not has_multiple_sprite_groups(character):
            return False, ""
        cname = str(getattr(character, "name", "") or "").strip()
        raw = str(requested_group or "").strip()
        with self._lock:
            prev = self._states.get(cname)
            current = resolve_effective_sprite_group(
                character, prev.active_group if prev is not None else None
            )
            if not raw:
                return False, current
            if (prev is not None and prev.locked) or not self.auto_outfit_switch:
                return False, current
            matched = self._match_valid_group(character, raw)
            if matched is None:
                self._unknown_outfits.add(cname)
                return False, current
            self._unknown_outfits.discard(cname)
            if matched == current:
                return False, current
            next_state = OutfitState(
                character_name=cname,
                active_group=matched,
                locked=False,
                updated_at_ms=int(time.time() * 1000),
            )
            self._states[cname] = next_state
            if self.history_arg:
                self._pending_db_keys.add(cname)
        self.emit_state()
        return True, matched

    def flush_pending_to_store(self) -> None:
        with self._lock:
            if not self._pending_db_keys:
                return
            to_flush = [
                self._states[k]
                for k in sorted(self._pending_db_keys)
                if k in self._states
            ]
            self._pending_db_keys.clear()
            history_arg = self.history_arg
        if not history_arg or not to_flush:
            return
        open_store = peek_open_session_store(history_arg)
        if open_store is None:
            return
        for st in to_flush:
            open_store.set_outfit_state(st)

    def set_character_outfit(
        self,
        character_name: str,
        *,
        group: str | None = None,
        locked: bool | None = None,
    ) -> OutfitState:
        cname = str(character_name or "").strip()
        if not cname:
            raise ValueError("characterName 不能为空")
        with self._lock:
            config = self.config
        character = lookup_character(config, cname)
        if character is None:
            raise ValueError(f"未找到角色配置: {cname}")

        with self._lock:
            prev = self._states.get(cname)
            prev_group = resolve_effective_sprite_group(
                character, prev.active_group if prev is not None else None
            )
            prev_locked = bool(prev.locked) if prev is not None else False
            if group is not None and str(group).strip():
                matched = self._match_valid_group(character, group)
                if matched is None:
                    raise ValueError(f"未知的服装分组: {group}")
                next_group = matched
            else:
                next_group = prev_group
            next_locked = bool(locked) if locked is not None else prev_locked
            next_state = OutfitState(
                character_name=cname,
                active_group=next_group,
                locked=next_locked,
                updated_at_ms=int(time.time() * 1000),
            )
            if self.history_arg:
                open_session_store(self.history_arg).set_outfit_state(next_state)
            self._states[cname] = next_state
            self._pending_db_keys.discard(cname)
            group_changed = next_group != prev_group

        self.emit_state()
        if group_changed:
            self._refresh_stage_sprite_if_needed(character, next_group)
        return next_state

    def set_auto_outfit_switch_enabled(self, enabled: bool) -> None:
        with self._lock:
            if self.history_arg:
                open_session_store(self.history_arg).set_auto_outfit_switch(enabled)
            self.auto_outfit_switch = enabled
        self.emit_state()

    def resync_from_session_store(self) -> None:
        with self._lock:
            history_arg = self.history_arg
            config = self.config
            prev_groups = {k: v.active_group for k, v in self._states.items()}
            self._pending_db_keys.clear()
        if config is None:
            return
        open_store = peek_open_session_store(history_arg) if history_arg else None
        stored = dict(open_store.list_outfit_states()) if open_store is not None else {}
        auto_switch = (
            bool(open_store.get_auto_outfit_switch())
            if open_store is not None
            else self.auto_outfit_switch
        )

        next_states: dict[str, OutfitState] = {}
        changed_chars: list[tuple[Any, str]] = []
        all_chars = list(getattr(getattr(config, "config", None), "characters", ()) or ())
        for char in all_chars:
            cname = str(getattr(char, "name", "") or "").strip()
            if not cname or not has_multiple_sprite_groups(char):
                continue
            st = stored.get(cname)
            effective = resolve_effective_sprite_group(
                char, st.active_group if st is not None else None
            )
            next_states[cname] = OutfitState(
                character_name=cname,
                active_group=effective,
                locked=bool(st.locked) if st is not None else False,
                updated_at_ms=int(st.updated_at_ms) if st is not None else 0,
            )
            if prev_groups.get(cname) and prev_groups.get(cname) != effective:
                changed_chars.append((char, effective))

        with self._lock:
            self._states = next_states
            self.auto_outfit_switch = auto_switch
        self.emit_state()
        for char, target_group in changed_chars:
            self._refresh_stage_sprite_if_needed(char, target_group)

    def _refresh_stage_sprite_if_needed(self, character: Any, target_group: str) -> None:
        with self._lock:
            ui_updates = self._ui_updates
            transport = self._transport
        if ui_updates is None or not hasattr(ui_updates, "update_sprite"):
            return
        cname = str(getattr(character, "name", "") or "").strip()
        if not cname:
            return
        indices = filter_sprite_indices_for_group(character, target_group)
        if not indices:
            return
        onstage = False
        sink = getattr(transport, "stream_sink", None) if transport is not None else None
        if sink is not None and hasattr(sink, "snapshot"):
            snap = sink.snapshot()
            if isinstance(snap, dict):
                sprites = snap.get("sprites")
                if isinstance(sprites, list):
                    onstage = any(
                        isinstance(item, dict)
                        and str(item.get("characterName") or item.get("label") or "").strip()
                        == cname
                        for item in sprites
                    )
        if onstage:
            try:
                ui_updates.update_sprite(cname, indices[0])
            except Exception:
                pass

    def build_state_payload(self) -> dict[str, Any]:
        with self._lock:
            config = self.config
            auto_switch = self.auto_outfit_switch
            states_copy = dict(self._states)
            session_names = self.character_names

        outfits: dict[str, dict[str, Any]] = {}
        catalog: dict[str, dict[str, Any]] = {}
        if config is not None:
            target_names = list(session_names) if session_names else [
                str(getattr(c, "name", "") or "").strip()
                for c in (getattr(getattr(config, "config", None), "characters", ()) or ())
            ]
            for cname in target_names:
                if not cname:
                    continue
                char = lookup_character(config, cname)
                if char is None or not has_multiple_sprite_groups(char):
                    continue
                groups = list_character_sprite_groups(char)
                default_group = resolve_default_sprite_group(char)
                catalog[cname] = {
                    "groups": groups,
                    "defaultGroup": default_group,
                    "fallbackToDefaultGroup": allows_default_group_fallback(char),
                }
                st = states_copy.get(cname)
                effective = resolve_effective_sprite_group(
                    char, st.active_group if st is not None else None
                )
                outfits[cname] = {
                    "characterName": cname,
                    "activeGroup": effective,
                    "locked": bool(st.locked) if st is not None else False,
                    "updatedAtMs": int(st.updated_at_ms) if st is not None else 0,
                }
        return {
            "type": "outfit.state",
            "outfits": outfits,
            "outfitCatalog": catalog,
            "autoOutfitSwitch": auto_switch,
        }

    def emit_state(self) -> None:
        with self._lock:
            transport = self._transport
        if transport is None or not hasattr(transport, "emit"):
            return
        payload = self.build_state_payload()
        if payload["outfitCatalog"] or payload["outfits"]:
            transport.emit(payload)

    def format_before_chat_message(self) -> str:
        with self._lock:
            view = OutfitPromptView(
                config=self.config,
                character_names=self.character_names,
                media_selection_mode=self.media_selection_mode,
                output_format=self.output_format,
                auto_switch=self.auto_outfit_switch,
                states=dict(self._states),
                director_picks_expressions=self.director_picks_expressions(),
                player_name=self.player_name,
                failed_switches=self._failed_switches,
            )
        return render_outfit_block(view)


__all__ = ["OUTFIT_CONTEXT_MARKER", "LEGACY_OUTFIT_CONTEXT_MARKERS", "OutfitRuntimeController"]
