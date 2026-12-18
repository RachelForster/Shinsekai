"""Tone spans (``<cot>``) for voices cloned for Doubao 2.0."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import requests

from ai.tts.adapters.doubao.tone_cues import format_tone_segments, join_audio, split_tone_requests
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter

_PART = b"ID3\x04\x00\x00\x00\x00\x00\x02ab" + b"\xff\xf3" + b"\x22" * 200


class _Response:
    status_code = 200
    headers = {"Content-Type": "audio/mpeg"}
    content = _PART
    text = ""

    def __enter__(self) -> _Response:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def iter_content(self, chunk_size: int = 1):
        yield _PART


def _capture(adapter: DoubaoTtsAdapter) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def _fake_post(url: str, *, headers=None, json=None, **kwargs):
        calls.append({"headers": dict(headers or {}), "json": json or {}})
        return _Response()

    adapter._session.post = _fake_post  # type: ignore[method-assign]
    return calls


def test_a_cloned_2_0_voice_uses_tone_spans_and_offers_nothing_else() -> None:
    adapter = DoubaoTtsAdapter(api_key="k", model="seed-icl-2.0", voice="S_x", emotion_cue_style="voice_instruction")

    assert adapter.supports_tone_segments is True
    assert adapter.supports_inline_voice_tags is False
    assert adapter.supports_voice_instruction is False


def test_spans_go_out_two_per_request_on_the_expressive_model_and_are_joined(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", model="seed-icl-2.0", voice="S_x")
    calls = _capture(adapter)
    text = format_tone_segments([("惊讶", "诶？"), ("委屈地", "你又忘了。"), ("", "算了，"), ("小声嘀咕", "下次吧。")])

    out = adapter.generate_speech(text, file_path=str(tmp_path / "t.mp3"))

    assert [call["json"]["req_params"]["text"] for call in calls] == [
        "<cot text=惊讶>诶？</cot><cot text=委屈地>你又忘了。</cot>算了，",
        "<cot text=小声嘀咕>下次吧。</cot>",
    ]
    params = calls[0]["json"]["req_params"]
    assert params["model"] == "seed-tts-2.0-expressive"
    assert json.loads(params["additions"])["use_tag_parser"] is True
    # The second file's ID3 header is dropped so the frames follow on.
    assert Path(out or "").read_bytes() == _PART + _PART[12:]


def test_a_failed_span_request_voices_the_line_plainly(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", model="seed-icl-2.0", voice="S_x")
    calls = _capture(adapter)
    real_post = adapter._session.post

    def _fail_first(url: str, **kwargs):
        if not calls:
            calls.append({"json": kwargs.get("json")})
            raise requests.ConnectionError("down")
        return real_post(url, **kwargs)

    adapter._session.post = _fail_first  # type: ignore[method-assign]

    assert adapter.generate_speech("<cot text=开心>好耶！</cot>", file_path=str(tmp_path / "p.mp3"))
    assert calls[-1]["json"]["req_params"]["text"] == "好耶！"
    assert "model" not in calls[-1]["json"]["req_params"]


def test_split_keeps_plain_text_with_the_span_before_it() -> None:
    assert split_tone_requests("前<cot text=a>一</cot>中<cot text=b>二</cot>后<cot text=c>三</cot>尾") == [
        "前<cot text=a>一</cot>中<cot text=b>二</cot>后",
        "<cot text=c>三</cot>尾",
    ]
    assert format_tone_segments([("带<括号>", "字")]) == "<cot text=带 括号>字</cot>"
    assert join_audio([b"a", b"b"], "ogg_opus") is None
