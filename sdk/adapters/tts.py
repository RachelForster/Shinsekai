from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Mapping


class TTSAdapter(ABC):
    """Abstract text-to-speech adapter.

    Base defaults and conventions:
        - ``get_config_schema()``: Returns ``{}`` by default (no extra API-tab fields). Non-empty schema
          uses the same meta keys as ``LLMAdapter.get_config_schema``.
        - Constructor arguments are defined by ``TTSAdapterFactory`` and each subclass (e.g.
          ``tts_server_url``, ``gpt_sovits_work_path``); this base does not declare them.
    """

    @classmethod
    def get_config_schema(cls) -> dict[str, dict]:
        """Metadata for adapter-specific options; empty ``{}`` means none."""
        return {}

    @property
    def supports_inline_voice_tags(self) -> bool:
        """Whether this adapter interprets inline ``[...]`` voice/delivery tags in text."""
        return False

    @property
    def inline_voice_tag_groups(self) -> Mapping[str, tuple[str, ...]]:
        """The exact inline tags this adapter understands, by kind; empty means any wording works.

        Kinds: ``emotion`` and ``delivery`` change how the following words are spoken,
        ``sound`` is a sound made where the tag stands.
        """
        return {}

    @property
    def supports_voice_instruction(self) -> bool:
        """Whether this adapter accepts a per-utterance ``voice_instruct`` kwarg."""
        return False

    @property
    def two_step_emotion_cues(self) -> bool:
        """Whether emotion cues (inline tags or ``voice_instruct``, whichever is supported) and sprite
        motion are added to each line by a separate request after the reply, instead of being asked
        of the reply itself."""
        return False

    @property
    def two_step_sprite_motion(self) -> bool:
        """Whether that after-reply request (see ``two_step_emotion_cues``) also picks sprite motion."""
        return False

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        """Wait until the adapter can accept requests.

        In-process and remote adapters are ready after construction by default.
        Adapters that start a local service should override this method and
        raise when the service cannot become ready within the timeout.
        """

        return None

    @abstractmethod
    def generate_speech(self, text, file_path=None, **kwargs):
        pass

    @abstractmethod
    def switch_model(self, model_info):
        pass
