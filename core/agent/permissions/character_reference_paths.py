"""Local files a character save makes the app read later.

Pure data and functions. ``characters.save`` stores file references in the
character (``config.character_ops.profile.save_character_patch`` copies every
field of the patch except its protected ones). The app reads them afterwards:
text to speech reads the reference audio and may send it to a remote voice
service, GPT-SoVITS loads the model files, the stage loads avatar models and
their state files. A reference is a path as given, relative ones resolved
against the app's working folder like the bridge and the voice adapters do.

Stored references of a save (``body.character``, or the body itself when it
has no ``character``, as the bridge reads it):

- ``refer_audio_path``, ``gpt_model_path``, ``sovits_model_path``;
- ``avatars.<format>.model_path`` and ``avatars.<format>.sprites[].path`` /
  ``voice_path``.

``sprites``, ``voice_references``, ``sprite_transitions`` and
``avatar_state_history`` are protected fields the save keeps from the stored
character, so their paths in a patch are never stored (tests keep both lists
in step with the model).
"""

from __future__ import annotations

from collections.abc import Mapping

CHARACTER_SAVE = ("shinsekai.bridge.write", "characters.save")
REFERENCE_FIELDS = ("refer_audio_path", "gpt_model_path", "sovits_model_path")
AVATAR_FIELDS = ("model_path",)
AVATAR_SPRITE_FIELDS = ("path", "voice_path")


class _Unreadable(Exception):
    """A reference field holds something the host cannot check."""


def _add(found: list[str], value: object) -> None:
    if value is None:
        return
    if not isinstance(value, str):
        raise _Unreadable
    if value.strip():
        found.append(value.strip())


def _avatar_references(avatars: object, found: list[str]) -> None:
    if avatars is None:
        return
    if not isinstance(avatars, Mapping):
        raise _Unreadable
    for bank in avatars.values():
        if bank is None:
            continue
        if not isinstance(bank, Mapping):
            raise _Unreadable
        for field in AVATAR_FIELDS:
            _add(found, bank.get(field))
        sprites = bank.get("sprites")
        if sprites is None:
            continue
        if not isinstance(sprites, list):
            raise _Unreadable
        for sprite in sprites:
            if not isinstance(sprite, Mapping):
                raise _Unreadable
            for field in AVATAR_SPRITE_FIELDS:
                _add(found, sprite.get(field))


def character_references(tool_name: str, arguments: object) -> tuple[str, ...] | None:
    """The file references a ``characters.save`` call would store, in order.

    Empty for any other call. ``None`` when a reference field holds something
    that is neither a path nor empty, so the call cannot be checked.
    """
    if not isinstance(arguments, Mapping):
        return ()
    if (tool_name, arguments.get("operation")) != CHARACTER_SAVE:
        return ()
    body = arguments.get("body")
    if not isinstance(body, Mapping):
        return ()
    character = body.get("character", body)
    if not isinstance(character, Mapping):
        return None
    found: list[str] = []
    try:
        for field in REFERENCE_FIELDS:
            _add(found, character.get(field))
        _avatar_references(character.get("avatars"), found)
    except _Unreadable:
        return None
    return tuple(dict.fromkeys(found))


__all__ = [
    "AVATAR_FIELDS",
    "AVATAR_SPRITE_FIELDS",
    "CHARACTER_SAVE",
    "REFERENCE_FIELDS",
    "character_references",
]
