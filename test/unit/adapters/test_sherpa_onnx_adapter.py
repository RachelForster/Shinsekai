from __future__ import annotations

from collections import deque
from types import SimpleNamespace
from unittest.mock import Mock
import sys

import numpy as np


def _make_stub_adapter(
    events: list[tuple[str, bool]],
    *,
    endpoint_silence_seconds: float | None = None,
):
    from ai.asr.adapters.sherpa_onnx import SherpaOnnxAdapter

    adapter = object.__new__(SherpaOnnxAdapter)
    adapter.language = "zh"
    adapter.callback = lambda text, is_partial: events.append((text, is_partial))
    adapter._np = np
    adapter._rms_threshold = 0.012
    if endpoint_silence_seconds is not None:
        adapter._endpoint_silence_seconds = endpoint_silence_seconds
        adapter._rms_trailing_silence_chunks = max(
            SherpaOnnxAdapter.NOISE_DISCARD_SILENCE_CHUNKS,
            int(round(endpoint_silence_seconds * adapter.SAMPLERATE / adapter.CHUNK)),
        )
    adapter._online_stream = Mock()
    adapter._preroll = deque(maxlen=SherpaOnnxAdapter.PREROLL_CHUNKS)
    adapter._utterance_chunks = []
    adapter._speech_chunks = 0
    adapter._silent_chunks = 0
    adapter._last_partial = ""
    adapter._is_running = True
    adapter._paused = False
    return adapter


def test_sherpa_onnx_schema_and_constructor_configure_endpoint_silence(
    tmp_path, monkeypatch
) -> None:
    from ai.asr.adapters import sherpa_onnx as mod

    schema = mod.SherpaOnnxAdapter.get_config_schema()
    assert schema["endpoint_silence_seconds"]["default"] == 2.2
    assert schema["endpoint_silence_seconds"]["min"] == 0.8
    assert schema["endpoint_silence_seconds"]["max"] == 5.0

    zip_dir = tmp_path / "zipformer"
    sense_dir = tmp_path / "sensevoice"
    zip_dir.mkdir()
    sense_dir.mkdir()
    monkeypatch.setattr(
        mod,
        "_resolve_or_download_asset",
        lambda spec, *_args, **_kwargs: zip_dir if spec is mod.SHERPA_ZIPFORMER_ASSET else sense_dir,
    )

    from_transducer_calls: list[dict] = []
    fake_sherpa = SimpleNamespace(
        OnlineRecognizer=SimpleNamespace(
            from_transducer=lambda **kw: from_transducer_calls.append(kw) or Mock()
        ),
        OfflineRecognizer=SimpleNamespace(
            from_sense_voice=lambda **_kw: Mock()
        ),
    )
    monkeypatch.setitem(sys.modules, "sherpa_onnx", fake_sherpa)

    default_adapter = mod.SherpaOnnxAdapter("zh", lambda *_a: None, auto_download=False)
    assert default_adapter._endpoint_silence_seconds == 2.2
    assert default_adapter._rms_trailing_silence_chunks == 22
    assert from_transducer_calls[0]["rule1_min_trailing_silence"] == 3.0
    assert from_transducer_calls[0]["rule2_min_trailing_silence"] == 2.2
    assert from_transducer_calls[0]["rule3_min_utterance_length"] == 30.0

    custom_adapter = mod.SherpaOnnxAdapter(
        "zh",
        lambda *_a: None,
        endpoint_silence_seconds=3.4,
        auto_download=False,
    )
    assert custom_adapter._endpoint_silence_seconds == 3.4
    assert custom_adapter._rms_trailing_silence_chunks == 34
    assert from_transducer_calls[1]["rule1_min_trailing_silence"] == 4.2
    assert from_transducer_calls[1]["rule2_min_trailing_silence"] == 3.4


def test_idle_endpoint_resets_stream_and_onset_replays_preroll() -> None:
    events: list[tuple[str, bool]] = []
    adapter = _make_stub_adapter(events)

    online = Mock()
    online.is_ready.return_value = False
    online.get_result.return_value = ""
    # Chunk 1 & 2 are silent idle chunks where endpoint triggers once; chunk 3 is voiced onset.
    online.is_endpoint.side_effect = [True, False, False]
    adapter._online_recognizer = online
    adapter._offline_recognizer = Mock()

    silent = np.zeros(1600, dtype=np.float32)
    voiced = np.full(1600, 0.05, dtype=np.float32)

    adapter._process_audio_chunk(silent)
    adapter._process_audio_chunk(silent)
    assert len(adapter._preroll) == 2
    assert online.reset.call_count == 1
    assert adapter._utterance_chunks == []

    adapter._online_stream.accept_waveform.reset_mock()
    adapter._process_audio_chunk(voiced)

    # Second reset at voiced onset when partial == "", then replays 2 preroll chunks + onset chunk.
    assert online.reset.call_count == 2
    # Before onset reset accept_waveform called once, then 2 preroll + 1 onset = 4 total calls on chunk 3.
    assert adapter._online_stream.accept_waveform.call_count == 4
    assert len(adapter._utterance_chunks) == 3
    assert len(adapter._preroll) == 0
    assert events == []


def test_short_pause_in_non_transducer_speech_does_not_end_before_silence_threshold() -> None:
    events: list[tuple[str, bool]] = []
    adapter = _make_stub_adapter(events)

    online = Mock()
    online.is_ready.return_value = False
    online.get_result.return_value = ""
    # Even if rule1 reports endpoint on every chunk, partial == "" prevents premature cut-off.
    online.is_endpoint.return_value = True
    adapter._online_recognizer = online

    offline_stream = Mock()
    offline_stream.result = SimpleNamespace(text="こんにちは、元気ですか。")
    offline = Mock()
    offline.create_stream.return_value = offline_stream
    adapter._offline_recognizer = offline

    voiced = np.full(1600, 0.05, dtype=np.float32)
    silent = np.zeros(1600, dtype=np.float32)

    # Speak 4 chunks (400ms) -> brief 1.0s pause (10 silent chunks < 22) -> continue speaking 2 chunks.
    for _ in range(4):
        adapter._process_audio_chunk(voiced)
    for _ in range(10):
        adapter._process_audio_chunk(silent)
    assert events == []
    assert adapter._silent_chunks == 10

    for _ in range(2):
        adapter._process_audio_chunk(voiced)
    assert adapter._silent_chunks == 0
    assert events == []

    # Now remain silent for 21 chunks (2.1s < 2.2s): still does not fire yet.
    for _ in range(adapter.RMS_TRAILING_SILENCE_CHUNKS - 1):
        adapter._process_audio_chunk(silent)
    assert events == []

    # Chunk 22 completes the 2.2s silence window and triggers SenseVoice polish + final.
    adapter._process_audio_chunk(silent)
    assert events == [("こんにちは、元気ですか。", False)]
    offline.create_stream.assert_called_once()


def test_brief_ambient_noise_spike_is_discarded_after_noise_discard_window() -> None:
    from ai.asr.adapters.sherpa_onnx import SherpaOnnxAdapter

    events: list[tuple[str, bool]] = []
    adapter = _make_stub_adapter(events)

    online = Mock()
    online.is_ready.return_value = False
    online.get_result.return_value = ""
    online.is_endpoint.return_value = False
    adapter._online_recognizer = online
    offline = Mock()
    adapter._offline_recognizer = offline

    voiced = np.full(1600, 0.05, dtype=np.float32)
    silent = np.zeros(1600, dtype=np.float32)

    adapter._process_audio_chunk(voiced)
    for _ in range(SherpaOnnxAdapter.NOISE_DISCARD_SILENCE_CHUNKS):
        adapter._process_audio_chunk(silent)

    assert adapter._utterance_chunks == []
    assert adapter._speech_chunks == 0
    assert events == []
    offline.create_stream.assert_not_called()
