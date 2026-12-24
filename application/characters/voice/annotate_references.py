"""ONNX speech-emotion + ASR + LLM smart annotation for character voice references."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import json
from pathlib import Path
import re
from typing import Any

from ai.asr.offline import get_offline_asr_adapter
from ai.llm.llm_manager import LLMAdapterFactory, LLMManager
from ai.llm.template.generation.voice_annotation import render_voice_annotation_prompts
from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from application.runtime.state import _jsonify
from application.runtime.tasks import (
    TaskCancelled,
    _append_task_log,
    _is_task_cancel_requested,
    _update_task,
)
from config.character_ops import (
    CHARACTER_MUTATION_LOCK,
    ConfigManagerCharacterTarget,
    resolve_mutable_character,
)
from config.models import VoiceReference
from sdk.adapters.asr import OfflineASRResult
from sdk.host.voice_lang import normalize_voice_language
from sdk.host.voice_tags import dedupe_voice_trigger_tag
from sdk.adapters.usage import usage_feature

ProgressCallback = Callable[[int, int, str, str], None]
CancelCallback = Callable[[], bool]
LlmAnnotateFn = Callable[[str, str], str]

_ANNOTATION_BATCH_SIZE = 12
_ALLOWED_LANGS = frozenset({"zh", "ja", "en", "ko", "yue"})


class VoiceAnnotationCancelled(RuntimeError):
    """Raised when a voice annotation task is cancelled mid-flight."""


def _resolve_target(config_manager: Any, characters: Any | None) -> Any:
    if characters is not None:
        from application.characters.persistence import CatalogCharacterTarget

        return CatalogCharacterTarget(characters)
    return ConfigManagerCharacterTarget(config_manager)


def _refresh_characters(config_manager: Any) -> None:
    refresh = getattr(config_manager, "refresh_characters", None)
    if callable(refresh):
        refresh()


def _extract_json_object(raw: str) -> dict[str, Any]:
    text = str(raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```\s*$", "", text).strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except ValueError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        parsed = json.loads(text[start : end + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("LLM annotation response is not a valid JSON object")


def default_voice_llm_call(config_manager: Any) -> LlmAnnotateFn:
    """Build a single-shot non-streaming LLM caller from ``config_manager``."""
    llm_provider, llm_model, llm_base_url, api_key = config_manager.get_llm_api_config()
    if not llm_provider or not llm_model:
        raise RuntimeError("LLM provider or model is not configured.")
    factory_kwargs = config_manager.merged_llm_factory_kwargs(
        llm_provider,
        {
            "llm_provider": llm_provider,
            "api_key": api_key,
            "base_url": llm_base_url,
            "model": llm_model,
        },
    )
    adapter = LLMAdapterFactory.create_adapter(**factory_kwargs)
    manager = LLMManager(adapter=adapter, user_template="", tools_enabled=False)

    def _invoke(system_prompt: str, user_prompt: str) -> str:
        manager.set_user_template(system_prompt)
        with usage_feature("voice"):
            try:
                response = manager.chat(
                    user_prompt,
                    stream=False,
                    response_format={"type": "json_object"},
                    include_local_time=False,
                )
            except TypeError:
                response = manager.chat(
                    user_prompt,
                    stream=False,
                    include_local_time=False,
                )
        return str(response or "")

    return _invoke


def _normalize_annotation_lang(raw_lang: str, fallback_lang: str) -> str:
    norm = normalize_voice_language(raw_lang)
    if norm in _ALLOWED_LANGS:
        return norm
    fb = normalize_voice_language(fallback_lang)
    return fb if fb in _ALLOWED_LANGS else ""


def _build_clip_prompt_entry(
    clip_id: str,
    filename: str,
    analysis: OfflineASRResult,
    *,
    existing_emotion: str = "",
    existing_trigger_tag: str = "",
    existing_text: str = "",
    existing_lang: str = "",
) -> dict[str, Any]:
    return {
        "id": clip_id,
        "filename": filename,
        "duration_seconds": round(float(analysis.duration_seconds), 2),
        "onnx_emotion": analysis.emotion,
        "onnx_emotion_confidence": round(float(analysis.emotion_confidence), 3),
        "onnx_emotion_scores": analysis.emotion_scores,
        "audio_event": analysis.audio_event,
        "prosody": analysis.prosody.summary() if analysis.prosody else "",
        "asr_text": existing_text or analysis.transcript,
        "asr_language": existing_lang or analysis.language,
        "existing_emotion": existing_emotion,
        "existing_trigger_tag": existing_trigger_tag,
    }


def _ref_snapshot_fingerprint(ref: VoiceReference) -> tuple[str, str, str, str, str]:
    return (
        str(ref.path or "").strip(),
        str(ref.emotion or "").strip(),
        str(ref.trigger_tag or "").strip().lower(),
        str(ref.text or "").strip(),
        str(ref.lang or "").strip().lower(),
    )


def annotate_analyzed_clips_with_llm(
    *,
    character_name: str,
    character_context: str,
    clips: Sequence[tuple[dict[str, Any], OfflineASRResult]],
    existing_tags: set[str],
    locale: LocaleInput,
    config_manager: Any,
    llm_call: LlmAnnotateFn | None = None,
    is_cancelled: CancelCallback | None = None,
) -> tuple[dict[str, dict[str, Any]], str]:
    """Enrich ONNX + ASR clip records via LLM, falling back cleanly if LLM fails."""
    results: dict[str, dict[str, Any]] = {}
    used_tags = set(existing_tags)
    warning_messages: list[str] = []
    caller = llm_call

    for batch_start in range(0, len(clips), _ANNOTATION_BATCH_SIZE):
        if is_cancelled and is_cancelled():
            raise VoiceAnnotationCancelled("Voice annotation cancelled")
        batch = clips[batch_start : batch_start + _ANNOTATION_BATCH_SIZE]
        payload_items = [prompt_entry for prompt_entry, _ in batch]
        by_id_analysis = {
            str(prompt_entry["id"]): (prompt_entry, analysis)
            for prompt_entry, analysis in batch
        }

        llm_items_by_id: dict[str, Mapping[str, Any]] = {}
        try:
            if caller is None:
                caller = default_voice_llm_call(config_manager)
            system_prompt, user_prompt = render_voice_annotation_prompts(
                character_name,
                json.dumps(payload_items, ensure_ascii=False),
                character_context=character_context,
                existing_tags=tuple(sorted(used_tags)),
                locale=locale if isinstance(locale, str) else None,
            )
            parsed = _extract_json_object(caller(system_prompt, user_prompt))
            raw_items = parsed.get("items")
            if not isinstance(raw_items, list):
                raise ValueError("LLM annotation JSON missing 'items' list")
            for item in raw_items:
                if isinstance(item, Mapping):
                    item_id = str(item.get("id") or "").strip()
                    if item_id in by_id_analysis:
                        llm_items_by_id[item_id] = item
        except Exception as exc:
            warning_messages.append(str(exc))

        for clip_id, (prompt_entry, analysis) in by_id_analysis.items():
            llm_item = llm_items_by_id.get(clip_id, {})
            fallback_emotion = (
                analysis.emotion if analysis.emotion and analysis.emotion != "unknown" else "neutral"
            )
            emotion = str(
                llm_item.get("emotion")
                or prompt_entry.get("existing_emotion")
                or fallback_emotion
            ).strip()
            raw_tag = str(
                llm_item.get("trigger_tag")
                or prompt_entry.get("existing_trigger_tag")
                or fallback_emotion
                or "tone"
            ).strip()
            trigger_tag = dedupe_voice_trigger_tag(raw_tag, used_tags)
            used_tags.add(trigger_tag)

            text = str(
                llm_item.get("text")
                or prompt_entry.get("asr_text")
                or analysis.transcript
                or ""
            ).strip()
            lang = _normalize_annotation_lang(
                str(llm_item.get("lang") or ""),
                str(prompt_entry.get("asr_language") or analysis.language or ""),
            )
            results[clip_id] = {
                "emotion": emotion,
                "trigger_tag": trigger_tag,
                "text": text,
                "lang": lang,
                "detected_emotion": analysis.emotion,
                "duration_seconds": round(float(analysis.duration_seconds), 3),
            }

    return results, "; ".join(dict.fromkeys(w for w in warning_messages if w))


def _resolve_audio_path(raw_path: str, project_root: Path) -> Path:
    candidate = Path(str(raw_path or "").strip()).expanduser()
    if not candidate.is_absolute():
        candidate = project_root.resolve() / candidate
    resolved = candidate.resolve(strict=True)
    if not resolved.is_file():
        raise FileNotFoundError(f"Audio file not found: {resolved}")
    return resolved


def annotate_character_voice_references(
    config_manager: Any,
    name: str,
    *,
    project_root: Path,
    ids: Sequence[str] | None = None,
    overwrite: bool = False,
    analyzer: Any | None = None,
    llm_call: LlmAnnotateFn | None = None,
    on_progress: ProgressCallback | None = None,
    is_cancelled: CancelCallback | None = None,
    characters: Any | None = None,
    locale: LocaleInput = None,
) -> dict[str, Any]:
    """Run ONNX emotion + ASR recognition then LLM annotation on character voice clips."""
    cleaned_name = str(name or "").strip()
    if not cleaned_name:
        raise ValueError("character name is required")
    target = _resolve_target(config_manager, characters)
    character = resolve_mutable_character(target, cleaned_name)
    if character is None:
        raise KeyError(f"character not found: {cleaned_name}")

    all_refs = list(getattr(character, "voice_references", None) or [])
    if ids:
        id_set = {str(item_id).strip() for item_id in ids if str(item_id).strip()}
        target_refs = [ref for ref in all_refs if ref.id in id_set]
    elif overwrite:
        target_refs = list(all_refs)
    else:
        unlabelled = [
            ref
            for ref in all_refs
            if not (str(ref.emotion or "").strip() and str(ref.trigger_tag or "").strip() and str(ref.text or "").strip())
        ]
        target_refs = unlabelled or list(all_refs)

    if not target_refs:
        return {
            "character": _jsonify(character),
            "annotatedCount": 0,
            "failedCount": 0,
            "failures": [],
            "skippedCount": len(all_refs),
            "llmFallbackWarning": "",
        }

    effective_locale = resolve_dynamic_locale(locale, config_manager=config_manager)
    total_steps = len(target_refs) + 1
    analyzed_pairs: list[tuple[dict[str, Any], OfflineASRResult]] = []
    failures: list[dict[str, Any]] = []
    active_analyzer = analyzer

    for idx, ref in enumerate(target_refs):
        if is_cancelled and is_cancelled():
            raise VoiceAnnotationCancelled("Voice annotation cancelled")
        if on_progress:
            phase = "loading-model" if active_analyzer is None and idx == 0 else "annotating"
            on_progress(
                idx,
                total_steps,
                f"Analyzing clip {idx + 1}/{len(target_refs)}: {Path(ref.path).name}",
                phase,
            )
        try:
            if active_analyzer is None:
                active_analyzer = get_offline_asr_adapter()
            audio_path = _resolve_audio_path(ref.path, project_root)
            analysis = active_analyzer.transcribe_file(audio_path)
            prompt_entry = _build_clip_prompt_entry(
                ref.id,
                audio_path.name,
                analysis,
                existing_emotion="" if overwrite else str(ref.emotion or ""),
                existing_trigger_tag="" if overwrite else str(ref.trigger_tag or ""),
                existing_text="" if overwrite else str(ref.text or ""),
                existing_lang="" if overwrite else str(ref.lang or ""),
            )
            analyzed_pairs.append((prompt_entry, analysis))
        except (OSError, ValueError, RuntimeError) as exc:
            failures.append({"id": ref.id, "path": ref.path, "message": str(exc)})

    if not analyzed_pairs:
        return {
            "character": _jsonify(character),
            "annotatedCount": 0,
            "failedCount": len(failures),
            "failures": failures,
            "skippedCount": len(all_refs) - len(target_refs),
            "llmFallbackWarning": "",
        }

    if is_cancelled and is_cancelled():
        raise VoiceAnnotationCancelled("Voice annotation cancelled")
    if on_progress:
        on_progress(len(target_refs), total_steps, "Refining voice labels with LLM...", "annotating")

    target_id_set = {ref.id for ref in target_refs}
    preserved_tags = {
        str(ref.trigger_tag).strip().lower()
        for ref in all_refs
        if ref.id not in target_id_set and str(ref.trigger_tag or "").strip()
    }
    character_id = str(getattr(character, "id", "") or "").strip()
    initial_snapshots = {ref.id: _ref_snapshot_fingerprint(ref) for ref in target_refs}
    char_context = (
        str(getattr(character, "character_brief", "") or "").strip()
        or str(getattr(character, "character_setting", "") or "").strip()[:600]
    )
    annotations, llm_warning = annotate_analyzed_clips_with_llm(
        character_name=character.name,
        character_context=char_context,
        clips=analyzed_pairs,
        existing_tags=preserved_tags,
        locale=effective_locale,
        config_manager=config_manager,
        llm_call=llm_call,
        is_cancelled=is_cancelled,
    )
    if is_cancelled and is_cancelled():
        raise VoiceAnnotationCancelled("Voice annotation cancelled")

    with CHARACTER_MUTATION_LOCK:
        if is_cancelled and is_cancelled():
            raise VoiceAnnotationCancelled("Voice annotation cancelled")
        latest = (
            target.get_by_id(character_id)
            if character_id
            else resolve_mutable_character(target, cleaned_name)
        )
        if latest is None:
            raise KeyError(f"character not found: {cleaned_name}")

        latest_refs = list(getattr(latest, "voice_references", None) or [])
        eligible_ids = {
            ref.id
            for ref in latest_refs
            if ref.id in annotations and _ref_snapshot_fingerprint(ref) == initial_snapshots.get(ref.id)
        }
        concurrent_skipped = sum(
            1 for ref in latest_refs if ref.id in annotations and ref.id not in eligible_ids
        )
        taken_tags = {
            str(ref.trigger_tag).strip().lower()
            for ref in latest_refs
            if ref.id not in eligible_ids and str(ref.trigger_tag or "").strip()
        }
        updated_refs: list[VoiceReference] = []
        annotated_count = 0
        for ref in latest_refs:
            if ref.id not in eligible_ids:
                updated_refs.append(ref)
                continue
            ann = annotations[ref.id]
            unique_tag = dedupe_voice_trigger_tag(ann["trigger_tag"], taken_tags)
            taken_tags.add(unique_tag)
            updated_refs.append(
                ref.model_copy(
                    update={
                        "emotion": ann["emotion"],
                        "trigger_tag": unique_tag,
                        "text": ann["text"],
                        "lang": ann["lang"],
                        "detected_emotion": ann["detected_emotion"],
                        "duration_seconds": ann["duration_seconds"],
                    }
                )
            )
            annotated_count += 1

        saved = latest
        if annotated_count > 0:
            saved = latest.model_copy(update={"voice_references": updated_refs})
            target.save_character(saved)
            _refresh_characters(config_manager)

    if on_progress:
        on_progress(total_steps, total_steps, f"Annotated {annotated_count} voice clips.", "completed")

    return {
        "character": _jsonify(saved),
        "annotatedCount": annotated_count,
        "failedCount": len(failures),
        "failures": failures,
        "skippedCount": (len(all_refs) - len(target_refs)) + concurrent_skipped,
        "llmFallbackWarning": llm_warning,
    }


def _task_callbacks(state: Any, task_id: str) -> tuple[ProgressCallback, CancelCallback]:
    def on_progress(completed: int, total: int, message: str, phase: str) -> None:
        _append_task_log(state, task_id, message)
        _update_task(
            state,
            task_id,
            completedItems=completed,
            message=message,
            phase=phase,
            progress=(completed / total) if total else 1.0,
            totalItems=total,
        )

    return on_progress, lambda: _is_task_cancel_requested(state, task_id)


def run_character_voice_annotate(state: Any, task_id: str, body: Mapping[str, Any]) -> dict[str, Any]:
    """Bridge background task entry point for smart voice reference annotation."""
    name = str(body.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    raw_ids = body.get("ids")
    ids = [str(item) for item in raw_ids] if isinstance(raw_ids, list) else None
    overwrite = bool(body.get("overwrite", False))
    stores = getattr(state, "stores", None)
    characters = getattr(stores, "characters", None) if stores is not None else None
    on_progress, is_cancelled = _task_callbacks(state, task_id)
    try:
        return annotate_character_voice_references(
            state.config_manager,
            name,
            project_root=Path(getattr(state, "project_root_dir", "") or Path.cwd()),
            ids=ids,
            overwrite=overwrite,
            on_progress=on_progress,
            is_cancelled=is_cancelled,
            characters=characters,
        )
    except VoiceAnnotationCancelled as exc:
        raise TaskCancelled(str(exc)) from exc


__all__ = [
    "VoiceAnnotationCancelled",
    "annotate_analyzed_clips_with_llm",
    "annotate_character_voice_references",
    "default_voice_llm_call",
    "run_character_voice_annotate",
]
