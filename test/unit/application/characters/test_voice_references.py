"""Unit tests for character voice reference CRUD, ONNX+LLM annotation, smart pick, and packaging."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
import wave

import numpy as np
import pytest

from ai.asr.voice_emotion import VoiceEmotionAnalysis, VoiceProsody
from application.characters.persistence import CatalogCharacterTarget
from application.characters.voice.annotate_references import (
    annotate_character_voice_references,
)
from application.characters.voice.pick_scoring import (
    AnalyzedVoiceCandidate,
    select_diverse_emotion_candidates,
)
from application.characters.voice.smart_pick_references import (
    smart_pick_character_voice_references,
)
from config.character_ops import (
    delete_character_voice_references,
    update_character_voice_references,
    upload_character_voice_references,
)
from config.models import Character, VoiceReference
from core.packaging.character_package import (
    export_character_package,
    stage_character_package_import,
)
from core.storage.in_memory import InMemoryCatalogStore


class _InMemoryCharacterCatalog(InMemoryCatalogStore[str, Character]):
    def __init__(self, initial: Character) -> None:
        super().__init__(
            "characters",
            key_of=lambda char: char.id,
            unique_indexes={"name": lambda char: char.name},
            case_insensitive_indexes=frozenset({"name"}),
        )
        self.put(initial.id, initial)

    def get_by_name(self, name: str) -> Character | None:
        return self.get_by_column("name", name)

    def ensure_self_persona(self) -> Character | None:
        return None


def _make_wav(path: Path, seconds: float, *, amp: float = 0.25, freq: float = 220.0) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    rate = 16000
    t = np.arange(int(round(seconds * rate)), dtype=np.float32) / float(rate)
    samples = np.clip(amp * np.sin(2.0 * np.pi * freq * t), -1.0, 1.0)
    pcm = (samples * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(pcm.tobytes())
    return path


def _make_target(name: str = "Mika", prefix: str = "mika") -> tuple[CatalogCharacterTarget, SimpleNamespace]:
    char = Character(
        id="char_mika",
        name=name,
        color="#66ccff",
        sprite_prefix=prefix,
        character_setting="Cheerful astronomy club senior.",
        character_brief="Loves stargazing and tea.",
    )
    catalog = _InMemoryCharacterCatalog(char)
    target = CatalogCharacterTarget(catalog)
    cfg_mgr = SimpleNamespace(
        config=SimpleNamespace(system_config=SimpleNamespace(ui_language="zh_CN")),
        refresh_characters=lambda: None,
    )
    return target, SimpleNamespace(catalog=catalog, cfg_mgr=cfg_mgr, char=char)


def test_upload_update_duplicate_rollback_and_delete_voice_references(tmp_path: Path) -> None:
    target, ctx = _make_target()
    speech_dir = tmp_path / "data" / "speech"
    ext_clip = _make_wav(tmp_path / "inputs" / "laugh.wav", 4.2)
    ext_unmanaged = _make_wav(tmp_path / "external" / "keep_me.wav", 5.0)

    saved, added = upload_character_voice_references(
        target, "Mika", [ext_clip], voice_dir=speech_dir
    )
    assert len(added) == 1
    ref_id = added[0].id
    managed_path = Path(added[0].path)
    assert managed_path.is_file()
    assert "voice_refs" in managed_path.as_posix()
    assert added[0].duration_seconds == pytest.approx(4.2, abs=0.05)

    # Uploading identical content reuses the SHA1 filename while keeping both logical entries
    saved, added_dup = upload_character_voice_references(
        target, "Mika", [ext_clip], voice_dir=speech_dir
    )
    assert len(added_dup) == 1
    assert added_dup[0].path == added[0].path
    assert len(saved.voice_references) == 2

    # Deleting one copy keeps the shared physical file intact; deleting the last unlinks it
    after_half_del = delete_character_voice_references(
        target, "Mika", [added_dup[0].id], voice_dir=speech_dir
    )
    assert len(after_half_del.voice_references) == 1
    assert managed_path.is_file()

    # Add an external unmanaged path directly to test delete safety on unmanaged paths
    saved = target.save_character(
        after_half_del.model_copy(
            update={
                "voice_references": [
                    *after_half_del.voice_references,
                    VoiceReference(
                        id="unmanaged_1",
                        path=ext_unmanaged.as_posix(),
                        emotion="calm",
                        trigger_tag="calm",
                        text="Steady.",
                        lang="en",
                    ),
                ]
            }
        )
    ) or target.get_by_name("Mika")

    updated = update_character_voice_references(
        target,
        "Mika",
        [{"id": ref_id, "emotion": "开心", "trigger_tag": "{Happy}", "text": "太好啦", "lang": "ZH"}],
    )
    first_ref = updated.voice_references[0]
    assert (first_ref.emotion, first_ref.trigger_tag, first_ref.text, first_ref.lang) == (
        "开心",
        "happy",
        "太好啦",
        "zh",
    )

    with pytest.raises(ValueError, match="Duplicate"):
        update_character_voice_references(
            target,
            "Mika",
            [{"id": ref_id, "trigger_tag": "calm"}],
        )

    after_del = delete_character_voice_references(
        target, "Mika", [ref_id, "unmanaged_1"], voice_dir=speech_dir
    )
    assert after_del.voice_references == []
    assert not managed_path.exists()
    assert ext_unmanaged.exists()


def test_annotate_voice_references_uses_onnx_and_llm_with_fallback(tmp_path: Path) -> None:
    target, ctx = _make_target()
    speech_dir = tmp_path / "data" / "speech"
    c1 = _make_wav(tmp_path / "inputs" / "a.wav", 4.0, freq=210.0)
    c2 = _make_wav(tmp_path / "inputs" / "b.wav", 5.0, freq=260.0)
    saved, added = upload_character_voice_references(target, "Mika", [c1, c2], voice_dir=speech_dir)

    class _FakeAnalyzer:
        def analyze_file(self, path: Path) -> VoiceEmotionAnalysis:
            is_first = path.name == Path(added[0].path).name
            return VoiceEmotionAnalysis(
                transcript="Today is wonderful!" if is_first else "It started raining...",
                language="en",
                emotion="happy" if is_first else "sad",
                emotion_confidence=0.91 if is_first else 0.84,
                emotion_scores={"happy": 0.91} if is_first else {"sad": 0.84},
                audio_event="speech",
                duration_seconds=4.0 if is_first else 5.0,
                prosody=VoiceProsody(4.0, -17.0, 0.5, 0.0, 0.8, -38.0, 220.0, 14.0, 12.0),
            )

    prompts_seen: list[tuple[str, str]] = []

    def _fake_llm(system_prompt: str, user_prompt: str) -> str:
        prompts_seen.append((system_prompt, user_prompt))
        return json.dumps(
            {
                "items": [
                    {"id": added[0].id, "emotion": "欢快", "trigger_tag": "happy", "text": "Today is wonderful!", "lang": "en"},
                    {"id": added[1].id, "emotion": "失落", "trigger_tag": "happy", "text": "It started raining...", "lang": "en"},
                ]
            },
            ensure_ascii=False,
        )

    res = annotate_character_voice_references(
        ctx.cfg_mgr,
        "Mika",
        project_root=tmp_path,
        overwrite=True,
        analyzer=_FakeAnalyzer(),
        llm_call=_fake_llm,
        characters=ctx.catalog,
    )
    assert res["annotatedCount"] == 2
    assert res["failedCount"] == 0
    assert res["llmFallbackWarning"] == ""
    assert len(prompts_seen) == 1
    assert "Today is wonderful!" in prompts_seen[0][1]
    assert "onnx_emotion" in prompts_seen[0][1]

    refs = ctx.catalog.get_by_name("Mika").voice_references
    # Duplicate tag returned by LLM is deduplicated cleanly
    assert [r.trigger_tag for r in refs] == ["happy", "happy_2"]
    assert [r.emotion for r in refs] == ["欢快", "失落"]
    assert refs[0].detected_emotion == "happy"

    # LLM failure falls back cleanly to ONNX emotion + ASR transcript
    res_fb = annotate_character_voice_references(
        ctx.cfg_mgr,
        "Mika",
        project_root=tmp_path,
        ids=[added[1].id],
        overwrite=True,
        analyzer=_FakeAnalyzer(),
        llm_call=lambda _s, _u: (_ for _ in ()).throw(RuntimeError("rate limited")),
        characters=ctx.catalog,
    )
    assert "rate limited" in res_fb["llmFallbackWarning"]
    assert ctx.catalog.get_by_name("Mika").voice_references[1].detected_emotion == "sad"


def test_select_diverse_candidates_and_smart_pick_folder(tmp_path: Path) -> None:
    def _cand(name: str, emotion: str, dur: float, pitch: float, conf: float = 0.85, rms: float = -18.0, clip: float = 0.0, voiced: float = 0.8) -> AnalyzedVoiceCandidate:
        return AnalyzedVoiceCandidate(
            path=tmp_path / name,
            analysis=VoiceEmotionAnalysis(
                transcript=f"line from {name}",
                language="en",
                emotion=emotion,
                emotion_confidence=conf,
                emotion_scores={emotion: conf},
                audio_event="speech",
                duration_seconds=dur,
                prosody=VoiceProsody(dur, rms, 0.5, clip, voiced, -38.0, pitch, 18.0, 12.0),
            ),
        )

    picked = select_diverse_emotion_candidates(
        [
            _cand("silent.wav", "neutral", 5.0, 180.0, rms=-55.0),
            _cand("clipped.wav", "angry", 5.0, 260.0, clip=0.1),
            _cand("happy_low.wav", "happy", 4.0, 210.0, conf=0.60),
            _cand("happy_high.wav", "happy", 5.5, 250.0, conf=0.95),
            _cand("sad.wav", "sad", 6.0, 160.0, conf=0.88),
            _cand("angry.wav", "angry", 5.0, 290.0, conf=0.90),
        ],
        max_count=3,
    )
    assert {c.analysis.emotion for c in picked} == {"happy", "sad", "angry"}
    assert "happy_high.wav" in [c.path.name for c in picked]

    # Full smart pick on real temp audio folder with <3s / >10s / 3-10s files + .list sidecar
    target, ctx = _make_target()
    folder = tmp_path / "voice_bank"
    too_short = _make_wav(folder / "too_short.wav", 1.5)
    too_long = _make_wav(folder / "too_long.wav", 11.2)
    clip_happy = _make_wav(folder / "clip_happy.wav", 4.5, freq=220.0)
    clip_sad = _make_wav(folder / "clip_sad.wav", 6.2, freq=165.0)
    (folder / "transcripts.list").write_text(
        f"{clip_happy.name}|Mika|zh|你好呀，今天真开心！\n{clip_sad.name}|Mika|zh|稍微有点寂寞呢。\n",
        encoding="utf-8",
    )

    class _FolderAnalyzer:
        def analyze_samples(self, samples_16k: np.ndarray, *, duration_seconds: float, language: str = "auto") -> VoiceEmotionAnalysis:
            is_sad = abs(duration_seconds - 6.2) < 0.4
            emo = "sad" if is_sad else "happy"
            return VoiceEmotionAnalysis(
                transcript="fallback asr",
                language="zh",
                emotion=emo,
                emotion_confidence=0.9,
                emotion_scores={emo: 0.9},
                audio_event="speech",
                duration_seconds=duration_seconds,
                prosody=VoiceProsody(duration_seconds, -18.0, 0.3, 0.0, 0.85, -36.0, 165.0 if is_sad else 220.0, 15.0, 12.0),
            )

    def _pick_llm(_sys: str, user_prompt: str) -> str:
        items = json.loads(user_prompt.split("\n")[-1]) if "[" not in user_prompt else json.loads(user_prompt[user_prompt.index("[") : user_prompt.rindex("]") + 1])
        return json.dumps(
            {
                "items": [
                    {
                        "id": entry["id"],
                        "emotion": "温柔" if entry["onnx_emotion"] == "sad" else "开心",
                        "trigger_tag": "gentle" if entry["onnx_emotion"] == "sad" else "happy",
                        "text": entry["asr_text"],
                        "lang": "zh",
                    }
                    for entry in items
                ]
            },
            ensure_ascii=False,
        )

    speech_dir = tmp_path / "data" / "speech"
    pick_res = smart_pick_character_voice_references(
        ctx.cfg_mgr,
        "Mika",
        folder,
        project_root=tmp_path,
        speech_dir=speech_dir,
        max_count=5,
        file_access_roots=(tmp_path,),
        analyzer=_FolderAnalyzer(),
        llm_call=_pick_llm,
        characters=ctx.catalog,
    )
    assert pick_res["scannedCount"] == 4
    assert pick_res["eligibleCount"] == 2
    assert pick_res["pickedCount"] == 2
    assert sorted(pick_res["emotionBuckets"]) == ["happy", "sad"]
    assert too_short.exists() and too_long.exists()

    saved_char = ctx.catalog.get_by_name("Mika")
    assert {r.trigger_tag for r in saved_char.voice_references} == {"happy", "gentle"}
    assert "你好呀，今天真开心！" in {r.text for r in saved_char.voice_references}
    assert all(Path(r.path).is_file() for r in saved_char.voice_references)

    # .char package export + import round-trip preserves voice_references
    archive = tmp_path / "mika.char"
    export_character_package(
        [saved_char],
        archive,
        sprite_dir=tmp_path / "data" / "sprite",
        speech_dir=speech_dir,
        model_dir=tmp_path / "data" / "model",
    )
    staged = stage_character_package_import(
        archive,
        existing_names=[],
        existing_prefixes=[],
        sprite_dir=tmp_path / "reimport" / "sprite",
        speech_dir=tmp_path / "reimport" / "speech",
        model_dir=tmp_path / "reimport" / "model",
        cwd_base=tmp_path,
    )
    reimported = staged.characters[0]
    assert {r.trigger_tag for r in reimported.voice_references} == {"happy", "gentle"}
    for ref in reimported.voice_references:
        restored_file = tmp_path / ref.path if not Path(ref.path).is_absolute() else Path(ref.path)
        assert restored_file.is_file()


def test_review_fixes_cancellation_conflicts_sprites_and_package_invariants(tmp_path: Path) -> None:
    from application.characters.voice.annotate_references import VoiceAnnotationCancelled
    from config.character_ops.sprites import delete_all_character_sprites
    from config.character_ops.voice_references import publish_character_voice_references
    from core.packaging.character_voice_refs import restore_voice_references_on_import
    from sdk.host.voice_tags import normalize_voice_trigger_tag

    target, ctx = _make_target()
    c1 = _make_wav(tmp_path / "c1.wav", 4.0)
    c2 = _make_wav(tmp_path / "c2.wav", 4.2)
    speech_dir = tmp_path / "data" / "speech"
    _, added = upload_character_voice_references(target, "Mika", [c1, c2], voice_dir=speech_dir)

    # 1. Reserved trigger tags are rejected on manual update
    with pytest.raises(ValueError, match="Reserved"):
        normalize_voice_trigger_tag("default", coerce=False)
    with pytest.raises(ValueError, match="Reserved"):
        update_character_voice_references(target, "Mika", [{"id": added[0].id, "trigger_tag": "reset"}])

    # 2. delete_all_character_sprites keeps voice_refs/ directory & voice_references metadata
    sprite_dir = tmp_path / "data" / "sprite"
    (sprite_dir / "mika").mkdir(parents=True, exist_ok=True)
    static_voice = speech_dir / "mika" / "sprite_1.wav"
    static_voice.write_bytes(b"RIFFsprite")
    delete_all_character_sprites(target, "Mika", upload_dir=sprite_dir, voice_dir=speech_dir)
    assert not static_voice.exists()
    after_clear = ctx.catalog.get_by_name("Mika")
    assert len(after_clear.voice_references) == 2
    assert all(Path(r.path).is_file() for r in after_clear.voice_references)

    # 3. Post-LLM cancellation & concurrent manual edit protection in annotate_character_voice_references
    class _FakeAnalyzer:
        def analyze_file(self, path: Path) -> VoiceEmotionAnalysis:
            return VoiceEmotionAnalysis("line", "en", "happy", 0.9, {"happy": 0.9}, "speech", 4.0, VoiceProsody(4.0, -18.0, 0.3, 0.0, 0.8, -35.0, 220.0, 12.0, 10.0))

    cancel_flag = False

    def _cancel_during_llm(_sys: str, _usr: str) -> str:
        nonlocal cancel_flag
        cancel_flag = True
        return json.dumps({"items": [{"id": added[0].id, "emotion": "e1", "trigger_tag": "happy", "text": "t1", "lang": "en"}, {"id": added[1].id, "emotion": "e2", "trigger_tag": "gentle", "text": "t2", "lang": "en"}]})

    with pytest.raises(VoiceAnnotationCancelled):
        annotate_character_voice_references(
            ctx.cfg_mgr,
            "Mika",
            project_root=tmp_path,
            overwrite=True,
            analyzer=_FakeAnalyzer(),
            llm_call=_cancel_during_llm,
            is_cancelled=lambda: cancel_flag,
            characters=ctx.catalog,
        )
    assert all(r.trigger_tag == "" for r in ctx.catalog.get_by_name("Mika").voice_references)

    def _edit_first_during_llm(_sys: str, _usr: str) -> str:
        update_character_voice_references(target, "Mika", [{"id": added[0].id, "emotion": "手动欢快", "trigger_tag": "gentle"}])
        return json.dumps({"items": [{"id": added[0].id, "emotion": "AI覆盖", "trigger_tag": "ai_happy", "text": "ai", "lang": "en"}, {"id": added[1].id, "emotion": "温柔", "trigger_tag": "gentle", "text": "Second line", "lang": "en"}]})

    conc_res = annotate_character_voice_references(
        ctx.cfg_mgr,
        "Mika",
        project_root=tmp_path,
        overwrite=True,
        analyzer=_FakeAnalyzer(),
        llm_call=_edit_first_during_llm,
        characters=ctx.catalog,
    )
    assert conc_res["annotatedCount"] == 1 and conc_res["skippedCount"] == 1
    refs_after = {r.id: r for r in ctx.catalog.get_by_name("Mika").voice_references}
    assert refs_after[added[0].id].emotion == "手动欢快" and refs_after[added[0].id].trigger_tag == "gentle"
    assert refs_after[added[1].id].trigger_tag == "gentle_2" and refs_after[added[1].id].text == "Second line"

    # 4. Atomic publish rollback & latest prefix resolution on smart-pick failure
    failing_src = _make_wav(tmp_path / "fail_clip.wav", 4.0)
    mika_obj = ctx.catalog.get_by_name("Mika")
    renamed = mika_obj.model_copy(update={"sprite_prefix": "mika_new"})
    target.save_character(renamed)
    original_save = target.save_character

    def _boom_save(_char: Character) -> None:
        raise RuntimeError("disk full")

    target.save_character = _boom_save  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="disk full"):
        publish_character_voice_references(
            target,
            "WrongOldName",
            [(failing_src, VoiceReference(id="new1", path="", trigger_tag="happy"))],
            voice_dir=speech_dir,
            character_id=mika_obj.id,
        )
    target.save_character = original_save  # type: ignore[method-assign]
    assert not (speech_dir / "mika_new" / "voice_refs").exists() or not any((speech_dir / "mika_new" / "voice_refs").iterdir())

    # 5. .char import invariant normalization (empty/duplicate IDs + duplicate/reserved tags)
    import_payload = {
        "voice_references": [
            {"id": "", "path": "voice_refs/a.wav", "trigger_tag": "default"},
            {"id": "dup", "path": "voice_refs/b.wav", "trigger_tag": "happy"},
            {"id": "dup", "path": "voice_refs/c.wav", "trigger_tag": "happy"},
        ]
    }
    restore_voice_references_on_import(import_payload, dest_speech_dir=speech_dir / "mika", new_prefix="mika", cwd_base=tmp_path)
    ids = [entry["id"] for entry in import_payload["voice_references"]]
    tags = [entry["trigger_tag"] for entry in import_payload["voice_references"]]
    assert all(ids) and len(set(ids)) == 3
    assert tags == ["tone_default", "happy", "happy_2"]
