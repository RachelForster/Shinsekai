"""Smart folder scanning: select diverse-emotion 3-10s voice clips via ONNX + LLM."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
import hashlib
from pathlib import Path
import shutil
from typing import Any
from uuid import uuid4

from ai.asr.voice_emotion import (
    AUDIO_EXTENSIONS,
    analyze_audio_prosody,
    decode_audio_to_16k_mono,
    get_sensevoice_emotion_analyzer,
    probe_audio_duration,
)
from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from application.characters.voice.annotate_references import (
    CancelCallback,
    LlmAnnotateFn,
    ProgressCallback,
    VoiceAnnotationCancelled,
    _resolve_target,
    _task_callbacks,
    annotate_analyzed_clips_with_llm,
)
from application.characters.voice.pick_scoring import (
    AnalyzedVoiceCandidate,
    select_diverse_emotion_candidates,
)
from application.characters.voice.pipeline.reference_selection import (
    REF_MAX_SECONDS,
    REF_MIN_SECONDS,
    load_asr_transcripts,
)
from application.runtime.state import _jsonify
from application.runtime.tasks import TaskCancelled
from config.character_ops import (
    VOICE_REF_SUBDIR,
    append_character_voice_references,
    resolve_mutable_character,
    voice_ref_filename,
)
from config.schema import VoiceReference
from core.storage.layout import StorageLayout
from sdk.host.path_utils import reject_control_chars, safe_existing_path
from sdk.host.validators import _local_input_roots

MAX_SCANNED_AUDIO_FILES = 2000
MAX_ONNX_EVALUATED_CLIPS = 150


def _collect_sidecar_transcripts(folder: Path) -> dict[str, tuple[str, str]]:
    transcripts: dict[str, tuple[str, str]] = {}
    for list_file in sorted(folder.rglob("*.list")):
        transcripts.update(load_asr_transcripts(list_file))
    return transcripts


def _uniform_sample(items: Sequence[Path], max_items: int) -> list[Path]:
    if len(items) <= max_items:
        return list(items)
    step = len(items) / float(max_items)
    return [items[min(len(items) - 1, int(i * step))] for i in range(max_items)]


def _copy_to_voice_refs(
    source: Path,
    *,
    speech_dir: Path,
    sprite_prefix: str,
) -> Path:
    dest_dir = (speech_dir / sprite_prefix / VOICE_REF_SUBDIR).resolve(strict=False)
    dest_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha1(source.read_bytes()).hexdigest()
    dest = dest_dir / voice_ref_filename(source, digest)
    if not dest.exists():
        shutil.copy2(source, dest)
    return dest


def smart_pick_character_voice_references(
    config_manager: Any,
    name: str,
    folder_path: str | Path,
    *,
    project_root: Path,
    speech_dir: Path | None = None,
    max_count: int = 8,
    min_seconds: float = REF_MIN_SECONDS,
    max_seconds: float = REF_MAX_SECONDS,
    file_access_roots: Iterable[Path] = (),
    analyzer: Any | None = None,
    llm_call: LlmAnnotateFn | None = None,
    on_progress: ProgressCallback | None = None,
    is_cancelled: CancelCallback | None = None,
    characters: Any | None = None,
    locale: LocaleInput = None,
) -> dict[str, Any]:
    """Scan a folder for 3-10s clips, classify emotion via ONNX, annotate via LLM, and save."""
    cleaned_name = str(name or "").strip()
    if not cleaned_name:
        raise ValueError("character name is required")
    target = _resolve_target(config_manager, characters)
    character = resolve_mutable_character(target, cleaned_name)
    if character is None:
        raise KeyError(f"character not found: {cleaned_name}")

    roots = tuple(file_access_roots) or _local_input_roots()
    folder = safe_existing_path(
        reject_control_chars(str(folder_path or ""), field="folderPath"),
        roots=roots,
        field="folderPath",
    )
    if not folder.is_dir():
        raise ValueError(f"Voice folder does not exist: {folder}")

    if on_progress:
        on_progress(0, 1, f"Scanning audio files in {folder.name}...", "probe")

    audio_files = sorted(
        path
        for path in folder.rglob("*")
        if path.is_file() and path.suffix.lower() in AUDIO_EXTENSIONS
    )[:MAX_SCANNED_AUDIO_FILES]
    if not audio_files:
        raise ValueError("No supported audio files found in the selected folder.")

    duration_eligible: list[Path] = []
    for path in audio_files:
        if is_cancelled and is_cancelled():
            raise VoiceAnnotationCancelled("Smart voice pick cancelled")
        dur = probe_audio_duration(path)
        if dur is not None and min_seconds <= dur <= max_seconds:
            duration_eligible.append(path)

    if not duration_eligible:
        raise ValueError(
            f"No audio clips found with duration between {min_seconds:g}s and {max_seconds:g}s."
        )

    sidecar = _collect_sidecar_transcripts(folder)
    sampled = _uniform_sample(duration_eligible, MAX_ONNX_EVALUATED_CLIPS)
    total_steps = len(sampled) + 2
    active_analyzer = analyzer
    candidates: list[AnalyzedVoiceCandidate] = []

    for idx, clip_path in enumerate(sampled):
        if is_cancelled and is_cancelled():
            raise VoiceAnnotationCancelled("Smart voice pick cancelled")
        if on_progress:
            phase = "loading-model" if active_analyzer is None and idx == 0 else "annotating"
            on_progress(
                idx,
                total_steps,
                f"Evaluating emotion ({idx + 1}/{len(sampled)}): {clip_path.name}",
                phase,
            )
        try:
            samples_16k, dur = decode_audio_to_16k_mono(clip_path)
            if not (min_seconds <= dur <= max_seconds):
                continue
            prosody = analyze_audio_prosody(samples_16k)
            if prosody.rms_dbfs < -42.0 or prosody.clip_ratio > 0.02 or prosody.voiced_ratio < 0.20:
                continue
            if active_analyzer is None:
                active_analyzer = get_sensevoice_emotion_analyzer()
            analysis = active_analyzer.analyze_samples(samples_16k, duration_seconds=dur)
            sidecar_text, sidecar_lang = sidecar.get(clip_path.name, ("", ""))
            candidates.append(
                AnalyzedVoiceCandidate(
                    path=clip_path,
                    analysis=analysis,
                    sidecar_text=sidecar_text,
                    sidecar_lang=sidecar_lang,
                )
            )
        except Exception:
            continue

    picked = select_diverse_emotion_candidates(candidates, max_count=max_count)
    if not picked:
        raise ValueError(
            "No clean 3-10s speech clips remained after emotion and acoustic quality filtering."
        )

    if is_cancelled and is_cancelled():
        raise VoiceAnnotationCancelled("Smart voice pick cancelled")
    if on_progress:
        on_progress(
            len(sampled),
            total_steps,
            f"Annotating {len(picked)} selected voice clips with LLM...",
            "annotating",
        )

    effective_locale = resolve_dynamic_locale(locale, config_manager=config_manager)
    clip_ids = [uuid4().hex for _ in picked]
    prompt_pairs = [
        (
            {
                "id": cid,
                "filename": cand.path.name,
                "duration_seconds": round(float(cand.analysis.duration_seconds), 2),
                "onnx_emotion": cand.analysis.emotion,
                "onnx_emotion_confidence": round(float(cand.analysis.emotion_confidence), 3),
                "onnx_emotion_scores": cand.analysis.emotion_scores,
                "audio_event": cand.analysis.audio_event,
                "prosody": cand.analysis.prosody.summary() if cand.analysis.prosody else "",
                "asr_text": cand.effective_text,
                "asr_language": cand.effective_lang,
            },
            cand.analysis,
        )
        for cid, cand in zip(clip_ids, picked)
    ]
    existing_tags = {
        str(ref.trigger_tag).strip().lower()
        for ref in (getattr(character, "voice_references", None) or ())
        if str(ref.trigger_tag or "").strip()
    }
    char_context = (
        str(getattr(character, "character_brief", "") or "").strip()
        or str(getattr(character, "character_setting", "") or "").strip()[:600]
    )
    annotations, llm_warning = annotate_analyzed_clips_with_llm(
        character_name=character.name,
        character_context=char_context,
        clips=prompt_pairs,
        existing_tags=existing_tags,
        locale=effective_locale,
        config_manager=config_manager,
        llm_call=llm_call,
    )

    resolved_speech_dir = (
        speech_dir.resolve(strict=False)
        if speech_dir is not None
        else StorageLayout(project_root).media_dir("speech")
    )
    new_entries: list[VoiceReference] = []
    for cid, cand in zip(clip_ids, picked):
        dest_path = _copy_to_voice_refs(
            cand.path, speech_dir=resolved_speech_dir, sprite_prefix=character.sprite_prefix
        )
        ann = annotations[cid]
        new_entries.append(
            VoiceReference(
                id=cid,
                path=dest_path.as_posix(),
                emotion=ann["emotion"],
                trigger_tag=ann["trigger_tag"],
                text=ann["text"],
                lang=ann["lang"],
                duration_seconds=ann["duration_seconds"],
                detected_emotion=ann["detected_emotion"],
            )
        )

    saved = append_character_voice_references(target, cleaned_name, new_entries)
    refresh = getattr(config_manager, "refresh_characters", None)
    if callable(refresh):
        refresh()

    if on_progress:
        on_progress(
            total_steps,
            total_steps,
            f"Picked and annotated {len(new_entries)} voice references.",
            "completed",
        )

    return {
        "character": _jsonify(saved),
        "pickedCount": len(new_entries),
        "scannedCount": len(audio_files),
        "eligibleCount": len(duration_eligible),
        "emotionBuckets": sorted({cand.emotion_bucket for cand in picked}),
        "llmFallbackWarning": llm_warning,
    }


def run_character_voice_smart_pick(
    state: Any,
    task_id: str,
    body: Mapping[str, Any],
    *,
    file_access_roots: Iterable[Path] = (),
) -> dict[str, Any]:
    """Bridge background task entry point for smart folder voice reference selection."""
    name = str(body.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    folder_path = str(body.get("folderPath") or "").strip()
    if not folder_path:
        raise ValueError("folderPath is required")
    raw_max = body.get("maxCount", 8)
    max_count = max(1, min(int(raw_max), 20))
    stores = getattr(state, "stores", None)
    characters = getattr(stores, "characters", None) if stores is not None else None
    project_root = Path(getattr(state, "project_root_dir", "") or Path.cwd())
    from application.characters.persistence import resolve_character_media_dir

    speech_dir = resolve_character_media_dir(state, project_root, "speech")
    on_progress, is_cancelled = _task_callbacks(state, task_id)
    try:
        return smart_pick_character_voice_references(
            state.config_manager,
            name,
            folder_path,
            project_root=project_root,
            speech_dir=speech_dir,
            max_count=max_count,
            file_access_roots=file_access_roots,
            on_progress=on_progress,
            is_cancelled=is_cancelled,
            characters=characters,
        )
    except VoiceAnnotationCancelled as exc:
        raise TaskCancelled(str(exc)) from exc


__all__ = [
    "AnalyzedVoiceCandidate",
    "run_character_voice_smart_pick",
    "select_diverse_emotion_candidates",
    "smart_pick_character_voice_references",
]
