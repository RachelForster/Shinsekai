"""Cloud image generation, image understanding and speech report usage; local engines do not."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ai.t2i.usage_metering import meter_t2i_adapter
from ai.tts.usage_metering import meter_tts_adapter
from ai.vision.adapters.cloud import CloudVisionAdapter
from ai.vision.usage_metering import report_vision_usage
from application.usage.summary import summarize_usage
from core.usage.price_book import UserPrice, UserPriceBook
from core.usage.price_table import PriceTableDocument, trim_price_table
from sdk.adapters.usage import UsageEvent, bind_usage_sink, usage_feature


@pytest.fixture
def events():
    seen: list[UsageEvent] = []
    bind_usage_sink(seen.append)
    yield seen
    bind_usage_sink(None)


def _image_adapter(result):
    return SimpleNamespace(
        model="gemini-2.5-flash-image",
        base_url="https://generativelanguage.googleapis.com",
        generate_image=lambda prompt, file_path=None, **kwargs: result,
    )


def test_cloud_image_generation_counts_pictures(events):
    adapter = meter_t2i_adapter(_image_adapter("out.png"), "gemini")
    assert adapter.generate_image("a cat") == "out.png"
    (event,) = events
    assert (event.kind, event.provider, event.images, event.feature) == ("t2i", "gemini", 1, "image")


def test_failed_or_local_image_generation_is_not_counted(events):
    meter_t2i_adapter(_image_adapter(None), "gemini").generate_image("a cat")
    meter_t2i_adapter(_image_adapter("out.png"), "comfyui").generate_image("a cat")
    assert events == []


def test_vision_usage_is_filed_under_the_llm_provider(events):
    adapter = SimpleNamespace(provider="gemini", model="gemini-2.5-flash", base_url="https://generativelanguage.googleapis.com/v1beta/openai")
    report_vision_usage(adapter, SimpleNamespace(usage={"prompt_tokens": 300, "completion_tokens": 40}))
    (event,) = events
    assert (event.kind, event.provider, event.feature) == ("vision", "Gemini", "vision")
    assert (event.input_tokens, event.output_tokens) == (300, 40)


def test_gemini_vision_bills_thinking_as_part_of_output(events):
    adapter = SimpleNamespace(
        provider="gemini", model="gemini-4-hydrogen", base_url="https://generativelanguage.googleapis.com/v1beta/openai",
    )
    report_vision_usage(adapter, {"usage": {"prompt_tokens": 300, "completion_tokens": 40, "total_tokens": 380}})
    (event,) = events
    assert (event.kind, event.input_tokens, event.output_tokens, event.reasoning_tokens) == ("vision", 300, 80, 40)


def test_local_vision_models_are_not_counted(events):
    ollama = SimpleNamespace(provider="ollama", model="llava", base_url="http://127.0.0.1:11434/v1")
    report_vision_usage(ollama, SimpleNamespace(usage={"prompt_tokens": 300, "completion_tokens": 40}))
    report_vision_usage(SimpleNamespace(provider="moondream", model="m", base_url=""), SimpleNamespace(usage=None))
    assert events == []


def test_cloud_speech_counts_characters_and_local_speech_does_not(events):
    def make(base_url):
        return SimpleNamespace(model="tts-1", base_url=base_url, generate_speech=lambda text, file_path=None, **kw: "a.mp3")

    meter_tts_adapter(make("https://api.openai.com/v1"), "openai-tts").generate_speech(" 你好世界 ")
    meter_tts_adapter(make("http://127.0.0.1:9880"), "openai-tts").generate_speech("hello")
    meter_tts_adapter(make("http://127.0.0.1:9880"), "gpt-sovits").generate_speech("hello")
    assert [(event.kind, event.characters, event.feature) for event in events] == [("tts", 4, "speech")]


def test_a_new_cloud_vision_adapter_is_metered_under_the_callers_feature(events):
    class _Adapter(CloudVisionAdapter):
        provider = "gemini"
        model = "gemini-2.5-flash"
        base_url = "https://generativelanguage.googleapis.com/v1beta/openai"

        def _request(self, image_bytes, prompt):
            return SimpleNamespace(text="a cat", usage={"prompt_tokens": 300, "completion_tokens": 40})

        def _text(self, response):
            return response.text

    with usage_feature("plugin"):
        assert _Adapter().describe(b"image", "") == "a cat"
    assert [(event.kind, event.provider, event.feature) for event in events] == [("vision", "Gemini", "plugin")]


def test_images_are_priced_per_picture_and_token_billed_ones_stay_unpriced():
    table = PriceTableDocument(
        entries=trim_price_table(
            {
                "gemini/gemini-2.5-flash-image": {"input_cost_per_token": 3e-07, "output_cost_per_image": 0.039},
                "gpt-image-1": {"input_cost_per_token": 5e-06},
            }
        )
    )
    events = [
        UsageEvent(kind="t2i", provider="gemini", model="gemini-2.5-flash-image", images=3),
        UsageEvent(kind="t2i", provider="openai", model="gpt-image-1", images=2),
        UsageEvent(kind="t2i", provider="siliconflow", model="Qwen/Qwen-Image", images=4),
    ]
    book = UserPriceBook(prices={"t2i:siliconflow:Qwen/Qwen-Image": UserPrice(per_image=0.3, currency="CNY")})
    rows = {row["model"]: row for row in summarize_usage(events, table=table, book=book)["rows"]}
    assert rows["gemini-2.5-flash-image"]["cost"] == pytest.approx(0.117)
    assert rows["gpt-image-1"]["cost"] is None and rows["gpt-image-1"]["images"] == 2
    assert rows["Qwen/Qwen-Image"]["cost"] == pytest.approx(1.2) and rows["Qwen/Qwen-Image"]["currency"] == "CNY"
