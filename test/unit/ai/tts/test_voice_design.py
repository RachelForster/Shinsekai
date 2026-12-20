"""Real registry, wire contracts and decoding without live API calls."""

import base64
from contextlib import nullcontext
import io
import json
from unittest.mock import Mock
import wave

import pytest
import requests

from ai.tts.voice_design.audio import normalize_sample
from ai.tts.voice_design.registry import create_voice_design_registry
from config.specs.tts import VOICE_DESIGN_SPECS
from sdk.adapters.voice_design import VoiceDesignPreview, VoiceDesignRequest
from sdk.exception import AppError


def _adapter(provider, result, monkeypatch, status=200):
    response = Mock(status_code=status)
    response.iter_content.return_value = [json.dumps(result).encode()]
    post = Mock(return_value=nullcontext(response))
    monkeypatch.setattr(requests, "post", post)
    registry = create_voice_design_registry()
    assert set(registry.keys()) == {s.id for s in VOICE_DESIGN_SPECS}
    return registry.create(provider, base_url="https://mock.invalid/v1", api_key="secret"), post


LINE = VoiceDesignRequest("Warm and conversational", "Hello. " * 20, "en")


def test_minimax_design(monkeypatch):
    adapter, post = _adapter("minimax-tts", {
        "base_resp": {"status_code": 0}, "trial_audio": "414243", "voice_id": "temporary",
    }, monkeypatch)
    assert adapter.design(LINE) == [VoiceDesignPreview(b"ABC", "temporary")]
    assert post.call_args.args[0].endswith("/v1/voice_design")
    assert post.call_args.kwargs["headers"] == {"Authorization": "Bearer secret"}
    assert post.call_args.kwargs["json"] == {"prompt": LINE.description, "preview_text": LINE.text}
    assert not post.call_args.kwargs["allow_redirects"]


def test_elevenlabs_previews(monkeypatch):
    adapter, post = _adapter("elevenlabs-tts", {
        "previews": [{"audio_base_64": base64.b64encode(x).decode()} for x in (b"a", b"b")],
    }, monkeypatch)
    assert adapter.design(LINE) == [VoiceDesignPreview(b"a"), VoiceDesignPreview(b"b")]
    assert post.call_args.args[0].endswith("/v1/text-to-voice/design")
    assert post.call_args.kwargs["headers"] == {"xi-api-key": "secret"}
    assert post.call_args.kwargs["json"] == {"voice_description": LINE.description, "text": LINE.text}


@pytest.mark.parametrize("status,code", [(302, "provider"), (401, "auth"), (429, "quota"), (503, "provider")])
def test_redacted_single_attempt(monkeypatch, status, code):
    adapter, post = _adapter("minimax-tts", {"error": "secret"}, monkeypatch, status)
    with pytest.raises(AppError, match="voice_design." + code):
        adapter.design(LINE)
    assert post.call_count == 1


@pytest.mark.parametrize("status,detail,kind,code", [
    (401, {"status": "detected_unusual_activity"}, "restricted", "detected_unusual_activity"),
    (401, {"code": "invalid_api_key"}, "key", "invalid_api_key"),
    (401, {"status": "quota_exceeded"}, "credits", "quota_exceeded"),
    (403, {"status": "missing_permissions"}, "permission", "missing_permissions"),
    (403, {"code": "insufficient_permissions"}, "permission", "insufficient_permissions"),
    (403, {"code": "feature_not_available"}, "plan", "feature_not_available"),
    (403, {"code": "subscription_required", "status": "secret"}, "plan", "subscription_required"),
    (402, {"code": "secret"}, "credits", None),
    (401, {"code": ["secret"]}, "unauthorized", None),
    (403, "secret", "forbidden", None),
    (401, {"code": "invalid_api_key", "message": "x" * 17000}, "unauthorized", None),
])
def test_elevenlabs_safe_diagnostics(monkeypatch, status, detail, kind, code):
    adapter, post = _adapter("elevenlabs-tts", {"detail": detail, "message": "secret"}, monkeypatch, status)
    with pytest.raises(AppError) as err:
        adapter.design(LINE)
    assert err.value.error_code == f"voice_design.{kind}"
    expected = f"HTTP {status} · {code}" if code else f"HTTP {status}"
    assert err.value.error_params == {"diagnostic": expected}
    assert post.call_count == 1


def test_invalid_payloads(monkeypatch):
    for provider, data in [
        ("minimax-tts", {"base_resp": {"status_code": 0}, "trial_audio": "x"}),
        ("minimax-tts", {"base_resp": {"status_code": 1}}),
        ("elevenlabs-tts", {"previews": [{"audio_base_64": "#"}]}),
    ]:
        adapter, post = _adapter(provider, data, monkeypatch)
        with pytest.raises(AppError):
            adapter.design(LINE)
        post.side_effect = requests.Timeout("secret")
        with pytest.raises(AppError, match="voice_design.network"):
            adapter.design(LINE)


def test_trial_sends_only_the_chosen_reference_to_local_tts(monkeypatch):
    from ai.tts.voice_design import trial

    response = Mock(status_code=200)
    response.iter_content.return_value = [b"wave"]
    client = Mock()
    client.post.return_value = nullcontext(response)
    monkeypatch.setattr(requests, "Session", lambda: nullcontext(client))
    monkeypatch.setattr(trial, "normalize_sample", lambda data: data)
    url = "http://127.0.0.1:9882"
    assert trial.trial_reference(url, b"chosen", "Different line.", "en") == b"wave"
    assert client.trust_env is False
    assert client.post.call_args.args == (url + "/v1/audio/speech",)
    payload = client.post.call_args.kwargs["json"]
    assert base64.b64decode(payload["speaker_ref_b64"]) == b"chosen"
    assert payload["input"] == "Different line."
    assert "voice" not in payload
    assert client.post.call_args.kwargs["allow_redirects"] is False


def test_decode_and_reject_invalid_audio():
    pytest.importorskip("av")
    with pytest.raises(AppError, match="voice_design.audio"):
        normalize_sample(b"not audio")
    for value in (0, 42):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as f:
            f.setparams((1, 2, 16000, 0, "NONE", ""))
            f.writeframes(bytes([value, 0]) * 16000)
        if not value:
            with pytest.raises(AppError, match="voice_design.audio"):
                normalize_sample(buf.getvalue())
        else:
            with wave.open(io.BytesIO(normalize_sample(buf.getvalue()))) as f:
                assert f.getframerate() == 24000
                assert f.getnframes() == 24000
