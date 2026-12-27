"""MOSS speech: what is sent for each model and language, and how failures end."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from ai.tts.adapters.moss_tts import DEFAULT_MOSS_TTS_VOICE, MossTtsAdapter
from config.models.api_settings import ApiConfig
from config.providers.tts_cloud import merge_tts_factory_kwargs

MP3 = b"ID3\x04\x00" + b"\x11" * 123
WAV = b"RIFF" + b"\x11" * 124


class _Response:
    def __init__(self, content: bytes = b"", status_code: int = 200) -> None:
        self.content = content
        self.status_code = status_code
        self.ok = status_code < 400
        self.headers: dict[str, str] = {}

    def iter_content(self, chunk_size: int = 65536):
        yield self.content

    def json(self) -> Any:
        raise ValueError("not json")

    def close(self) -> None:
        return None


def _adapter(answer: _Response, **config: Any) -> tuple[MossTtsAdapter, list[dict[str, Any]]]:
    adapter = MossTtsAdapter(**{"api_key": "sk-moss", **config})
    sent: list[dict[str, Any]] = []

    def post(url: str, *, headers=None, json=None, **_kwargs: Any) -> _Response:
        sent.append({"url": url, "headers": dict(headers or {}), "body": json})
        return answer

    adapter._session.post = post  # type: ignore[method-assign]
    return adapter, sent


def test_a_line_is_sent_with_the_character_s_voice_and_language(tmp_path: Path) -> None:
    adapter, sent = _adapter(
        _Response(MP3),
        base_url="https://api.moss.cn/v1/audio/speech/",
        voice="voice-default",
        character_voices="星奈=voice-hoshina",
    )

    out = adapter.generate_speech(
        " 早上好 ", file_path=str(tmp_path / "line.mp3"), character_name="星奈", text_lang="zh", speed_factor=1.2
    )

    assert out and Path(out).read_bytes() == MP3
    assert sent[0]["url"] == "https://api.moss.cn/v1/audio/speech"
    assert sent[0]["headers"]["Authorization"] == "Bearer sk-moss"
    # No speed: the service has no such field.
    assert sent[0]["body"] == {
        "model": "moss-tts-2.0-pro-preview",
        "input": "早上好",
        "voice_id": "voice-hoshina",
        "response_format": "mp3",
        "language": "Chinese",
    }


@pytest.mark.parametrize(
    ("model", "text_lang", "language"),
    [
        ("moss-tts-2.0-pro-preview", "ja", "Japanese"),
        ("moss-tts-2.0-flash-preview", "zh_CN", "Chinese"),
        ("moss-tts-2.0-pro-preview", "yue", None),
        ("moss-tts-1.5-flash", "yue", "Cantonese"),
        ("moss-tts-1.5-flash-2026-06-26", "en", "English"),
        ("moss-tts-1.0-pro", "ja", None),
        ("moss-tts-2.0-pro-preview", "", None),
        ("moss-tts-2.0-pro-preview", "xx", None),
    ],
)
def test_the_language_is_named_only_where_the_model_knows_it(tmp_path: Path, model, text_lang, language) -> None:
    adapter, sent = _adapter(_Response(MP3), model=model)
    adapter.generate_speech("line", file_path=str(tmp_path / "line.mp3"), text_lang=text_lang)
    assert sent[0]["body"].get("language") == language


def test_empty_settings_fall_back_to_a_working_voice_and_format(tmp_path: Path) -> None:
    adapter, sent = _adapter(_Response(MP3), model=" ", voice="", response_format="opus")
    assert adapter.generate_speech("line", file_path=str(tmp_path / "line.mp3"))
    assert sent[0]["body"]["model"] == "moss-tts-2.0-pro-preview"
    assert sent[0]["body"]["voice_id"] == DEFAULT_MOSS_TTS_VOICE
    assert sent[0]["body"]["response_format"] == "mp3"


def test_wav_must_be_wav(tmp_path: Path) -> None:
    adapter, _sent = _adapter(_Response(WAV), response_format="wav")
    assert adapter.output_audio_extension == ".wav"
    assert adapter.generate_speech("line", file_path=str(tmp_path / "line.wav"))

    broken, _sent = _adapter(_Response(MP3), response_format="wav")
    assert broken.generate_speech("line", file_path=str(tmp_path / "broken.wav")) is None
    assert not (tmp_path / "broken.wav").exists()


@pytest.mark.parametrize("status", [400, 402, 403, 404, 429, 500])
def test_a_refused_line_leaves_no_file(tmp_path: Path, status: int) -> None:
    adapter, _sent = _adapter(_Response(b'{"error":{"code":"voice_not_found"}}', status))
    assert adapter.generate_speech("line", file_path=str(tmp_path / "line.mp3")) is None
    assert not (tmp_path / "line.mp3").exists()


def test_nothing_is_sent_without_a_key_or_text(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MOSS_API_KEY", raising=False)
    adapter, sent = _adapter(_Response(MP3), api_key="")
    assert adapter.generate_speech("line") is None
    with pytest.raises(ValueError):
        adapter.wait_until_ready()

    adapter, sent_with_key = _adapter(_Response(MP3))
    assert adapter.generate_speech("   ") is None
    assert sent == sent_with_key == []


def test_switching_character_switches_the_voice(tmp_path: Path) -> None:
    adapter, sent = _adapter(_Response(MP3), voice="voice-default", character_voices="星奈=voice-hoshina")
    for info in (
        {"character_name": "星奈"},
        {"character_name": "别人"},
        {"voice": "voice-other", "model": "moss-tts-1.5-flash"},
    ):
        adapter.switch_model(info)
        adapter.generate_speech("line", file_path=str(tmp_path / "line.mp3"))
    assert [item["body"]["voice_id"] for item in sent] == ["voice-hoshina", "voice-default", "voice-other"]
    assert sent[-1]["body"]["model"] == "moss-tts-1.5-flash"


def test_no_chat_key_is_borrowed_for_it() -> None:
    api = ApiConfig(
        llm_provider="硅基流动",
        llm_api_key={"硅基流动": "sk-chat"},
        tts_provider="moss-tts",
        tts_extra_configs={"moss-tts": {"voice": "voice-default"}},
    )
    kwargs = merge_tts_factory_kwargs(api, api.tts_provider, {"tts_server_url": "http://127.0.0.1:9880"})
    assert kwargs.get("api_key", "") == ""
    assert kwargs["voice"] == "voice-default"
    assert kwargs["base_url"] == "https://api.moss.cn/v1"
    assert "tts_server_url" not in kwargs
