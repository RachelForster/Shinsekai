"""Wire tests for design and reusing the selected voice. No live accounts."""

import base64
from dataclasses import replace
import sys
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ai.tts.adapters import bailian_http, cosyvoice, qwen_tts
from ai.tts.voice_design.adapters import local_qwen, seed
from ai.tts.voice_design.registry import voice_design_registry
from config.specs.tts import COSY_DESIGN_MODELS, QWEN_DESIGN_MODELS, SEED_V3, SEED_V3_URL
from sdk.adapters.voice_design import VoiceDesignPreview
from sdk.exception import AppError
from test.unit.ai.tts.test_voice_design import LINE, _adapter


@pytest.mark.parametrize("provider,model,chat", [
    ("qwen-tts", QWEN_DESIGN_MODELS[0], qwen_tts.QwenTtsAdapter),
    ("cosyvoice", COSY_DESIGN_MODELS[1], cosyvoice.CosyVoiceAdapter),
])
def test_bailian_enrollment_and_chat(monkeypatch, provider, model, chat):
    root = "https://workspace1.cn-beijing.maas.aliyuncs.com/api/v1"
    adapter, post = _adapter(provider, {"output": {
        "preview_audio": {"data": "YWJj"}, "voice_id": "vd-demo", "target_model": model,
    }}, monkeypatch)
    adapter.base_url = bailian_http.bailian_root(root)
    assert adapter.design(replace(LINE, model=model)) == [VoiceDesignPreview(b"abc", "vd-demo")]
    assert post.call_args.args[0] == root + "/services/audio/tts/customization"
    body = post.call_args.kwargs["json"]
    assert body["model"] == "voice-enrollment"
    assert body["input"] == {
        "action": "create_voice", "target_model": model, "voice_prompt": LINE.description,
        "preview_text": LINE.text, "prefix": "shinsekai", "language_hints": ["en"],
    }
    synth = Mock(return_value={"output": {"audio": {"url": "https://example.com/audio.wav"}}})
    monkeypatch.setattr(bailian_http, "post_tts_json", synth)
    monkeypatch.setattr(bailian_http, "download_tts_audio_bytes", Mock(return_value=b"audio"))
    monkeypatch.setattr(sys.modules[chat.__module__], "write_audio_bytes", Mock(return_value="result"))
    tts = chat(base_url=root, api_key="secret", model=model, character_voices={"Mika": "vd-demo"})
    assert tts.generate_speech("Different line", character_name="Mika") == "result"
    assert synth.call_args.args[0] == root + "/services/audio/tts/SpeechSynthesizer"
    sent = synth.call_args.kwargs["json_payload"]
    assert sent["model"] == model and sent["input"]["voice"] == "vd-demo"
    assert sent["input"]["text"] == "Different line"


@pytest.mark.parametrize("url", [
    "https://dashscope.aliyuncs.com.evil.invalid/api/v1", "https://dashscope-intl.aliyuncs.com",
    "https://a.cn-beijing.maas.aliyuncs.com@invalid.test", "http://dashscope.aliyuncs.com",
])
def test_design_rejects_non_beijing_and_untrusted_hosts(url):
    assert not bailian_http.bailian_root(url)


def test_bailian_rejects_mismatched_model(monkeypatch):
    adapter, post = _adapter("qwen-tts", {"output": {"target_model": "wrong"}}, monkeypatch)
    with pytest.raises(AppError, match="model"):
        adapter.design(replace(LINE, model=COSY_DESIGN_MODELS[0]))
    post.assert_not_called()
    with pytest.raises(AppError, match="model"):
        adapter.design(replace(LINE, model=QWEN_DESIGN_MODELS[0]))


def test_elevenlabs_preview_handle_is_not_a_chat_voice(monkeypatch):
    adapter, post = _adapter("elevenlabs-tts", {"previews": [
        {"audio_base_64": "YQ==", "generated_voice_id": "preview1"},
        {"audio_base_64": "Yg==", "generated_voice_id": "preview2"},
    ]}, monkeypatch)
    previews = adapter.design(LINE)
    assert all(not p.voice_id for p in previews)
    assert post.call_count == 1
    adapter.post = Mock(return_value={"voice_id": "OfficialVoice1"})
    assert adapter.create_voice(previews[1].preview_id, LINE.description) == "OfficialVoice1"
    path, headers, data = adapter.post.call_args.args
    assert path == "/text-to-voice" and headers == {"xi-api-key": "secret"}
    assert data["generated_voice_id"] == "preview2" and data["voice_description"] == LINE.description
    assert "Mika" not in data["voice_name"]


def _seed():
    return voice_design_registry.create("doubao-tts", base_url=SEED_V3_URL, api_key="private")


@pytest.mark.parametrize("status,remaining", [(2, 9), (4, 5), (0, 0), (0, 3), (0, None)])
def test_seed_does_not_mutate_occupied_or_changed_slots(status, remaining):
    adapter = _seed()
    adapter.post = Mock(return_value={"status": status, "speaker_id": "S_id", "available_training_times": remaining})
    with pytest.raises(AppError):
        adapter.design(replace(LINE, model=SEED_V3, speaker_id="S_id", remaining=4))
    assert adapter.post.call_count == 1 and adapter.post.call_args.args[0] == "/tts/get_voice"


def test_seed_check_before_design_and_before_binding(monkeypatch):
    adapter = _seed()
    adapter.post = Mock(side_effect=[
        {"status": 0, "speaker_id": "S_id", "available_training_times": 4},
        {"status": 2, "speaker_id": "S_id", "demo_audio": "https://example.com/demo.wav"},
        {"status": 4, "speaker_id": "S_id", "speaker_status": [{"model_type": 4}]},
        {"status": 2, "speaker_id": "S_id", "speaker_status": [{"model_type": 5}]},
    ])
    download = Mock(return_value=b"wav")
    monkeypatch.setattr(seed, "download_tts_audio_bytes", download)
    assert adapter.design(replace(LINE, model=SEED_V3, speaker_id="S_id", remaining=4)) == [
        VoiceDesignPreview(b"wav", "S_id")
    ]
    path, headers, body = adapter.post.call_args.args
    assert path == "/tts/voice_design" and headers["X-Api-Key"] == "private"
    assert body["language"] == 1 and body["prompt"] == {"text_prompt": LINE.description}
    assert "headers" not in download.call_args.kwargs and download.call_args.kwargs["max_redirects"] == 0
    with pytest.raises(AppError, match="not_ready"):
        adapter.check_ready("S_id")
    adapter.check_ready("S_id")


def test_local_generation_never_needs_credentials_or_remote_weights(monkeypatch, tmp_path):
    np = pytest.importorskip("numpy")
    monkeypatch.setattr(local_qwen, "local_model_path", lambda: str(tmp_path))
    loader = Mock()
    loader.return_value.generate_voice_design.return_value = ([np.ones(12000) * .25], 24000)
    monkeypatch.setitem(sys.modules, "qwen_tts", SimpleNamespace(Qwen3TTSModel=SimpleNamespace(from_pretrained=loader)))
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: False), float32="cpu"))
    preview, = local_qwen.LocalQwenVoiceDesign().design(LINE)
    assert preview.audio.startswith(b"RIFF") and not preview.voice_id
    assert loader.call_args.kwargs["local_files_only"] is True
    loader.return_value.generate_voice_design.assert_called_once_with(
        text=LINE.text, language="English", instruct=LINE.description,
    )
