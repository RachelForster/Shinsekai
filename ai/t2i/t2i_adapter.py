"""Compatibility facade re-exporting built-in text-to-image adapters."""

from __future__ import annotations

import requests  # noqa: F401 - preserved for monkeypatches targeting ai.t2i.t2i_adapter.requests
import subprocess  # noqa: F401 - preserved for monkeypatches targeting ai.t2i.t2i_adapter.subprocess
import time  # noqa: F401 - preserved for monkeypatches targeting ai.t2i.t2i_adapter.time

from ai.t2i.adapters.comfyui import ComfyUIT2IAdapter
from ai.t2i.adapters.doubao_seedream import DoubaoSeedreamT2IAdapter
from ai.t2i.adapters.gemini_image import GeminiImageT2IAdapter
from ai.t2i.adapters.minimax_image import MiniMaxImageT2IAdapter
from ai.t2i.adapters.openai_images import OpenAIImageT2IAdapter
from ai.t2i.adapters.siliconflow import SiliconFlowT2IAdapter
from ai.t2i.adapters.stable_diffusion import StableDiffusionAdapter
from sdk.adapters.t2i import T2IAdapter

__all__ = [
    "ComfyUIT2IAdapter",
    "DoubaoSeedreamT2IAdapter",
    "GeminiImageT2IAdapter",
    "MiniMaxImageT2IAdapter",
    "OpenAIImageT2IAdapter",
    "SiliconFlowT2IAdapter",
    "StableDiffusionAdapter",
    "T2IAdapter",
]
