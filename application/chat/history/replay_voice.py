"""Replay voice caching and tone-routed synthesis helpers."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from typing import Any

from application.chat.dialog_media.voice_routing import (
    build_voice_tone_tts_calls,
    is_remote_gpt_sovits,
    resolve_voice_references_by_tag,
)
from sdk.host.voice_tags import (
    extract_leading_voice_tone_tag,
    strip_voice_tone_tags,
)

_HEX64_RE = re.compile(r"[0-9a-f]{64}")


def _digest(value: Any) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode()
    ).hexdigest()


def cached_replay_voice_paths(
    store: Any,
    saved: dict[str, Any] | None,
    *,
    expected_speech_key: str,
    expected_base_key: str | None = None,
) -> list[Path]:
    """Return cached replay wav paths if ``voice.json`` matches and all files exist."""
    if not saved or saved.get("speechKey") != expected_speech_key:
        return []
    if expected_base_key:
        stored_base = saved.get("baseFileKey") or saved.get("fileKey")
        if stored_base != expected_base_key:
            return []

    raw_keys = saved.get("fileKeys")
    keys: list[str]
    if isinstance(raw_keys, list) and raw_keys:
        keys = [str(item) for item in raw_keys]
    elif saved.get("fileKey"):
        keys = [str(saved["fileKey"])]
    else:
        return []

    paths: list[Path] = []
    for file_key in keys:
        if not _HEX64_RE.fullmatch(file_key):
            return []
        audio = store.path(file_key, "wav")
        if not audio.is_file() or not audio.stat().st_size:
            return []
        paths.append(audio)
    return paths


def persist_replay_voice_files(
    store: Any,
    *,
    key: str,
    base_file_key: str,
    speech_key: str,
    label: str,
    voice_instruct: str,
    generated_paths: list[Path],
) -> list[Path]:
    """Atomically store one or more synthesized replay wav segments and write ``voice.json``."""
    store.directory.mkdir(parents=True, exist_ok=True)
    file_keys = (
        [base_file_key]
        if len(generated_paths) == 1
        else [_digest([base_file_key, idx]) for idx in range(len(generated_paths))]
    )
    targets: list[Path] = []
    for file_key, generated in zip(file_keys, generated_paths):
        target = store.path(file_key, "wav")
        if not target.is_file():
            temporary = None
            try:
                with tempfile.NamedTemporaryFile(
                    dir=store.directory, prefix=".replay-", suffix=".tmp", delete=False
                ) as stream:
                    temporary = Path(stream.name)
                shutil.copyfile(generated, temporary)
                os.replace(temporary, target)
            finally:
                if temporary:
                    temporary.unlink(missing_ok=True)
        targets.append(target)

    payload: dict[str, Any] = {
        "fileKey": file_keys[0],
        "baseFileKey": base_file_key,
        "speechKey": speech_key,
        "label": label,
        "source": "generated",
    }
    if len(file_keys) > 1:
        payload["fileKeys"] = file_keys
    if voice_instruct:
        payload["voiceInstruct"] = voice_instruct
    store.write(key, "voice.json", payload)
    return targets


def synthesize_replay_voice(
    state: Any,
    plan: dict[str, Any],
    entry: dict[str, Any],
    character: Any,
    *,
    check_plan: Any,
) -> Path | list[Path]:
    """Synthesize replay speech audio, routing inline ``{tag}`` segments cleanly."""
    from ai.llm.text_processor import TextProcessor
    from ai.tts.model_session import tts_model_session
    from ai.tts.tts_manager import TTSAdapterFactory, TTSManager
    from ai.tts.voice_tags import strip_inline_voice_tags

    settings = plan["settings"]
    manager = TTSManager(
        audio_cache_dir=Path(state.project_root_dir) / "cache" / "audio",
        unique_cache_files=True,
    )
    adapter = None
    generated_paths: list[Path] = []
    try:
        adapter = TTSAdapterFactory.create_adapter(
            settings["provider"], **settings["kwargs"]
        )
        manager.set_tts_adapter(adapter)
        adapter.wait_until_ready(timeout_seconds=30)
        processor = TextProcessor(pronunciation_map={})
        private = plan["private"][entry["key"]]
        source = str(private["speech"] or "")

        def absolute(value: str | Path | None) -> str:
            if not value or str(value).startswith("/kaggle/"):
                return str(value or "")
            path = Path(value)
            return str(
                path if path.is_absolute() else Path(state.project_root_dir) / path
            )

        voice_instruct = str(private.get("voice_instruct") or "").strip()
        extra_tts_kwargs = {"voice_instruct": voice_instruct} if voice_instruct else {}
        default_ref = absolute(getattr(character, "refer_audio_path", ""))
        default_prompt_text = getattr(character, "prompt_text", "")
        default_prompt_lang = getattr(character, "prompt_lang", "")

        voice_ref_by_tag = resolve_voice_references_by_tag(
            character,
            default_prompt_text=default_prompt_text,
            default_prompt_lang=default_prompt_lang,
            is_remote=is_remote_gpt_sovits(settings["provider"], settings.get("url", "")),
            path_resolver=absolute,
        )
        has_voice_refs = bool(getattr(character, "voice_references", None))

        if has_voice_refs or voice_ref_by_tag:
            plain_source = processor.html_to_plain_qt(source).strip()
            recorded_message = private.get("message")
            recorded_raw = (
                str(recorded_message.get("text") or "")
                if isinstance(recorded_message, dict)
                else ""
            )
            fallback_tag = (
                extract_leading_voice_tone_tag(recorded_raw)
                if recorded_raw and recorded_raw != source
                else None
            )
            calls = build_voice_tone_tts_calls(
                plain_source,
                voice_ref_by_tag=voice_ref_by_tag,
                default_ref_audio=default_ref,
                default_prompt_text=default_prompt_text,
                default_prompt_lang=default_prompt_lang,
                remove_parentheses=processor.remove_parentheses,
                fallback_leading_tag=fallback_tag,
            )
            if not calls:
                raise ValueError("此句只有动作描述，没有可合成的台词")

            with tts_model_session(adapter, settings["url"]):
                check_plan(plan["id"])
                manager.switch_model(
                    {
                        "character_name": entry["speaker"],
                        "gpt_model_path": absolute(character.gpt_model_path),
                        "sovits_model_path": absolute(character.sovits_model_path),
                    }
                )
                for idx, (seg_text, seg_ref, seg_prompt, seg_lang) in enumerate(calls):
                    if idx > 0:
                        check_plan(plan["id"])
                    lang_probe = strip_inline_voice_tags(seg_text) or seg_text
                    manager.set_language(processor.decide_language(lang_probe))
                    path = manager.generate_tts(
                        seg_text,
                        ref_audio_path=seg_ref,
                        prompt_text=seg_prompt,
                        prompt_lang=seg_lang,
                        character_name=entry["speaker"],
                        speed_factor=character.speech_speed,
                        **extra_tts_kwargs,
                    )
                    if not path or not Path(path).is_file():
                        raise ValueError("语音生成失败，可重试或跳过本句语音")
                    generated_paths.append(Path(path))
            return generated_paths[0] if len(generated_paths) == 1 else generated_paths

        speech = strip_voice_tone_tags(
            processor.html_to_plain_qt(processor.remove_parentheses(source))
        ).strip()
        if not speech:
            raise ValueError("此句只有动作描述，没有可合成的台词")
        # Read the saved line in its own language. Replay never asks a
        # translation service to rewrite the historical dialogue.
        lang_probe = strip_inline_voice_tags(speech) or speech
        manager.set_language(processor.decide_language(lang_probe))
        with tts_model_session(adapter, settings["url"]):
            check_plan(plan["id"])
            manager.switch_model(
                {
                    "character_name": entry["speaker"],
                    "gpt_model_path": absolute(character.gpt_model_path),
                    "sovits_model_path": absolute(character.sovits_model_path),
                }
            )
            path = manager.generate_tts(
                speech,
                ref_audio_path=default_ref,
                prompt_text=default_prompt_text,
                prompt_lang=default_prompt_lang,
                character_name=entry["speaker"],
                speed_factor=character.speech_speed,
                **extra_tts_kwargs,
            )
        if not path or not Path(path).is_file():
            raise ValueError("语音生成失败，可重试或跳过本句语音")
        return Path(path)
    except BaseException:
        for partial in generated_paths:
            try:
                partial.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    finally:
        owns_server = getattr(adapter, "owns_server_process", None) is True
        manager.shutdown(stop_server=owns_server)
        if owns_server and getattr(manager, "tts_adapter", None) is not adapter:
            stop_fn = getattr(adapter, "stop_server", None)
            if callable(stop_fn):
                stop_fn()


__all__ = [
    "cached_replay_voice_paths",
    "persist_replay_voice_files",
    "synthesize_replay_voice",
]
