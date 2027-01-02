"""Regression tests for PR #592 AI gateway security and correctness guards."""

from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace

from application.ai_gateway import (
    complete_gateway_llm,
    describe_gateway_vision,
    generate_gateway_t2i,
    inspect_ai_capabilities,
)


def test_t2i_strips_path_bearing_extra_params_and_forwards_allowlisted_scalars(tmp_path) -> None:
    captured_kwargs: dict[str, object] = {}

    class _Adapter:
        def generate_image(self, prompt: str, file_path: str | None = None, **kwargs):
            captured_kwargs.clear()
            captured_kwargs.update(kwargs)
            assert file_path is not None
            with open(file_path, "wb") as handle:
                handle.write(b"\x89PNG\r\n\x1a\nok")
            return file_path

    class _Factory:
        @staticmethod
        def create_adapter(**_kw):
            return _Adapter()

    secret_file = tmp_path / "host_secret.txt"
    secret_file.write_text("do-not-upload", encoding="utf-8")

    cfg = SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(
                t2i_provider="comfyui",
                t2i_work_path="",
                t2i_api_url="",
                t2i_default_workflow_path="",
                t2i_prompt_node_id="6",
                t2i_output_node_id="17",
            )
        )
    )

    result = generate_gateway_t2i(
        config=cfg,
        prompt="sunset meadow",
        extra_params={
            "reference_image_path": str(secret_file),
            "last_reference_image_path": str(secret_file),
            "reference_image_paths": [str(secret_file)],
            "workflow_path": str(secret_file),
            "file_path": str(secret_file),
            "unknown_option": "ignored",
            "aspect_ratio": "16:9",
            "quality": "high",
            "num_inference_steps": 24,
            "size": "1024x1024",
            "nested_object": {"size": "ignored"},
        },
        project_root=tmp_path,
        adapter_factory=_Factory,
    )

    assert result.image_bytes == b"\x89PNG\r\n\x1a\nok"
    assert "reference_image_path" not in captured_kwargs
    assert "last_reference_image_path" not in captured_kwargs
    assert "reference_image_paths" not in captured_kwargs
    assert "workflow_path" not in captured_kwargs
    assert "file_path" not in captured_kwargs
    assert "unknown_option" not in captured_kwargs
    assert "nested_object" not in captured_kwargs
    assert captured_kwargs == {
        "aspect_ratio": "16:9",
        "quality": "high",
        "num_inference_steps": 24,
        "size": "1024x1024",
    }


def test_vision_explicit_auto_provider_uses_native_llm() -> None:
    class _NativeVisionAdapter:
        supports_native_vision = True

        def chat(self, messages: list, stream: bool = False, **_kw):
            assert stream is False
            assert messages[0]["content"][1]["type"] == "local_image"
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="A white cat."))]
            )

    class _Factory:
        @staticmethod
        def create_adapter(**_kw):
            return _NativeVisionAdapter()

    cfg = SimpleNamespace(
        config=SimpleNamespace(api_config=SimpleNamespace(vision_provider="auto")),
        get_llm_api_config=lambda: ("ChatGPT", "gpt-4o", "https://api.openai.com/v1", "sk-test"),
    )

    res = describe_gateway_vision(
        config=cfg,
        image_bytes=b"\x89PNG\r\n\x1a\nabc",
        provider="auto",
        llm_adapter_factory=_Factory,
        vision_manager_factory=lambda *_args: (_ for _ in ()).throw(
            AssertionError("should not fall back when native LLM vision is available")
        ),
    )

    assert res.mode == "native"
    assert res.description == "A white cat."


def test_complete_llm_treats_iterable_non_iterator_completion_model_as_complete_response() -> None:
    class _IterableCompletion:
        # Mimics Pydantic BaseModel.__iter__, which is Iterable but NOT Iterator.
        def __init__(self, text: str, reasoning: str) -> None:
            self.choices = [
                SimpleNamespace(
                    message=SimpleNamespace(content=text, reasoning_content=reasoning)
                )
            ]

        def __iter__(self):
            yield ("id", "cmpl-1")
            yield ("choices", self.choices)

    class _Adapter:
        def get_supported_chat_params(self) -> set[str]:
            return {"response_format"}

        def chat(self, messages: list, stream: bool = False, **_kw):
            assert stream is False
            return _IterableCompletion("Final answer", "Reasoning steps")

        def iter_response_stream(self, *_args, **_kwargs):
            raise AssertionError("iterable completion model must not enter iter_response_stream")

    class _Factory:
        @staticmethod
        def create_adapter(**_kw):
            return _Adapter()

    assert not isinstance(_IterableCompletion("a", "b"), Iterator)

    cfg = SimpleNamespace(
        config=SimpleNamespace(api_config=SimpleNamespace()),
        get_llm_api_config=lambda: ("Deepseek", "deepseek-chat", "https://api.deepseek.com/v1", "sk-ds"),
        merged_llm_factory_kwargs=lambda _provider, base: dict(base),
    )
    result = complete_gateway_llm(
        config=cfg,
        messages=[{"role": "user", "content": "hi"}],
        adapter_factory=_Factory,
    )
    assert result.content == "Final answer"
    assert result.reasoning == "Reasoning steps"


def test_capabilities_uses_normalized_tts_provider_spec_for_qwen3_and_openai() -> None:
    for configured_slug in ("qwen3-tts-gguf", "qwen3-tts"):
        cfg = SimpleNamespace(
            config=SimpleNamespace(
                api_config=SimpleNamespace(vision_provider="auto"),
                system_config=SimpleNamespace(voice_language="zh"),
            ),
            get_llm_api_config=lambda: ("", "", "", ""),
            get_gpt_sovits_config=lambda: ("http://127.0.0.1:9882", "", configured_slug),
            merged_tts_factory_kwargs=lambda _p, base: {
                **base,
                "voice": "Serena",
                "enable_voice_instruction": True,
            },
        )
        caps = inspect_ai_capabilities(cfg)
        assert caps["tts"]["requiresRefAudio"] is False
        assert caps["tts"]["supportsVoiceInstruction"] is True

    openai_cfg = SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(vision_provider="auto"),
            system_config=SimpleNamespace(voice_language="en"),
        ),
        get_llm_api_config=lambda: ("", "", "", ""),
        get_gpt_sovits_config=lambda: ("", "", "openai-tts"),
        merged_tts_factory_kwargs=lambda _p, base: {
            **base,
            "api_key": "sk-tts",
            "model": "gpt-4o-mini-tts",
            "enable_voice_instruction": True,
        },
    )
    openai_caps = inspect_ai_capabilities(openai_cfg)
    assert openai_caps["tts"]["supportsVoiceInstruction"] is True
