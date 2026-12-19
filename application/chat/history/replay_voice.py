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

from application.chat.dialog_media.tts_plan import (
    execute_tts_plan,
    plan_character_tts,
)
from application.chat.dialog_media.voice_routing import is_remote_gpt_sovits
from sdk.host.voice_tags import extract_leading_voice_tone_tag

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
    tts_adapter_factory: Any = None,
    tts_manager_factory: Any = None,
    text_processor_factory: Any = None,
) -> Path | list[Path]:
    """Synthesize replay speech audio using the shared TTS planning and execution pipeline."""
    adapter_factory = tts_adapter_factory
    manager_factory = tts_manager_factory
    if adapter_factory is None or manager_factory is None:
        from ai.tts.tts_manager import TTSAdapterFactory, TTSManager

        adapter_factory = adapter_factory or TTSAdapterFactory
        manager_factory = manager_factory or TTSManager

    processor_cls = text_processor_factory
    if processor_cls is None:
        from ai.llm.text_processor import TextProcessor

        processor_cls = TextProcessor

    settings = plan["settings"]
    manager = manager_factory(
        audio_cache_dir=Path(state.project_root_dir) / "cache" / "audio",
        unique_cache_files=True,
    )
    adapter = None
    generated_paths: list[Path] = []
    try:
        adapter = adapter_factory.create_adapter(
            settings["provider"], **settings["kwargs"]
        )
        manager.set_tts_adapter(adapter)
        adapter.wait_until_ready(timeout_seconds=30)
        processor = processor_cls(pronunciation_map={})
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
        synthesis_plan = plan_character_tts(
            character=character,
            character_name=entry["speaker"],
            speech_text=plain_source,
            path_resolver=absolute,
            is_remote=is_remote_gpt_sovits(settings["provider"], settings.get("url", "")),
            voice_instruct=voice_instruct,
            fallback_leading_tag=fallback_tag,
            remove_parentheses=processor.remove_parentheses,
        )
        if not synthesis_plan.segments:
            raise ValueError("此句只有动作描述，没有可合成的台词")

        for path in execute_tts_plan(
            synthesis_plan,
            manager=manager,
            endpoint=settings["url"],
            decide_language=processor.decide_language,
            before_switch=lambda: check_plan(plan["id"]),
            before_segment=lambda idx, _seg: check_plan(plan["id"]) if idx > 0 else None,
        ):
            if not path or not Path(path).is_file():
                raise ValueError("语音生成失败，可重试或跳过本句语音")
            generated_paths.append(Path(path))

        return generated_paths[0] if len(generated_paths) == 1 else generated_paths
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


def provider_requires_ref_audio(provider: str, kwargs: dict[str, Any]) -> bool:
    """Return True when the active TTS provider requires reference audio clips."""
    clean_provider = str(provider or "").strip()
    if not clean_provider or clean_provider.lower() == "none":
        return True
    try:
        from ai.tts.registry import get_tts_adapter_registry, resolve_tts_adapter_name

        registry = get_tts_adapter_registry()
        resolved = resolve_tts_adapter_name(clean_provider, kwargs=kwargs, registry=registry)
        registration = registry.get_registration(resolved)
        adapter_cls = registration.resolve_class() if registration is not None else None
    except Exception:
        return True
    if adapter_cls is None:
        return True
    checker = getattr(adapter_cls, "requires_ref_audio_for_config", None)
    if callable(checker):
        try:
            return bool(checker(**kwargs))
        except Exception:
            pass
    raw_flag = getattr(adapter_cls, "requires_ref_audio", True)
    return raw_flag if isinstance(raw_flag, bool) else True


__all__ = [
    "cached_replay_voice_paths",
    "persist_replay_voice_files",
    "provider_requires_ref_audio",
    "synthesize_replay_voice",
]
