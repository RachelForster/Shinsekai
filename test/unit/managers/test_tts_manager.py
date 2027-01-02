"""Unit tests for TTSManager — factory, queue behavior, adapter switching."""

import time
from pathlib import Path

import pytest
import requests

from ai.tts.tts_adapter import GenieTTSAdapter, GPTSoVitsAdapter, IndexTTSAdapter
from ai.tts.tts_manager import TTSManager, TTSAdapterFactory
from test.mocks import MockTTSAdapter


class EmptyThenSuccessTTSAdapter(MockTTSAdapter):
    def __init__(self):
        super().__init__()
        self._calls = 0

    def generate_speech(self, text, file_path=None, **kwargs):
        self._calls += 1
        self.call_history.append({"text": text, "file_path": file_path, "kwargs": kwargs})
        if self._calls == 1:
            return ""
        p = Path(file_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"fake audio data")
        return str(p)


class InvalidAudioTTSAdapter(MockTTSAdapter):
    def generate_speech(self, text, file_path=None, **kwargs):
        self.call_history.append({"text": text, "file_path": file_path, "kwargs": kwargs})
        p = Path(file_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"")
        return str(p)


class TestTTSAdapterFactoryRegistry:
    def test_all_registered_adapters_present(self):
        assert "gpt-sovits" in TTSAdapterFactory._adapters
        assert "kaggle-gpt-sovits" in TTSAdapterFactory._adapters
        assert "genie-tts" in TTSAdapterFactory._adapters
        assert "cosyvoice" in TTSAdapterFactory._adapters
        assert "qwen3-tts-gguf" in TTSAdapterFactory._adapters

    def test_unknown_adapter_raises(self):
        with pytest.raises(ValueError, match="Unsupported TTS adapter"):
            TTSAdapterFactory.create_adapter("nonexistent-tts")

    def test_factory_can_be_injected_with_mock(self):
        """Register a mock adapter in the factory dict and create via factory."""
        TTSAdapterFactory._adapters["mock-tts"] = MockTTSAdapter
        try:
            adapter = TTSAdapterFactory.create_adapter("mock-tts")
            assert isinstance(adapter, MockTTSAdapter)
        finally:
            del TTSAdapterFactory._adapters["mock-tts"]

    def test_factory_can_wait_for_adapter_readiness(self):
        class ReadinessAdapter(MockTTSAdapter):
            def __init__(self):
                super().__init__()
                self.ready_waited = False

            def wait_until_ready(self, timeout_seconds=None):
                self.ready_waited = True

        TTSAdapterFactory._adapters["readiness-test"] = ReadinessAdapter
        try:
            adapter = TTSAdapterFactory.create_adapter("readiness-test", wait_until_ready=True)
            assert adapter.ready_waited is True
        finally:
            del TTSAdapterFactory._adapters["readiness-test"]

    def test_factory_stops_adapter_when_readiness_fails(self):
        class FailingReadinessAdapter(MockTTSAdapter):
            stopped = False

            def wait_until_ready(self, timeout_seconds=None):
                raise TimeoutError("not ready")

            def stop_server(self):
                type(self).stopped = True

        TTSAdapterFactory._adapters["failing-readiness-test"] = FailingReadinessAdapter
        try:
            with pytest.raises(TimeoutError, match="not ready"):
                TTSAdapterFactory.create_adapter("failing-readiness-test", wait_until_ready=True)
            assert FailingReadinessAdapter.stopped is True
        finally:
            del TTSAdapterFactory._adapters["failing-readiness-test"]

    def test_factory_stops_adapter_when_readiness_is_cancelled(self):
        class CancelledReadinessAdapter(MockTTSAdapter):
            stopped = False

            def wait_until_ready(self, timeout_seconds=None):
                raise KeyboardInterrupt()

            def stop_server(self):
                type(self).stopped = True

        TTSAdapterFactory._adapters["cancelled-readiness-test"] = CancelledReadinessAdapter
        try:
            with pytest.raises(KeyboardInterrupt):
                TTSAdapterFactory.create_adapter("cancelled-readiness-test", wait_until_ready=True)
            assert CancelledReadinessAdapter.stopped is True
        finally:
            del TTSAdapterFactory._adapters["cancelled-readiness-test"]

    def test_local_gpt_sovits_requires_startup_path_when_server_is_down(self, monkeypatch):
        monkeypatch.setattr(GPTSoVitsAdapter, "_server_is_reachable", lambda self: False)
        monkeypatch.setattr(GPTSoVitsAdapter, "_is_local_server_url", lambda self: True)

        with pytest.raises(RuntimeError, match="GPT-SoVITS startup path"):
            GPTSoVitsAdapter(gpt_sovits_work_path="")

    def test_local_genie_tts_requires_startup_path_when_server_is_down(self, monkeypatch):
        monkeypatch.setattr(GenieTTSAdapter, "_is_server_alive", lambda self: False)

        with pytest.raises(RuntimeError, match="Genie TTS startup path"):
            GenieTTSAdapter(gpt_sovits_work_path="")

    def test_local_index_tts_accepts_shared_path_argument_and_rejects_empty_path(self, monkeypatch):
        def fake_get(*_args, **_kwargs):
            raise requests.RequestException("server down")

        monkeypatch.setattr("ai.tts.tts_adapter.requests.Session.get", fake_get)

        with pytest.raises(RuntimeError, match="IndexTTS startup path"):
            IndexTTSAdapter(tts_server_url="http://127.0.0.1:9880", gpt_sovits_work_path="")


class TestTTSManagerWithMock:
    def test_cache_wrap_overwrites_disk_audio_with_current_speech(self, tmp_path):
        class TextAdapter(MockTTSAdapter):
            def generate_speech(self, text, file_path=None, **kwargs):
                Path(file_path).write_text(text, encoding="utf-8")
                return file_path

        manager = TTSManager(audio_cache_dir=tmp_path)
        manager.set_tts_adapter(TextAdapter())
        manager.cache_num = 2
        try:
            first = manager.generate_tts("First line", ref_audio_path="ref.wav")
            manager.generate_tts("Second line", ref_audio_path="ref.wav")
            wrapped = manager.generate_tts("Current line", ref_audio_path="ref.wav")
            assert wrapped == first
            assert Path(wrapped).read_text(encoding="utf-8") == "Current line"
            assert sorted(file.name for file in tmp_path.iterdir()) == ["0.wav", "1.wav"]
        finally:
            manager.shutdown()

    def test_failed_generation_after_wrap_does_not_return_previous_audio(self, tmp_path, monkeypatch):
        manager = TTSManager(audio_cache_dir=tmp_path)
        manager.set_tts_adapter(MockTTSAdapter())
        manager.cache_num = 1
        monkeypatch.setattr("ai.tts.tts_manager.time.sleep", lambda _: None)
        try:
            old = manager.generate_tts("Old line", ref_audio_path="ref.wav")
            manager.set_tts_adapter(InvalidAudioTTSAdapter())
            assert manager.generate_tts("Current line", ref_audio_path="ref.wav") == ""
            assert Path(old).read_bytes() == b"fake audio data"
        finally:
            manager.shutdown()

    def test_set_adapter(self, mock_tts_adapter):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        assert mgr.tts_adapter is mock_tts_adapter
        mgr.shutdown()

    def test_generate_tts_with_ref_audio(self, mock_tts_adapter, tmp_path):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)

        ref_audio = tmp_path / "ref.wav"
        ref_audio.write_text("fake ref")

        result = mgr.generate_tts(
            text="Hello world",
            ref_audio_path=str(ref_audio),
            prompt_text="Hello",
            prompt_lang="en",
            character_name="TestChar",
            speed_factor=1.0,
        )
        assert result is not None
        assert len(mock_tts_adapter.call_history) == 1
        call = mock_tts_adapter.call_history[0]
        assert call["text"] == "Hello world"
        assert call["kwargs"]["character_name"] == "TestChar"
        mgr.shutdown()

    def test_generate_tts_replaces_existing_cache_file_and_removes_part(self, mock_tts_adapter, tmp_path):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.audio_cache_dir = tmp_path

        final_audio = tmp_path / "0.wav"
        part_audio = tmp_path / "0.wav.part"
        final_audio.write_bytes(b"old audio")
        ref_audio = tmp_path / "ref.wav"
        ref_audio.write_text("fake ref")

        try:
            result = mgr.generate_tts(
                text="Hello world",
                ref_audio_path=str(ref_audio),
                prompt_text="Hello",
                prompt_lang="en",
            )

            assert result == str(final_audio)
            assert final_audio.read_bytes() == b"fake audio data"
            assert not part_audio.exists()
            assert mock_tts_adapter.call_history[-1]["file_path"] == str(part_audio)
        finally:
            mgr.shutdown()

    def test_generate_tts_no_ref_audio_returns_empty(self, mock_tts_adapter):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        result = mgr.generate_tts(text="Hello", ref_audio_path=None)
        assert result == ""
        mgr.shutdown()

    def test_generate_tts_allows_empty_ref_audio_when_adapter_opts_out(self, tmp_path):
        class PresetVoiceAdapter(MockTTSAdapter):
            requires_ref_audio = False

        adapter = PresetVoiceAdapter()
        mgr = TTSManager(audio_cache_dir=tmp_path)
        mgr.set_tts_adapter(adapter)
        try:
            result = mgr.generate_tts(text="Hello", ref_audio_path=None)
            assert result
            assert Path(result).is_file()
            assert len(adapter.call_history) == 1
        finally:
            mgr.shutdown()

    def test_generate_tts_retries_empty_audio_result(self):
        adapter = EmptyThenSuccessTTSAdapter()
        mgr = TTSManager()
        mgr.set_tts_adapter(adapter)
        result = mgr.generate_tts(text="Hello", ref_audio_path="ref.wav")
        assert result
        assert Path(result).is_file()
        assert len(adapter.call_history) == 2
        mgr.shutdown()

    def test_generate_tts_returns_empty_when_retries_never_create_audio(self, tmp_path):
        adapter = InvalidAudioTTSAdapter()
        mgr = TTSManager()
        mgr.set_tts_adapter(adapter)
        mgr.audio_cache_dir = tmp_path
        result = mgr.generate_tts(text="Hello", ref_audio_path="ref.wav")
        assert result == ""
        assert not (tmp_path / "0.wav.part").exists()
        assert len(adapter.call_history) == 2
        mgr.shutdown()

    def test_set_language(self, mock_tts_adapter):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.set_language("zh_CN")
        assert mgr.voice_language == "zh_CN"
        mgr.shutdown()

    def test_switch_model_delegates(self, mock_tts_adapter):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.switch_model({"model": "new-model"})
        assert any("switch_model" in str(c) for c in mock_tts_adapter.call_history)
        mgr.shutdown()

    def test_switch_model_none_noop(self, mock_tts_adapter):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.switch_model(None)  # should not raise
        mgr.shutdown()

    def test_shutdown_terminates_worker(self, mock_tts_adapter):
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.shutdown()
        mgr.worker_thread.join(timeout=2)
        assert not mgr.worker_thread.is_alive()

    def test_init_creates_cache_dir(self):
        mgr = TTSManager()
        assert mgr.audio_cache_dir.exists()
        mgr.shutdown()

    def test_queue_speech_with_mock(self, mock_tts_adapter, tmp_path):
        """queue_speech calls generate_tts which queues work; mock generate_tts."""
        mgr = TTSManager()
        mgr.set_tts_adapter(mock_tts_adapter)

        ref_audio = tmp_path / "ref.wav"
        ref_audio.write_text("fake ref audio")

        # queue_speech passes (text, language_processor) to generate_tts
        out_file = str(tmp_path / "out.wav")
        mgr.generate_tts = lambda text, text_processor=None, ref_audio_path=None, **kw: mock_tts_adapter.generate_speech(
            text=text, file_path=out_file, ref_audio_path=str(ref_audio)
        )

        mgr.queue_speech(text="Queued speech")
        time.sleep(0.2)
        assert len(mock_tts_adapter.call_history) >= 1
        mgr.shutdown()

    def test_auto_voice_language_follows_character_prompt_lang_and_text(self, mock_tts_adapter, tmp_path):
        class DummyProcessor:
            def __init__(self):
                self.translations = []

            def remove_parentheses(self, t):
                return t

            def html_to_plain_qt(self, t):
                return t

            def decide_language(self, t):
                if any("\u3040" <= ch <= "\u30ff" for ch in t):
                    return "ja"
                if any("\u4e00" <= ch <= "\u9fff" for ch in t):
                    return "zh"
                return "en"

            def replace_names(self, t):
                return t

            def libre_translate(self, t, source, target):
                self.translations.append((t, source, target))
                return f"[{target}]{t}"

            def replace_watashi(self, t):
                return t

        mgr = TTSManager(audio_cache_dir=str(tmp_path), unique_cache_files=True)
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.set_language("auto")
        proc = DummyProcessor()
        try:
            mgr.generate_tts(text="你好世界", text_processor=proc, ref_audio_path="ref.wav", prompt_lang="zh")
            mgr.generate_tts(text="こんにちは", text_processor=proc, ref_audio_path="ref.wav", prompt_lang="ja")
            mgr.generate_tts(text="Hello", text_processor=proc, ref_audio_path="ref.wav", prompt_lang="en")
            mgr.generate_tts(text="Hello", text_processor=proc, ref_audio_path="ref.wav", prompt_lang="", prompt_text="今天天气不错")
            mgr.generate_tts(text="你好呀", text_processor=None, ref_audio_path="ref.wav", prompt_lang="")
        finally:
            mgr.shutdown()

        langs = [entry["kwargs"]["text_lang"] for entry in mock_tts_adapter.call_history]
        assert langs == ["zh", "ja", "en", "zh", "zh"]
        assert proc.translations == [("Hello", "en", "zh")]

    def test_libre_translate_passes_timeout_and_validates_payload(self, monkeypatch):
        from ai.llm.text_processor import DEFAULT_TRANSLATE_TIMEOUT, TextProcessor

        captured = {}

        class DummyResp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"responseData": {"translatedText": "こんにちは"}}

        def fake_get(url, *, params=None, timeout=None):
            captured["url"] = url
            captured["params"] = params
            captured["timeout"] = timeout
            return DummyResp()

        monkeypatch.setattr(requests, "get", fake_get)
        result = TextProcessor().libre_translate("你好", source="zh", target="ja")
        assert result == "こんにちは"
        assert captured["timeout"] == DEFAULT_TRANSLATE_TIMEOUT
        assert captured["params"] == {"q": "你好", "langpair": "zh|ja"}

        class EmptyResp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"responseData": {"translatedText": ""}}

        monkeypatch.setattr(requests, "get", lambda *a, **kw: EmptyResp())
        with pytest.raises(ValueError, match="translatedText"):
            TextProcessor().libre_translate("你好", source="zh", target="ja")

    def test_generate_tts_falls_back_to_original_text_when_translation_fails(self, mock_tts_adapter, tmp_path):
        class FailingTranslator:
            def remove_parentheses(self, t):
                return t

            def html_to_plain_qt(self, t):
                return t

            def decide_language(self, _t):
                return "zh"

            def replace_names(self, t):
                return t

            def libre_translate(self, _t, source, target):
                raise requests.exceptions.SSLError("EOF occurred in violation of protocol")

            def replace_watashi(self, t):
                return t

        mgr = TTSManager(audio_cache_dir=str(tmp_path), unique_cache_files=True)
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.set_language("ja")
        try:
            audio_path = mgr.generate_tts(
                text="你好世界",
                text_processor=FailingTranslator(),
                ref_audio_path="ref.wav",
            )
        finally:
            mgr.shutdown()

        assert Path(audio_path).is_file()
        assert mock_tts_adapter.call_history[-1]["text"] == "你好世界"
        assert mock_tts_adapter.call_history[-1]["kwargs"]["text_lang"] == "zh"

    def test_generate_tts_falls_back_to_source_language_on_blank_translation(
        self, mock_tts_adapter, tmp_path
    ):
        class BlankTranslator:
            def remove_parentheses(self, t):
                return t

            def html_to_plain_qt(self, t):
                return t

            def decide_language(self, _t):
                return "zh"

            def replace_names(self, t):
                return t

            def libre_translate(self, _t, source, target):
                return "   "

            def replace_watashi(self, t):
                return t

        mgr = TTSManager(audio_cache_dir=str(tmp_path), unique_cache_files=True)
        mgr.set_tts_adapter(mock_tts_adapter)
        mgr.set_language("ja")
        try:
            audio_path = mgr.generate_tts(
                text="你好世界",
                text_processor=BlankTranslator(),
                ref_audio_path="ref.wav",
            )
        finally:
            mgr.shutdown()

        assert Path(audio_path).is_file()
        assert mock_tts_adapter.call_history[-1]["text"] == "你好世界"
        assert mock_tts_adapter.call_history[-1]["kwargs"]["text_lang"] == "zh"
