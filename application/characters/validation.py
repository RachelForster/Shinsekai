"""Validation helpers for character profiles and voice reference audio."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from i18n import tr


def validate_character_payload(
    body: dict[str, Any], *, allow_remote_voice_paths: bool = False
) -> None:
    from config.models import (
        SELF_PERSONA_SPRITE_PREFIX,
        is_self_persona_id,
        is_self_persona_name,
    )
    from sdk.host.validators import (
        ascii_only,
        audio_duration_between,
        check_all,
        file_exists,
        no_quotes,
        not_empty,
    )

    sprite_prefix = str(body.get("sprite_prefix") or "").strip()
    if (
        is_self_persona_id(body.get("id"))
        or bool(body.get("is_builtin"))
        or is_self_persona_name(body.get("name"))
    ) and not sprite_prefix:
        sprite_prefix = SELF_PERSONA_SPRITE_PREFIX
    gpt_model_path = str(body.get("gpt_model_path") or "").strip()
    sovits_model_path = str(body.get("sovits_model_path") or "").strip()
    refer_audio_path = str(body.get("refer_audio_path") or "").strip()

    def optional_suffix(value: str, suffix: str, label: str) -> tuple[bool, str]:
        if not value or value.lower().endswith(suffix):
            return True, ""
        return False, tr("validator.invalid_file_suffix", label=label, suffix=suffix)

    sprite_prefix_label = tr("validator.field.sprite_prefix")
    gpt_model_label = tr("validator.field.gpt_model_path")
    sovits_model_label = tr("validator.field.sovits_model_path")
    refer_audio_label = tr("validator.field.refer_audio_path")

    checks = [
        not_empty(sprite_prefix, sprite_prefix_label),
        ascii_only(sprite_prefix, sprite_prefix_label),
        no_quotes(gpt_model_path, gpt_model_label),
        optional_suffix(gpt_model_path, ".ckpt", gpt_model_label),
        no_quotes(sovits_model_path, sovits_model_label),
        optional_suffix(sovits_model_path, ".pth", sovits_model_label),
        no_quotes(refer_audio_path, refer_audio_label),
    ]
    if not allow_remote_voice_paths:
        checks.extend(
            [
                file_exists(gpt_model_path, gpt_model_label),
                file_exists(sovits_model_path, sovits_model_label),
                file_exists(refer_audio_path, refer_audio_label),
                audio_duration_between(
                    refer_audio_path, 3.0, 10.0, refer_audio_label
                ),
            ]
        )
    ok, errors = check_all(*checks)
    if not ok:
        raise ValueError("\n".join(errors))


def is_remote_url(url: str) -> bool:
    host = (urlparse(str(url or "")).hostname or "").lower()
    return bool(host and host not in {"127.0.0.1", "localhost", "0.0.0.0", "::1"})


def uses_remote_gpt_sovits(state: Any) -> bool:
    config_manager = getattr(state, "config_manager", None)
    api_config = getattr(getattr(config_manager, "config", None), "api_config", None)
    if api_config is None:
        stores = getattr(state, "stores", None)
        api_config = stores.api_settings.get() if stores is not None else None
    if api_config is None:
        return False
    provider = str(getattr(api_config, "tts_provider", "") or "").strip().lower()
    return provider == "kaggle-gpt-sovits" or (
        provider == "gpt-sovits"
        and is_remote_url(str(getattr(api_config, "gpt_sovits_url", "") or ""))
    )


def normalize_voice_type(value: Any, *, allow_empty: bool = False) -> str:
    voice_type = str(value or "").strip().lower()
    if not voice_type and allow_empty:
        return ""
    if voice_type not in {"fallback", "preset", "reference"}:
        raise ValueError("voice type must be fallback, preset, or reference")
    return voice_type


def sprite_voice_path(sprite: Any) -> str:
    if hasattr(sprite, "voice_path"):
        return str(sprite.voice_path or "")
    if isinstance(sprite, dict):
        return str(sprite.get("voice_path") or "")
    return ""


def validate_reference_audio(voice_path: str) -> None:
    if not voice_path.lower().endswith(".wav"):
        raise ValueError(tr("crud.char.refer_voice_wav_only"))
    from sdk.host.validators import audio_duration_between

    ok, error = audio_duration_between(
        voice_path, 3.0, 10.0, tr("validator.field.refer_voice")
    )
    if not ok:
        raise ValueError(error)


def validate_sprite_voice_duration(voice_path: str, voice_text: str) -> None:
    if not voice_text.strip():
        return
    from sdk.host.validators import audio_duration_between

    ok, error = audio_duration_between(
        voice_path, 3.0, 10.0, tr("validator.field.voice")
    )
    if not ok:
        raise ValueError(error)
