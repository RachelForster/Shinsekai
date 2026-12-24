from __future__ import annotations

from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ai.asr.audio_input import (
    AUDIO_SOURCE_EXTERNAL,
    AUDIO_SOURCE_LOCAL,
    LocalMicAudioInput,
    normalize_audio_source,
)


def _wait_until(predicate, timeout: float = 1.5) -> None:
    deadline = __import__("time").monotonic() + timeout
    while __import__("time").monotonic() < deadline:
        if predicate():
            return
        __import__("time").sleep(0.01)
    raise AssertionError("timed out waiting for condition")


def test_normalize_audio_source_defaults_and_validation() -> None:
    assert normalize_audio_source(None) == AUDIO_SOURCE_LOCAL
    assert normalize_audio_source("") == AUDIO_SOURCE_LOCAL
    assert normalize_audio_source("LOCAL") == AUDIO_SOURCE_LOCAL
    assert normalize_audio_source("client") == AUDIO_SOURCE_EXTERNAL
    assert normalize_audio_source("External") == AUDIO_SOURCE_EXTERNAL
    with pytest.raises(ValueError, match="Unsupported ASR audio source"):
        normalize_audio_source("bluetooth")


def test_local_mic_audio_input_captures_pauses_resumes_and_cleans_up() -> None:
    chunks: list[bytes] = []
    entered, release_second = Event(), Event()
    read_calls = 0

    def read(_count: int, *, exception_on_overflow: bool = False) -> bytes:
        nonlocal read_calls
        assert exception_on_overflow is False
        read_calls += 1
        if read_calls == 1:
            entered.set()
            return b"\x01\x00" * 10
        assert release_second.wait(1.0)
        return b"\x02\x00" * 10

    stream = Mock()
    stream.read.side_effect = read
    audio = Mock()
    audio.open.return_value = stream
    fake_pyaudio = SimpleNamespace(PyAudio=lambda: audio, paInt16=8)

    mic = LocalMicAudioInput(on_chunk=chunks.append, pyaudio_module=fake_pyaudio)
    mic.start()
    try:
        assert mic.is_running is True
        assert entered.wait(1.0)
        _wait_until(lambda: chunks == [b"\x01\x00" * 10])

        mic.pause()
        release_second.set()
        _wait_until(lambda: read_calls >= 2)
        assert chunks == [b"\x01\x00" * 10]

        mic.resume()
    finally:
        mic.stop()

    assert mic.is_running is False
    audio.open.assert_called_once_with(
        format=8,
        channels=1,
        rate=16000,
        input=True,
        frames_per_buffer=1600,
    )
    stream.start_stream.assert_called_once()
    stream.stop_stream.assert_called_once()
    stream.close.assert_called_once()
    audio.terminate.assert_called_once()


def test_local_mic_audio_input_cleans_up_on_open_and_read_errors() -> None:
    audio = Mock()
    audio.open.side_effect = OSError("no microphone")
    fake_pyaudio = SimpleNamespace(PyAudio=lambda: audio, paInt16=8)

    failing_mic = LocalMicAudioInput(on_chunk=lambda _b: None, pyaudio_module=fake_pyaudio)
    with pytest.raises(OSError, match="no microphone"):
        failing_mic.start()
    assert failing_mic.is_running is False
    audio.terminate.assert_called_once()

    errors: list[BaseException] = []
    stream = Mock()
    stream.read.side_effect = RuntimeError("device unplugged")
    ok_audio = Mock()
    ok_audio.open.return_value = stream
    fake_pyaudio_ok = SimpleNamespace(PyAudio=lambda: ok_audio, paInt16=8)

    mic = LocalMicAudioInput(
        on_chunk=lambda _b: None,
        on_error=errors.append,
        pyaudio_module=fake_pyaudio_ok,
    )
    mic.start()
    _wait_until(lambda: len(errors) == 1)
    mic.stop()
    assert "device unplugged" in str(errors[0])
    stream.close.assert_called_once()
    ok_audio.terminate.assert_called_once()
