"""Unit tests for the Volcengine Doubao cloud TTS adapter."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import pytest

from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from ai.tts.registry import create_tts_adapter_registry

_AUDIO = b"ID3\x04\x00" + b"\x11" * 123


class _FakeResponse:
    def __init__(
        self,
        *,
        status_code: int = 200,
        content: bytes = b"",
        lines: list[str] | None = None,
        headers: dict[str, str] | None = None,
        json_data: Any = None,
    ) -> None:
        self.status_code = status_code
        self.content = content
        self.headers = headers or {}
        self.text = content.decode("utf-8", errors="replace")
        self._lines = lines or []
        self._json = json_data

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def iter_content(self, chunk_size: int = 1):
        body = self.content if self.content else "\n".join(self._lines).encode("utf-8")
        for start in range(0, len(body), chunk_size):
            yield body[start : start + chunk_size]

    def json(self) -> Any:
        if self._json is None:
            raise ValueError("no json")
        return self._json


def _stream_lines(audio: bytes, *, split: int = 40) -> list[str]:
    parts = [audio[:split], audio[split:]]
    lines = [json.dumps({"code": 0, "data": base64.b64encode(part).decode("ascii")}) for part in parts]
    lines.append(json.dumps({"code": 20000000, "message": "ok", "data": None}))
    return lines


def _capture(adapter: DoubaoTtsAdapter, response: _FakeResponse) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def _fake_post(url: str, *, headers=None, json=None, **kwargs):
        calls.append({"url": url, "headers": dict(headers or {}), "json": json or {}, **kwargs})
        return response

    adapter._session.post = _fake_post  # type: ignore[method-assign]
    return calls


def test_v3_unidirectional_stream_merges_chunks_and_sends_volcengine_payload(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(
        api_key="volc-key",
        character_voices="星奈=zh_female_star",
        emotion_cue_style="voice_instruction",
    )
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "application/json"}, lines=_stream_lines(_AUDIO)))

    out = adapter.generate_speech(
        "你好",
        file_path=str(tmp_path / "doubao.mp3"),
        character_name="星奈",
        voice_instruct="轻声一点",
        speed_factor=1.5,
    )

    assert out and Path(out).read_bytes() == _AUDIO
    call = calls[0]
    assert call["url"] == "https://openspeech.bytedance.com/api/v3/tts/unidirectional"
    assert call["headers"]["X-Api-Key"] == "volc-key"
    assert call["headers"]["X-Api-Resource-Id"] == "seed-tts-2.0"
    assert "Authorization" not in call["headers"]
    req = call["json"]["req_params"]
    assert req["speaker"] == "zh_female_star"
    assert req["audio_params"] == {"format": "mp3", "sample_rate": 24000, "speech_rate": 50}
    assert json.loads(req["additions"]) == {"disable_markdown_filter": True, "context_texts": ["轻声一点"]}


def test_cloned_speaker_switches_resource_to_icl_and_respects_disabled_instructions(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", voice="S_custom01", enable_voice_instruction=False)
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/mpeg"}, content=_AUDIO))

    out = adapter.generate_speech("hi", file_path=str(tmp_path / "icl.mp3"), voice_instruct="ignored")

    assert out and Path(out).read_bytes() == _AUDIO
    assert calls[0]["headers"]["X-Api-Resource-Id"] == "seed-icl-2.0"
    assert json.loads(calls[0]["json"]["req_params"]["additions"]) == {"disable_markdown_filter": True}


def test_ogg_opus_output_uses_ogg_extension(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", response_format="ogg_opus")
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/ogg"}, content=b"OggS" + _AUDIO))

    out = adapter.generate_speech("hi", file_path=str(tmp_path / "voice.ogg"))

    assert out and adapter.output_audio_extension == ".ogg"
    assert calls[0]["json"]["req_params"]["audio_params"]["format"] == "ogg_opus"


def test_http_and_stream_errors_return_none(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k")
    _capture(adapter, _FakeResponse(status_code=401, json_data={"header": {"code": 45000010, "message": "bad key"}}))
    assert adapter.generate_speech("hi", file_path=str(tmp_path / "a.mp3")) is None

    error_lines = [json.dumps({"code": 45000000, "message": "quota exceeded"})]
    _capture(adapter, _FakeResponse(headers={"Content-Type": "application/json"}, lines=error_lines))
    assert adapter.generate_speech("hi", file_path=str(tmp_path / "b.mp3")) is None
    assert not (tmp_path / "b.mp3").exists()


def test_missing_api_key_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DOUBAO_TTS_API_KEY", raising=False)
    adapter = DoubaoTtsAdapter(app_id="app", access_key="ak")
    with pytest.raises(ValueError):
        adapter.wait_until_ready()
    assert adapter.generate_speech("hi") is None


def test_schema_registry_and_switch_model() -> None:
    schema = DoubaoTtsAdapter.get_config_schema()
    for field in schema.values():
        label = str(field.get("label") or "")
        assert "(" not in label and "（" not in label
    assert all(isinstance(choice, str) for choice in schema["sample_rate"]["choices"])
    assert "descriptionKey" in schema["request_timeout"]
    assert create_tts_adapter_registry(include_builtins=True).get("doubao-tts") is DoubaoTtsAdapter

    adapter = DoubaoTtsAdapter(api_key="k", sample_rate="48000", character_voices="A=S_a")
    assert adapter.sample_rate == 48000
    adapter.switch_model({"model": "seed-tts-3.0", "character_name": "A"})
    assert adapter.model == "seed-tts-3.0"
    assert adapter._override_voice == "S_a"


def test_inline_emotion_tags_reach_doubao_cleaned_to_the_tags_it_knows(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k")
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/mpeg"}, content=_AUDIO))

    out = adapter.generate_speech(
        "[Happy]  你好[开心到飞起]呀 [Laughs] 看[这里](https://example.com)",
        file_path=str(tmp_path / "tags.mp3"),
    )

    assert out
    # Known tags are sent the way Doubao reads them; an invented tag is dropped, not read aloud.
    assert calls[0]["json"]["req_params"]["text"] == "[happy] 你好 呀 [laughs] 看[这里](https://example.com)"
    assert adapter.supports_inline_voice_tags is True
    groups = adapter.inline_voice_tag_groups
    assert {"happy", "whispering", "laughs", "sighs"} <= {tag for tags in groups.values() for tag in tags}
    assert set(groups) == {"emotion", "delivery", "sound"}


@pytest.mark.parametrize("style", ["voice_instruction", "off"])
def test_inline_emotion_tags_are_stripped_and_not_offered_with_another_style(tmp_path: Path, style: str) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", emotion_cue_style=style)
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/mpeg"}, content=_AUDIO))

    assert adapter.generate_speech("[sighs] 好累", file_path=str(tmp_path / "plain.mp3"))
    assert adapter.generate_speech("[laughs]", file_path=str(tmp_path / "empty.mp3")) is None

    assert calls[0]["json"]["req_params"]["text"] == "好累"
    assert len(calls) == 1
    assert adapter.supports_inline_voice_tags is False
    assert dict(adapter.inline_voice_tag_groups) == {}
    assert adapter.supports_voice_instruction is (style == "voice_instruction")


def test_the_removed_two_step_and_motion_settings_are_not_in_the_schema() -> None:
    schema = DoubaoTtsAdapter.get_config_schema()

    assert "enable_inline_tags" not in schema and "enable_voice_instruction" not in schema
    assert "emotion_cue_two_step" not in schema and "stage_cue_motion" not in schema
    style = schema["emotion_cue_style"]
    assert style["choices"] == ["inline_tags", "tone_segments", "voice_instruction", "off"]
    assert style["default"] == "inline_tags"
    assert "parentKey" not in style
    assert style["choiceLabelKeys"] == {
        value: f"api.tts.cloud.extra.emotionCueStyle.{value}" for value in style["choices"]
    }
    assert not any(field.get("parentKey") in {"emotion_cue_two_step", "stage_cue_motion"} for field in schema.values())


@pytest.mark.parametrize(
    ("saved", "style"),
    [
        ({}, "inline_tags"),
        ({"enable_voice_instruction": False, "enable_inline_tags": True}, "inline_tags"),
        ({"enable_inline_tags": False}, "voice_instruction"),
        ({"enable_inline_tags": False, "enable_voice_instruction": True}, "voice_instruction"),
        ({"enable_inline_tags": False, "enable_voice_instruction": False}, "off"),
        ({"enable_inline_tags": True, "emotion_cue_style": "off"}, "off"),
    ],
)
def test_old_saved_cue_switches_pick_the_emotion_cue_style(saved: dict[str, Any], style: str) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", **saved)

    assert adapter.emotion_cue_style == style
    assert adapter.supports_inline_voice_tags is (style == "inline_tags")
    assert adapter.supports_voice_instruction is (style == "voice_instruction")


@pytest.mark.parametrize("saved", [{}, {"emotion_cue_two_step": False, "stage_cue_motion": False}])
def test_two_step_cues_and_sprite_motion_are_always_on_and_old_saved_keys_are_ignored(saved: dict[str, bool]) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", **saved)

    assert adapter.two_step_emotion_cues is True
    assert adapter.two_step_sprite_motion is True
    assert not hasattr(adapter, "emotion_cue_two_step") and not hasattr(adapter, "stage_cue_motion")


def _tts3_lines(audio: bytes) -> list[str]:
    return [
        json.dumps({"event": "ready", "session_id": "s"}),
        json.dumps({"event": "audio", "audio": base64.b64encode(audio[:40]).decode("ascii")}),
        json.dumps({"event": "audio", "audio": base64.b64encode(audio[40:]).decode("ascii")}),
        json.dumps({"event": "final", "is_final": True, "reason": "TTS_STREAM_FINAL_REASON_CLOSED"}),
    ]


def test_seed_tts_3_uses_its_own_endpoint_and_keeps_tags_for_a_cloned_voice(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="volc-key", model="seed-tts-3.0", voice="S_custom01")
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "text/plain"}, lines=_tts3_lines(_AUDIO)))

    out = adapter.generate_speech("[Sighs] 好吧[开心到飞起]，听你的。", file_path=str(tmp_path / "v3.mp3"), speed_factor=0.9)
    adapter.generate_speech("嗯。", file_path=str(tmp_path / "v3b.mp3"))

    assert out and Path(out).read_bytes() == _AUDIO
    assert adapter.supports_inline_voice_tags is True
    call = calls[0]
    assert call["url"] == "https://voice.cn-beijing.volces.com/api/v3/text-to-speech/S_custom01/streaming"
    assert call["headers"]["X-Api-Key"] == "volc-key"
    assert "X-Api-Resource-Id" not in call["headers"]
    body = dict(call["json"])
    session_id = body.pop("session_id")
    # By default the lines of one voice share a context, the cloned voice stays close to its
    # recording, quality-first is off so every emotion tag works, and 3.0 runs at the asked speed.
    assert body == {
        "text": "[sighs] 好吧 ，听你的。",
        "model_id": "doubao-seed-tts-3.0",
        "output_format": {"format": "mp3", "sample_rate": 24000, "bit_rate": 64000},
        "voice_settings": {
            "speed": 0.9,
            "volume": 1.0,
            "pitch": 0,
            "fidelity_boost": False,
            "similarity_boost": True,
        },
        "enable_inline_tag": True,
    }
    assert session_id and calls[1]["json"]["session_id"] == session_id


def test_seed_tts_3_uses_tags_for_a_saved_voice_instruction_and_its_own_settings(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(
        api_key="k",
        model="seed-tts-3.0",
        voice="zh_female_v3",
        response_format="wav",
        emotion_cue_style="voice_instruction",
        tts3_shared_context=False,
        tts3_fidelity_boost=True,
        tts3_speed_scale=1.0,
        tts3_pitch=-3,
        tts3_volume=1.2,
    )
    pcm = b"\x01\x00" * 200
    calls = _capture(adapter, _FakeResponse(lines=_tts3_lines(pcm)))

    out = adapter.generate_speech("[sighs] 好累", file_path=str(tmp_path / "v3.wav"), voice_instruct="叹着气")

    data = Path(out or "").read_bytes()
    assert data[:4] == b"RIFF" and data.endswith(pcm)
    assert adapter.supports_voice_instruction is False
    body = calls[0]["json"]
    assert body["text"] == "[sighs] 好累"
    assert body["output_format"] == {"format": "pcm", "sample_rate": 24000}
    # Not an official voice's clone: nothing to keep close to; no shared context when it is off.
    assert body["voice_settings"] == {"speed": 1.0, "volume": 1.2, "pitch": -3, "fidelity_boost": True}
    assert body["enable_inline_tag"] is True
    assert "session_id" not in body


def test_seed_tts_3_error_event_returns_none(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", model="seed-tts-3.0")
    error = {"event": "error", "error": {"type": "validation_error", "code": "InvalidVoice", "message": "x"}}
    _capture(adapter, _FakeResponse(lines=[json.dumps(error)]))

    assert adapter.generate_speech("hi", file_path=str(tmp_path / "e.mp3")) is None
    assert not (tmp_path / "e.mp3").exists()


@pytest.mark.parametrize(("voice", "model"), [("S_custom01", "seed-tts-2.0"), ("zh_voice", "seed-icl-2.0")])
def test_voices_cloned_for_2_0_drop_tags_they_would_read_aloud(tmp_path: Path, voice: str, model: str) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", voice=voice, model=model)
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/mpeg"}, content=_AUDIO))

    assert adapter.generate_speech("[sighs] 好累 [laughs]", file_path=str(tmp_path / "icl.mp3"))

    assert calls[0]["headers"]["X-Api-Resource-Id"] == "seed-icl-2.0"
    assert calls[0]["json"]["req_params"]["text"] == "好累"
    # Nothing asks for tags these voices cannot use.
    assert adapter.supports_inline_voice_tags is False
    assert dict(adapter.inline_voice_tag_groups) == {}
