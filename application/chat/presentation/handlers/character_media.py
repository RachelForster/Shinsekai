"""Character dialog media handler with optional CastingMap NPC passthrough."""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable
from dataclasses import replace
import itertools
import sys
import threading
from typing import Any

from application.chat.dialog_media import (
    AssetIdMatch,
    AssetLookupRequest,
    AssetLookupResult,
    AssetLookupStrategy,
    DefaultTtsGenerationStrategy,
    MessageAssetIdLookupStrategy,
    ResolvedSpriteAsset,
    SpriteAssetResolver,
    TtsGenerationStrategy,
)
from application.chat.dialog_media.direct_line import (
    LineDirector,
    plays_fixed_recording,
    showable_sprite,
    sprite_choices_of,
)
from application.chat.capabilities.outfit_session import OUTFIT_CONTROLLER_SLOT
from application.chat.dialog_media.shown_sprites import SHOWN_SPRITES_SLOT, ShownSprites
from application.chat.dialog_media.stage_cues import StageCuesPass
from application.chat.dialog_media.stage_director import director_reads_notes, session_director_enabled
from application.chat.presentation.character_lookup import find_line_speaker
from application.chat.presentation.handlers.character_voice import (
    DirectedLine,
    audio_segments,
    presentation_messages,
    voice_and_show,
)
from application.chat.presentation.handlers.prepared import PreparedItem
from application.runtime.context import get_app_runtime as _context_get_app_runtime
from application.runtime.turn_cancel import current_cancel_token
from config.sprites.groups import (
    allows_default_group_fallback,
    has_multiple_sprite_groups,
    resolve_default_sprite_group,
)
from ai.llm.template.integrations.localization import resolve_template_locale
from core.messaging.stage_notes import take_leading_note
from i18n import tr_in_bundle
from sdk.handlers import MessageHandler
from sdk.host.voice_tags import strip_voice_tone_tags
from sdk.messages import LLMDialogMessage, PresentationMessage

get_app_runtime = _context_get_app_runtime


def _resolve_app_runtime() -> Any:
    facade = sys.modules.get("application.chat.presentation.handlers.dialog_media")
    facade_getter = getattr(facade, "get_app_runtime", None) if facade is not None else None
    if callable(facade_getter) and facade_getter is not _context_get_app_runtime:
        return facade_getter()
    return get_app_runtime()


def _post_media_busy(text: str, *, kind: str = "voice") -> None:
    try:
        _resolve_app_runtime().ui_update_manager.post_busy_bar(text, 0.0, kind=kind)
    except Exception:
        pass


def _hide_media_busy() -> None:
    try:
        _resolve_app_runtime().ui_update_manager.hide_busy_bar()
    except Exception:
        pass


class _VoiceBusy:
    """The voice busy indicator of the lines in progress; it names the oldest one.

    A line shows it when it is prepared and lets go of it once voiced or dropped. One line at a
    time that is show, then hide, as it always was; while a line is prepared ahead and the one
    before it is voiced, the older line hands the indicator over instead of hiding it.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._texts: OrderedDict[int, str] = OrderedDict()
        self._keys = itertools.count()

    def show(self, text: str) -> Callable[[], None]:
        with self._lock:
            key = next(self._keys)
            self._texts[key] = text
            if len(self._texts) == 1:
                _post_media_busy(text)

        def release() -> None:
            with self._lock:
                if key not in self._texts:
                    return
                oldest = next(iter(self._texts)) == key
                del self._texts[key]
                if not self._texts:
                    _hide_media_busy()
                elif oldest:
                    _post_media_busy(next(iter(self._texts.values())))

        return release


def _cc():
    return _resolve_app_runtime().opencc


def _refresh_config(rt) -> None:
    """Refresh the child-process snapshot before resolving editable catalogs."""
    try:
        refresh = getattr(rt.config, "refresh_media_catalogs", None)
        if callable(refresh):
            refresh()
        else:
            rt.config.reload()
    except Exception:
        pass


def lookup_request(
    msg: LLMDialogMessage,
    *,
    scope: str,
    candidates,
    previous_asset_id: str = "",
) -> AssetLookupRequest:
    return AssetLookupRequest(
        scope=scope,
        candidates=tuple(candidates),
        explicit_asset_id=str(msg.asset_id if msg.asset_id is not None else "-1"),
        vibe=str(msg.vibe or ""),
        previous_asset_id=previous_asset_id,
    )


class CharacterMediaHandler(MessageHandler):
    """Handle regular character dialogue and optional CastingMap unbound NPCs."""

    def __init__(
        self,
        asset_lookup_strategy: AssetLookupStrategy | None = None,
        tts_generation_strategy: TtsGenerationStrategy | None = None,
        sprite_resolver: SpriteAssetResolver | None = None,
        casting_map_provider: Callable[[], Any] | None = None,
        stage_cues: StageCuesPass | None = None,
        director: LineDirector | None = None,
    ) -> None:
        self.director = director or LineDirector(stage_cues)
        self.asset_lookup_strategy = (
            MessageAssetIdLookupStrategy()
            if asset_lookup_strategy is None
            else asset_lookup_strategy
        )
        self.sprite_resolver = sprite_resolver or SpriteAssetResolver()
        self.tts_generation_strategy = (
            DefaultTtsGenerationStrategy()
            if tts_generation_strategy is None
            else tts_generation_strategy
        )
        self.casting_map_provider = casting_map_provider
        self._own_sprites = ShownSprites()  # a runtime without the session's record (``shown_sprites``)
        self._sprite_catalog_by_character: dict[str, tuple[tuple[str, str, str], ...]] = {}
        self._busy = _VoiceBusy()

    def can_handle(self, msg: LLMDialogMessage) -> bool:
        return True

    # The voice step lives in ``character_voice``; these names stay for existing callers.
    _audio_segments = staticmethod(audio_segments)
    _presentation_messages = staticmethod(presentation_messages)

    def _emit_unbound_npc_dialog(self, rt: Any, *, raw_name: str, msg: LLMDialogMessage, replaying: bool) -> None:
        if replaying:
            return
        rt.presentation_queue.put(
            PresentationMessage(
                audio_path="",
                voice_id="",
                dialog_id=msg.dialog_id,
                name=raw_name,
                text=strip_voice_tone_tags(msg.text or ""),
                asset_id="-1",
                effect=msg.effect or "",
                is_system_message=False,
                is_final_segment=True,
                timeout=None,
            )
        )

    def _sprite_candidates(
        self,
        rt: Any,
        msg: LLMDialogMessage,
        character_config: Any,
        name_s: str,
        *,
        replaying: bool,
    ) -> tuple[tuple[Any, ...], str, str | None, bool]:
        """Sprites of the active outfit group: ``(candidates, scope, active_group, outfit_switched)``."""
        if not has_multiple_sprite_groups(character_config):
            return tuple(self.sprite_resolver.candidates(character_config)), f"sprite:{name_s}", None, False
        outfit_controller = OUTFIT_CONTROLLER_SLOT.get(rt)
        outfit_switched = False
        if outfit_controller is not None and not replaying:
            outfit_switched, active_group = outfit_controller.apply_streamed_outfit_switch(
                character_config,
                getattr(msg, "outfit", ""),
            )
            if not active_group:
                active_group = outfit_controller.active_group_for(
                    character_config
                ) or resolve_default_sprite_group(character_config)
        elif outfit_controller is not None:
            active_group = outfit_controller.active_group_for(
                character_config
            ) or resolve_default_sprite_group(character_config)
        else:
            active_group = resolve_default_sprite_group(character_config)
        candidates_for_group = getattr(self.sprite_resolver, "candidates_for_group", None)
        candidates = (
            candidates_for_group(character_config, active_group)
            if callable(candidates_for_group)
            else self.sprite_resolver.candidates(character_config)
        )
        return tuple(candidates), f"sprite:{name_s}:{active_group}", active_group, outfit_switched

    def _shown_sprites(self, rt: Any) -> ShownSprites:
        record = SHOWN_SPRITES_SLOT.get(rt)
        return record if isinstance(record, ShownSprites) else self._own_sprites

    def _lookup_sprite(
        self,
        msg: LLMDialogMessage,
        character_config: Any,
        name_s: str,
        candidates: tuple[Any, ...],
        *,
        previous: str,
        sprite_scope: str,
        active_group: str | None,
        outfit_switched: bool,
        replaying: bool,
    ) -> ResolvedSpriteAsset:
        """The sprite ``msg`` asks for, with the outfit-group fallbacks; ``previous`` is the one showing."""
        lookup_result = self.asset_lookup_strategy.lookup(
            lookup_request(msg, scope=sprite_scope, candidates=candidates, previous_asset_id=previous)
        )
        sprite = self.sprite_resolver.resolve(character_config, candidates, lookup_result)
        default_group = resolve_default_sprite_group(character_config) if active_group is not None else None
        if (
            not sprite.found
            and not replaying
            and default_group is not None
            and active_group != default_group
            and str(msg.vibe or "").strip()
            and allows_default_group_fallback(character_config)
        ):
            candidates_for_group = getattr(self.sprite_resolver, "candidates_for_group", None)
            default_candidates = (
                candidates_for_group(character_config, default_group)
                if callable(candidates_for_group)
                else ()
            )
            if default_candidates:
                fb_result = self.asset_lookup_strategy.lookup(
                    lookup_request(
                        msg,
                        scope=f"sprite:{name_s}:{default_group}",
                        candidates=default_candidates,
                        previous_asset_id=previous,
                    )
                )
                sprite = self.sprite_resolver.resolve(character_config, default_candidates, fb_result)
        # The saved group can differ from the group that supplied the old sprite ID.
        if not sprite.found and candidates and (outfit_switched or (replaying and active_group is not None)):
            sprite = self.sprite_resolver.resolve(
                character_config,
                candidates,
                AssetLookupResult(matches=(AssetIdMatch(asset_id=candidates[0].asset_id),)),
            )
        return sprite

    def _direct(
        self,
        rt: Any,
        msg: LLMDialogMessage,
        sprite: ResolvedSpriteAsset,
        *,
        character_config: Any,
        candidates: tuple[Any, ...],
        character_name: str,
        character_id: str,
        player_line: bool,
        voiced: bool,
    ) -> tuple[LLMDialogMessage, ResolvedSpriteAsset]:
        """The line as the director wants it, and the sprite it is shown with."""
        directed = self.director.direct(
            rt,
            msg,
            character_name=character_name,
            character_id=character_id,
            sprite_choices=sprite_choices_of(candidates),
            voiced=voiced,
            player_line=player_line,
            fixed_recording=plays_fixed_recording(sprite),
        )
        shown, sprite = showable_sprite(
            directed,
            msg,
            sprite,
            lambda asset_id: self.sprite_resolver.resolve(
                character_config, candidates, AssetLookupResult(matches=(AssetIdMatch(asset_id=asset_id),))
            ),
        )
        if shown is not directed:  # the director's expression was dropped: record the one shown
            self.director.amend(rt, character_id, shown)
        return shown, sprite

    def handle(self, msg: LLMDialogMessage) -> None:
        prepared = self.prepare(msg)
        if prepared is not None:
            prepared.run()

    def prepare(self, msg: LLMDialogMessage) -> PreparedItem | None:
        """Look the line's sprite up and direct it; the returned item voices and shows it.

        ``None`` when the line is already done: an unbound NPC's line or a replayed sprite.
        """
        rt = _resolve_app_runtime()
        raw_name = str(msg.name or "")
        replaying = bool(getattr(msg, "_presentation_replay", False))
        _refresh_config(rt)
        cc = _cc()

        lookup_name = raw_name
        display_name = ""
        casting_map = (
            self.casting_map_provider() if callable(self.casting_map_provider) else None
        )
        if casting_map is not None:
            binding = casting_map.resolve(raw_name, cc=cc)
            if binding is None:
                self._emit_unbound_npc_dialog(
                    rt, raw_name=raw_name, msg=msg, replaying=replaying
                )
                return None
            lookup_name = binding.character_name
            display_name = casting_map.resolve_display_name(raw_name, binding, cc=cc)

        character_config = find_line_speaker(rt.config, lookup_name)
        if character_config is None:
            lookup_name = cc.convert(lookup_name)
            character_config = find_line_speaker(rt.config, lookup_name)
        if character_config is None:
            raise ValueError(f"未找到角色配置: {lookup_name}")
        # Found by its display name: outfits, sprite caches and the stage use the real name.
        name_s = str(getattr(character_config, "name", "") or lookup_name)

        candidates, sprite_scope, active_group, outfit_switched = self._sprite_candidates(
            rt, msg, character_config, name_s, replaying=replaying
        )
        current_catalog = tuple(
            (candidate.asset_id, candidate.path, candidate.tags)
            for candidate in candidates
        )
        shown_sprites = self._shown_sprites(rt)
        if self._sprite_catalog_by_character.get(name_s) != current_catalog:
            shown_sprites.forget(name_s)
            self._sprite_catalog_by_character[name_s] = current_catalog
        sprite = self._lookup_sprite(
            msg,
            character_config,
            name_s,
            candidates,
            previous=shown_sprites.previous(name_s, turn_id=getattr(msg, "turn_id", None)),
            sprite_scope=sprite_scope,
            active_group=active_group,
            outfit_switched=outfit_switched,
            replaying=replaying,
        )
        if replaying:
            if sprite.found:
                shown_sprites.shown(name_s, sprite.asset_id)
            rt.presentation_queue.put(
                PresentationMessage(
                    audio_path="",
                    name=name_s,
                    display_name=display_name,
                    text="",
                    asset_id=sprite.asset_id,
                    effect="",
                    is_system_message=False,
                    timeout=0,
                )
            )
            return None
        is_player = name_s == str(getattr(rt, "player_character", "") or "")
        player_silent = is_player and (
            not bool(getattr(rt, "read_player_speech", False))
            or not (str(msg.text or "").strip() or str(msg.translate or "").strip())
        )
        if not (is_player or msg.scripted) and director_reads_notes(
            getattr(rt.tts_manager, "tts_adapter", None), rt.config, enabled=session_director_enabled(rt)
        ):
            msg = take_leading_note(msg)  # an action in front of the words is the director's to read, not the user's
        release = (
            self._busy.show(
                tr_in_bundle(
                    "desktop.tts_busy_synthesizing",
                    resolve_template_locale(rt.config),
                    name=(display_name or name_s),
                )
            )
            if rt.tts_manager is not None and not player_silent
            else _no_busy
        )
        try:
            # Before the voice is made and the sprite is final: the director changes how the line
            # is spoken, how the sprite moves and which expression it shows.
            msg, sprite = self._direct(
                rt,
                msg,
                sprite,
                character_config=character_config,
                candidates=candidates,
                character_name=display_name or name_s,
                character_id=str(getattr(character_config, "id", "") or name_s),
                player_line=is_player,
                voiced=not player_silent,
            )
        except BaseException:
            release()
            raise
        # A line given up while it was directed (its turn was cancelled) will not come on screen.
        if sprite.found and not current_cancel_token().is_set():
            shown_sprites.note(
                name_s, sprite.asset_id, turn_id=getattr(msg, "turn_id", None), dialog_id=str(msg.dialog_id or "")
            )
        line = DirectedLine(
            runtime=rt,
            message=msg,
            # A portrait's fixed recording must not replace a newly written reply.
            sprite=replace(sprite, voice_type="reference") if is_player and sprite.voice_type == "preset" else sprite,
            character=character_config,
            character_name=name_s,
            display_name=display_name,
            silent=player_silent,
        )
        generation = self.tts_generation_strategy
        return PreparedItem(lambda: voice_and_show(line, generation), release=release)


def _no_busy() -> None:
    return None


__all__ = ["CharacterMediaHandler", "lookup_request"]
